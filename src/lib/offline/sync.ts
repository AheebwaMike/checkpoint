import { ApiError } from '@/lib/errors';
import type { CheckInOp, CheckOutOp, CheckinRec, QueueOp } from '@/lib/types';
import type { Store } from './db';

/** What the sync loop needs from the server (implemented over Supabase in lib/supabase/api.ts). */
export interface DeskApi {
  /** Returns the visit row. If the minister was already checked in (e.g. on another device), that existing row comes back. */
  checkIn(op: CheckInOp): Promise<{ id: string; checked_in_at?: string; checked_out_at?: string | null; tags_taken?: number; tags_returned?: number }>;
  checkOut(checkinId: string, tagsReturned: number, at: string): Promise<void>;
  findCheckinId(serviceId: string, ministerId: string): Promise<string | null>;
}

export type FlushResult = {
  sent: number;
  failed: number;
  stopped: 'network' | 'auth' | null;
};

let flushing: Promise<FlushResult> | null = null;

/**
 * Send queued changes to the server, oldest first.
 *  - network / auth problem: stop and keep everything for next time
 *  - the server refused one for good: mark that one as failed (a human must look) and carry on
 * Safe to call repeatedly or from several places: only one run happens at a time,
 * and the server functions are idempotent anyway.
 */
export function flushQueue(store: Store, api: DeskApi): Promise<FlushResult> {
  return (flushing ??= run(store, api).finally(() => { flushing = null; }));
}

async function run(store: Store, api: DeskApi): Promise<FlushResult> {
  const result: FlushResult = { sent: 0, failed: 0, stopped: null };
  const queue = await store.listQueue();

  for (let i = 0; i < queue.length; i++) {
    const op = queue[i];
    if (op.error) continue; // already refused; waits for a human

    try {
      if (op.kind === 'check_in') {
        const row = await api.checkIn(op);
        // Keep the confirmed visit on this device straight away (the next full refresh would otherwise lag behind the emptied queue).
        await store.putCheckin({
          id: row.id, service_id: op.service_id, minister_id: op.minister_id,
          checked_in_at: row.checked_in_at ?? op.at, checked_out_at: row.checked_out_at ?? null,
          tags_taken: row.tags_taken ?? op.tags, tags_returned: row.tags_returned ?? 0, role_ids: op.role_ids,
        });
        if (row.id !== op.id) {
          // The server already had this minister's visit under another id (second device).
          // Point any later sign-out from this device at the real visit.
          for (let j = i + 1; j < queue.length; j++) {
            const later = queue[j];
            if (later.kind === 'check_out' && later.checkin_id === op.id) {
              later.checkin_id = row.id;
              await store.updateOp(later);
            }
          }
        }
      } else {
        const visitId = await sendCheckOut(store, api, op);
        const rec = await store.getCheckin(visitId);
        if (rec && !rec.checked_out_at) await store.putCheckin({ ...rec, checked_out_at: op.at, tags_returned: op.tags_returned });
      }
      await store.removeOp(op.seq!);
      result.sent++;
    } catch (e) {
      const err = e instanceof ApiError ? e : new ApiError('network', 'network', String(e));
      if (err.kind === 'network' || err.kind === 'auth') {
        result.stopped = err.kind;
        return result;
      }
      op.error = err.message;
      await store.updateOp(op);
      result.failed++;
    }
  }
  return result;
}

/** Returns the id of the visit that was actually signed out. */
async function sendCheckOut(store: Store, api: DeskApi, op: CheckOutOp): Promise<string> {
  try {
    await api.checkOut(op.checkin_id, op.tags_returned, op.at);
    return op.checkin_id;
  } catch (e) {
    if (e instanceof ApiError && e.kind === 'business' && e.code === 'checkin_not_found') {
      // Our visit id may differ from the one the server kept (duplicate check-in). Look it up by person.
      const realId = await api.findCheckinId(op.service_id, op.minister_id);
      if (realId && realId !== op.checkin_id) {
        await api.checkOut(realId, op.tags_returned, op.at);
        return realId;
      }
    }
    throw e;
  }
}

/**
 * What the screen shows: the server's check-ins plus this device's unsent changes.
 * Refused changes (op.error) are not shown as done.
 */
export function applyQueue(server: CheckinRec[], queue: QueueOp[]): CheckinRec[] {
  const list = server.map((c) => ({ ...c, pending: false }));
  const find = (id: string, ministerId: string) =>
    list.find((c) => c.id === id) ?? list.find((c) => c.minister_id === ministerId);

  for (const op of queue) {
    if (op.error) continue;
    if (op.kind === 'check_in') {
      if (list.some((c) => c.minister_id === op.minister_id)) continue; // first check-in wins
      list.push({
        id: op.id, service_id: op.service_id, minister_id: op.minister_id,
        checked_in_at: op.at, checked_out_at: null,
        tags_taken: op.tags, tags_returned: 0, role_ids: op.role_ids, pending: true,
      });
    } else {
      const rec = find(op.checkin_id, op.minister_id);
      if (rec && !rec.checked_out_at) {
        rec.checked_out_at = op.at;
        rec.tags_returned = op.tags_returned;
        rec.pending = true;
      }
    }
  }
  return list;
}

/** Tags that should be sitting at the desk right now (what the physical count is compared with). */
export function expectedAtDesk(initialTags: number, checkins: CheckinRec[]): number {
  return initialTags - checkins.reduce((n, c) => n + (c.tags_taken - c.tags_returned), 0);
}
