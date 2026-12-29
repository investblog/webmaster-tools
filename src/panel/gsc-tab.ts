/**
 * ADR-0009 p. 2/8: the panel's commands to the content script of the active GSC tab. The tab is taken
 * once; its probe and its run go to that same tab.
 */

import { t } from '@shared/i18n';
import type { ReasonKey } from '@shared/indexing';
import { jobResource } from '@shared/jobs/types';
import { type JobSummary, send, type TabCommand, type TabResponses } from '@shared/messaging';

/** No content script answered in the active tab: not a GSC page, or one opened before the extension. */
export const NO_GSC = 'no_gsc';
/** Continue: the active tab is on another property than the job's (FR-IDX-9). */
export const OTHER_RESOURCE = 'other_resource';
/** IDX_RUN: a loop still runs in this tab (a pause, then Continue at once) — not a failure. */
export const RUNNING = 'running';

export interface GscTab {
  tabId: number;
  resource: string;
  /** FR-IDX-2a: the tab is on the page of this known reason. */
  reason: ReasonKey | null;
  /** FR-IDX-2a: the tab is on the page of this known reason under the report's filter (no URLs taken). */
  filtered?: ReasonKey;
  /** FR-IDX-4: the console's language when its quota and "Validate fix" texts are not captured. */
  otherLanguage?: string;
}

async function ask<T extends TabCommand>(tabId: number, command: T): Promise<TabResponses[T['type']]> {
  let reply: unknown;
  try {
    reply = await browser.tabs.sendMessage(tabId, command);
  } catch {
    throw new Error(NO_GSC);
  }
  if (!reply || typeof reply !== 'object') throw new Error(NO_GSC);
  return reply as TabResponses[T['type']];
}

/** The active tab of this window that passed the start check (FR-IDX-4); else throws its code. */
export async function probeTab(): Promise<GscTab> {
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  if (tab?.id === undefined) throw new Error(NO_GSC);
  const r = await ask(tab.id, { type: 'IDX_PROBE' });
  if (!r.ok) throw new Error(r.error);
  return {
    tabId: tab.id,
    resource: r.resource,
    reason: r.reason ?? null,
    ...(r.filtered && { filtered: r.filtered }),
    ...(r.otherLanguage && { otherLanguage: r.otherLanguage }),
  };
}

/** FR-IDX-2a: the URLs of the reason page open in that tab (read only); else throws its code. */
export async function readReason(tabId: number): Promise<{ reason: ReasonKey; resource: string; urls: string[] }> {
  const r = await ask(tabId, { type: 'IDX_REASON' });
  if (!r.ok) throw new Error(r.error);
  return { reason: r.reason, resource: r.resource, urls: r.urls };
}

/** IDX_RUN in that tab: the session opened and the loop goes on by itself; else throws its code. */
export async function runInTab(tabId: number, jobId: string): Promise<void> {
  const r = await ask(tabId, { type: 'IDX_RUN', jobId });
  if (!r.ok) throw new Error(r.error);
}

/**
 * FR-IDX-10, ADR-0009 p. 8: Continue of an indexing job. The tab is checked first — a wrong tab leaves the
 * job as it was (a paused one is not made active without a loop); then the job is made active and its tab
 * told to run it. `running`: a loop still goes in that tab — fine when it is this job's own (Pause and
 * Continue at once: the session went on), else said.
 */
export async function continueIndexing(
  job: Pick<JobSummary, 'id' | 'control' | 'params' | 'updatedAt'>,
): Promise<void> {
  const tab = await probeTab();
  if (tab.resource !== jobResource(job)) throw new Error(OTHER_RESOURCE);
  // Decided on the job as it was before the probe: if it changed meanwhile (paused again), it is refused.
  if (job.control !== 'active')
    await send({ type: 'JOB_CONTROL', jobId: job.id, control: 'active', seenAt: job.updatedAt });
  try {
    await runInTab(tab.tabId, job.id);
  } catch (e) {
    if (!(e instanceof Error && e.message === RUNNING)) throw e;
    const { jobs } = await send({ type: 'JOBS_LIST' });
    if (!jobs.find((j) => j.id === job.id)?.live) throw e;
  }
}

/** IDX_VAL_RUN: the tab is busy (a URL loop or a validation step runs in it) — said, Continue stays. */
export const TAB_BUSY = 'tab_busy';

/**
 * FR-IDX-12: Continue of a job whose validation is due — it presses "Validate fix" in the user's GSC. The
 * tab is checked first (a wrong one leaves the job as it was); JOB_VALIDATE gives the step to that tab and
 * makes the job active (no JOB_CONTROL before it: it would move `updatedAt` and the step be refused); then
 * the tab moves to the reason page and runs the step there.
 */
export async function continueValidation(job: Pick<JobSummary, 'id' | 'params' | 'updatedAt'>): Promise<void> {
  const tab = await probeTab();
  if (tab.resource !== jobResource(job)) throw new Error(OTHER_RESOURCE);
  const step = await send({ type: 'JOB_VALIDATE', jobId: job.id, tabId: tab.tabId, seenAt: job.updatedAt });
  const r = await ask(tab.tabId, { type: 'IDX_VAL_RUN', jobId: job.id, resource: step.resource, reason: step.reason });
  if (!r.ok) throw new Error(r.error === RUNNING ? TAB_BUSY : r.error);
}

/** Codes of the tab (self-check, IDX_START refusals) said in words; anything else as it came. */
export const TAB_CODES: ReadonlySet<string> = new Set([
  NO_GSC,
  RUNNING,
  TAB_BUSY,
  'no_resource',
  'resource_mismatch',
  'session_busy',
  'job_not_active',
  'storage_full',
  'session_lost',
  'not_reason_page',
]);

export function tabErrorText(e: unknown, resource = ''): string {
  const code = e instanceof Error ? e.message : String(e);
  if (code === OTHER_RESOURCE) return t('tabErr_other_resource', resource);
  if (code.startsWith('ui_changed'))
    return t('tabErr_ui_changed', code.slice('ui_changed'.length).replace(/^:\s*/, ''));
  return TAB_CODES.has(code) ? t(`tabErr_${code}`) : code;
}
