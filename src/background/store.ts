/**
 * Job store on IndexedDB — docs/spec.md §7, FR-JOB-5 (claim), FR-JOB-6 (history, quota).
 * Modeled on cloudflare-tools `ledger.ts`. The DB version is the schema version: a schema change bumps
 * DB_VERSION and adds a step to `upgrade()`.
 */

import { appendLog, isFinished, jobState } from '@shared/jobs/state';
import {
  BLOCKED,
  type Item,
  type ItemStatus,
  type Job,
  type JobControl,
  type JobKind,
  jobDnsWait,
  jobGoogle,
  type LogEntry,
  NEEDS_GOOGLE,
  NEVER,
  RUNNABLE,
  type UnknownAction,
} from '@shared/jobs/types';
import {
  readGuard,
  VALIDATION_GUARD_KEY,
  type ValidationGuard,
  validationAt,
  validationAtEnd,
} from '@shared/jobs/validation';
import { JOB_CANCELLED, JOB_CHANGED, JOB_FINISHED, JOB_GONE, JOB_REQUESTING } from '@shared/messaging';

/** FR-IDX-1: an indexing URL in one of these has not had its turn yet ("already requested"). */
const WAITING_TURN: ReadonlySet<ItemStatus> = new Set(['queued', 'requesting', 'outcome_unknown']);

export const DB_NAME = 'webmaster-tools';

/** ADR-0008: the indexing session record in the `secrets` store. */
export const SESSION_KEY = 'indexing-session';

/** Deletes a job record, and the indexing session that belongs to it (it would hold the profile busy). */
function deleteIn(tx: IDBTransaction, jobId: string, session: { jobId?: unknown } | undefined): void {
  tx.objectStore(JOBS).delete(jobId);
  if (session?.jobId === jobId) tx.objectStore(SECRETS).delete(SESSION_KEY);
}

/** ADR-0008: the stores one indexing-session transaction spans. */
export interface IndexingStores {
  session: IDBObjectStore;
  jobs: IDBObjectStore;
  items: IDBObjectStore;
}
export const DB_VERSION = 2;
export const MAX_JOBS = 50;

/**
 * The `updatedAt` of a changed job or item: strictly after the last one, even within the same
 * millisecond — a panel's `seenAt` (ADR-0009 p. 8) and `seen` (FR-JOB-1, FR-IDX-7) must tell every
 * change apart (two changes in one millisecond were one version: Codex 01a27ab7).
 */
export const controlAt = (job: { updatedAt: number }, now: number): number => Math.max(now, job.updatedAt + 1);

const JOBS = 'jobs';
const ITEMS = 'items';
/** Secrets (ADR-0003): only the background opens this database; content scripts never see it. */
const SECRETS = 'secrets';

/** Writing failed because the browser storage quota is exhausted — FR-JOB-6. */
export class StorageFullError extends Error {
  constructor(cause?: unknown) {
    super('Storage quota exceeded', { cause });
    this.name = 'StorageFullError';
  }
}

/** MAX_JOBS jobs exist and none is finished — the user must delete or finish one first (FR-JOB-6). */
export class HistoryFullError extends Error {
  constructor() {
    super(`All ${MAX_JOBS} jobs are unfinished; delete one to create a new job`);
    this.name = 'HistoryFullError';
  }
}

export type ItemUpdate = Partial<
  Pick<Item, 'status' | 'step' | 'failedStep' | 'attempt' | 'nextAttemptAt' | 'deadlineAt'>
> & {
  /** Merged into `item.result`. */
  result?: Record<string, unknown>;
  log?: LogEntry;
};

function upgrade(db: IDBDatabase, tx: IDBTransaction, oldVersion: number): void {
  if (oldVersion < 1) {
    db.createObjectStore(JOBS, { keyPath: 'id' }).createIndex('createdAt', 'createdAt');
    const items = db.createObjectStore(ITEMS, { keyPath: 'id' });
    items.createIndex('jobId', 'jobId');
    items.createIndex('nextAttemptAt', 'nextAttemptAt');
  }
  if (oldVersion < 2) {
    db.createObjectStore(SECRETS);
    // Block/unblock read only the items in one status, not every finished item (FR-AUTH-4/5).
    tx.objectStore(ITEMS).createIndex('status', 'status');
  }
}

/**
 * FR-DOM-8: a status change made outside a step (cancel, retry, sign-out, sign-in, a new Cloudflare
 * connection) is in the item's history too, with its time.
 */
function marked(item: Item, now: number, outcome: string): Item['log'] {
  return appendLog(item.log, { at: now, step: item.step ?? 'start', outcome });
}

/** Background-engine items that cancel stops (indexing items are handled by its own session). */
function isUnfinished(item: Pick<Item, 'status'>): boolean {
  return RUNNABLE.has(item.status) || BLOCKED.has(item.status);
}

function isQuota(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'QuotaExceededError';
}

export function request<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

/** ADR-0010 p. 5: the validation guard, read inside the caller's transaction over the `secrets` store. */
export async function readGuardIn(s: Pick<IndexingStores, 'session'>): Promise<ValidationGuard> {
  return readGuard(await request(s.session.get(VALIDATION_GUARD_KEY)));
}

