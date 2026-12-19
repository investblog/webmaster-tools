/** Retry pauses and request limits — FR-DOM-3 (common errors table), NFR-LIM. */

export interface BackoffOptions {
  baseMs: number;
  maxMs: number;
  /** ± share of the delay, 0..1. */
  jitter: number;
}

/** FR-DOM-3: 30 s × 2ⁿ with jitter, capped at 30 min. */
export const STEP_BACKOFF: BackoffOptions = { baseMs: 30_000, maxMs: 30 * 60_000, jitter: 0.3 };

/** Delay before retry number `attempt` (1-based). `random` is injectable for tests. */
export function backoffDelay(attempt: number, opts: BackoffOptions = STEP_BACKOFF, random = Math.random): number {
  const raw = Math.min(opts.maxMs, opts.baseMs * 2 ** Math.max(0, attempt - 1));
  const spread = raw * opts.jitter * (random() * 2 - 1);
  return Math.max(0, Math.round(Math.min(opts.maxMs, raw + spread)));
}

export interface RateLimit {
  perSecond: number;
  perMinute: number;
}

/** NFR-LIM, with margin below the documented limits (docs/research). */
export const LIMITS = {
  searchConsole: { perSecond: 10, perMinute: 150 },
  siteVerification: { perSecond: 10, perMinute: 150 },
  cloudflare: { perSecond: 4, perMinute: 200 },
} as const satisfies Record<string, RateLimit>;

/** ADR-0007: "a maximum of 25 domains every 10 minutes" — zone creation, per connection. */
export const ZONE_CREATE = { count: 25, windowMs: 10 * 60_000 } as const;

/** The limiter would make the caller wait longer than it may sleep; retry the step at `retryAfterMs`. */
export class RateLimitedError extends Error {
  constructor(readonly retryAfterMs: number) {
    super(`Rate limited for ${retryAfterMs} ms`);
    this.name = 'RateLimitedError';
  }
}

/** Longest in-worker wait: a pending timer does not keep an MV3 service worker alive (30 s idle). */
export const MAX_SLEEP_MS = 5_000;

/**
 * Sliding-window limiter for one provider. State lives in worker memory: after a worker restart the
 * window starts empty. That is safe enough: the worker stops only after 30 s idle (the per-second
 * window is long empty by then), the limits keep a margin below Google's and Cloudflare's, and a 429
 * is retried with backoff anyway.
 */
export class RateLimiter {
  private stamps: number[] = [];

  constructor(
    private readonly limit: RateLimit,
    private readonly now: () => number = Date.now,
  ) {}

  /** Milliseconds until a request may go; 0 = now. */
  waitMs(): number {
    const t = this.now();
    this.stamps = this.stamps.filter((s) => t - s < 60_000);
    const lastSecond = this.stamps.filter((s) => t - s < 1000);
    let wait = 0;
    // The oldest stamp in a full window decides when a slot frees up.
    const oldestSecond = lastSecond[0];
    const oldestMinute = this.stamps[0];
    if (oldestSecond !== undefined && lastSecond.length >= this.limit.perSecond) {
      wait = Math.max(wait, oldestSecond + 1000 - t);
    }
    if (oldestMinute !== undefined && this.stamps.length >= this.limit.perMinute) {
      wait = Math.max(wait, oldestMinute + 60_000 - t);
    }
    return wait;
  }

  /** Records a request made now. Call only when waitMs() is 0. */
  take(): void {
    this.stamps.push(this.now());
  }

  /**
   * Waits for a free slot and takes it. A wait above `maxWaitMs` is not slept in the worker: it throws
   * RateLimitedError and the engine moves the step's `nextAttemptAt` instead.
   */
  async acquire(
    maxWaitMs = MAX_SLEEP_MS,
    sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
  ): Promise<void> {
    for (let w = this.waitMs(); w > 0; w = this.waitMs()) {
      if (w > maxWaitMs) throw new RateLimitedError(w);
      await sleep(w);
    }
    this.take();
  }
}
