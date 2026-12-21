/**
 * FR-IDX-8a: a system notification for an indexing job that the quota paused a day ago. There is no
 * auto-resume (FR-IDX-8); the reminder only says the quota may be back and which two buttons go on.
 * Optional: it runs only while the user has granted `notifications` from the settings switch.
 */
import type { Item, Job } from '@shared/jobs/types';
import { jobResource } from '@shared/jobs/types';

/** When the quota resets is unknown (U-10): a whole day after the stop is safe either way. */
export const REMIND_AFTER_MS = 24 * 60 * 60 * 1000;
/** storage.local: job id → the `updatedAt` of the quota stop already reminded. */
export const REMINDED_KEY = 'quotaReminded';
/** Notification ids: `quota|<job id>|<property>` — a click needs no store after the worker slept. */
const PREFIX = 'quota|';

export interface Reminder {
  jobId: string;
  /** The latest `quota` URL's `updatedAt`: the moment this reminder is for. */
  at: number;
  property: string;
  /** URLs still to go: `quota` and `queued`. */
  left: number;
}

/** The jobs to remind now; pure. `reminded` — job id → the moment already reminded. */
export function dueReminders(
  jobs: readonly { job: Job; items: readonly Item[] }[],
  now: number,
  reminded: Readonly<Record<string, number>>,
): Reminder[] {
  const due: Reminder[] = [];
  for (const { job, items } of jobs) {
    if (job.kind !== 'indexing' || job.control !== 'paused') continue;
    const quota = items.filter((i) => i.status === 'quota');
    const property = jobResource(job);
    if (!quota.length || !property) continue;
    const at = Math.max(...quota.map((i) => i.updatedAt));
    // A stop already reminded, or older: retrying only the newest quota URL must not remind the older one.
    if (now - at < REMIND_AFTER_MS || (reminded[job.id] ?? -1) >= at) continue;
    const left = quota.length + items.filter((i) => i.status === 'queued').length;
    due.push({ jobId: job.id, at, property, left });
  }
  return due;
}

export const reminderId = (r: Pick<Reminder, 'jobId' | 'property'>) => `${PREFIX}${r.jobId}|${r.property}`;

/** The Search Console page of the property a reminder names (U-8), or null for another notification. */
export function reminderTarget(id: string): string | null {
  if (!id.startsWith(PREFIX)) return null;
  const rest = id.slice(PREFIX.length);
  const bar = rest.indexOf('|');
  if (bar < 0) return null;
  return `https://search.google.com/search-console?resource_id=${encodeURIComponent(rest.slice(bar + 1))}`;
}

/** A domain property reads as its host; a URL-prefix property as it is. */
export const propertyLabel = (property: string) => property.replace(/^sc-domain:/, '');

export interface ReminderDeps {
  granted(): Promise<boolean>;
  listJobs(): Promise<Job[]>;
  getItems(jobId: string): Promise<Item[]>;
  area: {
    get(key: string): Promise<Record<string, unknown>>;
    set(items: Record<string, unknown>): Promise<void>;
  };
  now(): number;
  show(r: Reminder): Promise<void>;
}

/**
 * One pass, on the pulse. The marker is written before anything is shown: a failed write (full storage,
 * FR-JOB-6) throws and shows nothing, rather than a reminder every minute.
 */
export async function remindQuota(d: ReminderDeps): Promise<void> {
  if (!(await d.granted())) return;
  const jobs = await d.listJobs();
  const paused = jobs.filter((j) => j.kind === 'indexing' && j.control === 'paused');
  const withItems = await Promise.all(paused.map(async (job) => ({ job, items: await d.getItems(job.id) })));
  const reminded = ((await d.area.get(REMINDED_KEY))[REMINDED_KEY] ?? {}) as Record<string, number>;
  const due = dueReminders(withItems, d.now(), reminded);
  const ids = new Set(jobs.map((j) => j.id));
  const kept = Object.fromEntries(Object.entries(reminded).filter(([id]) => ids.has(id)));
  if (!due.length && Object.keys(kept).length === Object.keys(reminded).length) return;
  for (const r of due) kept[r.jobId] = r.at;
  await d.area.set({ [REMINDED_KEY]: kept });
  for (const r of due) await d.show(r);
}