/** ADR-0010 p. 2: a validation click may be made — its job is neither deleted nor evicted. */
const validationRequesting = (job: Job | undefined) => job?.validation?.state === 'requesting';

/** Ids of the jobs bound to a Google account, read inside the caller's transaction (ADR-0004). */
async function jobsOf(tx: IDBTransaction, account: string | undefined): Promise<Set<string>> {
  const jobs: Job[] = await request(tx.objectStore(JOBS).getAll());
  return new Set(jobs.filter((j) => account !== undefined && jobGoogle(j)?.sub === account).map((j) => j.id));
}

/** Resolves when the transaction commits; quota failures become StorageFullError. */
/** A transaction's outcome as a promise; exported for its test (the event order of a failed request). */
export function committed(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    // A failed request fires `error` before the transaction aborts and before `tx.error` is set
    // (IndexedDB 3, "fire an error event", "abort a transaction"): keep its error for the abort.
    let first: DOMException | null = null;
    tx.onerror = (e) => {
      first ??= (e.target as IDBRequest | null)?.error ?? null;
    };
    tx.onabort = () => {
      const error = tx.error ?? first;
      reject(isQuota(error) ? new StorageFullError(error) : (error ?? new Error('Transaction aborted')));
    };
  });
}

export function openStore(factory: IDBFactory = indexedDB): Promise<JobStore> {
  return new Promise((resolve, reject) => {
    const r = factory.open(DB_NAME, DB_VERSION);
    r.onupgradeneeded = (e) => upgrade(r.result, r.transaction as IDBTransaction, e.oldVersion);
    r.onsuccess = () => resolve(new JobStore(r.result));
    r.onerror = () => reject(r.error);
  });
}

/** Key-value secrets (refresh token, client secret). Values never leave the background. */
export class SecretStore {
  constructor(private readonly db: IDBDatabase) {}

  get<T>(key: string): Promise<T | undefined> {
    return request(this.db.transaction(SECRETS).objectStore(SECRETS).get(key));
  }

  async set(key: string, value: unknown): Promise<void> {
    const tx = this.db.transaction(SECRETS, 'readwrite');
    tx.objectStore(SECRETS).put(value, key);
    await committed(tx);
  }

  async delete(key: string): Promise<void> {
    const tx = this.db.transaction(SECRETS, 'readwrite');
    tx.objectStore(SECRETS).delete(key);
    await committed(tx);
  }

  /**
   * Read-modify-write of one record in one transaction: a label change and a token drop by the engine
   * cannot overwrite each other. `fn` returning undefined deletes the record.
   */
  async update<T>(key: string, fn: (old: T | undefined) => T | undefined): Promise<T | undefined> {
    const tx = this.db.transaction(SECRETS, 'readwrite');
    const done = committed(tx);
    const store = tx.objectStore(SECRETS);
    const next = fn(await request<T | undefined>(store.get(key)));
    if (next === undefined) store.delete(key);
    else store.put(next, key);
    await done;
    return next;
  }

  /**
   * FR-SET-6: the records whose keys are not here yet, written in one transaction — all or none.
   * Returns the keys written.
   */
  async addMissing(entries: [key: string, value: unknown][]): Promise<string[]> {
    const tx = this.db.transaction(SECRETS, 'readwrite');
    const done = committed(tx);
    const store = tx.objectStore(SECRETS);
    try {
      const found = await Promise.all(entries.map(([key]) => request(store.getKey(key))));
      const added = entries.filter((_, i) => found[i] === undefined);
      for (const [key, value] of added) store.put(value, key);
      await done;
      return added.map(([key]) => key);
    } catch (e) {
      // A put refused midway must not leave the ones before it: nothing is kept.
      done.catch(() => {});
      try {
        tx.abort();
      } catch {
        // already finished (it failed by itself)
      }
      throw e;
    }
  }

  /** Values whose key starts with `prefix` (`cf:`, `google:` — one record per connection, ADR-0004). */
  values<T>(prefix: string): Promise<T[]> {
    const range = IDBKeyRange.bound(prefix, `${prefix}￿`);
    return request(this.db.transaction(SECRETS).objectStore(SECRETS).getAll(range)) as Promise<T[]>;
  }
}

export class JobStore {
  readonly secrets: SecretStore;

  constructor(private readonly db: IDBDatabase) {
    this.secrets = new SecretStore(db);
  }

  close(): void {
    this.db.close();
  }

  /** Creates a job with one queued item per input; evicts the oldest finished job past MAX_JOBS. */
  async createJob(
    kind: JobKind,
    inputs: readonly string[],
    params: Record<string, unknown>,
    now: number,
  ): Promise<Job> {
    // Serialized: two concurrent creations must not both pass the history check (FR-JOB-6).
    const run = this.creating.then(() => this.insertJob(kind, inputs, params, now));
    this.creating = run.catch(() => {});
    return run;
  }

  private creating: Promise<unknown> = Promise.resolve();

