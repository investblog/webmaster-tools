import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import { DB_NAME, openStore } from '@/background/store';

describe('SecretStore', () => {
  it('stores, reads and deletes a value', async () => {
    const store = await openStore(new IDBFactory());
    expect(await store.secrets.get('google')).toBeUndefined();
    await store.secrets.set('google', { refreshToken: 'r1' });
    expect(await store.secrets.get('google')).toEqual({ refreshToken: 'r1' });
    await store.secrets.delete('google');
    expect(await store.secrets.get('google')).toBeUndefined();
    store.close();
  });

  it('update reads and writes one record in one transaction; undefined deletes; values by prefix', async () => {
    const store = await openStore(new IDBFactory());
    await store.secrets.set('google:a', { n: 1 });
    await store.secrets.set('google:b', { n: 2 });
    await store.secrets.set('googleClientSecret', 'x');
    await store.secrets.set('cf:z', { n: 9 });
    expect(await store.secrets.update<{ n: number }>('google:a', (o) => o && { n: o.n + 10 })).toEqual({ n: 11 });
    // Two updates at once on one record: neither is lost.
    await Promise.all([
      store.secrets.update<{ n: number }>('google:b', (o) => o && { n: o.n + 1 }),
      store.secrets.update<{ n: number }>('google:b', (o) => o && { n: o.n + 1 }),
    ]);
    expect(await store.secrets.values('google:')).toEqual([{ n: 11 }, { n: 4 }]);
    await store.secrets.update('google:a', () => undefined);
    expect(await store.secrets.get('google:a')).toBeUndefined();
    store.close();
  });

  it('addMissing writes only absent keys, all in one transaction — a refused put keeps none (FR-SET-6)', async () => {
    const store = await openStore(new IDBFactory());
    await store.secrets.set('cf:a', { old: true });
    expect(
      await store.secrets.addMissing([
        ['cf:a', { old: false }],
        ['cf:b', { n: 1 }],
      ]),
    ).toEqual(['cf:b']);
    expect(await store.secrets.get('cf:a')).toEqual({ old: true });
    // A value IndexedDB cannot store (a function) after a good one: neither is kept.
    await expect(
      store.secrets.addMissing([
        ['cf:c', { n: 2 }],
        ['cf:d', { f: () => 1 }],
      ]),
    ).rejects.toThrow();
    expect(await store.secrets.get('cf:c')).toBeUndefined();
    expect(await store.secrets.values('cf:')).toEqual([{ old: true }, { n: 1 }]);
    store.close();
  });

  it('upgrading a v1 database keeps its jobs and adds the secrets store', async () => {
    const factory = new IDBFactory();
    await new Promise<void>((resolve, reject) => {
      const r = factory.open(DB_NAME, 1);
      r.onupgradeneeded = () => {
        const db = r.result;
        db.createObjectStore('jobs', { keyPath: 'id' }).createIndex('createdAt', 'createdAt');
        const items = db.createObjectStore('items', { keyPath: 'id' });
        items.createIndex('jobId', 'jobId');
        items.createIndex('nextAttemptAt', 'nextAttemptAt');
      };
      r.onsuccess = () => {
        const tx = r.result.transaction('jobs', 'readwrite');
        tx.objectStore('jobs').add({ id: 'old', kind: 'domains', control: 'active', createdAt: 1, total: 0 });
        tx.oncomplete = () => {
          r.result.close();
          resolve();
        };
        tx.onerror = () => reject(tx.error);
      };
      r.onerror = () => reject(r.error);
    });
    const store = await openStore(factory);
    expect((await store.getJob('old'))?.id).toBe('old');
    await store.secrets.set('k', 'v');
    expect(await store.secrets.get('k')).toBe('v');
    // The status index added by v2 serves the old items too.
    expect(await store.unblock('blocked_google', 5, 's1')).toBe(0);
    store.close();
  });
});
