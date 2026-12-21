export interface ParsedDomains {
  /** Unique hostnames in input order, lowercase, IDN as punycode. */
  domains: string[];
  /** Non-empty input lines that are not a hostname. */
  invalid: string[];
}

const HOSTNAME = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9-]{2,63}$/;

/** Normalizes one entry ("https://Пример.рф/path", "example.com:8080") to a hostname, or null. */
export function normalizeDomain(input: string): string | null {
  const raw = input.trim();
  if (!raw) return null;
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `http://${raw}`);
    const host = url.hostname.replace(/\.$/, '');
    return HOSTNAME.test(host) ? host : null;
  } catch {
    return null;
  }
}

/**
 * FR-DOM-1: a CSV file gives its first column only — one cell per line, without its quotes. Other
 * columns (registrar, notes) would otherwise read as domains or invalid lines.
 */
export function csvFirstColumn(text: string): string {
  return text
    .split(/\r?\n/)
    .map((line) => {
      const cell = line.trimStart().startsWith('"')
        ? (/^\s*"((?:[^"]|"")*)"/.exec(line)?.[1] ?? '').replaceAll('""', '"')
        : (line.split(/[,;\t]/)[0] ?? '');
      return cell.trim();
    })
    .join('\n');
}

/** Second-level labels under which a third level is still a registrable domain (`example.co.uk`). */
const SECOND_LEVELS = new Set(['co', 'com', 'net', 'org', 'edu', 'gov', 'ac', 'me']);

/**
 * ADR-0007 p. 2: may this name become a Cloudflare zone — a root domain, not a subdomain? Two labels,
 * or three with a known second level (Cloudflare Tools' rule; no public suffix list).
 */
export function isRootDomain(domain: string): boolean {
  const labels = domain.split('.');
  return labels.length === 2 || (labels.length === 3 && SECOND_LEVELS.has(labels[1] as string));
}

/** `blog.example.com` → `blog.example.com`, `example.com` (never a bare TLD). Our algorithm. */
export function zoneCandidates(domain: string): string[] {
  const labels = domain.toLowerCase().replace(/\.$/, '').split('.');
  const out: string[] = [];
  for (let i = 0; i <= labels.length - 2; i++) out.push(labels.slice(i).join('.'));
  return out;
}

const IPV4 = /^(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)$/;

/**
 * FR-DOM-10: the site address of a domain job — an IPv4 address (`A`) or a bare host name (`CNAME`,
 * punycoded); null for anything else (a URL, a port, IPv6, an empty string).
 */
export function parseSiteAddress(input: string): { type: 'A' | 'CNAME'; content: string } | null {
  const raw = input.trim();
  if (IPV4.test(raw)) return { type: 'A', content: raw };
  if (!raw || /[/\\:@?#\s]/.test(raw)) return null;
  const host = normalizeDomain(raw);
  // The URL parser reads "127.10" or "0x7f.1" as an IPv4 address: only the dotted form above is one.
  return host && !/^[\d.]+$/.test(host) ? { type: 'CNAME', content: host } : null;
}

/** FR-DOM-10: a CNAME onto one of the job's domains or its www — Cloudflare refuses a name onto itself. */
export function cnameOntoJob(site: { type: string; content: string }, domains: readonly string[]): boolean {
  return site.type === 'CNAME' && domains.some((d) => site.content === d || site.content === `www.${d}`);
}

/** Parses a pasted list: one entry per line, or separated by spaces, commas or semicolons. */
export function parseDomainList(text: string): ParsedDomains {
  const seen = new Set<string>();
  const invalid: string[] = [];
  for (const entry of text.split(/[\s,;]+/)) {
    if (!entry) continue;
    const domain = normalizeDomain(entry);
    if (domain) seen.add(domain);
    else invalid.push(entry);
  }
  return { domains: [...seen], invalid };
}