  private async insertJob(
    kind: JobKind,
    inputs: readonly string[],
    params: Record<string, unknown>,
    now: number,
  ): Promise<Job> {
    await this.evict(now);
    const job: Job = {
      id: crypto.randomUUID(),
      kind,
      control: 'active',
      createdAt: now,
      updatedAt: now,
      total: inputs.length,
      params,
    };
    const tx = this.db.transaction([JOBS, ITEMS], 'readwrite');
    const done = committed(tx);
    tx.objectStore(JOBS).add(job);
    const items = tx.objectStore(ITEMS);
    for (const [seq, input] of inputs.entries()) {
      const item: Item = {
        id: crypto.randomUUID(),
        jobId: job.id,
        seq,
        kind,
        input,
        status: 'queued',
        step: null,
        failedStep: null,
        attempt: 0,
        nextAttemptAt: now,
        deadlineAt: null,
        leaseId: null,
        leaseUntil: 0,
        result: {},
        log: [],
        updatedAt: now,
      };
      items.add(item);
    }
    await done;
    return job;
  }

  async getJob(id: string): Promise<Job | undefined> {
    return request(this.db.transaction(JOBS).objectStore(JOBS).get(id));
  }

  /** Newest first. */
  async listJobs(): Promise<Job[]> {
    const jobs: Job[] = await request(this.db.transaction(JOBS).objectStore(JOBS).index('createdAt').getAll());
    return jobs.reverse();
  }

  /** In input order. */
  async getItems(jobId: string): Promise<Item[]> {
    const items: Item[] = await request(this.db.transaction(ITEMS).objectStore(ITEMS).index('jobId').getAll(jobId));
    return items.sort((a, b) => a.seq - b.seq);
  }

  /**
   * FR-IDX-1 "already requested": URLs of indexing jobs requested at `since` or later, or still waiting
   * their turn (`queued`, `requesting`, `outcome_unknown`).
   */
  async indexingRecent(since: number): Promise<string[]> {
    const urls = new Set<string>();
    for (const job of await this.listJobs()) {
      if (job.kind !== 'indexing') continue;
      for (const item of await this.getItems(job.id)) {
        if (item.status === 'requested' ? item.updatedAt >= since : WAITING_TURN.has(item.status)) urls.add(item.input);
      }
    }
    return [...urls];
  }

  /** FR-IDX-10: the job and URL of the indexing session (ADR-0008), for the panel's "current URL". */
  async sessionItem(): Promise<{ jobId: string; itemId: string | null } | undefined> {
    return request(this.db.transaction(SECRETS).objectStore(SECRETS).get(SESSION_KEY));
  }

  async getItem(id: string): Promise<Item | undefined> {
    return request(this.db.transaction(ITEMS).objectStore(ITEMS).get(id));
  }

  /**
   * Deletes a job and all its items in one transaction. Refused while a URL of it is `requesting`: the
   * click may already be made, and its outcome (or `outcome_unknown`) must have a record to land on —
   * a deleted one would let the same URL be requested again unseen (ADR-0008).
   */
  async deleteJob(id: string): Promise<void> {
    const tx = this.db.transaction([JOBS, ITEMS, SECRETS], 'readwrite');
    const done = committed(tx);
    const items: Item[] = await request(tx.objectStore(ITEMS).index('jobId').getAll(id));
    const job: Job | undefined = await request(tx.objectStore(JOBS).get(id));
    if (items.some((i) => i.status === 'requesting') || validationRequesting(job)) {
      tx.abort();
      await done.catch(() => {});
      throw new Error(JOB_REQUESTING);
    }
    deleteIn(tx, id, await request(tx.objectStore(SECRETS).get(SESSION_KEY)));
    await this.dropItems(tx, id);
    await done;
  }

  private async dropItems(tx: IDBTransaction, jobId: string): Promise<void> {
    const keys = await request(tx.objectStore(ITEMS).index('jobId').getAllKeys(jobId));
    for (const key of keys) tx.objectStore(ITEMS).delete(key);
  }

  /**
   * `seenAt`: the job's `updatedAt` as the panel saw it before a wait (ADR-0009 p. 8) — a job changed
   * since (a pause made meanwhile) is refused with `job_changed`, never overwritten by a late Continue.
   */
  async setControl(jobId: string, control: JobControl, now: number, seenAt?: number): Promise<void> {
    const tx = this.db.transaction(JOBS, 'readwrite');
    const done = committed(tx);
    const store = tx.objectStore(JOBS);
    const job: Job | undefined = await request(store.get(jobId));
    const refused =
      job?.control === 'cancelled' && control !== 'cancelled'
        ? // Final (FR-JOB-1): a stale panel's Continue must not let a cancelled job ask Google again.
          JOB_CANCELLED
        : seenAt === undefined
          ? null
          : !job
            ? JOB_GONE // deleted while the panel checked the tab: no run follows
            : job.updatedAt !== seenAt
              ? JOB_CHANGED
              : null;
    if (refused) {
      tx.abort();
      await done.catch(() => {});
      throw new Error(refused);
    }
    if (job) store.put({ ...job, control, updatedAt: controlAt(job, now) });
    await done;
  }

