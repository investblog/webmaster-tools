/**
 * ADR-0018: what of a domain's records on Namecheap's DNS goes into its Cloudflare zone before the
 * nameservers are switched — or why the switch is held. Pure: no calls, so every rule is tested on its
 * own. The plan names records by type and name only; their contents never reach the log.
 */

import { type CfNewRecord, type CfRecord, unquoteTxt } from '@/providers/cloudflare/client';
import type { NcHost, NcHosts } from '@/providers/namecheap/client';

/** Why the switch is held (ADR-0018 p. 6); the last three are decided by the step, not here. */
export type HoldReason = 'dns_elsewhere' | 'not_portable' | 'mail' | 'import_failed' | 'too_many' | 'no_connection';

export type ImportPlan =
  | { kind: 'hold'; reason: 'not_portable' | 'mail' | 'too_many'; detail: string }
  | {
      kind: 'copy';
      posts: CfNewRecord[];
      /** What was left out and why, by type and name: already in the zone, a parking redirect. */
      left: string[];
    };

/** Cloudflare's batch takes 200 records per action on Free, and a new Free zone holds 200. */
export const MAX_COPY = 200;
/**
 * p. 4: the `EmailType` values whose mail is all in the rows — none given, or the MX of a provider
 * (`setHosts`). Any other value (`FWD`, `OX`, `MXE`, or one not documented) is Namecheap's mail.
 */
const OWN_MAIL = new Set(['', 'MX', 'NONE']);
const REDIRECTS = new Set(['URL', 'URL301', 'FRAME']);
/** The records that carry a site: the zone's own win on their name (p. 5). */
const SITE = new Set(['A', 'AAAA', 'CNAME']);
/** The parking page's host, from the dashboard, not the docs (U-29): nothing wider counts as parking. */
const PARKING_HOST = 'parkingpage.namecheap.com';

const bare = (s: string): string => s.trim().replace(/\.$/, '').toLowerCase();
const under = (host: string, apex: string): boolean => host === apex || host.endsWith(`.${apex}`);

/**
 * Namecheap's names are relative: `@` is the domain, `www` is `www.<domain>`. A name ending in a dot is
 * absolute (as in a zone file) and kept only under the domain. Null — an empty name, or an absolute one
 * elsewhere: not copied, so the switch is held.
 */
export function recordName(host: string, domain: string): string | null {
  const raw = host.trim();
  if (raw === '@') return domain;
  const h = bare(raw);
  if (h === '') return null;
  if (raw.endsWith('.')) return under(h, domain) ? h : null;
  return `${h}.${domain}`;
}

/** The name as the log shows it: `@`, or the part before the domain. */
const shortName = (name: string, domain: string): string =>
  name === domain ? '@' : name.endsWith(`.${domain}`) ? name.slice(0, -domain.length - 1) : name;

const ttlOf = (ttl: number | undefined): number => (ttl !== undefined && ttl >= 60 && ttl <= 86400 ? ttl : 1);

/** `0 issue "ca.example"` → CAA data; null when the address is not in that form. */
function caa(address: string): CfNewRecord['data'] | null {
  const m = address.trim().match(/^(\d{1,3})\s+([a-z0-9]+)\s+(?:"(.*)"|(\S.*))$/i);
  if (!m) return null;
  const flags = Number(m[1]);
  if (flags > 255) return null;
  return { flags, tag: (m[2] ?? '').toLowerCase(), value: m[3] ?? m[4] ?? '' };
}

/** One host as a Cloudflare record (p. 3); `skip` for NS on the apex; null when it has no equivalent. */
export function mapHost(host: NcHost, domain: string): CfNewRecord | 'skip' | null {
  const name = recordName(host.name, domain);
  const ttl = ttlOf(host.ttl);
  const address = host.address.trim();
  if (!address || !name) return null;
  switch (host.type) {
    case 'A':
    case 'AAAA':
    case 'TXT':
      return { type: host.type, name, content: address, ttl };
    case 'CNAME':
    case 'ALIAS':
      // Cloudflare flattens a CNAME at the apex on every plan: Namecheap's ALIAS is that.
      return { type: 'CNAME', name, content: bare(address), ttl };
    case 'MX':
      return host.mxPref === undefined
        ? null
        : { type: 'MX', name, content: bare(address), priority: host.mxPref, ttl };
    case 'CAA': {
      const data = caa(address);
      return data ? { type: 'CAA', name, data, ttl } : null;
    }
    case 'NS':
      return name === domain ? 'skip' : { type: 'NS', name, content: bare(address), ttl };
    default:
      return null;
  }
}

