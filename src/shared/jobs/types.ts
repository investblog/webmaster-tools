/** Job and item model — docs/spec.md §4, §7, FR-JOB, FR-DOM-3, FR-IDX-6. */

import { isReasonKey, type ReasonKey } from '../indexing';

export type JobKind = 'domains' | 'sitemaps' | 'indexing';

/** What the user (or the system, for quota / lost tab) set on the job itself. */
export type JobControl = 'active' | 'paused' | 'interrupted' | 'cancelled';

/** FR-IDX-9: why the content script ended an indexing session itself (`IDX_END.cause`). */
export const PAGE_CAUSES = ['left_page', 'no_outcome', 'unknown_dialog', 'dialog_open', 'page_error'] as const;
export type PageCause = (typeof PAGE_CAUSES)[number];
/** FR-IDX-9: why an indexing job was interrupted — the panel's banner names it. */
export const INTERRUPT_CAUSES = [...PAGE_CAUSES, 'tab_closed', 'tab_reloaded', 'no_answer'] as const;
export type InterruptCause = (typeof INTERRUPT_CAUSES)[number];

/** Derived job state — FR-JOB-1. */
export type JobState =
  | 'cancelled'
  | 'paused'
  | 'interrupted'
  | 'blocked'
  | 'running'
  | 'needs_review'
  | 'done_with_errors'
  | 'done';

export type ItemStatus =
  // in progress
  | 'queued'
  | 'working'
  | 'waiting_dns'
  | 'manual_dns'
  | 'requesting'
  // waiting for the user
  | 'blocked_google'
  | 'blocked_cf'
  | 'outcome_unknown'
  // final, success
  | 'exists'
  | 'done'
  | 'requested'
  // final, error
  | 'failed'
  | 'error'
  | 'quota'
  | 'not_in_property'
  | 'invalid_url'
  // final, stopped
  | 'cancelled'
  | 'skipped';

/** Statuses the background engine picks up when `nextAttemptAt` is due. */
export const RUNNABLE: ReadonlySet<ItemStatus> = new Set(['queued', 'working', 'waiting_dns', 'manual_dns']);

/** Not finished yet: the job is still running while any item has one of these. */
export const IN_PROGRESS: ReadonlySet<ItemStatus> = new Set([...RUNNABLE, 'requesting']);

export const BLOCKED: ReadonlySet<ItemStatus> = new Set(['blocked_google', 'blocked_cf']);

export const ERROR_FINAL: ReadonlySet<ItemStatus> = new Set([
  'failed',
  'error',
  'quota',
  'not_in_property',
  'invalid_url',
]);

/** `nextAttemptAt` of items the engine must not pick up. */
export const NEVER = Number.MAX_SAFE_INTEGER;

/** FR-IDX-5 p. 3: what the content script reports for one URL (ADR-0008). */
export type IndexingOutcome = 'requested' | 'quota' | 'error' | 'not_in_property' | 'invalid_url';

/** FR-IDX-7: the user's choice for an outcome_unknown URL. */
export type UnknownAction = 'requested' | 'retry' | 'skip';

export interface LogEntry {
  at: number;
  step: string;
  outcome: string;
  isError?: boolean;
  /** Error text or a raw API response (trimmed, no credentials) — FR-JOB-2. */
  detail?: string;
}

export interface Job {
  id: string;
  kind: JobKind;
  control: JobControl;
  createdAt: number;
  updatedAt: number;
  total: number;
  /** Kind-specific job options (Google account, sitemap template, property, …). */
  params: Record<string, unknown>;
  /** FR-IDX-12 / ADR-0010: the validation of the reason's fix at the end of an indexing job with a reason. */
  validation?: Validation;
  /** FR-IDX-9: the cause of the last break that interrupted the job; none for a break of no known cause. */
  interruptedBy?: InterruptCause;
}

/**
 * ADR-0010 p. 5: what the content script reports for the validation step — before the click (`skipped`;
 * `not_ready` keeps it due) or after it.
 */
export type ValidationOutcome = 'skipped' | 'not_ready' | 'requested' | 'outcome_unknown';

/** ADR-0010 p. 2: `due` → `requesting` → `requested` / `outcome_unknown`; `skipped` — no click. */
export type ValidationState = 'due' | 'requesting' | 'requested' | 'outcome_unknown' | 'skipped';

export interface Validation {
  state: ValidationState;
  /** When the state was written; the panel's decisions name it (a state changed since is refused). */
  at: number;
  /** The tab the step runs in (ADR-0010 p. 4). */
  tabId?: number;
  /** The current offer: a message naming another one is refused. */
  offerId?: string;
  /** What the page showed, or a code (`nothing_requested`, `validation_recent`, `tab_closed`, `no_answer`). */
  detail?: string;
}

