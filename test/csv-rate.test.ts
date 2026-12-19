import { csvFileName, toCsv } from '@shared/csv';
import { backoffDelay, RateLimiter, STEP_BACKOFF } from '@shared/rate';
import { describe, expect, it } from 'vitest';

describe('toCsv — FR-JOB-3', () => {
  it('starts with a BOM, quotes per RFC 4180, ends lines with CRLF', () => {
    const csv = toCsv(
      ['домен', 'причина'],
      [
        ['пример.рф', 'a, "b"\nc'],
        ['x.com', null],
      ],
    );
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv.slice(1)).toBe('домен,причина\r\nпример.рф,"a, ""b""\nc"\r\nx.com,\r\n');
  });

  it('names the file by kind and local date', () => {
    expect(csvFileName('domains', new Date(2026, 0, 5))).toBe('webmaster-tools-domains-2026-01-05.csv');
  });
});

describe('backoffDelay', () => {
  it('doubles from 30 s and caps at 30 min without jitter', () => {
    const opts = { ...STEP_BACKOFF, jitter: 0 };
    expect(backoffDelay(1, opts)).toBe(30_000);
    expect(backoffDelay(2, opts)).toBe(60_000);
    expect(backoffDelay(20, opts)).toBe(30 * 60_000);
  });

  it('keeps jitter within ±30% and never above the cap', () => {
    expect(backoffDelay(1, STEP_BACKOFF, () => 0)).toBe(21_000);
    expect(backoffDelay(1, STEP_BACKOFF, () => 1)).toBe(39_000);
    expect(backoffDelay(20, STEP_BACKOFF, () => 1)).toBe(30 * 60_000);
  });
});

describe('RateLimiter — NFR-LIM', () => {
  it('never exceeds per-second and per-minute limits over a 1000-request job', async () => {
    let t = 0;
    const limiter = new RateLimiter({ perSecond: 10, perMinute: 150 }, () => t);
    const sent: number[] = [];
    for (let i = 0; i < 1000; i++) {
      await limiter.acquire(Number.POSITIVE_INFINITY, async (ms) => {
        t += ms;
      });
      sent.push(t);
    }
    for (const at of sent) {
      expect(sent.filter((s) => s > at - 1000 && s <= at).length).toBeLessThanOrEqual(10);
      expect(sent.filter((s) => s > at - 60_000 && s <= at).length).toBeLessThanOrEqual(150);
    }
    // 1000 requests at 150/min take a bit over 6 minutes, not much more.
    expect(sent.at(-1)).toBeLessThan(7 * 60_000);
  });

  it('does not sleep past maxWaitMs in the worker: throws RateLimitedError with the wait', async () => {
    let t = 0;
    const limiter = new RateLimiter({ perSecond: 100, perMinute: 2 }, () => t);
    const sleep = async (ms: number) => {
      t += ms;
    };
    await limiter.acquire(5000, sleep);
    await limiter.acquire(5000, sleep);
    await expect(limiter.acquire(5000, sleep)).rejects.toMatchObject({ retryAfterMs: 60_000 });
    expect(t).toBe(0);
  });

  it('lets a request through immediately when the window is free', () => {
    const limiter = new RateLimiter({ perSecond: 1, perMinute: 10 }, () => 0);
    expect(limiter.waitMs()).toBe(0);
    limiter.take();
    expect(limiter.waitMs()).toBe(1000);
  });
});
