import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { ApiError, classifyError } from '@/lib/errors';
import type { CheckInOp, CheckOutOp, CheckinRec } from '@/lib/types';
import { createStore, type Store } from './db';
import { applyQueue, expectedAtDesk, flushQueue, type DeskApi } from './sync';

let n = 0;
let store: Store;
beforeEach(() => { store = createStore(`test-${++n}`); });

const checkIn = (id: string, minister: string, tags = 1): CheckInOp => ({
  kind: 'check_in', id, service_id: 's1', minister_id: minister, role_ids: ['r1'],
  tags, at: '2026-12-20T08:00:00Z', device: 'dev-test',
});
const checkOut = (checkinId: string, minister: string, returned: number): CheckOutOp => ({
  kind: 'check_out', checkin_id: checkinId, service_id: 's1', minister_id: minister,
  tags_returned: returned, at: '2026-12-20T11:00:00Z',
});

/** A fake server with the same rules as the real database functions. */
function fakeApi(opts: { offline?: () => boolean; refuse?: (op: CheckInOp) => ApiError | null } = {}) {
  const visits = new Map<string, { id: string; minister: string; out: boolean; returned: number }>();
  const calls: string[] = [];
  const guard = () => { if (opts.offline?.()) throw new ApiError('network', 'network', 'No connection.'); };
  const api: DeskApi = {
    async checkIn(op) {
      guard();
      calls.push(`in:${op.id}`);
      const refused = opts.refuse?.(op);
      if (refused) throw refused;
      const existing = [...visits.values()].find((v) => v.minister === op.minister_id);
      if (existing) return { id: existing.id };
      visits.set(op.id, { id: op.id, minister: op.minister_id, out: false, returned: 0 });
      return { id: op.id };
    },
    async checkOut(id, returned) {
      guard();
      calls.push(`out:${id}`);
      const v = visits.get(id);
      if (!v) throw new ApiError('business', 'checkin_not_found', 'gone');
      if (!v.out) { v.out = true; v.returned = returned; }
    },
    async findCheckinId(_s, minister) {
      guard();
      return [...visits.values()].find((v) => v.minister === minister)?.id ?? null;
    },
  };
  return { api, visits, calls };
}

