'use client';

import type { SupabaseClient } from '@supabase/supabase-js';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { classifyError } from '@/lib/errors';
import { createDeskApi, fetchSnapshot, recordTagCount, type TagCountResult } from '@/lib/supabase/api';
import { EMPTY_SNAPSHOT, type CheckinRec, type QueueOp, type ServerSnapshot } from '@/lib/types';
import { getStore } from './db';
import { applyQueue, expectedAtDesk, flushQueue } from './sync';

export function uuid(): string {
  // randomUUID only exists on secure (https / localhost) pages; fall back so a plain-http test never breaks check-in.
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

function deviceLabel(): string {
  try {
    let d = localStorage.getItem('cp_device');
    if (!d) { d = 'dev-' + uuid().slice(0, 4); localStorage.setItem('cp_device', d); }
    return d;
  } catch { return 'dev-unknown'; }
}

export function useDesk(client: SupabaseClient) {
  const store = useMemo(() => getStore(), []);
  const api = useMemo(() => createDeskApi(client), [client]);

  const [snap, setSnap] = useState<ServerSnapshot>(EMPTY_SNAPSHOT);
  const [queue, setQueue] = useState<QueueOp[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [online, setOnline] = useState(true);
  const [needsLogin, setNeedsLogin] = useState(false);
  const [syncing, setSyncing] = useState(false);

  const reloadLocal = useCallback(async () => {
    const [s, q] = await Promise.all([store.loadSnapshot(), store.listQueue()]);
    setSnap(s);
    setQueue(q);
    setLoaded(true);
  }, [store]);

  // One sync at a time; a request made while one is running triggers exactly one more run afterwards.
  const running = useRef(false);
  const again = useRef<number | null>(null);
  const lastRefresh = useRef(0);

  const sync = useCallback(async (minGapMs = 0): Promise<void> => {
    if (running.current) {
      again.current = Math.min(again.current ?? Infinity, minGapMs);
      return;
    }
    running.current = true;
    setSyncing(true);
    let gap: number | null = minGapMs;
    try {
      while (gap !== null) {
        again.current = null;
        const flush = await flushQueue(store, api);
        if (flush.stopped) {
          setOnline(flush.stopped === 'auth');
          setNeedsLogin(flush.stopped === 'auth');
        } else if (Date.now() - lastRefresh.current >= gap) {
          try {
            await store.saveSnapshot(await fetchSnapshot(client));
            lastRefresh.current = Date.now();
            setOnline(true);
            setNeedsLogin(false);
          } catch (e) {
            const err = classifyError(e);
            if (err.kind === 'network') setOnline(false);
            if (err.kind === 'auth') { setNeedsLogin(true); setOnline(true); }
          }
        }
        await reloadLocal();
        gap = again.current;
      }
    } finally {
      running.current = false;
      setSyncing(false);
    }
  }, [store, api, client, reloadLocal]);

  // Start-up, periodic refresh, reconnection, and live updates from other desk devices.
  useEffect(() => {
    let alive = true;
    void reloadLocal().then(() => { if (alive) void sync(0); });
    const timer = setInterval(() => void sync(15_000), 5_000); // retries queued items quickly; refreshes at most every 15 s
    const onOnline = () => void sync(0);
    const onOffline = () => setOnline(false);
    const onVisible = () => { if (document.visibilityState === 'visible') void sync(5_000); };
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    document.addEventListener('visibilitychange', onVisible);
    const channel = client
      .channel('desk-checkins')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'checkins' }, () => void sync(3_000))
      .subscribe();
    return () => {
      alive = false;
      clearInterval(timer);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      document.removeEventListener('visibilitychange', onVisible);
      void client.removeChannel(channel);
    };
  }, [client, reloadLocal, sync]);

  const checkins = useMemo(() => applyQueue(snap.checkins, queue), [snap.checkins, queue]);
  const unsent = useMemo(() => queue.filter((o) => !o.error), [queue]);
  const refused = useMemo(() => queue.filter((o) => o.error), [queue]);
  const expected = snap.service ? expectedAtDesk(snap.service.initial_tag_count, checkins) : 0;

  const checkIn = useCallback(async (ministerId: string, roleIds: string[], tags: number) => {
    if (!snap.service) throw new Error('No service is open.');
    await store.enqueue({
      kind: 'check_in', id: uuid(), service_id: snap.service.id, minister_id: ministerId,
      role_ids: roleIds, tags, at: new Date().toISOString(), device: deviceLabel(),
    });
    await reloadLocal();
    void sync(10_000);
  }, [snap.service, store, reloadLocal, sync]);

  const checkOut = useCallback(async (rec: CheckinRec, tagsReturned: number) => {
    await store.enqueue({
      kind: 'check_out', checkin_id: rec.id, service_id: rec.service_id, minister_id: rec.minister_id,
      tags_returned: tagsReturned, at: new Date().toISOString(),
    });
    await reloadLocal();
    void sync(10_000);
  }, [store, reloadLocal, sync]);

  const dismiss = useCallback(async (op: QueueOp) => {
    if (op.seq !== undefined) await store.removeOp(op.seq);
    await reloadLocal();
  }, [store, reloadLocal]);

  /** The physical count needs the server to do the arithmetic, so it requires a connection. */
  const countTags = useCallback(async (counted: number): Promise<TagCountResult> => {
    if (!snap.service) throw new Error('No service is open.');
    await flushQueue(store, api).catch(() => undefined); // so "expected" includes everything recorded here
    const res = await recordTagCount(client, snap.service.id, counted);
    void sync(0);
    return res;
  }, [snap.service, store, api, client, sync]);

  return {
    loaded, online, needsLogin, syncing, service: snap.service,
    ministers: snap.ministers, roles: snap.roles, usual: snap.usual, syncedAt: snap.syncedAt,
    checkins, expected, unsent, refused,
    checkIn, checkOut, dismiss, countTags, sync: () => sync(0),
  };
}
