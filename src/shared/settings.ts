/**
 * Job settings — docs/spec.md FR-SET-4. Non-secret, in storage.local. A job copies them into its
 * params when it is created, so a change applies to new jobs only.
 */

export interface JobSettings {
  /** `{domain}` is replaced by the domain (FR-MAP). */
  sitemapTemplate: string;
  /** Random pause between indexing requests, seconds (FR-IDX). */
  indexPauseMinSec: number;
  indexPauseMaxSec: number;
  /** How long a domain waits for its TXT record to be visible, hours (FR-DOM-4). */
  dnsWaitHours: number;
}

export const DEFAULT_SETTINGS: JobSettings = {
  sitemapTemplate: 'https://{domain}/sitemap.xml',
  indexPauseMinSec: 20,
  indexPauseMaxSec: 60,
  dnsWaitHours: 72,
};

const KEY = 'jobSettings';

export type SettingsError = 'sitemapTemplate' | 'indexPause' | 'dnsWaitHours';

/** Which field is wrong, or null. Kept loose: only what would break a job. */
export function validateSettings(s: JobSettings): SettingsError | null {
  const probe = s.sitemapTemplate.replaceAll('{domain}', 'example.com');
  if (!s.sitemapTemplate.includes('{domain}') || !URL.canParse(probe) || !/^https?:\/\//.test(probe)) {
    return 'sitemapTemplate';
  }
  const { indexPauseMinSec: min, indexPauseMaxSec: max } = s;
  if (!Number.isFinite(min) || !Number.isFinite(max) || min < 1 || max < min || max > 3600) return 'indexPause';
  if (!Number.isFinite(s.dnsWaitHours) || s.dnsWaitHours < 1 || s.dnsWaitHours > 24 * 14) return 'dnsWaitHours';
  return null;
}

export interface Area {
  get(key: string): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
}

export async function loadSettings(area: Area): Promise<JobSettings> {
  const stored = (await area.get(KEY))[KEY] as Partial<JobSettings> | undefined;
  const merged = { ...DEFAULT_SETTINGS, ...stored };
  return validateSettings(merged) ? DEFAULT_SETTINGS : merged;
}

export async function saveSettings(area: Area, s: JobSettings): Promise<void> {
  const error = validateSettings(s);
  if (error) throw new Error(error);
  await area.set({ [KEY]: s });
}