describe('flushQueue', () => {
  it('sends queued changes in the order they were made and empties the queue', async () => {
    const { api, calls } = fakeApi();
    await store.enqueue(checkIn('a', 'm1'));
    await store.enqueue(checkIn('b', 'm2'));
    await store.enqueue(checkOut('a', 'm1', 1));
    const r = await flushQueue(store, api);
    expect(r).toEqual({ sent: 3, failed: 0, stopped: null });
    expect(calls).toEqual(['in:a', 'in:b', 'out:a']);
    expect(await store.listQueue()).toEqual([]);
  });

  it('keeps everything when offline, then delivers it once the connection is back', async () => {
    let offline = true;
    const { api, visits } = fakeApi({ offline: () => offline });
    await store.enqueue(checkIn('a', 'm1'));
    await store.enqueue(checkIn('b', 'm2'));
    const first = await flushQueue(store, api);
    expect(first).toEqual({ sent: 0, failed: 0, stopped: 'network' });
    expect((await store.listQueue()).length).toBe(2);
    offline = false;
    const second = await flushQueue(store, api);
    expect(second.sent).toBe(2);
    expect(visits.size).toBe(2);
    expect(await store.listQueue()).toEqual([]);
  });

  it('stops at the first connection failure without skipping ahead (order is preserved)', async () => {
    let calls = 0;
    const { api } = fakeApi({ offline: () => ++calls > 1 }); // first call works, second fails
    await store.enqueue(checkIn('a', 'm1'));
    await store.enqueue(checkIn('b', 'm2'));
    await store.enqueue(checkIn('c', 'm3'));
    const r = await flushQueue(store, api);
    expect(r).toEqual({ sent: 1, failed: 0, stopped: 'network' });
    expect((await store.listQueue()).map((o) => (o as CheckInOp).id)).toEqual(['b', 'c']);
  });

  it('an expired login stops the run and keeps the queue', async () => {
    const api: DeskApi = {
      async checkIn() { throw new ApiError('auth', 'auth', 'expired'); },
      async checkOut() {}, async findCheckinId() { return null; },
    };
    await store.enqueue(checkIn('a', 'm1'));
    expect(await flushQueue(store, api)).toEqual({ sent: 0, failed: 0, stopped: 'auth' });
    expect((await store.listQueue()).length).toBe(1);
  });

  it('a change the server refuses for good is flagged, not retried, and does not block the rest', async () => {
    const { api, calls } = fakeApi({
      refuse: (op) => (op.minister_id === 'm1' ? new ApiError('business', 'service_not_open', 'This service is closed.') : null),
    });
    await store.enqueue(checkIn('a', 'm1'));
    await store.enqueue(checkIn('b', 'm2'));
    const r = await flushQueue(store, api);
    expect(r).toEqual({ sent: 1, failed: 1, stopped: null });
    const left = await store.listQueue();
    expect(left.length).toBe(1);
    expect(left[0].error).toBe('This service is closed.');
    await flushQueue(store, api); // a second run must not resend the refused one
    expect(calls.filter((c) => c === 'in:a').length).toBe(1);
  });

  it('a duplicate check-in from another device is not duplicated, and the later sign-out follows the real visit', async () => {
    const { api, visits, calls } = fakeApi();
    visits.set('server-id', { id: 'server-id', minister: 'm1', out: false, returned: 0 }); // other device got there first
    await store.enqueue(checkIn('mine', 'm1', 2));
    await store.enqueue(checkOut('mine', 'm1', 2));
    const r = await flushQueue(store, api);
    expect(r).toEqual({ sent: 2, failed: 0, stopped: null });
    expect(visits.size).toBe(1);
    expect(visits.get('server-id')).toMatchObject({ out: true, returned: 2 });
    expect(calls).toEqual(['in:mine', 'out:server-id']);
  });

  it('a sign-out for a visit id the server does not know is found by person', async () => {
    const { api, visits } = fakeApi();
    visits.set('server-id', { id: 'server-id', minister: 'm1', out: false, returned: 0 });
    await store.enqueue(checkOut('stale-local-id', 'm1', 1));
    expect((await flushQueue(store, api)).sent).toBe(1);
    expect(visits.get('server-id')?.out).toBe(true);
  });

  it('a sign-out whose visit is truly gone is flagged for a human', async () => {
    const { api } = fakeApi();
    await store.enqueue(checkOut('nope', 'm9', 1));
    const r = await flushQueue(store, api);
    expect(r.failed).toBe(1);
    expect((await store.listQueue())[0].error).toBeTruthy();
  });

  it('after the server confirms a change, the screen still shows it (no flicker back to the old picture)', async () => {
    const { api } = fakeApi();
    await store.saveSnapshot({ service: null, ministers: [], roles: [], usual: {}, checkins: [], syncedAt: 'old' }); // stale: has none of our changes
    await store.enqueue(checkIn('a', 'm1', 2));
    await store.enqueue(checkOut('a', 'm1', 1));
    await store.enqueue(checkIn('b', 'm2', 1));
    await flushQueue(store, api);
    expect(await store.listQueue()).toEqual([]);
    const shown = applyQueue((await store.loadSnapshot()).checkins, await store.listQueue());
    const m1 = shown.find((c) => c.minister_id === 'm1');
    expect(m1).toMatchObject({ checked_out_at: '2026-12-20T11:00:00Z', tags_taken: 2, tags_returned: 1 });
    expect(shown.find((c) => c.minister_id === 'm2')).toMatchObject({ checked_out_at: null, tags_taken: 1 });
    expect(expectedAtDesk(100, shown)).toBe(98); // 1 tag still out for m1, 1 for m2
  });

  it('a duplicate check-in keeps the server visit, not a second one, in the local picture', async () => {
    const { api, visits } = fakeApi();
    visits.set('server-id', { id: 'server-id', minister: 'm1', out: false, returned: 0 });
    await store.enqueue(checkIn('mine', 'm1', 2));
    await flushQueue(store, api);
    const shown = applyQueue((await store.loadSnapshot()).checkins, []);
    expect(shown.filter((c) => c.minister_id === 'm1').map((c) => c.id)).toEqual(['server-id']);
  });

  it('replaying the same queue twice sends each change once', async () => {
    const { api, calls } = fakeApi();
    await store.enqueue(checkIn('a', 'm1'));
    await Promise.all([flushQueue(store, api), flushQueue(store, api), flushQueue(store, api)]);
    expect(calls).toEqual(['in:a']);
  });

  it('survives the page being closed: a new store on the same database still has the queue', async () => {
    await store.enqueue(checkIn('a', 'm1'));
    const reopened = createStore(`test-${n}`); // same name = same on-device database
    expect((await reopened.listQueue()).length).toBe(1);
  });
});

