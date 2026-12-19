import 'fake-indexeddb/auto';
import { type Item, NEVER } from '@shared/jobs/types';
import { RateLimitedError } from '@shared/rate';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BlockedError, Engine, TransientError } from '@/background/engine';
import { committed, HistoryFullError, type JobStore, MAX_JOBS, openStore, StorageFullError } from '@/background/store';

let store: JobStore;
let t = 1_000_000;
const now = () => t;
/** Job params binding a job to Google account s1 / s2 (FR-AUTH-7). */
const A = { google: { sub: 's1', email: 'a@x.com' } };
const B = { google: { sub: 's2', email: 'b@x.com' } };

beforeEach(async () => {
  t = 1_000_000;
  store = await openStore(new IDBFactory());
});
afterEach(() => store.close());

/** Item `i` of a job, in input order; fails the test if it is missing. */
async function nth(jobId: string, i: number): Promise<Item> {
  const item = (await store.getItems(jobId))[i];
  if (!item) throw new Error(`job ${jobId} has no item ${i}`);
  return item;
}

async function pair(jobId: string): Promise<[Item, Item]> {
  return [await nth(jobId, 0), await nth(jobId, 1)];
}

describe('JobStore', () => {
  it('FR-IDX-1 indexingRecent: requested since the given time, or still waiting; indexing jobs only', async () => {
    const urls = [
      'https://a.com/old',
      'https://a.com/new',
      'https://a.com/q',
      'https://a.com/unknown',
      'https://a.com/err',
    ];
    const job = await store.createJob('indexing', urls, { resource: 'https://a.com/' }, t);
    const other = await store.createJob('domains', ['a.com'], {}, t);
    const set: [string, Item['status'], number][] = [
      ['https://a.com/old', 'requested', 100],
      ['https://a.com/new', 'requested', 500],
      ['https://a.com/unknown', 'outcome_unknown', 1],
      ['https://a.com/err', 'error', 900],
    ];
    const items = await store.getItems(job.id);
    await store.indexingTx(async (s) => {
      for (const [url, status, updatedAt] of set) {
        const item = items.find((i) => i.input === url) as Item;
        s.items.put({ ...item, status, updatedAt });
      }
    });
    expect((await store.indexingRecent(500)).sort()).toEqual([
      'https://a.com/new',
      'https://a.com/q', // queued
      'https://a.com/unknown',
    ]);
    expect(await store.getItems(other.id)).toHaveLength(1); // a.com (queued, domains) is not a URL asked
  });

  it('a failed request rejects the transaction with its own error, not with null', async () => {
    const job = await store.createJob('domains', ['a.com'], {}, t);
    const item = await nth(job.id, 0);
    // `add` of an existing key fails the request; the transaction's own error is set only on abort.
    await expect(
      store.indexingTx(async (s) => {
        s.items.add(item);
      }),
    ).rejects.toMatchObject({ name: 'ConstraintError' });
  });

  it('a failed request in the browser order (error first, tx.error set only on abort) keeps its error', async () => {
    // IndexedDB 3: the request's `error` event bubbles to the transaction before "abort a transaction"
    // sets `tx.error`. fake-indexeddb sets it earlier, so the order is played by hand here.
    const fake = { error: null as DOMException | null } as unknown as IDBTransaction & Record<string, unknown>;
    const done = committed(fake);
    const quota = new DOMException('full', 'QuotaExceededError');
    (fake.onerror as (e: unknown) => void)({ target: { error: quota } });
    (fake.onabort as () => void)();
    await expect(done).rejects.toBeInstanceOf(StorageFullError);

    const plain = { error: null } as unknown as IDBTransaction & Record<string, unknown>;
    const aborted = committed(plain);
    (plain.onabort as () => void)();
    await expect(aborted).rejects.toThrow('Transaction aborted');
  });

  it('a step whose sign-out mark outlived its worker does not run again: the next claim parks it', async () => {
    const job = await store.createJob('domains', ['a.com'], A, t);
    const item = await nth(job.id, 0);
    expect(await store.claim(item.id, t, 120_000)).not.toBeNull();
    await store.blockGoogle('s1', t + 1_000); // live lease: only marked
    // The worker stopped: no commit. The lease runs out; the item is still runnable and due.
    t += 200_000;
    expect(await store.claim(item.id, t, 120_000)).toBeNull();
    const parked = await nth(job.id, 0);
    expect(parked).toMatchObject({ status: 'blocked_google', resume: { status: 'queued', nextAttemptAt: 1_000_000 } });
    expect(parked.authMark).toBeUndefined();
    await store.unblock('blocked_google', t, 's1');
    expect(await nth(job.id, 0)).toMatchObject({ status: 'queued', nextAttemptAt: t });
  });

  it('the engine that meets such an item runs nothing and tells the panel', async () => {
    const job = await store.createJob('domains', ['a.com'], A, t);
    const item = await nth(job.id, 0);
    await store.claim(item.id, t, 120_000);
    await store.blockGoogle('s1', t + 1_000);
    t += 200_000;
    const onStep = vi.fn();
    const handler = vi.fn(async () => ({ status: 'done' as const }));
    expect(await new Engine(store, { domains: handler }, { now, onStep }).tick()).toBe(0);
    expect(handler).not.toHaveBeenCalled();
    expect(onStep).toHaveBeenCalledTimes(1);
    expect((await nth(job.id, 0)).status).toBe('blocked_google');
  });

  it('a failed write before a pending read: the write’s error comes out, not the read’s AbortError', async () => {
    const job = await store.createJob('domains', ['a.com'], {}, t);
    const item = await nth(job.id, 0);
    await expect(
      store.indexingTx(async (s) => {
        s.items.add(item);
        await new Promise((resolve, reject) => {
          const r = s.jobs.get(job.id);
          r.onsuccess = resolve;
          r.onerror = () => reject(r.error);
        });
      }),
    ).rejects.toMatchObject({ name: 'ConstraintError' });
  });

  it('history: a job deleted by hand while a new one is created leaves room — no second job is evicted', async () => {
    const jobs: { id: string }[] = [];
    for (let i = 0; i < MAX_JOBS; i++) {
      const j = await store.createJob('domains', [`d${i}.com`], {}, t + i);
      await store.cancelJob(j.id, t + i); // finished: evictable
      jobs.push(j);
    }
    const real = store.listJobs.bind(store);
    store.listJobs = async () => {
      const list = await real();
      await store.deleteJob(jobs[MAX_JOBS - 1]?.id ?? ''); // the other panel deletes the newest
      return list;
    };
    await store.createJob('domains', ['new.com'], {}, t + 1_000);
    store.listJobs = real;
    expect(await store.listJobs()).toHaveLength(MAX_JOBS);
    expect(await store.getJob(jobs[0]?.id ?? '')).toBeDefined(); // the oldest stayed
  });

  it('creates a job with queued items due now', async () => {
    const job = await store.createJob('domains', ['a.com', 'b.com'], {}, t);
    const items = await store.getItems(job.id);
    expect(items.map((i) => [i.input, i.status, i.nextAttemptAt])).toEqual([
      ['a.com', 'queued', t],
      ['b.com', 'queued', t],
    ]);
    expect(await store.dueItems(t, 10)).toHaveLength(2);
  });

  it('claim is exclusive: of two concurrent claims only one wins (FR-JOB-5)', async () => {
    const job = await store.createJob('domains', ['a.com'], {}, t);
    const item = await nth(job.id, 0);
    const [a, b] = await Promise.all([store.claim(item.id, t, 120_000), store.claim(item.id, t, 120_000)]);
    expect([a, b].filter(Boolean)).toHaveLength(1);
    expect(await store.dueItems(t, 10)).toHaveLength(0);
  });

  it('an expired lease can be claimed again; the old lease can no longer commit', async () => {
    const job = await store.createJob('domains', ['a.com'], {}, t);
    const item = await nth(job.id, 0);
    const first = await store.claim(item.id, t, 120_000);
    expect(await store.claim(item.id, t + 60_000, 120_000)).toBeNull();
    const second = await store.claim(item.id, t + 120_000, 120_000);
    expect(second).toBeTruthy();
    expect(await store.commit(item.id, first!, { status: 'done' }, t + 130_000)).toBe(false);
    expect(await store.commit(item.id, second!, { status: 'done' }, t + 130_000)).toBe(true);
    expect((await store.getItem(item.id))?.status).toBe('done');
  });

  it('commit merges results, appends the log and parks final items', async () => {
    const job = await store.createJob('domains', ['a.com'], {}, t);
    const item = await nth(job.id, 0);
    const lease = (await store.claim(item.id, t, 1000))!;
    await store.commit(
      item.id,
      lease,
      { step: 'dns', result: { txt: 'v' }, log: { at: t, step: 'token', outcome: 'ok' } },
      t,
    );
    const lease2 = (await store.claim(item.id, t, 1000))!;
    await store.commit(item.id, lease2, { status: 'done', result: { recordId: 'r1' } }, t);
    const saved = (await store.getItem(item.id))!;
    expect(saved.result).toEqual({ txt: 'v', recordId: 'r1' });
    expect(saved.log).toHaveLength(1);
    expect(saved.nextAttemptAt).toBe(NEVER);
    expect(saved.leaseId).toBeNull();
  });

  it('paused jobs are not due; resumed ones are', async () => {
    const job = await store.createJob('domains', ['a.com'], {}, t);
    await store.setControl(job.id, 'paused', t);
    expect(await store.dueItems(t, 10)).toHaveLength(0);
    await store.setControl(job.id, 'active', t);
    expect(await store.dueItems(t, 10)).toHaveLength(1);
  });

  it('cancel: free items → cancelled now, a claimed item → cancelled when its step commits', async () => {
    const job = await store.createJob('domains', ['a.com', 'b.com'], {}, t);
    const [a, b] = await pair(job.id);
    const lease = (await store.claim(a.id, t, 120_000))!;
    await store.cancelJob(job.id, t);
    expect((await store.getItem(b.id))?.status).toBe('cancelled');
    expect((await store.getItem(a.id))?.status).toBe('queued');
    await store.commit(a.id, lease, { status: 'waiting_dns', nextAttemptAt: t + 60_000 }, t);
    expect((await store.getItem(a.id))?.status).toBe('cancelled');
  });

  it('deleteJob removes the job and its items', async () => {
    const job = await store.createJob('domains', ['a.com', 'b.com'], {}, t);
    await store.deleteJob(job.id);
    expect(await store.getJob(job.id)).toBeUndefined();
    expect(await store.getItems(job.id)).toHaveLength(0);
  });

  it('cancelJob refuses a job that finished meanwhile (job_finished); a cancelled one stays cancelled (Codex 01a27ab7)', async () => {
    const job = await store.createJob('domains', ['a.com'], {}, t);
    const item = await nth(job.id, 0);
    const lease = (await store.claim(item.id, t, 120_000)) as string;
    await store.commit(item.id, lease, { status: 'done' }, t);
    await expect(store.cancelJob(job.id, t + 1)).rejects.toThrow('job_finished');
    expect((await store.getJob(job.id))?.control).toBe('active');
    const open = await store.createJob('domains', ['b.com'], {}, t);
    await store.cancelJob(open.id, t + 1);
    await store.cancelJob(open.id, t + 2); // again: no refusal
    expect((await store.getJob(open.id))?.control).toBe('cancelled');
  });

  it('deleteFinished deletes a finished job only — not a running one, nor a cancelled one whose step runs (FR-JOB-1)', async () => {
    const finished = await store.createJob('domains', ['a.com'], {}, t++);
    await store.cancelJob(finished.id, t);
    const running = await store.createJob('domains', ['b.com'], {}, t++);
    const stepping = await store.createJob('domains', ['c.com'], {}, t++);
    const item = await nth(stepping.id, 0);
    const lease = (await store.claim(item.id, t, 120_000)) as string;
    await store.cancelJob(stepping.id, t);

    expect(await store.deleteFinished(finished.id, t)).toBe(true);
    expect(await store.getJob(finished.id)).toBeUndefined();
    expect(await store.getItems(finished.id)).toHaveLength(0);
    expect(await store.deleteFinished(running.id, t)).toBe(false);
    expect(await store.getItems(running.id)).toHaveLength(1);
    expect(await store.deleteFinished(stepping.id, t)).toBe(false);
    expect(await store.commit(item.id, lease, { status: 'done' }, t)).toBe(true);
    expect(await store.deleteFinished('gone', t)).toBe(false);
  });

  it('cancelItems: only the listed unfinished items, unchanged since seen and not in a step; the job goes on (FR-JOB-1)', async () => {
    const job = await store.createJob('domains', ['a.com', 'b.com', 'c.com', 'd.com', 'e.com'], {}, t);
    const [a, b, c, d, e] = await store.getItems(job.id);
    if (!a || !b || !c || !d || !e) throw new Error('items missing');
    // b is in a step; d failed (final, nothing to cancel); e is not listed.
    expect(await store.claim(b.id, t, 120_000)).not.toBeNull();
    const leaseD = (await store.claim(d.id, t, 120_000)) as string;
    await store.commit(d.id, leaseD, { status: 'failed' }, t);
    const seen = Object.fromEntries((await store.getItems(job.id)).map((i) => [i.id, i.updatedAt]));
    seen[c.id] = -1; // c changed since the panel showed it
    expect(await store.cancelItems(job.id, [a.id, b.id, c.id, d.id], t + 1, seen)).toBe(1);
    const status = async (id: string) => (await store.getItem(id))?.status;
    expect(await status(a.id)).toBe('cancelled');
    expect((await store.getItem(a.id))?.log.at(-1)?.outcome).toBe('cancelled');
    expect([await status(b.id), await status(c.id), await status(d.id), await status(e.id)]).toEqual([
      'queued',
      'queued',
      'failed',
      'queued',
    ]);
    expect((await store.getJob(job.id))?.control).toBe('active');
    await expect(store.cancelItems('gone', [a.id], t, {})).rejects.toThrow('job_gone');
  });

  it('cancelItems on indexing: a URL is skipped; the one the session holds stays queued', async () => {
    const job = await store.createJob(
      'indexing',
      ['https://a.com/1', 'https://a.com/2'],
      { resource: 'https://a.com/' },
      t,
    );
    const [one, two] = await store.getItems(job.id);
    if (!one || !two) throw new Error('items missing');
    await store.indexingTx(async (s) => {
      s.session.put({ jobId: job.id, itemId: two.id, offerId: 'o', heartbeatAt: t }, 'indexing-session');
    });
    const seen = { [one.id]: one.updatedAt, [two.id]: two.updatedAt };
    expect(await store.cancelItems(job.id, [one.id, two.id], t + 1, seen)).toBe(1);
    expect((await store.getItem(one.id))?.status).toBe('skipped');
    expect((await store.getItem(two.id))?.status).toBe('queued');
  });

  it('two changes of an item in one millisecond are two versions: a stale Retry selected is refused (Codex 01a27ab7)', async () => {
    const job = await store.createJob('domains', ['a.com'], {}, t);
    const fail = async () => {
      const id = (await nth(job.id, 0)).id;
      const lease = (await store.claim(id, t, 120_000)) as string;
      await store.commit(id, lease, { status: 'failed', step: 'dns' }, t);
    };
    await fail();
    const shown = await nth(job.id, 0); // the panel shows this failure
    expect(await store.retryFailed(job.id, t)).toBe(1); // retried elsewhere, same millisecond
    await fail(); // and failed again, same millisecond
    const now = await nth(job.id, 0);
    expect(now.status).toBe('failed');
    expect(now.updatedAt).not.toBe(shown.updatedAt);
    expect(await store.retryFailed(job.id, t, true, [shown.id], { [shown.id]: shown.updatedAt })).toBe(0);
  });

  it('retryFailed with itemIds: only those, and only if unchanged since seen (FR-JOB-1)', async () => {
    const job = await store.createJob('domains', ['a.com', 'b.com', 'c.com'], {}, t);
    for (const i of await store.getItems(job.id)) {
      const lease = (await store.claim(i.id, t, 120_000)) as string;
      await store.commit(i.id, lease, { status: 'failed', step: 'dns' }, t);
    }
    const [a, b, c] = await store.getItems(job.id);
    if (!a || !b || !c) throw new Error('items missing');
    const seen = { [a.id]: a.updatedAt, [b.id]: -1 };
    expect(await store.retryFailed(job.id, t + 1, true, [a.id, b.id], seen)).toBe(1);
    expect([(await store.getItem(a.id))?.status, (await store.getItem(b.id))?.status]).toEqual(['working', 'failed']);
    expect((await store.getItem(c.id))?.status).toBe('failed');
  });

  it('with 50 unfinished jobs a new one is refused, also under concurrent creation (FR-JOB-6)', async () => {
    for (let i = 0; i < MAX_JOBS - 1; i++) await store.createJob('domains', [`d${i}.com`], {}, t++);
    const results = await Promise.allSettled([
      store.createJob('domains', ['x.com'], {}, t++),
      store.createJob('domains', ['y.com'], {}, t++),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(results.find((r) => r.status === 'rejected')).toMatchObject({ reason: expect.any(HistoryFullError) });
    expect(await store.listJobs()).toHaveLength(MAX_JOBS);
  });

  it('the 51st job evicts the oldest finished one, never an unfinished one (FR-JOB-6)', async () => {
    const unfinished = await store.createJob('domains', ['keep.com'], {}, t++);
    const finished = await store.createJob('domains', [], {}, t++);
    for (let i = 2; i < MAX_JOBS; i++) await store.createJob('domains', [], {}, t++);
    expect(await store.listJobs()).toHaveLength(MAX_JOBS);
    await store.createJob('domains', [], {}, t++);
    const ids = (await store.listJobs()).map((j) => j.id);
    expect(ids).toHaveLength(MAX_JOBS);
    expect(ids).toContain(unfinished.id);
    expect(ids).not.toContain(finished.id);
  });
});

describe('Engine', () => {
  it('reports each committed step, not only the end of a tick', async () => {
    await store.createJob('domains', ['a.com', 'b.com', 'c.com'], {}, t);
    const onStep = vi.fn();
    const handler = vi.fn(async () => ({ status: 'done' as const }));
    expect(await new Engine(store, { domains: handler }, { now, onStep }).tick()).toBe(3);
    expect(onStep).toHaveBeenCalledTimes(3);
  });

  it('runs steps until the item is final; a fresh engine continues after a "restart"', async () => {
    const job = await store.createJob('domains', ['a.com'], {}, t);
    const handler = vi.fn(async (item: { step: string | null }) =>
      item.step === null
        ? { step: 'wait', status: 'waiting_dns' as const, nextAttemptAt: t + 60_000 }
        : { status: 'done' as const },
    );
    expect(await new Engine(store, { domains: handler }, { now }).tick()).toBe(1);
    expect((await nth(job.id, 0)).status).toBe('waiting_dns');

    // Worker stopped; a new engine on the same store picks the item up once it is due.
    t += 60_000;
    expect(await new Engine(store, { domains: handler }, { now }).tick()).toBe(1);
    expect((await nth(job.id, 0)).status).toBe('done');
    expect(handler).toHaveBeenCalledTimes(2);
  });

  it('two concurrent ticks of two engines run each step once', async () => {
    await store.createJob('domains', ['a.com', 'b.com', 'c.com'], {}, t);
    const handler = vi.fn(async () => ({ status: 'done' as const }));
    const e1 = new Engine(store, { domains: handler }, { now });
    const e2 = new Engine(store, { domains: handler }, { now });
    await Promise.all([e1.tick(), e2.tick()]);
    expect(handler).toHaveBeenCalledTimes(3);
  });

  it('a step abandoned mid-way (expired lease) is picked up again', async () => {
    const job = await store.createJob('domains', ['a.com'], {}, t);
    const item = await nth(job.id, 0);
    await store.claim(item.id, t, 120_000); // the old worker died holding the lease
    const handler = vi.fn(async () => ({ status: 'done' as const }));
    expect(await new Engine(store, { domains: handler }, { now }).tick()).toBe(0);
    t += 120_000;
    expect(await new Engine(store, { domains: handler }, { now }).tick()).toBe(1);
    expect((await store.getItem(item.id))?.status).toBe('done');
  });

  it('transient errors reschedule with backoff; the maxTransient-th in a row fails with failedStep', async () => {
    const job = await store.createJob('domains', ['a.com'], {}, t);
    const engine = new Engine(
      store,
      {
        domains: async () => {
          throw new TransientError('503');
        },
      },
      { now, random: () => 0.5, maxTransient: 3 },
    );
    await engine.tick();
    let item = await nth(job.id, 0);
    expect(item).toMatchObject({ status: 'queued', attempt: 1, nextAttemptAt: t + 30_000 });
    t = item.nextAttemptAt;
    await engine.tick();
    item = await nth(job.id, 0);
    expect(item).toMatchObject({ attempt: 2, nextAttemptAt: t + 60_000 });
    t = item.nextAttemptAt;
    await engine.tick();
    item = await nth(job.id, 0);
    expect(item).toMatchObject({ status: 'failed', failedStep: 'start', attempt: 3 });
    expect(item.log.at(-1)).toMatchObject({ outcome: 'transient', isError: true });
    expect(item.log[0]).toMatchObject({ outcome: 'retry', isError: true });
  });

  it('the limiter asking for a long wait moves nextAttemptAt without counting a failure', async () => {
    const job = await store.createJob('domains', ['a.com'], {}, t);
    await new Engine(
      store,
      {
        domains: async () => {
          throw new RateLimitedError(40_000);
        },
      },
      { now },
    ).tick();
    expect(await nth(job.id, 0)).toMatchObject({ status: 'queued', attempt: 0, nextAttemptAt: t + 40_000 });
  });

  it('items of kinds without a handler do not crowd out the others (FR-JOB-4)', async () => {
    await store.createJob(
      'indexing',
      Array.from({ length: 25 }, (_, i) => `https://x.com/${i}`),
      {},
      t,
    );
    const job = await store.createJob('domains', ['a.com'], {}, t);
    await new Engine(store, { domains: async () => ({ status: 'done' as const }) }, { now }).tick();
    expect((await nth(job.id, 0)).status).toBe('done');
  });

  it('nothing is claimed after pause or cancel, even from a stale due list', async () => {
    const paused = await store.createJob('domains', ['a.com'], {}, t);
    const cancelled = await store.createJob('domains', ['b.com'], {}, t);
    const stale = await store.dueItems(t, 10);
    expect(stale).toHaveLength(2);
    await store.setControl(paused.id, 'paused', t);
    await store.cancelJob(cancelled.id, t);
    for (const item of stale) expect(await store.claim(item.id, t, 120_000)).toBeNull();
  });

  it('a halt from outside during a tick (storage full elsewhere) stops it before the next step', async () => {
    await store.createJob('domains', ['a.com', 'b.com', 'c.com'], {}, t);
    let engine: Engine | undefined;
    const handler = vi.fn(async () => {
      engine?.halt();
      return { status: 'done' as const };
    });
    engine = new Engine(store, { domains: handler }, { now });
    expect(await engine.tick()).toBe(1);
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it('a quota error inside a step halts the engine instead of failing the item', async () => {
    const job = await store.createJob('domains', ['a.com'], {}, t);
    const onStorageFull = vi.fn();
    const engine = new Engine(
      store,
      {
        domains: async () => {
          throw new StorageFullError();
        },
      },
      { now, onStorageFull },
    );
    expect(await engine.tick()).toBe(0);
    expect(engine.isHalted).toBe(true);
    expect(onStorageFull).toHaveBeenCalledTimes(1);
    expect((await nth(job.id, 0)).status).toBe('queued');
  });

  it('a cancelled job whose step still runs is not evicted; the step result is kept', async () => {
    const running = await store.createJob('domains', ['a.com'], {}, t++);
    const item = await nth(running.id, 0);
    const lease = (await store.claim(item.id, t, 120_000))!;
    await store.cancelJob(running.id, t);
    for (let i = 1; i < MAX_JOBS; i++) await store.createJob('domains', [], {}, t++);
    // 51st: the cancelled job is the oldest finished one, but its step is still running.
    await store.createJob('domains', [], {}, t++);
    expect(await store.getJob(running.id)).toBeDefined();
    expect(await store.commit(item.id, lease, { status: 'done' }, t)).toBe(true);
    expect((await store.getItem(item.id))?.status).toBe('done');
  });

  it('starts halted when the storage-full flag survived a restart', async () => {
    await store.createJob('domains', ['a.com'], {}, t);
    const handler = vi.fn(async () => ({ status: 'done' as const }));
    const engine = new Engine(store, { domains: handler }, { now, halted: true });
    expect(await engine.tick()).toBe(0);
    expect(handler).not.toHaveBeenCalled();
    engine.resume();
    expect(await engine.tick()).toBe(1);
  });

  it('Retry-After longer than the backoff wins', async () => {
    const job = await store.createJob('domains', ['a.com'], {}, t);
    await new Engine(
      store,
      {
        domains: async () => {
          throw new TransientError('429', 300_000);
        },
      },
      { now, random: () => 0.5 },
    ).tick();
    expect((await nth(job.id, 0)).nextAttemptAt).toBe(t + 300_000);
  });

  it('BlockedError parks the item keeping its step; other errors fail it', async () => {
    const job = await store.createJob('domains', ['a.com', 'b.com'], {}, t);
    await new Engine(
      store,
      {
        domains: async (item) => {
          if (item.input === 'a.com') throw new BlockedError('blocked_cf');
          throw new Error('400 bad request');
        },
      },
      { now },
    ).tick();
    const [a, b] = await pair(job.id);
    expect(a).toMatchObject({ status: 'blocked_cf', nextAttemptAt: NEVER });
    expect(b).toMatchObject({ status: 'failed', failedStep: 'start' });
    expect(b.log.at(-1)).toMatchObject({ outcome: 'api_error', detail: '400 bad request' });
  });

  it('after login, blocked_google items continue from the same step; other blocks stay (FR-AUTH-4)', async () => {
    const job = await store.createJob('domains', ['a.com', 'b.com'], A, t);
    let loggedIn = false;
    const seen: string[] = [];
    const engine = new Engine(
      store,
      {
        domains: async (item) => {
          seen.push(`${item.input}@${item.step}`);
          if (item.input === 'b.com') throw new BlockedError('blocked_cf');
          if (!loggedIn) throw new BlockedError('blocked_google');
          return { status: 'done' };
        },
      },
      { now },
    );
    await engine.tick();
    expect(await store.unblock('blocked_google', t, 's1')).toBe(1);
    loggedIn = true;
    await engine.tick();
    const [a, b] = await pair(job.id);
    expect(a.status).toBe('done');
    expect(b.status).toBe('blocked_cf');
    expect(seen.sort()).toEqual(['a.com@null', 'a.com@null', 'b.com@null']);
  });

  it('sign-out of account A parks only A’s jobs; sign-in to B releases only B’s (ADR-0004)', async () => {
    const a = await store.createJob('sitemaps', ['x'], A, t);
    const b = await store.createJob('sitemaps', ['y'], B, t);
    const unbound = await store.createJob('sitemaps', ['z'], {}, t);
    const idx = await store.createJob('indexing', ['https://a.com/'], A, t);
    expect(await store.blockGoogle('s1', t)).toBe(1);
    expect((await nth(a.id, 0)).status).toBe('blocked_google');
    expect((await nth(b.id, 0)).status).toBe('queued');
    expect((await nth(idx.id, 0)).status).toBe('queued'); // indexing does not use the token
    await store.blockGoogle('s2', t);
    // A job from before ADR-0004 blocks on its step (no account); no sign-in releases it.
    await store.commit(
      (await nth(unbound.id, 0)).id,
      (await store.claim((await nth(unbound.id, 0)).id, t, 1000)) ?? '',
      { status: 'blocked_google' },
      t,
    );
    expect(await store.unblock('blocked_google', t + 1, 's2')).toBe(1);
    expect((await nth(a.id, 0)).status).toBe('blocked_google');
    expect((await nth(b.id, 0)).status).toBe('queued');
    expect((await nth(unbound.id, 0)).status).toBe('blocked_google');
    expect(await store.unblock('blocked_google', t + 2, 's1')).toBe(1);
    expect((await nth(unbound.id, 0)).status).toBe('blocked_google');
  });

  it('sign-out during a running step: its late waiting result is parked with its schedule', async () => {
    const job = await store.createJob('domains', ['a.com'], A, t);
    const item = await nth(job.id, 0);
    const lease = await store.claim(item.id, t, 120_000);
    if (!lease) throw new Error('not claimed');
    expect(await store.blockGoogle('s1', t)).toBe(0);
    await store.commit(item.id, lease, { status: 'waiting_dns', step: 'wait_dns', nextAttemptAt: t + 60_000 }, t);
    expect(await store.getItem(item.id)).toMatchObject({
      status: 'blocked_google',
      nextAttemptAt: NEVER,
      resume: { status: 'waiting_dns', nextAttemptAt: t + 60_000 },
    });
    await store.unblock('blocked_google', t + 1, 's1');
    expect(await store.getItem(item.id)).toMatchObject({ status: 'waiting_dns', nextAttemptAt: t + 60_000 });
  });

  it('sign-out, sign-in, then a late blocked result of the old login: the step runs again now', async () => {
    const job = await store.createJob('domains', ['a.com'], A, t);
    const item = await nth(job.id, 0);
    const lease = await store.claim(item.id, t, 120_000);
    if (!lease) throw new Error('not claimed');
    await store.blockGoogle('s1', t);
    await store.unblock('blocked_google', t + 1, 's1');
    await store.commit(item.id, lease, { status: 'blocked_google' }, t + 2);
    const after = await store.getItem(item.id);
    expect(after).toMatchObject({ status: 'working', nextAttemptAt: t + 2 });
    expect(after?.authMark).toBeUndefined();
  });

  it('a Cloudflare connection saved while a step runs with the old token: its late blocked_cf runs again now', async () => {
    const job = await store.createJob('domains', ['a.com'], A, t);
    const item = await nth(job.id, 0);
    const lease = await store.claim(item.id, t, 120_000);
    if (!lease) throw new Error('not claimed');
    expect(await store.unblock('blocked_cf', t + 1)).toBe(0); // nothing parked yet: the step is running
    await store.commit(item.id, lease, { status: 'blocked_cf' }, t + 2);
    const after = await store.getItem(item.id);
    expect(after).toMatchObject({ status: 'working', nextAttemptAt: t + 2 });
    expect(after?.authMark).toBeUndefined();
  });

  it.each([
    ['Cloudflare saved, then Google signed in', ['cf', 'google']],
    ['Google signed in, then Cloudflare saved', ['google', 'cf']],
  ] as const)('both fixed while one step runs (%s): its late blocked_cf runs again now', async (_n, order) => {
    const job = await store.createJob('domains', ['a.com'], A, t);
    const item = await nth(job.id, 0);
    const lease = await store.claim(item.id, t, 120_000);
    if (!lease) throw new Error('not claimed');
    for (const fix of order) {
      if (fix === 'cf') await store.unblock('blocked_cf', t + 1);
      else await store.unblock('blocked_google', t + 1, 's1');
    }
    await store.commit(item.id, lease, { status: 'blocked_cf' }, t + 2);
    expect(await store.getItem(item.id)).toMatchObject({ status: 'working', nextAttemptAt: t + 2 });
  });

  it('a step that outlives its lease: a Cloudflare save after the lease ended still releases its late blocked_cf', async () => {
    const job = await store.createJob('domains', ['a.com'], A, t);
    const item = await nth(job.id, 0);
    const lease = await store.claim(item.id, t, 120_000);
    if (!lease) throw new Error('not claimed');
    await store.unblock('blocked_cf', t + 200_000); // the lease ran out at t + 120 s; the step goes on
    expect(await store.commit(item.id, lease, { status: 'blocked_cf' }, t + 201_000)).toBe(true);
    expect(await store.getItem(item.id)).toMatchObject({ status: 'working' });
  });

  it('a step that outlives its lease: a Google sign-in after the lease ended still releases its late blocked_google', async () => {
    const job = await store.createJob('domains', ['a.com'], A, t);
    const item = await nth(job.id, 0);
    const lease = await store.claim(item.id, t, 120_000);
    if (!lease) throw new Error('not claimed');
    await store.unblock('blocked_google', t + 200_000, 's1'); // the lease ran out at t + 120 s; the step goes on
    expect(await store.commit(item.id, lease, { status: 'blocked_google' }, t + 201_000)).toBe(true);
    const after = await store.getItem(item.id);
    expect(after).toMatchObject({ status: 'working', nextAttemptAt: t + 201_000 });
    expect(after?.googleMark).toBeUndefined();
  });

  it('a Google mark of an old lease does not release the next run’s blocked_google', async () => {
    const job = await store.createJob('domains', ['a.com'], A, t);
    const item = await nth(job.id, 0);
    const first = await store.claim(item.id, t, 120_000);
    if (!first) throw new Error('not claimed');
    await store.unblock('blocked_google', t + 1, 's1'); // marks the first run
    // The first run hangs past its lease; a new run takes the item with the new login and is refused.
    const second = await store.claim(item.id, t + 200_000, 120_000);
    if (!second) throw new Error('not claimed');
    await store.commit(item.id, second, { status: 'blocked_google' }, t + 201_000);
    expect(await store.getItem(item.id)).toMatchObject({ status: 'blocked_google' });
  });

  it('a sign-in to another account marks nothing: A’s late blocked_google stays blocked (ADR-0004)', async () => {
    const job = await store.createJob('domains', ['a.com'], A, t);
    const item = await nth(job.id, 0);
    const lease = await store.claim(item.id, t, 120_000);
    if (!lease) throw new Error('not claimed');
    await store.unblock('blocked_google', t + 200_000, 's2');
    expect((await store.getItem(item.id))?.googleMark).toBeUndefined();
    await store.commit(item.id, lease, { status: 'blocked_google' }, t + 201_000);
    expect(await store.getItem(item.id)).toMatchObject({ status: 'blocked_google' });
  });

  it('an item still carrying the old authMark "release" releases nothing and loses it on commit', async () => {
    const factory = new IDBFactory();
    const own = await openStore(factory);
    try {
      const job = await own.createJob('domains', ['a.com'], A, t);
      const [item] = await own.getItems(job.id);
      if (!item) throw new Error('no item');
      const db = await new Promise<IDBDatabase>((ok, no) => {
        const r = factory.open('webmaster-tools');
        r.onsuccess = () => ok(r.result);
        r.onerror = () => no(r.error);
      });
      const tx = db.transaction('items', 'readwrite');
      tx.objectStore('items').put({ ...item, authMark: 'release' });
      await committed(tx);
      db.close();
      const lease = await own.claim(item.id, t, 120_000);
      if (!lease) throw new Error('not claimed');
      await own.commit(item.id, lease, { status: 'blocked_google' }, t + 1);
      const after = await own.getItem(item.id);
      expect(after).toMatchObject({ status: 'blocked_google' });
      expect(after?.authMark).toBeUndefined();
    } finally {
      own.close();
    }
  });

  it('signed in, then signed out while one step runs: the sign-out wins, its late result parks', async () => {
    const job = await store.createJob('domains', ['a.com'], A, t);
    const item = await nth(job.id, 0);
    const lease = await store.claim(item.id, t, 120_000);
    if (!lease) throw new Error('not claimed');
    await store.unblock('blocked_google', t + 1, 's1');
    await store.blockGoogle('s1', t + 2);
    expect((await store.getItem(item.id))?.googleMark).toBeUndefined();
    await store.commit(item.id, lease, { status: 'blocked_google' }, t + 3);
    expect(await store.getItem(item.id)).toMatchObject({ status: 'blocked_google' });
  });

  it('a Cloudflare mark of an old lease does not release the next run’s blocked_cf', async () => {
    const job = await store.createJob('domains', ['a.com'], A, t);
    const item = await nth(job.id, 0);
    const first = await store.claim(item.id, t, 120_000);
    if (!first) throw new Error('not claimed');
    await store.unblock('blocked_cf', t + 1); // marks the first run
    // The first run hangs past its lease; a new run takes the item with the new token and is refused.
    const second = await store.claim(item.id, t + 200_000, 120_000);
    if (!second) throw new Error('not claimed');
    await store.commit(item.id, second, { status: 'blocked_cf' }, t + 201_000);
    expect(await store.getItem(item.id)).toMatchObject({ status: 'blocked_cf' });
  });

  it('signed out of Google and Cloudflare saved while a step runs: its late blocked_cf parks in blocked_google', async () => {
    const job = await store.createJob('domains', ['a.com'], A, t);
    const item = await nth(job.id, 0);
    const lease = await store.claim(item.id, t, 120_000);
    if (!lease) throw new Error('not claimed');
    await store.blockGoogle('s1', t);
    await store.unblock('blocked_cf', t + 1);
    await store.commit(item.id, lease, { status: 'blocked_cf' }, t + 2);
    expect(await store.getItem(item.id)).toMatchObject({ status: 'blocked_google', resume: { status: 'working' } });
    await store.unblock('blocked_google', t + 3, 's1');
    expect(await store.getItem(item.id)).toMatchObject({ status: 'working' });
  });

  it.each([
    ['blocked_cf, Cloudflare saved before the sign-out', { status: 'blocked_cf' }, 'cf-first'],
    ['blocked_cf, Cloudflare saved after the sign-out', { status: 'blocked_cf' }, 'cf-after'],
    ['a step that went on, no time of its own', { status: 'working', step: 'verify' }, 'cf-first'],
  ] as const)(
    'signed out after the lease ran out, the step still running: its late result (%s) stays parked, then runs',
    async (_n, update, order) => {
      const job = await store.createJob('domains', ['a.com'], A, t);
      const item = await nth(job.id, 0);
      const lease = await store.claim(item.id, t, 120_000);
      if (!lease) throw new Error('not claimed');
      if (order === 'cf-first') await store.unblock('blocked_cf', t + 1);
      await store.blockGoogle('s1', t + 200_000); // the lease is over: parked at once
      if (order === 'cf-after') await store.unblock('blocked_cf', t + 200_500);
      expect(await store.commit(item.id, lease, update, t + 201_000)).toBe(true);
      expect(await store.getItem(item.id)).toMatchObject({ status: 'blocked_google', resume: { status: 'working' } });
      await store.unblock('blocked_google', t + 202_000, 's1');
      const back = await store.getItem(item.id);
      expect(back).toMatchObject({ status: 'working' });
      expect(back?.nextAttemptAt).toBeLessThanOrEqual(t + 202_000); // due now, not NEVER
      expect((await store.dueItems(t + 202_000, 10)).map((i) => i.id)).toContain(item.id);
    },
  );

  it.each([
    ['live lease (a mark)', 60_000],
    ['lease ran out (parked at once)', 200_000],
  ])(
    'signed out while a step runs, it ends blocked_cf, then Cloudflare is saved (%s): it waits for Google',
    async (_n, signOutAt) => {
      const job = await store.createJob('domains', ['a.com'], A, t);
      const item = await nth(job.id, 0);
      const lease = await store.claim(item.id, t, 120_000);
      if (!lease) throw new Error('not claimed');
      await store.blockGoogle('s1', t + signOutAt);
      await store.commit(item.id, lease, { status: 'blocked_cf' }, t + 201_000);
      await store.unblock('blocked_cf', t + 202_000);
      expect(await store.getItem(item.id)).toMatchObject({ status: 'blocked_google' });
      await store.unblock('blocked_google', t + 203_000, 's1');
      expect(await store.getItem(item.id)).toMatchObject({ status: 'working', attempt: 0 });
    },
  );

  it('a parked item’s late retry time (transient, rate limit) is kept for after the sign-in', async () => {
    const job = await store.createJob('domains', ['a.com'], A, t);
    const item = await nth(job.id, 0);
    const lease = await store.claim(item.id, t, 120_000);
    if (!lease) throw new Error('not claimed');
    await store.blockGoogle('s1', t + 200_000);
    const later = t + 900_000;
    await store.commit(item.id, lease, { attempt: 1, nextAttemptAt: later }, t + 201_000);
    expect(await store.getItem(item.id)).toMatchObject({ status: 'blocked_google', resume: { nextAttemptAt: later } });
    await store.unblock('blocked_google', t + 202_000, 's1');
    expect(await store.getItem(item.id)).toMatchObject({ status: 'queued', nextAttemptAt: later, attempt: 1 });
  });

  it('signed in again before the late step commits: its blocked_cf after a Cloudflare save still runs again', async () => {
    const job = await store.createJob('domains', ['a.com'], A, t);
    const item = await nth(job.id, 0);
    const lease = await store.claim(item.id, t, 120_000);
    if (!lease) throw new Error('not claimed');
    await store.blockGoogle('s1', t + 200_000);
    await store.unblock('blocked_cf', t + 200_500);
    await store.unblock('blocked_google', t + 200_600, 's1');
    expect(await store.commit(item.id, lease, { status: 'blocked_cf' }, t + 201_000)).toBe(true);
    expect(await store.getItem(item.id)).toMatchObject({ status: 'working' });
  });

  it('a Cloudflare save does not undo a Google sign-out mark of a running step', async () => {
    const job = await store.createJob('domains', ['a.com'], A, t);
    const item = await nth(job.id, 0);
    const lease = await store.claim(item.id, t, 120_000);
    if (!lease) throw new Error('not claimed');
    await store.blockGoogle('s1', t);
    await store.unblock('blocked_cf', t + 1);
    await store.commit(item.id, lease, { status: 'working', step: 'verify' }, t + 2);
    expect(await store.getItem(item.id)).toMatchObject({ status: 'blocked_google' });
  });

  it('sign-out keeps the transient count of a waiting step', async () => {
    const job = await store.createJob('domains', ['a.com'], A, t);
    const item = await nth(job.id, 0);
    const lease = await store.claim(item.id, t, 120_000);
    if (!lease) throw new Error('not claimed');
    await store.commit(item.id, lease, { attempt: 9, nextAttemptAt: t + 600_000 }, t);
    await store.blockGoogle('s1', t + 1);
    await store.unblock('blocked_google', t + 2, 's1');
    expect(await store.getItem(item.id)).toMatchObject({ status: 'queued', attempt: 9, nextAttemptAt: t + 600_000 });
  });

  it('storage full: halts before running anything and reports once (FR-JOB-6)', async () => {
    await store.createJob('domains', ['a.com', 'b.com'], {}, t);
    await store.createJob('sitemaps', ['x'], {}, t);
    vi.spyOn(store, 'claim').mockRejectedValue(new StorageFullError());
    const handler = vi.fn(async () => ({ status: 'done' as const }));
    const onStorageFull = vi.fn();
    const engine = new Engine(store, { domains: handler, sitemaps: handler }, { now, onStorageFull });
    expect(await engine.tick()).toBe(0);
    expect(engine.isHalted).toBe(true);
    expect(onStorageFull).toHaveBeenCalledTimes(1);
    expect(handler).not.toHaveBeenCalled();
    expect(await engine.tick()).toBe(0);

    vi.mocked(store.claim).mockRestore();
    engine.resume();
    expect(await engine.tick()).toBe(3);
  });
});
