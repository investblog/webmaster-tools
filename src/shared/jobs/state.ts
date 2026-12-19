import {
  BLOCKED,
  ERROR_FINAL,
  IN_PROGRESS,
  type Item,
  type ItemStatus,
  type JobControl,
  type JobState,
  type LogEntry,
  type Validation,
} from './types';

/**
 * The reason shown in the report: the error that failed the item, or the one it is waiting out now.
 * A finished success or a stop shows none — the full history stays in the item log. A blocked item
 * shows none either: its status says what is missing. Status changes made outside a step (cancel,
 * retry, sign-out, sign-in) are logged as non-errors, so they clear an older error from the reason.
 */
export function lastReason(item: Pick<Item, 'status' | 'log'>): string {
  if (ERROR_FINAL.has(item.status)) return [...item.log].reverse().find((e) => e.isError)?.detail ?? '';
  const last = item.log.at(-1);
  return IN_PROGRESS.has(item.status) && last?.isError ? (last.detail ?? '') : '';
}

/**
 * Job state from its control flag, item statuses and the validation of the fix (FR-IDX-12) — the FR-JOB-1
 * table, first match wins.
 */
export function jobState(
  control: JobControl,
  statuses: Iterable<ItemStatus>,
  validation?: Pick<Validation, 'state'>,
): JobState {
  if (control === 'cancelled') return 'cancelled';
  if (control === 'paused') return 'paused';
  const all = [...statuses];
  // FR-IDX-9: interrupted while URLs wait; once the user has decided the last one, the job is what its
  // items say (done, needs review…) — not interrupted forever, and the history may evict it.
  if (control === 'interrupted' && all.some((s) => IN_PROGRESS.has(s))) return 'interrupted';

  let blocked = false;
  let inProgress = false;
  let unknown = false;
  let errors = false;
  for (const s of all) {
    if (BLOCKED.has(s)) blocked = true;
    else if (IN_PROGRESS.has(s)) inProgress = true;
    else if (s === 'outcome_unknown') unknown = true;
    else if (ERROR_FINAL.has(s)) errors = true;
  }
  if (blocked) return 'blocked';
  // ADR-0010 p. 2: a validation due or being requested keeps the job unfinished.
  if (inProgress || validation?.state === 'due' || validation?.state === 'requesting') return 'running';
  if (unknown || validation?.state === 'outcome_unknown') return 'needs_review';
  if (errors) return 'done_with_errors';
  return 'done';
}

/** A job no longer does anything by itself — it may be evicted from history (FR-JOB-6). */
export function isFinished(state: JobState): boolean {
  return state === 'done' || state === 'done_with_errors' || state === 'cancelled';
}

export const LOG_LIMIT = 20;
export const DETAIL_LIMIT = 2048;

/**
 * Appends to an item log capped at `limit` entries: the oldest go first, but the first error is
 * always kept (FR-JOB-2). Details are trimmed to 2 KB.
 */
export function appendLog(log: readonly LogEntry[], entry: LogEntry, limit = LOG_LIMIT): LogEntry[] {
  const trimmed =
    entry.detail && entry.detail.length > DETAIL_LIMIT
      ? { ...entry, detail: `${entry.detail.slice(0, DETAIL_LIMIT)}…` }
      : entry;
  const next = [...log, trimmed];
  if (next.length <= limit) return next;

  const firstError = next.find((e) => e.isError);
  if (!firstError) return next.slice(-limit);
  const keep = new Set(next.filter((e) => e !== firstError).slice(-(limit - 1)));
  keep.add(firstError);
  return next.filter((e) => keep.has(e));
}