/** The host a redirect points to; null when the address is not a URL. */
function redirectHost(address: string): string | null {
  const a = address.trim();
  try {
    return bare(new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(a) ? a : `http://${a}`).hostname);
  } catch {
    return null;
  }
}

/**
 * p. 4: Namecheap's own page and nothing else — every redirect to the domain itself, every CNAME/ALIAS
 * to the parking page's host, no A/AAAA/MX/NS. The parking rows are undocumented (U-29): anything else
 * is not parked, and its redirects hold the switch.
 */
export function isParked(hosts: readonly NcHost[], domain: string): boolean {
  return hosts.every((h) => {
    if (REDIRECTS.has(h.type)) {
      const to = redirectHost(h.address);
      return to !== null && under(to, domain);
    }
    if (h.type === 'CNAME' || h.type === 'ALIAS') return bare(h.address) === PARKING_HOST;
    return h.type === 'TXT' || h.type === 'CAA';
  });
}

/**
 * Type, name and content (and an MX's priority), as compared for "already there": TXT unquoted, names and
 * hosts in any case.
 */
function sameKey(type: string, name: string, content: string, priority?: number): string {
  const c = type === 'TXT' ? unquoteTxt(content) : type === 'CAA' ? content.trim() : bare(content);
  return `${type}|${bare(name)}|${c}${type === 'MX' ? `|${priority ?? ''}` : ''}`;
}

const contentOf = (r: CfNewRecord): string =>
  r.data ? `${r.data.flags} ${r.data.tag} "${r.data.value}"` : (r.content ?? '');

/** A host as the log names it: type and the name Namecheap gave (`?` for none). */
const hostLabel = (host: NcHost, apex: string): string => {
  const name = recordName(host.name, apex);
  return `${host.type || '?'} ${name ? shortName(name, apex) : host.name.trim() || '?'}`;
};

/** The records of a plan for the log: type and short name, never the content. */
export function describe(records: readonly CfNewRecord[], domain: string): string {
  return records.map((r) => `${r.type} ${shortName(r.name, domain)}`).join(', ');
}

/**
 * ADR-0018 p. 3–5: the records to copy into a zone that already has `zone`, or why the switch is held.
 * Every unportable row is named; the zone's own records win, an identical one is not added again.
 */
export function planImport(domain: string, answer: NcHosts, zone: readonly CfRecord[]): ImportPlan {
  const apex = bare(domain);
  const emailType = (answer.emailType ?? '').toUpperCase();
  if (!OWN_MAIL.has(emailType)) return { kind: 'hold', reason: 'mail', detail: `EmailType ${emailType}` };
  const left: string[] = [];
  const unportable: string[] = [];
  const mapped: CfNewRecord[] = [];
  const parked = isParked(answer.hosts, apex);
  for (const host of answer.hosts) {
    const label = hostLabel(host, apex);
    if (REDIRECTS.has(host.type)) {
      if (parked) left.push(`${label} (parking)`);
      else unportable.push(label);
      continue;
    }
    const record = mapHost(host, apex);
    if (record === 'skip') continue;
    if (record === null) unportable.push(label);
    else mapped.push(record);
  }
  if (unportable.length) return { kind: 'hold', reason: 'not_portable', detail: unportable.join(', ') };

  const seen = new Set(zone.map((r) => sameKey(r.type, r.name, r.content, r.priority)));
  const siteNames = new Set(zone.filter((r) => SITE.has(r.type)).map((r) => bare(r.name)));
  const posts: CfNewRecord[] = [];
  for (const r of mapped) {
    const short = `${r.type} ${shortName(r.name, apex)}`;
    if (SITE.has(r.type) && siteNames.has(bare(r.name))) {
      left.push(`${short} (the zone has its own)`);
      continue;
    }
    const key = sameKey(r.type, r.name, contentOf(r), r.priority);
    if (seen.has(key)) {
      left.push(`${short} (already there)`);
      continue;
    }
    seen.add(key);
    posts.push(r);
  }
  // A batch takes 200, and a new Free zone holds 200 in all — the records already there count too.
  if (posts.length > MAX_COPY || zone.length + posts.length > MAX_COPY) {
    const detail = `${posts.length} records to add to ${zone.length}, at most ${MAX_COPY} in the zone`;
    return { kind: 'hold', reason: 'too_many', detail };
  }
  return { kind: 'copy', posts, left };
}
