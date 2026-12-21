/**
 * Namecheap API — ADR-0016, FR-SET-3c, FR-DOM-12. Facts: docs/research/registrars.md.
 *
 * Every call is a form POST, so the key is never in a URL (the docs show GET; POST answered the same,
 * live 2026-12-21). Namecheap answers HTTP 200 even to a refusal: the outcome is `Status` in the XML,
 * read here by plain matching — a service worker has no DOMParser. The host is an optional permission:
 * nothing is sent while it is not granted. The key is masked in whatever a call throws (NFR-SEC-1).
 */

import { NAMECHEAP } from '@shared/links';
import { LIMITS, RateLimiter } from '@shared/rate';
import { maskSecrets, redactSecrets } from '@/background/errors';
import { type Fetch, requestText } from '@/background/http';

const API = 'https://api.namecheap.com/xml.response';
/** Cloudflare's trace on Namecheap's own host: the caller's address as Namecheap sees it (ADR-0016). */
const TRACE = 'https://api.namecheap.com/cdn-cgi/trace';
/** The optional host the wizard asks for (NFR-PERM). */
export const NAMECHEAP_ORIGIN = NAMECHEAP.origin;
/** `domains.getList` takes 10…100 (101 → 2013275 "Parameter PageSize is OutOfRange", live 2026-12-21). */
const PAGE_SIZE = 100;
/** A bound on the pages of one account's list: 10 000 domains. */
const MAX_PAGES = 100;

export interface NcCredential {
  /** The account's user name: Namecheap's `ApiUser` and `UserName` alike. */
  user: string;
  key: string;
  /** Sent as `ClientIp`; Namecheap checks its form only, the whitelist checks the source address. */
  clientIp: string;
}

/** The host is not granted: nothing was sent (ADR-0016 p. 2). */
export const NC_NO_ACCESS = 'no_access';

/** A refusal in Namecheap's own answer: `code` is its error number (or one of ours, above). */
export class NamecheapError extends Error {
  constructor(
    readonly code: string,
    readonly text: string,
  ) {
    super(`Namecheap ${code}: ${text}`);
    this.name = 'NamecheapError';
  }
}

/** FR-SET-3c: what a refusal means for the user. */
export type NcRefusal = 'key' | 'ip' | 'user' | 'access' | 'other';

const REFUSALS: Record<string, NcRefusal> = {
  '1011102': 'key',
  '1010102': 'key',
  '1011150': 'ip',
  '1017150': 'ip',
  '1017105': 'ip',
  '1016103': 'user',
  '1019103': 'user',
  '1017103': 'user',
  '1017101': 'user',
  [NC_NO_ACCESS]: 'access',
};

export function refusal(e: NamecheapError): NcRefusal {
  return REFUSALS[e.code] ?? 'other';
}

/** "Domain not found" / "Domain is not associated with your account" (`domains.dns.*`). */
export const isNotInAccount = (e: unknown): boolean =>
  e instanceof NamecheapError && (e.code === '2019166' || e.code === '2016166');

const IPV4 = /^(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)$/;
export const isIpv4 = (s: string): boolean => IPV4.test(s);

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
function decode(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const n = e[1] === 'x' || e[1] === 'X' ? Number.parseInt(e.slice(2), 16) : Number(e.slice(1));
      return Number.isFinite(n) ? String.fromCodePoint(n) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

/** The value of `name` in the first tag `<tag …>` of `xml`. */
function attr(xml: string, tag: string, name: string): string | undefined {
  const open = xml.match(new RegExp(`<${tag}\\b[^>]*>`))?.[0];
  const v = open?.match(new RegExp(`\\b${name}="([^"]*)"`))?.[1];
  return v === undefined ? undefined : decode(v);
}

/**
 * The answer's body when `Status="OK"`; otherwise its first error as a NamecheapError. A body that is not
 * an `ApiResponse` at all (an HTML page) is refused as `unknown`.
 */
export function readAnswer(xml: string): string {
  const status = attr(xml, 'ApiResponse', 'Status');
  if (status === 'OK') return xml;
  const error = xml.match(/<Error\b[^>]*\bNumber="([^"]*)"[^>]*>([^<]*)<\/Error>/);
  if (error) throw new NamecheapError(decode(error[1] ?? ''), decode(error[2] ?? '').trim());
  throw new NamecheapError('unknown', status ? `Status ${status}` : 'Not a Namecheap API answer');
}

/** FR-DOM-12: `SLD` is the first label, `TLD` the rest (`example.co.uk` → `example` + `co.uk`). */
export function splitDomain(domain: string): { SLD: string; TLD: string } {
  const d = domain.toLowerCase().replace(/\.$/, '');
  const i = d.indexOf('.');
  if (i < 1 || i === d.length - 1) throw new Error(`Not a domain: ${domain}`);
  return { SLD: d.slice(0, i), TLD: d.slice(i + 1) };
}

