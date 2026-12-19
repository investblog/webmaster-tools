/**
 * Search Console API (webmasters v3) — sites.list, sites.add, sitemaps.submit, sitemaps.list.
 * Facts: docs/research/google-api-facts.md#search-console-api-webmasters-v3.
 */

import { LIMITS, RateLimiter } from '@shared/rate';
import type { Site } from '@shared/sitemaps';
import type { GoogleAuth } from './auth';

const BASE = 'https://www.googleapis.com/webmasters/v3';

/** Fields of the Sitemap resource we report (FR-MAP-3). */
export interface SitemapInfo {
  path: string;
  lastSubmitted?: string;
  isPending?: boolean;
  errors?: string | number;
  warnings?: string | number;
}

const site = (siteUrl: string) => `${BASE}/sites/${encodeURIComponent(siteUrl)}`;

export class SearchConsole {
  private readonly limiter: RateLimiter;

  /** `limiter`: shared by all accounts — one OAuth client is one Google project, one quota (ADR-0004). */
  constructor(
    private readonly auth: Pick<GoogleAuth, 'api'>,
    now: () => number = Date.now,
    limiter?: RateLimiter,
  ) {
    this.limiter = limiter ?? new RateLimiter(LIMITS.searchConsole, now);
  }

  async listSites(): Promise<Site[]> {
    await this.limiter.acquire();
    const res = await this.auth.api<{ siteEntry?: Site[] } | null>(`${BASE}/sites`);
    return res?.siteEntry ?? [];
  }

  /** sites.add: PUT without a body; 204, also when the property is already there (U-6, live 2026-12-12). */
  async addSite(siteUrl: string): Promise<void> {
    await this.limiter.acquire();
    await this.auth.api(site(siteUrl), { method: 'PUT' });
  }

  /** PUT without a body; resubmitting is not an error (FR-MAP-4). */
  async submitSitemap(siteUrl: string, feedpath: string): Promise<void> {
    await this.limiter.acquire();
    await this.auth.api(`${site(siteUrl)}/sitemaps/${encodeURIComponent(feedpath)}`, { method: 'PUT' });
  }

  async listSitemaps(siteUrl: string): Promise<SitemapInfo[]> {
    await this.limiter.acquire();
    const res = await this.auth.api<{ sitemap?: SitemapInfo[] } | null>(`${site(siteUrl)}/sitemaps`);
    return res?.sitemap ?? [];
  }
}

/** A SearchConsole per Google account (its `sub`), all on one limiter (ADR-0004). */
export function searchConsoles(
  accounts: { account(sub: string): Pick<GoogleAuth, 'api'> },
  now: () => number = Date.now,
): (sub: string) => SearchConsole {
  const limiter = new RateLimiter(LIMITS.searchConsole, now);
  const made = new Map<string, SearchConsole>();
  return (sub) => {
    let sc = made.get(sub);
    if (!sc) {
      sc = new SearchConsole(accounts.account(sub), now, limiter);
      made.set(sub, sc);
    }
    return sc;
  };
}