  /**
   * Items the engine may run now: runnable status, due, not claimed, job active, and — when `kinds`
   * is given — only kinds the engine can run, so unsupported items cannot crowd them out.
   */
  async dueItems(now: number, limit: number, kinds?: ReadonlySet<JobKind>): Promise<Item[]> {
    const tx = this.db.transaction([JOBS, ITEMS]);
    const jobs: Job[] = await request(tx.objectStore(JOBS).getAll());
    const active = new Set(jobs.filter((j) => j.control === 'active').map((j) => j.id));
    const due: Item[] = await request(tx.objectStore(ITEMS).index('nextAttemptAt').getAll(IDBKeyRange.upperBound(now)));
    return due
      .filter(
        (i) => RUNNABLE.has(i.status) && i.leaseUntil <= now && active.has(i.jobId) && (!kinds || kinds.has(i.kind)),
      )
      .slice(0, limit);
  }

  /**
   * Claims an item for one step — FR-JOB-5. Atomic: the item, its lease and its job's control are
   * checked and written in one readwrite transaction, so of two concurrent claims only one gets a
   * lease, and nothing is claimed after the job was paused or cancelled.
   */
  async claim(itemId: string, now: number, leaseMs: number): Promise<string | null> {
    const tx = this.db.transaction([JOBS, ITEMS], 'readwrite');
    const done = committed(tx);
    const store = tx.objectStore(ITEMS);
    const item: Item | undefined = await request(store.get(itemId));
    let leaseId: string | null = null;
    if (item?.authMark === 'block' && RUNNABLE.has(item.status) && item.leaseUntil <= now) {
      // The account was signed out while a step ran, and that step never committed (the worker stopped):
      // the item waits for Google now instead of running another step (FR-AUTH-5).
      const { authMark: _mark, ...rest } = item;
      store.put({
        ...rest,
        status: 'blocked_google',
        nextAttemptAt: NEVER,
        resume: { status: item.status, nextAttemptAt: item.nextAttemptAt },
        leaseId: null,
        leaseUntil: 0,
        log: marked(item, now, 'signed_out'),
        updatedAt: controlAt(item, now),
      });
    } else if (item && RUNNABLE.has(item.status) && item.leaseUntil <= now) {
      const job: Job | undefined = await request(tx.objectStore(JOBS).get(item.jobId));
      if (job?.control === 'active') {
        leaseId = crypto.randomUUID();
        store.put({ ...item, leaseId, leaseUntil: now + leaseMs });
      }
    }
    await done;
    return leaseId;
  }

  /**
   * Writes a step result and releases the lease, only if the lease is still ours. If the job was
   * cancelled while the step ran, an unfinished result becomes `cancelled` (FR-DOM-3: cancel after
   * the current step).
   */
  async commit(itemId: string, leaseId: string, update: ItemUpdate, now: number): Promise<boolean> {
    const tx = this.db.transaction([JOBS, ITEMS], 'readwrite');
    const done = committed(tx);
    const store = tx.objectStore(ITEMS);
    const item: Item | undefined = await request(store.get(itemId));
    const ours = item?.leaseId === leaseId;
    if (item && ours) {
      const job: Job | undefined = await request(tx.objectStore(JOBS).get(item.jobId));
      const { result, log, ...fields } = update;
      const next: Item = {
        ...item,
        ...fields,
        result: result ? { ...item.result, ...result } : item.result,
        log: log ? appendLog(item.log, log) : item.log,
        leaseId: null,
        leaseUntil: 0,
        updatedAt: controlAt(item, now),
      };
      // The Google login changed while this step ran (blockGoogle / unblock left a mark).
      // A Cloudflare connection was saved while this very lease ran (unblock left its id): kept apart
      // from the Google mark, so neither fix hides the other.
      const mark = item.authMark;
      const cfSaved = item.cfMark === leaseId;
      const googleSaved = item.googleMark === leaseId;
      delete next.authMark;
      delete next.cfMark;
      delete next.googleMark;
      // Blocked by the old login (or Cloudflare token), but the user has fixed it since: run the step again now.
      const release = () => {
        next.status = 'working';
        next.attempt = 0;
        next.nextAttemptAt = now;
        next.log = marked(next, now, 'unblocked');
      };
      // Cloudflare first, then the Google mark on what results: a sign-out meanwhile still parks it.
      if (cfSaved && next.status === 'blocked_cf') release();
      // Signed out while this step ran: a mark (live lease), or parked at once (its lease had run out) —
      // the late result is kept, the item stays parked.
      const parked = item.status === 'blocked_google';
      const signedOut = mark === 'block' || parked;
      // A token refused while the login is gone: it waits for the login first, then the step runs again
      // (refused once more, it is blocked_cf again) — no Cloudflare save may restart it without Google.
      if (signedOut && next.status === 'blocked_cf') {
        next.status = 'working';
        next.attempt = 0;
        next.nextAttemptAt = now;
      }
      if (signedOut && RUNNABLE.has(next.status)) {
        // A parked item's own time is NEVER: still NEVER here (the result set none, nothing released it), it keeps
        // the schedule it was parked with.
        const at = next.nextAttemptAt === NEVER ? (item.resume?.nextAttemptAt ?? now) : next.nextAttemptAt;
        next.resume = { status: next.status, nextAttemptAt: at };
        next.status = 'blocked_google';
        if (mark === 'block') next.log = marked(next, now, 'signed_out');
      } else if (
        parked &&
        next.status === 'blocked_google' &&
        fields.nextAttemptAt !== undefined &&
        fields.nextAttemptAt !== NEVER && // a late block result carries NEVER: no retry time to keep
        next.resume
      ) {
        // A late retry time (transient error, rate limit) of a parked item: kept for when it runs again.
        next.resume = { ...next.resume, nextAttemptAt: fields.nextAttemptAt };
      } else if (googleSaved && next.status === 'blocked_google') release();
      if (job?.control === 'cancelled' && isUnfinished(next)) {
        next.status = 'cancelled';
        next.log = marked(next, now, 'cancelled');
      }
      if (!RUNNABLE.has(next.status)) next.nextAttemptAt = NEVER;
      store.put(next);
    }
    await done;
    return ours;
  }

