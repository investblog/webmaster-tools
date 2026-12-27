/**
 * FR-IDX-2b, the site's sitemap: where "Check URLs" looks for the property's sitemap, and how a URL of
 * the list stands against it. Only a complete read is compared (an error or the URL limit — nothing is
 * said about any URL).
 */

import { loadSitemap, type SitemapLoad, sitemapOrigin } from './indexing';
import { propertyHost } from './sitemaps';

/** robots.txt `Sitemap:` lines read, at most. */
export const ROBOTS_SITEMAPS = 5;
const ROBOTS_TIMEOUT_MS = 15_000;
const ROBOTS_BYTES = 512 * 1024;

/** The property's site: its host without a leading `www.`; null when it cannot have an https origin. */
export function siteHost(property: string): string | null {
  let host: string;
  try {
    host = propertyHost(property).toLowerCase();
  } catch {
    return null;
  }
  const bare = host.replace(/^www\./, '');
  return sitemapOrigin(`https://${bare}/`) && sitemapOrigin(`https://www.${bare}/`) ? bare : null;
}

/** The two origins the sitemap is looked for on, apex first. */
export function siteOrigins(host: string): [string, string] {
  return [`https://${host}`, `https://www.${host}`];
}

/** Whether the URL is on the site (`B` or `www.B`): only those are compared with its sitemap. */
export function onSite(host: string, url: string): boolean {
  if (!URL.canParse(url)) return false;
  const h = new URL(url).hostname;
  return h === host || h === `www.${host}`;
}

export type SiteSitemap =
  | { ok: true; source: string; urls: ReadonlySet<string> }
  | { ok: false; why: 'none' }
  | { ok: false; why: 'partial'; source: string };

/** A URL against the sitemap: listed → null; the same page under another address; or absent. */
export type SitemapMark = { mark: 'absent' } | { mark: 'other'; listed: string };

export function sitemapMark(host: string, urls: ReadonlySet<string>, url: string): SitemapMark | null {
  if (!onSite(host, url) || urls.has(new URL(url).href)) return null;
  for (const protocol of ['https:', 'http:']) {
    for (const hostname of [host, `www.${host}`]) {
      const v = new URL(url);
      v.protocol = protocol;
      v.hostname = hostname;
      if (urls.has(v.href)) return { mark: 'other', listed: v.href };
    }
  }
  return { mark: 'absent' };
}

/**
 * The `Sitemap:` lines of the origin's robots.txt (none when it gives none). `dropped`: a line that cannot
 * be read here — on another origin, not https, or past the first `ROBOTS_SITEMAPS` — so what is read is
 * not the whole sitemap.
 */
async function robotsSitemaps(
  origin: string,
  origins: readonly string[],
  fetchFn: typeof fetch,
  signal?: AbortSignal,
): Promise<{ named: string[]; dropped: boolean }> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ROBOTS_TIMEOUT_MS);
  const stop = () => ctrl.abort();
  signal?.addEventListener('abort', stop);
  const none = { named: [], dropped: false };
  try {
    const res = await fetchFn(`${origin}/robots.txt`, { redirect: 'follow', signal: ctrl.signal });
    // A robots.txt that redirects elsewhere is that other origin's: it is read in its own turn.
    if (!res.ok || sitemapOrigin(res.url || `${origin}/`) !== origin) {
      await res.body?.cancel().catch(() => {});
      return none;
    }
    const text = (await res.text()).slice(0, ROBOTS_BYTES);
    const lines = [...new Set([...text.matchAll(/^[ \t]*sitemap[ \t]*:[ \t]*(\S+)/gim)].map((m) => m[1] as string))];
    const ours = lines.filter((loc) => {
      const o = sitemapOrigin(loc);
      return o !== null && origins.includes(o);
    });
    const named = ours.slice(0, ROBOTS_SITEMAPS);
    return { named, dropped: named.length < lines.length };
  } catch {
    return none;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', stop);
  }
}

const complete = (r: SitemapLoad) => r.errors.length === 0 && !r.truncated;

/**
 * Finds and reads the site's sitemap: robots.txt of `B`, then of `www.B`, then `/sitemap.xml` on each;
 * the first that gives URLs wins. Every sitemap robots.txt names must be read whole; a guessed
 * `/sitemap.xml` that is not there is passed over. undefined when `signal` stopped it.
 */
export async function readSiteSitemap(
  host: string,
  fetchFn: typeof fetch = (input, init) => fetch(input, init),
  signal?: AbortSignal,
): Promise<SiteSitemap | undefined> {
  const origins = siteOrigins(host);
  const readAll = async (addresses: readonly string[], named: boolean): Promise<SiteSitemap | null> => {
    const urls = new Set<string>();
    for (const address of addresses) {
      const r = await loadSitemap(address, fetchFn, signal);
      if (signal?.aborted) return null;
      if (!named && r.urls.length === 0) return null; // a guess that is not there
      if (!complete(r)) return { ok: false, why: 'partial', source: address };
      for (const u of r.urls) urls.add(u);
    }
    return urls.size ? { ok: true, source: addresses.join(' '), urls } : null;
  };
  for (const origin of origins) {
    const { named, dropped } = await robotsSitemaps(origin, origins, fetchFn, signal);
    if (signal?.aborted) return undefined;
    // The site names sitemaps this check cannot read all of: a URL may be in the one left out.
    if (dropped) return { ok: false, why: 'partial', source: `${origin}/robots.txt` };
    const found = named.length ? await readAll(named, true) : null;
    if (signal?.aborted) return undefined;
    if (found) return found;
  }
  for (const origin of origins) {
    const found = await readAll([`${origin}/sitemap.xml`], false);
    if (signal?.aborted) return undefined;
    if (found) return found;
  }
  return { ok: false, why: 'none' };
}
