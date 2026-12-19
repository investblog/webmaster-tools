/**
 * FR-IDX-12 / ADR-0010: the background half of the "Validate fix" step at the end of an indexing job with a
 * reason. The state lives in the job record (`validation`); every message is one transaction over it,
 * and the guard record keeps a second click on the same (property, reason) away for 30 days (p. 5).
 */

import type { ReasonKey } from '@shared/indexing';
import { type Job, jobReason, jobResource, type Validation, type ValidationOutcome } from '@shared/jobs/types';
import { guardWith, recentlyRequested, VALIDATION_GUARD_KEY, validationAt } from '@shared/jobs/validation';
import { JOB_CHANGED, JOB_GONE } from '@shared/messaging';
import { ABANDONED_MS } from './indexing-session';
import { controlAt, type IndexingStores, type JobStore, readGuardIn, request } from './store';

const BEFORE_CLICK: ReadonlySet<string> = new Set(['skipped', 'not_ready']);
const AFTER_CLICK: ReadonlySet<string> = new Set(['requested', 'outcome_unknown']);

/** A refusal returned from inside a transaction, so the writes made before it still commit. */
class Refused {
  constructor(readonly code: string) {}
}

export class Validations {
  constructor(
    private readonly store: JobStore,
    private readonly now: () => number,
    /** The panel's lists changed. */
    private readonly changed: () => void = () => {},
    /** FR-JOB-6: storage is full — no click is started. */
    private readonly storageFull: () => boolean = () => false,
  ) {}

  private async run<T>(fn: (s: IndexingStores, now: number) => Promise<T | Refused>, notify = true): Promise<T> {
    const out = await this.store.indexingTx((s) => fn(s, this.now()));
    if (notify) this.changed();
    if (out instanceof Refused) throw new Error(out.code);
    return out;
  }

  /**
   * Writes a new state. Its `at` is strictly later than the one before (Codex 01a2713c): the panel names
   * the state it decided on by `at`, so two states written in one clock tick must not share it.
   */
  private static put(s: IndexingStores, job: Job, validation: Validation, now: number): void {
    const at = validationAt(job, validation.at);
    s.jobs.put({ ...job, validation: { ...validation, at }, updatedAt: controlAt(job, now) });
  }

  /**
   * ADR-0010 p. 4: the content script on the reason page, after its own move there. An offer only for the
   * job's own property and reason, a validation due, an active job and the tab the step was given to.
   */
  async ask(jobId: string, tabId: number, resource: string, reason: string): Promise<{ offerId: string } | null> {
    if (this.storageFull()) return null;
    return this.run(async (s) => {
      const job: Job | undefined = await request(s.jobs.get(jobId));
      const v = job?.validation;
      if (
        job?.kind !== 'indexing' ||
        job.control !== 'active' ||
        v?.state !== 'due' ||
        v.tabId !== tabId ||
        jobResource(job) !== resource ||
        jobReason(job) !== reason
      )
        return null;
      const offerId = crypto.randomUUID();
      // A new offer replaces the old one: a message naming that one is refused from now on.
      s.jobs.put({ ...job, validation: { ...v, offerId } });
      return { offerId };
    }, false);
  }

  /**
   * ADR-0010 p. 5: `requesting` is written before the click, only from `due` and only once per (property,
   * reason) in the guard's hold — a pair validated lately makes this one `skipped` instead.
   */
  async requesting(jobId: string, tabId: number, offerId: string): Promise<void> {
    if (this.storageFull()) throw new Error('storage_full');
    return this.run(async (s, now) => {
      const job: Job | undefined = await request(s.jobs.get(jobId));
      const v = job?.validation;
      const resource = job && jobResource(job);
      const reason = job && jobReason(job);
      if (
        !job ||
        !resource ||
        !reason ||
        job.control !== 'active' ||
        v?.state !== 'due' ||
        v.offerId !== offerId ||
        v.tabId !== tabId
      )
        return new Refused('validation_not_offered');
      const guard = await readGuardIn(s);
      if (recentlyRequested(guard, resource, reason, now)) {
        Validations.put(s, job, { state: 'skipped', at: now, detail: 'validation_recent' }, now);
        return new Refused('validation_recent');
      }
      // Storage filled up meanwhile (FR-JOB-6): no click is started.
      if (this.storageFull()) return new Refused('storage_full');
      s.session.put(guardWith(guard, resource, reason, now), VALIDATION_GUARD_KEY);
      Validations.put(s, job, { state: 'requesting', at: now, tabId, offerId }, now);
    });
  }