/** FR-IDX-2a / ADR-0010 p. 1: the reason whose fix the job validates at the end (`params.reason`). */
export function jobReason(job: Pick<Job, 'params'>): ReasonKey | undefined {
  const v = (job.params as Job['params'] | undefined)?.reason;
  return isReasonKey(v) ? v : undefined;
}

/** Job kinds whose steps call Google APIs (FR-AUTH-7); indexing works through the GSC page instead. */
export const NEEDS_GOOGLE: ReadonlySet<JobKind> = new Set(['domains', 'sitemaps']);

/** The Google account a job runs under (`params.google`, ADR-0004). */
export interface GoogleRef {
  sub: string;
  email?: string;
}

export function jobGoogle(job: Pick<Job, 'params'>): GoogleRef | undefined {
  // `params` may be missing in a record written by an older version.
  const g = (job.params as Job['params'] | undefined)?.google as Partial<GoogleRef> | undefined;
  return typeof g?.sub === 'string' && g.sub ? { sub: g.sub, email: g.email } : undefined;
}

/** FR-IDX-3 / ADR-0009: the Search Console property of an indexing job (`params.resource`, from the GSC tab). */
export function jobResource(job: Pick<Job, 'params'>): string | undefined {
  const v = (job.params as Job['params'] | undefined)?.resource;
  return typeof v === 'string' && v ? v : undefined;
}

/** FR-DOM-4 / FR-SET-4: a domain job's DNS wait limit (`params.dnsWaitMs`), copied from the settings at creation. */
export function jobDnsWait(job: Pick<Job, 'params'>): number | undefined {
  const v = (job.params as Job['params'] | undefined)?.dnsWaitMs;
  return typeof v === 'number' && v > 0 ? v : undefined;
}

/** ADR-0007: where a domain job adds domains that are in no Cloudflare connection; undefined — it does not. */
/** FR-DOM-10: the site records a domain job writes into the zones it adds. */
export interface SiteRecord {
  type: 'A' | 'CNAME';
  content: string;
  proxied: boolean;
}

export function jobSiteRecord(job: Pick<Job, 'params'>): SiteRecord | undefined {
  const v = (job.params as Job['params'] | undefined)?.siteRecord as Partial<SiteRecord> | undefined;
  return (v?.type === 'A' || v?.type === 'CNAME') && typeof v.content === 'string' && typeof v.proxied === 'boolean'
    ? { type: v.type, content: v.content, proxied: v.proxied }
    : undefined;
}

export function jobCreateZone(job: Pick<Job, 'params'>): { connectionId: string; accountId: string } | undefined {
  const v = (job.params as Job['params'] | undefined)?.createZone as
    | { connectionId?: unknown; accountId?: unknown }
    | undefined;
  return typeof v?.connectionId === 'string' && typeof v.accountId === 'string'
    ? { connectionId: v.connectionId, accountId: v.accountId }
    : undefined;
}

/** FR-DOM-12, ADR-0016: the job switches the nameservers of `ns_pending` domains at Namecheap. */
export function jobSwitchNs(job: Pick<Job, 'params'>): boolean {
  return (job.params as Job['params'] | undefined)?.switchNs === true;
}

export interface Item {
  id: string;
  jobId: string;
  /** Position in the user's input; reports and the panel keep this order. */
  seq: number;
  kind: JobKind;
  /** Domain, URL or "property + sitemap" pair, as the user entered it after normalization. */
  input: string;
  status: ItemStatus;
  /** Last started step; null before the first one. */
  step: string | null;
  /** Step to resume from on "retry errors" — FR-DOM-5. */
  failedStep: string | null;
  /** Consecutive transient failures of the current step. */
  attempt: number;
  nextAttemptAt: number;
  /** Set when sign-out parked a waiting item: where to resume after login (FR-AUTH-5). */
  resume?: { status: ItemStatus; nextAttemptAt: number };
  /** Signed out of Google while this item's step was running; `commit` parks its result (FR-AUTH-5). */
  authMark?: 'block';
  /** The lease that was running when the Google login was fixed; its late `blocked_google` runs again. */
  googleMark?: string;
  /** The lease that was running when a Cloudflare connection was saved; its late `blocked_cf` runs again (§8). */
  cfMark?: string;
  deadlineAt: number | null;
  leaseId: string | null;
  leaseUntil: number;
  /** Saved step results (TXT value, Cloudflare record id, sitemap status, …). */
  result: Record<string, unknown>;
  log: LogEntry[];
  updatedAt: number;
}
