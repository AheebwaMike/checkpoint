import { openDB, type IDBPDatabase } from 'idb';
import { EMPTY_SNAPSHOT, type CheckinRec, type QueueOp, type ServerSnapshot } from '@/lib/types';

/**
 * On-device storage (IndexedDB):
 *  - kv:       the cached roster, roles, open service, usual roles, last sync time
 *  - checkins: the server's check-ins for the open service, as last fetched
 *  - queue:    changes made on this device that the server has not confirmed yet
 *
 * The screen shows  checkins + queue  (see applyQueue), so a check-in appears instantly
 * and survives a refresh, a closed tab or a dead phone battery.
 */
export function createStore(name = 'checkpoint') {
  let dbp: Promise<IDBPDatabase> | null = null;
  const db = () =>
    (dbp ??= openDB(name, 1, {
      upgrade(d) {
        d.createObjectStore('kv');
        d.createObjectStore('checkins', { keyPath: 'id' });
        d.createObjectStore('queue', { keyPath: 'seq', autoIncrement: true });
      },
    }));

  return {
    async saveSnapshot(s: ServerSnapshot): Promise<void> {
      const d = await db();
      const tx = d.transaction(['kv', 'checkins'], 'readwrite');
      const kv = tx.objectStore('kv');
      await Promise.all([
        kv.put(s.service, 'service'),
        kv.put(s.ministers, 'ministers'),
        kv.put(s.roles, 'roles'),
        kv.put(s.usual, 'usual'),
        kv.put(s.syncedAt, 'syncedAt'),
        tx.objectStore('checkins').clear(),
      ]);
      await Promise.all(s.checkins.map((c) => tx.objectStore('checkins').put(c)));
      await tx.done;
    },

    async loadSnapshot(): Promise<ServerSnapshot> {
      const d = await db();
      const [service, ministers, roles, usual, syncedAt, checkins] = await Promise.all([
        d.get('kv', 'service'), d.get('kv', 'ministers'), d.get('kv', 'roles'),
        d.get('kv', 'usual'), d.get('kv', 'syncedAt'), d.getAll('checkins'),
      ]);
      return {
        service: service ?? EMPTY_SNAPSHOT.service,
        ministers: ministers ?? [],
        roles: roles ?? [],
        usual: usual ?? {},
        checkins: checkins ?? [],
        syncedAt: syncedAt ?? null,
      };
    },

    /** Record a change the server has just confirmed, so the screen never goes back to an older picture. */
    async putCheckin(rec: CheckinRec): Promise<void> {
      const d = await db();
      await d.put('checkins', { ...rec, pending: false });
    },

    async getCheckin(id: string): Promise<CheckinRec | undefined> {
      const d = await db();
      return (await d.get('checkins', id)) as CheckinRec | undefined;
    },

    async enqueue(op: QueueOp): Promise<QueueOp> {
      const d = await db();
      const { seq: _ignored, ...rest } = op;
      const seq = (await d.add('queue', rest)) as number;
      return { ...rest, seq } as QueueOp;
    },

    async listQueue(): Promise<QueueOp[]> {
      const d = await db();
      return (await d.getAll('queue')) as QueueOp[]; // keyed by seq, so returned in the order they were made
    },

    async updateOp(op: QueueOp): Promise<void> {
      const d = await db();
      await d.put('queue', op);
    },

    async removeOp(seq: number): Promise<void> {
      const d = await db();
      await d.delete('queue', seq);
    },

    /** Used on sign-out so the next person on a shared phone never sees the previous roster. */
    async clearAll(): Promise<void> {
      const d = await db();
      const tx = d.transaction(['kv', 'checkins', 'queue'], 'readwrite');
      await Promise.all([tx.objectStore('kv').clear(), tx.objectStore('checkins').clear(), tx.objectStore('queue').clear()]);
      await tx.done;
    },
  };
}

export type Store = ReturnType<typeof createStore>;

let singleton: Store | null = null;
export function getStore(): Store {
  return (singleton ??= createStore());
}