  /**
   * Cancels a job in one transaction: the flag plus every unfinished item → cancelled (FR-DOM-7). A
   * claimed item keeps its lease, finishes its step and is cancelled on commit. A job that finished
   * meanwhile (done, done with errors — the user's dialog was open) is refused with `job_finished`: it
   * is never shown as cancelled (Codex 01a27ab7). Cancelling a cancelled job again changes nothing.
   */
  async cancelJob(jobId: string, now: number): Promise<void> {
    const tx = this.db.transaction([JOBS, ITEMS], 'readwrite');
    const done = committed(tx);
    const jobs = tx.objectStore(JOBS);
    const job: Job | undefined = await request(jobs.get(jobId));
    // ADR-0010 p. 2: a validation still due is never made; one being requested waits for its outcome.
    const validation =
      job?.validation?.state === 'due'
        ? { validation: { state: 'skipped' as const, at: validationAt(job, now), detail: 'cancelled' } }
        : {};
    const store = tx.objectStore(ITEMS);
    // Read before the first write: a write refused by the quota fails with its own error (FR-JOB-6).
    const items: Item[] = await request(store.index('jobId').getAll(jobId));
    const state =
      job &&
      jobState(
        job.control,
        items.map((i) => i.status),
        job.validation,
      );
    if (state === 'done' || state === 'done_with_errors') {
      tx.abort();
      await done.catch(() => {});
      throw new Error(JOB_FINISHED);
    }
    if (job) jobs.put({ ...job, ...validation, control: 'cancelled', updatedAt: controlAt(job, now) });
    for (const item of items) {
      if (isUnfinished(item) && item.leaseUntil <= now) {
        store.put({
          ...item,
          // FR-IDX-6: an indexing URL not asked for is `skipped`; a requesting one waits for its outcome.
          status: item.kind === 'indexing' ? 'skipped' : 'cancelled',
          nextAttemptAt: NEVER,
          log: marked(item, now, 'cancelled'),
          updatedAt: controlAt(item, now),
        });
      }
    }
    await done;
  }

  /**
   * ADR-0008: one transaction over the indexing session record, jobs and items — a session change and the
   * URL/job change it makes are written together or not at all. A throw aborts everything.
   */
  async indexingTx<T>(fn: (s: IndexingStores) => Promise<T>): Promise<T> {
    const tx = this.db.transaction([SECRETS, JOBS, ITEMS], 'readwrite');
    const done = committed(tx);
    let out: T;
    try {
      out = await fn({ session: tx.objectStore(SECRETS), jobs: tx.objectStore(JOBS), items: tx.objectStore(ITEMS) });
    } catch (e) {
      try {
        tx.abort();
      } catch {
        // already finished
      }
      // A failed write aborts the transaction, and a read still waiting then fails with AbortError: the
      // write's own error (a quota error above all — FR-JOB-6) is the cause, not that read.
      const cause: unknown = await done.then(
        () => null,
        (d: unknown) => d,
      );
      throw cause instanceof StorageFullError || cause instanceof DOMException ? cause : e;
    }
    await done;
    return out;
  }

