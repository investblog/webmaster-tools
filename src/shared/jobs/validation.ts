/**
 * FR-IDX-12 / ADR-0010: when the validation of a reason's fix becomes due, and the guard that keeps a
 * second click on the same property and reason away (p. 5). Pure: the stores read and write the records.
 */

import { type ItemStatus, type Job, jobReason, jobResource, type Validation } from './types';

/** ADR-0010 p. 5: how long a requested validation holds its (property, reason) — Google: about two weeks. */
export const VALIDATION_HOLD_MS = 30 * 24 * 60 * 60 * 1000;

/** The key of the guard record in the `secrets` store, kept apart from the jobs (eviction never drops it). */
export const VALIDATION_GUARD_KEY = 'validation-guard';

/** When a validation of each (property, reason) last went to `requesting`. */
export type ValidationGuard = Record<string, number>;

/**
 * One property however it is spelled (Codex 01a2713c): a domain property's host in lower case, a URL
 * prefix as the URL parser writes it (host in lower case, the root's slash) — its path keeps its case.
 */
function canonical(resource: string): string {
  if (resource.startsWith('sc-domain:')) return resource.toLowerCase();
  try {
    return new URL(resource).href;
  } catch {
    return resource;
  }
}

export const guardPair = (resource: string, reason: string) => `${canonical(resource)}\n${reason}`;

/** Reads the guard record as stored; anything else is an empty guard. */
export function readGuard(v: unknown): ValidationGuard {
  if (!v || typeof v !== 'object') return {};
  const out: ValidationGuard = {};
  for (const [k, at] of Object.entries(v)) if (typeof at === 'number') out[k] = at;
  return out;
}

/** The guard with this pair requested now; pairs past the hold are dropped. */
export function guardWith(guard: ValidationGuard, resource: string, reason: string, now: number): ValidationGuard {
  const out: ValidationGuard = {};
  for (const [k, at] of Object.entries(guard)) if (now - at < VALIDATION_HOLD_MS) out[k] = at;
  out[guardPair(resource, reason)] = now;
  return out;
}

export function recentlyRequested(guard: ValidationGuard, resource: string, reason: string, now: number): boolean {
  const at = guard[guardPair(resource, reason)];
  return at !== undefined && now - at < VALIDATION_HOLD_MS;
}

/** The `at` of a validation state written now: strictly after the job's previous one. */
export function validationAt(job: Pick<Job, 'validation'>, now: number): number {
  const before = job.validation?.at;
  return before === undefined ? now : Math.max(now, before + 1);
}

/** A URL's outcome that ends its part of the cycle (FR-IDX-12); `skipped` — the user's own choice. */
const FINAL: ReadonlySet<ItemStatus> = new Set(['requested', 'not_in_property', 'invalid_url', 'skipped']);

/**
 * FR-IDX-12: what the job's validation becomes now that its URLs are as given — `due`, `skipped` (nothing
 * was requested, or the pair was validated lately), or null: nothing changes. Asked in every transaction
 * that can settle the last URL.
 */
export function validationAtEnd(
  job: Job,
  statuses: readonly ItemStatus[],
  guard: ValidationGuard,
  now: number,
): Validation | null {
  const reason = jobReason(job);
  const resource = jobResource(job);
  if (job.kind !== 'indexing' || !reason || !resource || job.validation || job.control === 'cancelled') return null;
  if (!statuses.every((s) => FINAL.has(s))) return null;
  if (!statuses.includes('requested')) return { state: 'skipped', at: now, detail: 'nothing_requested' };
  if (recentlyRequested(guard, resource, reason, now))
    return { state: 'skipped', at: now, detail: 'validation_recent' };
  return { state: 'due', at: now };
}
