/**
 * The tab the panel opens on — docs/spec.md §8 (owner's choice 2026-12-16, "by state"): a job going
 * or finished within a day → Jobs; else nothing connected → Connections; else Domains.
 */

import type { JobState } from '@shared/jobs/types';

/** A job counts as recent this long after its last change. */
export const RECENT_JOB_MS = 24 * 60 * 60 * 1000;

const FINISHED: JobState[] = ['done', 'done_with_errors', 'cancelled'];

export interface StartState {
  /** Google accounts in the list (signed in or not) plus Cloudflare connections. */
  connected: number;
  /** `activeAt`: the last change to the job or its items (JobSummary). */
  jobs: { state: JobState; activeAt: number }[];
  now: number;
}

export function startTab(s: StartState): 'jobs' | 'connections' | 'domains' {
  // A job that is going (or waits for the user) matters most, connected or not (indexing needs no login).
  if (s.jobs.some((j) => !FINISHED.includes(j.state) || s.now - j.activeAt < RECENT_JOB_MS)) return 'jobs';
  if (s.connected === 0) return 'connections';
  return 'domains';
}