  /**
   * FR-IDX-7: the user's decision on outcome_unknown URLs — every such URL of the job, or only `itemIds`:
   * requested (they checked GSC), retry (queued again) or skip. Returns how many changed.
   */
  async resolveUnknown(
    jobId: string,
    action: UnknownAction,
    now: number,
    itemIds?: readonly string[],
    seen?: Readonly<Record<string, number>>,
  ): Promise<number> {
    const tx = this.db.transaction([JOBS, ITEMS, SECRETS], 'readwrite');
    const done = committed(tx);
    const job: Job | undefined = await request(tx.objectStore(JOBS).get(jobId));
    if (!job || (action === 'retry' && job.control === 'cancelled')) {
      tx.abort();
      await done.catch(() => {});
      throw new Error(job ? JOB_CANCELLED : JOB_GONE);
    }
    const store = tx.objectStore(ITEMS);
    const only = itemIds && new Set(itemIds);
    const status = ({ requested: 'requested', retry: 'queued', skip: 'skipped' } as const)[action];
    // Every read comes before the first write: a write refused by the quota then fails the transaction
    // with its own error (FR-JOB-6), not a read left waiting with AbortError (Codex 01a2713c).
    const items = (await request(store.index('jobId').getAll(jobId))) as Item[];
    const guard = await readGuardIn({ session: tx.objectStore(SECRETS) });
    const session: { jobId?: unknown } | undefined = await request(tx.objectStore(SECRETS).get(SESSION_KEY));
    let n = 0;
    const statuses = items.map((item) => {
      if (item.status !== 'outcome_unknown' || (only && !only.has(item.id))) return item.status;
      if (seen && seen[item.id] !== item.updatedAt) return item.status; // broke again since the user looked
      store.put({ ...item, status, log: marked(item, now, `user_${action}`), updatedAt: controlAt(item, now) });
      n++;
      return status;
    });
    // FR-IDX-12: the user's decision may settle the last URL — the validation becomes due (no tab yet:
    // Continue gives it one, ADR-0010 p. 4) or skipped.
    const validation = n ? validationAtEnd(job, statuses, guard, now) : null;
    if (validation) tx.objectStore(JOBS).put({ ...job, validation, updatedAt: controlAt(job, now) });
    // ADR-0010 p. 6: no URL session beside the validation step — one opened before this decision (it has
    // no URL left to hand out) ends here.
    if (validation?.state === 'due' && session?.jobId === jobId) tx.objectStore(SECRETS).delete(SESSION_KEY);
    await done;
    return n;
  }

  /**
   * FR-JOB-1 "Cancel selected": each of `itemIds` that is still unfinished becomes `cancelled` (an
   * indexing URL: `skipped`), as a job cancel does it — but only one unchanged since the panel showed it
   * (`seen`), not in a step (live lease) and not the URL the indexing session holds: those stay as they
   * are. The job itself goes on. An indexing job whose last URL this settles gets its validation of the
   * fix as a user decision would (ADR-0010). Returns how many changed.
   */
  async cancelItems(
    jobId: string,
    itemIds: readonly string[],
    now: number,
    seen?: Readonly<Record<string, number>>,
  ): Promise<number> {
    const tx = this.db.transaction([JOBS, ITEMS, SECRETS], 'readwrite');
    const done = committed(tx);
    const job: Job | undefined = await request(tx.objectStore(JOBS).get(jobId));
    if (!job) {
      tx.abort();
      await done.catch(() => {});
      throw new Error(JOB_GONE);
    }
    const store = tx.objectStore(ITEMS);
    const only = new Set(itemIds);
    // Every read before the first write (FR-JOB-6, as in resolveUnknown).
    const items = (await request(store.index('jobId').getAll(jobId))) as Item[];
    const guard = await readGuardIn({ session: tx.objectStore(SECRETS) });
    const session: { jobId?: unknown; itemId?: unknown } | undefined = await request(
      tx.objectStore(SECRETS).get(SESSION_KEY),
    );
    let n = 0;
    const statuses = items.map((item) => {
      if (!only.has(item.id) || !isUnfinished(item) || item.leaseUntil > now) return item.status;
      if (seen && seen[item.id] !== item.updatedAt) return item.status;
      if (session?.itemId === item.id) return item.status; // handed to the GSC tab: its click decides
      const status = item.kind === 'indexing' ? ('skipped' as const) : ('cancelled' as const);
      store.put({
        ...item,
        status,
        nextAttemptAt: NEVER,
        log: marked(item, now, 'cancelled'),
        updatedAt: controlAt(item, now),
      });
      n++;
      return status;
    });
    const validation = n && job.kind === 'indexing' ? validationAtEnd(job, statuses, guard, now) : null;
    if (validation) tx.objectStore(JOBS).put({ ...job, validation, updatedAt: controlAt(job, now) });
    if (validation?.state === 'due' && session?.jobId === jobId) tx.objectStore(SECRETS).delete(SESSION_KEY);
    await done;
    return n;
  }