/** The same nameservers, in any order and case. */
export function sameNameservers(a: readonly string[], b: readonly string[]): boolean {
  const norm = (l: readonly string[]) => [...new Set(l.map((s) => s.toLowerCase().replace(/\.$/, '')))].sort();
  const x = norm(a);
  const y = norm(b);
  return x.length === y.length && x.every((s, i) => s === y[i]);
}

export interface NcNameservers {
  /** `IsUsingOurDNS`: the domain is on Namecheap's own DNS. */
  namecheapDns: boolean;
  nameservers: string[];
}

export class NamecheapClient {
  /** One limiter per user: Namecheap counts per key (NFR-LIM). */
  private readonly limiters = new Map<string, RateLimiter>();

  constructor(
    /** Whether the optional host is granted (browser.permissions.contains). */
    private readonly granted: () => Promise<boolean>,
    private readonly fetchImpl: Fetch = (...args) => fetch(...args),
    private readonly now: () => number = Date.now,
  ) {}

  private limiter(user: string): RateLimiter {
    const id = user.toLowerCase();
    let l = this.limiters.get(id);
    if (!l) {
      l = new RateLimiter(LIMITS.namecheap, this.now);
      this.limiters.set(id, l);
    }
    return l;
  }

  /** One API command; the answer's body, or the refusal as NamecheapError. */
  async call(cred: NcCredential, command: string, params: Record<string, string> = {}): Promise<string> {
    if (!(await this.granted())) throw new NamecheapError(NC_NO_ACCESS, 'No access to api.namecheap.com');
    await this.limiter(cred.user).acquire();
    const body = new URLSearchParams({
      ApiUser: cred.user,
      ApiKey: cred.key,
      UserName: cred.user,
      ClientIp: cred.clientIp,
      Command: command,
      ...params,
    });
    try {
      const xml = await requestText(API, { method: 'POST', body }, this.fetchImpl, [cred.key]);
      return readAnswer(maskSecrets(xml, [cred.key]));
    } catch (e) {
      throw redactSecrets(e, cred.key);
    }
  }

  /** One page of the account's domains (FR-SET-3c check, FR-DOM-12 lists). */
  async domainsPage(cred: NcCredential, page: number): Promise<{ names: string[]; total: number }> {
    const xml = await this.call(cred, 'namecheap.domains.getList', { PageSize: String(PAGE_SIZE), Page: String(page) });
    const names = [...xml.matchAll(/<Domain\b[^>]*\bName="([^"]*)"/g)].map((m) => decode(m[1] ?? '').toLowerCase());
    const total = Number(xml.match(/<TotalItems>(\d+)<\/TotalItems>/)?.[1] ?? names.length);
    return { names, total };
  }

  /** All the account's domains, lower case. */
  async listDomains(cred: NcCredential): Promise<string[]> {
    const out: string[] = [];
    for (let page = 1; page <= MAX_PAGES; page++) {
      const { names, total } = await this.domainsPage(cred, page);
      out.push(...names);
      if (names.length === 0 || out.length >= total) break;
    }
    return out;
  }

  /** `namecheap.domains.dns.getList`: where the domain's DNS points now. */
  async nameservers(cred: NcCredential, domain: string): Promise<NcNameservers> {
    const xml = await this.call(cred, 'namecheap.domains.dns.getList', splitDomain(domain));
    return {
      namecheapDns: attr(xml, 'DomainDNSGetListResult', 'IsUsingOurDNS')?.toLowerCase() === 'true',
      nameservers: [...xml.matchAll(/<Nameserver>([^<]*)<\/Nameserver>/g)].map((m) => decode(m[1] ?? '').trim()),
    };
  }

  /** `namecheap.domains.dns.setCustom`: points the domain to `nameservers`. */
  async setNameservers(cred: NcCredential, domain: string, nameservers: readonly string[]): Promise<void> {
    const xml = await this.call(cred, 'namecheap.domains.dns.setCustom', {
      ...splitDomain(domain),
      Nameservers: nameservers.join(','),
    });
    if (attr(xml, 'DomainDNSSetCustomResult', 'Updated')?.toLowerCase() !== 'true') {
      throw new NamecheapError('not_updated', 'Namecheap did not confirm the change (Updated is not true)');
    }
  }

  /** The IPv4 Namecheap sees for this browser; null when the trace does not say (ADR-0016). */
  async myIp(): Promise<string | null> {
    if (!(await this.granted())) throw new NamecheapError(NC_NO_ACCESS, 'No access to api.namecheap.com');
    let text: string;
    try {
      text = await requestText(TRACE, {}, this.fetchImpl);
    } catch {
      return null;
    }
    const ip = text.match(/^ip=(.*)$/m)?.[1]?.trim() ?? '';
    return isIpv4(ip) ? ip : null;
  }
}