  /**
   * ADR-0010 p. 5: the step's outcome. Before the click: `not_ready` keeps it due without its tab (only
   * Continue gives the step again — a mark put back by the page would not; Codex 01a2714d),
   * `skipped` ends it. After the click: `requested` or `outcome_unknown`. Never back to `requesting`.
   */
  async result(
    jobId: string,
    tabId: number,
    offerId: string,
    outcome: ValidationOutcome,
    detail?: string,
  ): Promise<void> {
    return this.run(async (s, now) => {
      const job: Job | undefined = await request(s.jobs.get(jobId));
      const v = job?.validation;
      const allowed = v?.state === 'due' ? BEFORE_CLICK : v?.state === 'requesting' ? AFTER_CLICK : null;
      if (!job || !v || !allowed || v.offerId !== offerId || v.tabId !== tabId)
        return new Refused('validation_not_offered');
      // Abandoned already (the sweep has not come yet): the click's outcome is unknown, as the sweep would say.
      if (v.state === 'requesting' && now - v.at >= ABANDONED_MS) {
        Validations.put(s, job, { state: 'outcome_unknown', at: now, detail: 'no_answer' }, now);
        return new Refused('validation_not_offered');
      }
      if (!allowed.has(outcome)) return new Refused('bad_outcome');
      const text = detail ? { detail } : {};
      Validations.put(
        s,
        job,
        outcome === 'not_ready'
          ? { state: 'due', at: now, ...text } // the tab is taken back: only Continue gives the step again
          : { state: outcome, at: now, ...text },
        now,
      );
    });
  }

  /**
   * ADR-0010 p. 4: the panel's Continue on a job whose validation is due — the job goes on, and the step is
   * given to `tabId`. `seenAt`: the job's `updatedAt` the panel decided on. Returns where the tab goes.
   */
  async start(jobId: string, tabId: number, seenAt: number): Promise<{ resource: string; reason: ReasonKey }> {
    if (this.storageFull()) throw new Error('storage_full');
    return this.run(async (s, now) => {
      const job: Job | undefined = await request(s.jobs.get(jobId));
      if (!job) return new Refused(JOB_GONE);
      const v = job.validation;
      const resource = jobResource(job);
      const reason = jobReason(job);
      if (job.updatedAt !== seenAt || v?.state !== 'due' || job.control === 'cancelled' || !resource || !reason)
        return new Refused(JOB_CHANGED);
      s.jobs.put({
        ...job,
        control: 'active',
        validation: { state: 'due', at: v.at, tabId, ...(v.detail && { detail: v.detail }) },
        updatedAt: controlAt(job, now),
      });
      return { resource, reason };
    });
  }

  /**
   * ADR-0010 p. 5: the user closes the validation — an outcome_unknown as requested (they checked GSC) or
   * skipped, a due one skipped. `seenAt`: the validation's `at` the panel showed.
   */
  async decide(jobId: string, action: 'requested' | 'skip', seenAt: number): Promise<void> {
    return this.run(async (s, now) => {
      const job: Job | undefined = await request(s.jobs.get(jobId));
      if (!job) return new Refused(JOB_GONE);
      const v = job.validation;
      const open = v?.state === 'outcome_unknown' || (v?.state === 'due' && action === 'skip');
      if (!v || !open || v.at !== seenAt) return new Refused(JOB_CHANGED);
      const state = action === 'requested' ? 'requested' : 'skipped';
      Validations.put(s, job, { state, at: now, ...(v.detail && { detail: v.detail }) }, now);
    });
  }

  /**
   * A click whose outcome will not come: `requesting` → outcome_unknown, for the jobs `lost` picks. With
   * `closedTab`, a due step given to that tab loses the tab and its offer too (Codex 01a2713c): the closed
   * tab cannot click, and its late `requesting` must not hold the pair for 30 days. It stays due.
   */
  private async abandon(
    lost: (v: Validation, now: number) => boolean,
    detail: string,
    closedTab?: number,
  ): Promise<void> {
    let n = 0;
    await this.run(async (s, now) => {
      const jobs: Job[] = await request(s.jobs.getAll());
      for (const job of jobs) {
        const v = job.validation;
        if (v?.state === 'due' && closedTab !== undefined && v.tabId === closedTab) {
          s.jobs.put({ ...job, validation: { state: 'due', at: v.at, ...(v.detail && { detail: v.detail }) } });
          continue;
        }
        if (v?.state !== 'requesting' || !lost(v, now)) continue;
        Validations.put(s, job, { state: 'outcome_unknown', at: now, detail }, now);
        n++;
      }
    }, false);
    if (n) this.changed();
  }

  /** ADR-0010 p. 5: run on every engine pulse — no outcome for longer than an abandoned session. */
  sweep(): Promise<void> {
    return this.abandon((v, now) => now - v.at >= ABANDONED_MS, 'no_answer');
  }

  /** ADR-0010 p. 5: the step's tab was closed. */
  tabClosed(tabId: number): Promise<void> {
    return this.abandon((v) => v.tabId === tabId, 'tab_closed', tabId);
  }
}