  /**
   * FR-DOM-5 / FR-MAP-4 "retry errors": failed items resume at their failed step, keeping saved results.
   * `itemIds` (FR-JOB-1 "Retry selected"): only those, each only if unchanged since the panel showed it
   * (`seen`). Refused for a cancelled job. Returns how many items were requeued.
   */
  async retryFailed(
    jobId: string,
    now: number,
    googleSignedIn = true,
    itemIds?: readonly string[],
    seen?: Readonly<Record<string, number>>,
  ): Promise<number> {
    const tx = this.db.transaction([JOBS, ITEMS], 'readwrite');
    const done = committed(tx);
    const job: Job | undefined = await request(tx.objectStore(JOBS).get(jobId));
    if (!job || job.control === 'cancelled') {
      tx.abort();
      await done.catch(() => {});
      throw new Error(job ? JOB_CANCELLED : JOB_GONE);
    }
    const store = tx.objectStore(ITEMS);
    const items: Item[] = await request(store.index('jobId').getAll(jobId));
    const waitMs = jobDnsWait(job);
    const only = itemIds && new Set(itemIds);
    let n = 0;
    for (const item of items) {
      if (only && !only.has(item.id)) continue;
      if (seen && seen[item.id] !== item.updatedAt) continue;
      if (job.kind === 'indexing') {
        // FR-IDX-10: errors and quota go back to the queue; outcome_unknown only by the user's own choice.
        if (item.status !== 'error' && item.status !== 'quota') continue;
        store.put({ ...item, status: 'queued', log: marked(item, now, 'retry'), updatedAt: controlAt(item, now) });
        n++;
        continue;
      }
      if (item.status !== 'failed') continue;
      // FR-AUTH-5: the job's Google account is signed out — the retried step waits for it like any other
      // (a dns/zone/site step would write to Cloudflare first).
      const parked = !googleSignedIn && NEEDS_GOOGLE.has(job.kind);
      store.put({
        ...item,
        status: parked ? 'blocked_google' : 'working',
        step: item.failedStep ?? item.step,
        failedStep: null,
        attempt: 0,
        nextAttemptAt: parked ? NEVER : now,
        ...(parked && { resume: { status: 'working' as const, nextAttemptAt: now } }),
        // FR-DOM-5: the DNS wait limit starts again, from this retry — not from a later first check.
        deadlineAt: waitMs === undefined ? null : now + waitMs,
        log: marked(item, now, 'retry'),
        updatedAt: controlAt(item, now),
      });
      n++;
    }
    await done;
    return n;
  }

  /**
   * FR-DOM-7 "check now": waiting DNS items of an active or paused job are due at once. The limit
   * (`deadlineAt`), blocked items and a step running now are left alone. Returns how many are due —
   * moved now or already overdue (the alarm has not woken the worker yet): the caller wakes the engine.
   */
  async checkNow(jobId: string, now: number): Promise<number> {
    const tx = this.db.transaction([JOBS, ITEMS], 'readwrite');
    const done = committed(tx);
    const job: Job | undefined = await request(tx.objectStore(JOBS).get(jobId));
    const store = tx.objectStore(ITEMS);
    let n = 0;
    if (job && job.control !== 'cancelled') {
      const items: Item[] = await request(store.index('jobId').getAll(jobId));
      for (const item of items) {
        const waiting = item.status === 'waiting_dns' || item.status === 'manual_dns';
        if (!waiting || item.leaseUntil > now) continue;
        if (item.nextAttemptAt > now) {
          store.put({
            ...item,
            nextAttemptAt: now,
            log: marked(item, now, 'check_now'),
            updatedAt: controlAt(item, now),
          });
        }
        n++;
      }
    }
    await done;
    return n;
  }

  /**
   * The user fixed what blocked the items (signed in to Google, entered the Cloudflare key): they
   * continue from the same step (FR-AUTH-4, FR-DOM-3). Returns how many were released.
   */
  async unblock(status: 'blocked_cf', now: number): Promise<number>;
  /** `account`: only items of jobs bound to this Google account (ADR-0004). */
  async unblock(status: 'blocked_google', now: number, account: string): Promise<number>;
  async unblock(status: 'blocked_google' | 'blocked_cf', now: number, account?: string): Promise<number> {
    const tx = this.db.transaction([JOBS, ITEMS], 'readwrite');
    const done = committed(tx);
    const store = tx.objectStore(ITEMS);
    const mine = status === 'blocked_google' ? await jobsOf(tx, account) : null;
    const ours = (i: Item) => !mine || mine.has(i.jobId);
    const parked: Item[] = (await request(store.index('status').getAll(status))).filter(ours);
    // A Cloudflare mark stays: it names one lease, and a step still running on it may commit later.
    for (const { resume, authMark: _mark, ...item } of parked) {
      // Parked by sign-out: back to its own status and schedule (a DNS check due in an hour stays so).
      // Blocked by a failing step: run that step again now.
      store.put({
        ...item,
        status: resume?.status ?? 'working',
        // Sign-out did not fail the step: its transient count stays; a blocked step starts afresh.
        attempt: resume ? item.attempt : 0,
        nextAttemptAt: Math.max(now, resume?.nextAttemptAt ?? now),
        log: marked(item as Item, now, 'unblocked'),
        updatedAt: controlAt(item, now),
      });
    }
    // Steps running now started under the old login or token; if one ends blocked, commit retries it.
    // An item restored just above whose step still runs past its lease is among them.
    // A Cloudflare save also marks items parked by a sign-out whose step still runs past its lease.
    const live: Item['status'][] = status === 'blocked_cf' ? [...RUNNABLE, 'blocked_google'] : [...RUNNABLE];
    for (const s of live) {
      const running: Item[] = (await request(store.index('status').getAll(s))).filter(ours);
      for (const { authMark, ...item } of running) {
        // Bound to the lease, live or not: a step that outlives its lease still commits with it, and a
        // later lease (its step never committed) is not released by it.
        if (status === 'blocked_cf') {
          if (item.leaseId) store.put({ ...item, authMark, cfMark: item.leaseId });
        } else if (item.leaseId)
          store.put({ ...item, googleMark: item.leaseId }); // the sign-in supersedes a sign-out
        else if (authMark) store.put(item); // stale mark of a step that never committed
      }
    }
    await done;
    return parked.length;
  }