describe('applyQueue', () => {
  const server: CheckinRec[] = [
    { id: 's-a', service_id: 's1', minister_id: 'm1', checked_in_at: 't0', checked_out_at: null, tags_taken: 1, tags_returned: 0, role_ids: ['r1'] },
  ];

  it('shows an unsent check-in straight away, marked pending', () => {
    const out = applyQueue(server, [checkIn('x', 'm2', 2)]);
    expect(out.find((c) => c.minister_id === 'm2')).toMatchObject({ id: 'x', tags_taken: 2, pending: true, checked_out_at: null });
    expect(out.find((c) => c.minister_id === 'm1')?.pending).toBe(false);
  });

  it('shows an unsent sign-out', () => {
    const out = applyQueue(server, [checkOut('s-a', 'm1', 1)]);
    expect(out[0]).toMatchObject({ checked_out_at: '2026-12-20T11:00:00Z', tags_returned: 1, pending: true });
  });

  it('does not show a refused change as done', () => {
    const refused = { ...checkIn('x', 'm2'), error: 'closed' };
    expect(applyQueue(server, [refused]).length).toBe(1);
  });

  it('first check-in wins when the server already has that person', () => {
    expect(applyQueue(server, [checkIn('y', 'm1', 5)]).length).toBe(1);
    expect(applyQueue(server, [checkIn('y', 'm1', 5)])[0].tags_taken).toBe(1);
  });

  it('does not mutate what it was given', () => {
    const copy = JSON.stringify(server);
    applyQueue(server, [checkOut('s-a', 'm1', 1)]);
    expect(JSON.stringify(server)).toBe(copy);
  });

  it('computes tags expected at the desk', () => {
    const recs = applyQueue(server, [checkIn('x', 'm2', 2)]);
    expect(expectedAtDesk(100, recs)).toBe(97);
    expect(expectedAtDesk(100, applyQueue(server, [checkOut('s-a', 'm1', 1)]))).toBe(100);
  });
});

describe('store snapshot', () => {
  it('round-trips and replaces old check-ins on each save', async () => {
    const snap = {
      service: { id: 's1', title: 'Sunday', type: 'sunday' as const, service_date: '2026-12-20', initial_tag_count: 100, status: 'open' as const },
      ministers: [{ id: 'm1', full_name: 'A' }], roles: [], usual: { m1: ['r1'] },
      checkins: [{ id: 'c1', service_id: 's1', minister_id: 'm1', checked_in_at: 't', checked_out_at: null, tags_taken: 1, tags_returned: 0, role_ids: ['r1'] }],
      syncedAt: 'now',
    };
    await store.saveSnapshot(snap);
    expect(await store.loadSnapshot()).toEqual(snap);
    await store.saveSnapshot({ ...snap, checkins: [] });
    expect((await store.loadSnapshot()).checkins).toEqual([]);
  });

  it('clearAll wipes the roster and the queue (shared phones)', async () => {
    await store.saveSnapshot({ service: null, ministers: [{ id: 'm1', full_name: 'A' }], roles: [], usual: {}, checkins: [], syncedAt: 'x' });
    await store.enqueue(checkIn('a', 'm1'));
    await store.clearAll();
    expect((await store.loadSnapshot()).ministers).toEqual([]);
    expect(await store.listQueue()).toEqual([]);
  });
});

describe('classifyError', () => {
  it('reads our database error codes', () => {
    const e = classifyError({ message: 'service_not_open: this service is closed or does not exist', code: 'P0001' });
    expect(e).toMatchObject({ kind: 'business', code: 'service_not_open' });
    expect(e.message).toBe('This service is closed.');
  });
  it('treats lost connections and server hiccups as retryable', () => {
    for (const raw of [new TypeError('Failed to fetch'), { message: 'TypeError: Failed to fetch' }, { message: '', status: 503 }, { message: 'Load failed' }, { message: 'x', status: 0 }]) {
      expect(classifyError(raw).kind).toBe('network');
    }
  });
  it('treats an expired login as auth', () => {
    expect(classifyError({ message: 'JWT expired', code: 'PGRST301', status: 401 }).kind).toBe('auth');
  });
  it('treats row-level-security refusals as not allowed', () => {
    expect(classifyError({ message: 'new row violates row-level security policy for table "checkins"', code: '42501' })).toMatchObject({ kind: 'business', code: 'not_allowed' });
  });
  it('reads the over-return constraint', () => {
    expect(classifyError({ message: 'new row for relation "checkins" violates check constraint "returned_not_more_than_taken"', code: '23514' }).code).toBe('returned_not_more_than_taken');
  });
  it('does not mistake an unknown message for a network problem', () => {
    expect(classifyError({ message: 'something odd', code: 'XX000' }).kind).toBe('business');
  });
});
