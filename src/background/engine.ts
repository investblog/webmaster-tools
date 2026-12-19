/**
 * Background job engine — docs/spec.md §5, FR-JOB-5, NFR-REL.
 *
 * All state is in the store: a tick takes due items, claims each, runs the handler of its job kind and
 * commits the result. A stopped worker loses nothing — the next tick (startup or pulse alarm) picks up
 * due items and expired leases. Retries are `nextAttemptAt`, never timers.
 */

import type { Item, JobKind } from '@shared/jobs/types';
import { NEVER } from '@shared/jobs/types';
import { backoffDelay, RateLimitedError } from '@shared/rate';
import { BlockedError, StepFailed, TransientError } from './errors';
import { type ItemUpdate, type JobStore, StorageFullError } from './store';

export { BlockedError, StepFailed, TransientError };

/** FR-DOM-3: consecutive transient failures of one step before `failed: transient`. */
export const MAX_TRANSIENT = 10;

/** A step outcome a handler returns; the engine adds lease and bookkeeping. */
export type StepHandler = (item: Item) => Promise<ItemUpdate>;

export interface EngineOptions {
  now?: () => number;
  /** FR-JOB-5: lease length; longer than any single step. */
  leaseMs?: number;
  /** Stop a tick after this long; the next pulse continues. Keeps one event well under 5 min. */
  budgetMs?: number;
  /** Consecutive transient failures before `failed: transient`. */
  maxTransient?: number;
  random?: () => number;
  /** FR-JOB-6: called once when a write hits the storage quota; the engine halts until resume(). */
  onStorageFull?: () => void | Promise<void>;
  /** After each committed step: the panel shows progress as it happens (§8). Must not throw. */
  onStep?: () => void;
  /** Start halted — the storage-full flag survived a worker restart (FR-JOB-6). */
  halted?: boolean;
}

export class Engine {
  private ticking = false;
  private halted: boolean;
  private readonly kinds: ReadonlySet<JobKind>;
  private readonly now: () => number;
  private readonly leaseMs: number;
  private readonly budgetMs: number;
  private readonly maxTransient: number;
  private readonly random: () => number;

  constructor(
    private readonly store: JobStore,
    private readonly handlers: Partial<Record<JobKind, StepHandler>>,
    private readonly opts: EngineOptions = {},
  ) {
    this.now = opts.now ?? Date.now;
    this.leaseMs = opts.leaseMs ?? 2 * 60_000;
    this.budgetMs = opts.budgetMs ?? 60_000;
    this.maxTransient = opts.maxTransient ?? MAX_TRANSIENT;
    this.random = opts.random ?? Math.random;
    this.halted = opts.halted ?? false;
    this.kinds = new Set(Object.keys(handlers) as JobKind[]);
  }

  get isHalted(): boolean {
    return this.halted;
  }

  /** Storage is full (FR-JOB-6) — also when the failed write was not the engine's own. */
  halt(): void {
    this.halted = true;
  }

  /** After the user freed storage (FR-JOB-6). */
  resume(): void {
    this.halted = false;
  }

  /** Runs due steps until none are left or the budget is spent. Returns the number of steps run. */
  async tick(): Promise<number> {
    if (this.ticking || this.halted || this.kinds.size === 0) return 0;
    this.ticking = true;
    const started = this.now();
    let steps = 0;
    try {
      // `halted` is checked before every step: storage may fill up elsewhere (an indexing message) mid-tick.
      while (!this.halted && this.now() - started < this.budgetMs) {
        const due = await this.store.dueItems(this.now(), 10, this.kinds);
        let ran = 0;
        for (const item of due) {
          if (this.halted) break;
          if (await this.runOne(item)) ran++;
          if (this.now() - started >= this.budgetMs) break;
        }
        steps += ran;
        if (ran === 0) break;
      }
    } catch (e) {
      if (!(e instanceof StorageFullError)) throw e;
      this.halted = true;
      await this.opts.onStorageFull?.();
    } finally {
      this.ticking = false;
    }
    return steps;
  }

  private async runOne(item: Item): Promise<boolean> {
    const handler = this.handlers[item.kind];
    if (!handler) return false;
    const leaseId = await this.store.claim(item.id, this.now(), this.leaseMs);
    if (!leaseId) {
      // A sign-out mark whose commit never came: the claim parked the item — the panel shows the banner.
      if (item.authMark === 'block') this.opts.onStep?.();
      return false;
    }
    const update = await this.outcome(item, handler);
    await this.store.commit(item.id, leaseId, update, this.now());
    this.opts.onStep?.();
    return true;
  }

  private async outcome(item: Item, handler: StepHandler): Promise<ItemUpdate> {
    const step = item.step ?? 'start';
    try {
      const update = await handler(item);
      return { attempt: 0, ...update };
    } catch (e) {
      // A quota error inside a step (e.g. writing a secret) halts the whole engine, not one item.
      if (e instanceof StorageFullError) throw e;
      const at = this.now();
      const detail = e instanceof Error ? e.message : String(e);
      if (e instanceof BlockedError) {
        return { status: e.status, nextAttemptAt: NEVER, log: { at, step, outcome: e.status } };
      }
      if (e instanceof RateLimitedError) {
        // Our own limiter, not a failure: same step later, attempt unchanged.
        return { attempt: item.attempt, nextAttemptAt: at + e.retryAfterMs };
      }
      if (e instanceof TransientError) {
        const attempt = item.attempt + 1;
        if (attempt >= this.maxTransient) {
          return {
            status: 'failed',
            failedStep: step,
            attempt,
            log: { at, step, outcome: 'transient', isError: true, detail },
          };
        }
        const delay = Math.max(e.retryAfterMs ?? 0, backoffDelay(attempt, undefined, this.random));
        return { attempt, nextAttemptAt: at + delay, log: { at, step, outcome: 'retry', isError: true, detail } };
      }
      const outcome = e instanceof StepFailed ? e.reason : 'api_error';
      return { status: 'failed', failedStep: step, log: { at, step, outcome, isError: true, detail } };
    }
  }
}
