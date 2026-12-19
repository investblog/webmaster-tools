/**
 * Steps of a sitemap job item — docs/spec.md FR-MAP-3/4: `submit` → `status`.
 * Errors follow the common table (FR-DOM-3): transient → retry, 401 → refresh/blocked_google, other
 * HTTP errors → failed with Google's answer in the log.
 */

import { type Item, type Job, jobGoogle } from '@shared/jobs/types';
import { decodePair } from '@shared/sitemaps';
import type { SearchConsole } from '@/providers/google/api/search-console';
import type { StepHandler } from './engine';
import { BlockedError, StepFailed, TransientError } from './errors';

const count = (v: string | number | undefined): number | undefined => (v === undefined ? undefined : Number(v));

type Sitemaps = Pick<SearchConsole, 'submitSitemap' | 'listSitemaps'>;

/** FR-AUTH-7: a step calls Google as its job's account; a job without one waits for the user. */
export function jobConsole<T>(
  getJob: (id: string) => Promise<Job | undefined>,
  sc: (sub: string) => T,
): (item: Item) => Promise<T> {
  return async (item) => {
    const job = await getJob(item.jobId);
    const ref = job && jobGoogle(job);
    if (!ref) throw new BlockedError('blocked_google');
    return sc(ref.sub);
  };
}

/** `scFor`: Search Console of the item's job account (FR-AUTH-7); throws BlockedError if it has none. */
export function sitemapStep(scFor: (item: Item) => Promise<Sitemaps>, now: () => number): StepHandler {
  return async (item: Item) => {
    const { siteUrl, feedpath } = decodePair(item.input);
    if (!siteUrl) throw new StepFailed('no_property', `No Search Console property for ${feedpath}`);
    const sc = await scFor(item);

    if (item.step !== 'status') {
      await sc.submitSitemap(siteUrl, feedpath); // resubmitting is not an error (FR-MAP-4)
      return { status: 'working', step: 'status', log: { at: now(), step: 'submit', outcome: 'submitted' } };
    }

    const entry = (await sc.listSitemaps(siteUrl)).find((s) => s.path === feedpath);
    // Just submitted but not listed yet: ask again later, within the transient retry limit.
    if (!entry) throw new TransientError(`${feedpath} is not listed in ${siteUrl} yet`);
    return {
      status: 'done',
      result: {
        lastSubmitted: entry.lastSubmitted,
        isPending: entry.isPending,
        errors: count(entry.errors),
        warnings: count(entry.warnings),
      },
      log: { at: now(), step: 'status', outcome: 'listed' },
    };
  };
}