  /**
   * The user signed out of a Google account (FR-AUTH-5): unfinished items of that account's jobs wait
   * in `blocked_google`, keeping their step; other accounts' jobs run on (ADR-0004). An item whose step
   * runs right now (live lease) blocks on its next step instead. An item waiting for Cloudflare waits for
   * Google too: after sign-in it runs its step again — as `commit` does with a late `blocked_cf`.
   */
  async blockGoogle(account: string, now: number): Promise<number> {
    const tx = this.db.transaction([JOBS, ITEMS], 'readwrite');
    const done = committed(tx);
    const store = tx.objectStore(ITEMS);
    const mine = await jobsOf(tx, account);
    let blocked = 0;
    for (const item of (await request(store.index('status').getAll('blocked_cf'))) as Item[]) {
      if (!NEEDS_GOOGLE.has(item.kind) || !mine.has(item.jobId)) continue;
      store.put({
        ...item,
        status: 'blocked_google',
        attempt: 0,
        nextAttemptAt: NEVER,
        resume: { status: 'working', nextAttemptAt: now },
        log: marked(item, now, 'signed_out'),
        updatedAt: controlAt(item, now),
      });
      blocked++;
    }
    for (const status of RUNNABLE) {
      const items: Item[] = await request(store.index('status').getAll(status));
      for (const { authMark: _stale, googleMark: _fixed, ...item } of items) {
        if (!NEEDS_GOOGLE.has(item.kind) || !mine.has(item.jobId)) continue;
        if (item.leaseUntil > now) {
          // Its step is running: commit parks whatever unfinished result it brings.
          store.put({ ...item, authMark: 'block' });
          continue;
        }
        store.put({
          ...item,
          status: 'blocked_google',
          nextAttemptAt: NEVER,
          resume: { status: item.status, nextAttemptAt: item.nextAttemptAt },
          log: marked(item, now, 'signed_out'),
          updatedAt: controlAt(item, now),
        });
        blocked++;
      }
    }
    await done;
    return blocked;
  }

  /**
   * FR-JOB-6: makes room for one more job by dropping the oldest finished ones. Unfinished jobs are
   * never dropped — nor a cancelled one whose current step still runs (live lease), so that step's
   * result is not lost. If nothing can go, creation fails with HistoryFullError.
   */
  private async evict(now: number): Promise<void> {
    const jobs = await this.listJobs();
    if (jobs.length < MAX_JOBS) return; // a delete meanwhile only makes more room
    for (const job of jobs.reverse()) if (await this.dropIfFinished(job.id, now)) return;
    throw new HistoryFullError();
  }

  /**
   * FR-JOB-6: makes room by deleting this job if it is finished — the count, the job and its items are
   * read in the same transaction as the delete (a manual delete or a retry may come meanwhile). True:
   * there is room for one more job now.
   */
  private dropIfFinished(jobId: string, now: number): Promise<boolean> {
    return this.deleteFinished(jobId, now, true);
  }

  /**
   * The user's "Delete finished" (FR-JOB-1): deletes this job only if it is still finished, in the
   * transaction that checks it — one retried or continued since the panel showed it stays. `forRoom`
   * (FR-JOB-6): only while the history is full; true then means there is room for one more job. Else
   * true means it was deleted.
   */
  async deleteFinished(jobId: string, now: number, forRoom = false): Promise<boolean> {
    const tx = this.db.transaction([JOBS, ITEMS, SECRETS], 'readwrite');
    const done = committed(tx);
    const count = await request(tx.objectStore(JOBS).count());
    if (forRoom && count < MAX_JOBS) {
      await done;
      return true;
    }
    const job: Job | undefined = await request(tx.objectStore(JOBS).get(jobId));
    const items: Item[] = await request(tx.objectStore(ITEMS).index('jobId').getAll(jobId));
    // ADR-0008: a requesting URL of a cancelled indexing job still waits for what Google answered.
    const stepRunning = items.some((i) => i.leaseUntil > now || i.status === 'requesting') || validationRequesting(job);
    const drop =
      !!job &&
      !stepRunning &&
      isFinished(
        jobState(
          job.control,
          items.map((i) => i.status),
          job.validation,
        ),
      );
    if (drop) {
      deleteIn(tx, jobId, await request(tx.objectStore(SECRETS).get(SESSION_KEY)));
      for (const item of items) tx.objectStore(ITEMS).delete(item.id);
    }
    await done;
    return forRoom ? drop && count - 1 < MAX_JOBS : drop;
  }
}
