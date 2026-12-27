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

/** The `Sitemap:` lines of the origin's robots.txt that stay on one of `origins`; [] when it gives none. */
async function robotsSitemaps(
  origin: string,
  origins: readonly string[],
  fetchFn: typeof fetch,
  signal?: AbortSignal,
): Promise<string[]> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ROBOTS_TIMEOUT_MS);
  const stop = () => ctrl.abort();
  signal?.addEventListener('abort', stop);
  try {
    const res = await fetchFn(`${origin}/robots.txt`, { redirect: 'follow', signal: ctrl.signal });
    // A robots.txt that redirects elsewhere is that other origin's: it is read in its own turn.
    if (!res.ok || sitemapOrigin(res.url || `${origin}/`) !== origin) {
      await res.body?.cancel().catch(() => {});
      return [];
    }
    const text = (await res.text()).slice(0, ROBOTS_BYTES);
    const lines = [...text.matchAll(/^[ \t]*sitemap[ \t]*:[ \t]*(\S+)/gim)].map((m) => m[1] as string);
    const ours = lines.filter((loc) => {
      const o = sitemapOrigin(loc);
      return o !== null && origins.includes(o);
    });
    return [...new Set(ours)].slice(0, ROBOTS_SITEMAPS);
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', stop);
  }
}

const complete = (r: SitemapLoad) => r.errors.length === 0 && !r.truncated;

/**
 * Finds and reads the site's sitemap: robots.txt of `B`, then of `www.B`, then `/sitemap.xml` on each;
 * the first that gives URLs wins. A sitemap robots.txt names must be read whole; a guessed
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
    const named = await robotsSitemaps(origin, origins, fetchFn, signal);
    if (signal?.aborted) return undefined;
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
