import { appendLog, isFinished, jobState, LOG_LIMIT, lastReason } from '@shared/jobs/state';
import type { LogEntry } from '@shared/jobs/types';
import { describe, expect, it } from 'vitest';

describe('jobState — FR-JOB-1 table, one case per row', () => {
  it('cancelled wins over everything', () => {
    expect(jobState('cancelled', ['queued', 'blocked_google'])).toBe('cancelled');
  });
  it('paused / interrupted come from the job control', () => {
    expect(jobState('paused', ['queued'])).toBe('paused');
    expect(jobState('interrupted', ['requesting'])).toBe('interrupted');
    expect(jobState('interrupted', ['requested', 'queued'])).toBe('interrupted');
  });
  it('interrupted with nothing left to request: what the items say (FR-IDX-9), so it can finish', () => {
    expect(jobState('interrupted', ['requested', 'outcome_unknown'])).toBe('needs_review');
    expect(jobState('interrupted', ['requested', 'error'])).toBe('done_with_errors');
    expect(jobState('interrupted', ['requested', 'skipped'])).toBe('done');
  });
  it('blocked when any item waits for a login or a key', () => {
    expect(jobState('active', ['queued', 'blocked_cf'])).toBe('blocked');
    expect(jobState('active', ['done', 'blocked_google'])).toBe('blocked');
  });
  it('running while any item is in progress, including requesting', () => {
    for (const s of ['queued', 'working', 'requesting', 'waiting_dns', 'manual_dns'] as const) {
      expect(jobState('active', ['done', s])).toBe('running');
    }
  });
  it('needs_review when only outcome_unknown is left unresolved', () => {
    expect(jobState('active', ['requested', 'outcome_unknown', 'error'])).toBe('needs_review');
  });
  it('done_with_errors when every item is final and some failed', () => {
    for (const s of ['failed', 'error', 'quota', 'not_in_property', 'invalid_url'] as const) {
      expect(jobState('active', ['done', s])).toBe('done_with_errors');
    }
  });
  it('done when every item is final without errors', () => {
    expect(jobState('active', ['done', 'exists', 'requested', 'skipped', 'cancelled'])).toBe('done');
    expect(jobState('active', [])).toBe('done');
  });
  it('isFinished: only states that do nothing by themselves', () => {
    expect(isFinished('done')).toBe(true);
    expect(isFinished('done_with_errors')).toBe(true);
    expect(isFinished('cancelled')).toBe(true);
    expect(isFinished('needs_review')).toBe(false);
    expect(isFinished('paused')).toBe(false);
  });
});

describe('appendLog — FR-JOB-2', () => {
  const entry = (at: number, isError = false): LogEntry => ({ at, step: 's', outcome: 'o', isError });

  it('keeps at most LOG_LIMIT entries, dropping the oldest', () => {
    let log: LogEntry[] = [];
    for (let i = 0; i < LOG_LIMIT + 5; i++) log = appendLog(log, entry(i));
    expect(log).toHaveLength(LOG_LIMIT);
    expect(log[0]?.at).toBe(5);
    expect(log.at(-1)?.at).toBe(LOG_LIMIT + 4);
  });

  it('always keeps the first error, in its original position', () => {
    let log: LogEntry[] = [entry(0), entry(1, true)];
    for (let i = 2; i < 50; i++) log = appendLog(log, entry(i, i % 7 === 0));
    expect(log).toHaveLength(LOG_LIMIT);
    expect(log[0]).toMatchObject({ at: 1, isError: true });
    expect(log.at(-1)?.at).toBe(49);
  });

  it('trims long details to 2 KB', () => {
    const [e] = appendLog([], { ...entry(0), detail: 'x'.repeat(5000) });
    expect(e?.detail?.length).toBe(2049);
  });
});

describe('lastReason — report column', () => {
  const retry: LogEntry = { at: 1, step: 'status', outcome: 'transient', isError: true, detail: 'not listed yet' };
  const ok: LogEntry = { at: 2, step: 'status', outcome: 'listed' };
  it('a success after a retry shows no reason; the log keeps the retry', () => {
    expect(lastReason({ status: 'done', log: [retry, ok] })).toBe('');
  });
  it('an item waiting out an error shows it; a failed item shows its last error; a stop shows none', () => {
    expect(lastReason({ status: 'working', log: [retry] })).toBe('not listed yet');
    expect(lastReason({ status: 'failed', log: [retry, ok] })).toBe('not listed yet');
    expect(lastReason({ status: 'cancelled', log: [retry] })).toBe('');
    // Parked by sign-out after a retry: the old retry error is not why it waits.
    expect(lastReason({ status: 'blocked_google', log: [retry] })).toBe('');
  });
});
