/**
 * Site Verification API — getToken and insert for a domain by DNS TXT (FR-DOM-3 `token`, `verify`).
 * Facts: docs/research/google-api-facts.md#site-verification-api--подтверждение-домена-через-dns-txt.
 */

import { LIMITS, RateLimiter } from '@shared/rate';
import { HttpError } from '@/background/errors';
import type { GoogleAuth } from './auth';

const BASE = 'https://www.googleapis.com/siteVerification/v1';

/** U-5, live 2026-12-12: the one answer that means "the TXT is not visible yet" (400, reason badRequest). */
const NOT_FOUND = 'The necessary verification token could not be found on your site.';

const domainSite = (domain: string) => ({ site: { type: 'INET_DOMAIN', identifier: domain } });

/** Is this the "record not visible" answer of insert? Matched on status and the parsed message. */
export function isTokenNotFound(e: unknown): boolean {
  if (!(e instanceof HttpError) || e.status !== 400) return false;
  try {
    return (JSON.parse(e.body) as { error?: { message?: string } }).error?.message === NOT_FOUND;
  } catch {
    return false;
  }
}

export class SiteVerification {
  private readonly limiter: RateLimiter;

  /** `limiter`: shared by all accounts — one OAuth client, one quota (ADR-0004). */
  constructor(
    private readonly auth: Pick<GoogleAuth, 'api'>,
    now: () => number = Date.now,
    limiter?: RateLimiter,
  ) {
    this.limiter = limiter ?? new RateLimiter(LIMITS.siteVerification, now);
  }

  /** The TXT value, already `google-site-verification=…` (U-4): it goes into DNS as is. */
  async getToken(domain: string): Promise<string> {
    await this.limiter.acquire();
    const res = await this.auth.api<{ token?: string } | null>(`${BASE}/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...domainSite(domain), verificationMethod: 'DNS_TXT' }),
    });
    // The answer is not quoted: it may echo what the request carried (NFR-SEC-1).
    if (!res?.token) throw new Error('getToken returned no token');
    return res.token;
  }

  /** `verified`, or `not_visible` when Google does not see the TXT yet; any other error is thrown. */
  async insert(domain: string): Promise<'verified' | 'not_visible'> {
    await this.limiter.acquire();
    try {
      await this.auth.api(`${BASE}/webResource?verificationMethod=DNS_TXT`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(domainSite(domain)),
      });
      return 'verified';
    } catch (e) {
      if (isTokenNotFound(e)) return 'not_visible';
      throw e;
    }
  }
}

/** A SiteVerification per Google account (its `sub`), all on one limiter (ADR-0004). */
export function siteVerifications(
  accounts: { account(sub: string): Pick<GoogleAuth, 'api'> },
  now: () => number = Date.now,
): (sub: string) => SiteVerification {
  const limiter = new RateLimiter(LIMITS.siteVerification, now);
  const made = new Map<string, SiteVerification>();
  return (sub) => {
    let sv = made.get(sub);
    if (!sv) {
      sv = new SiteVerification(accounts.account(sub), now, limiter);
      made.set(sub, sv);
    }
    return sv;
  };
}
