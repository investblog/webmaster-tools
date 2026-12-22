/**
 * Cloudflare API: token check, zone by domain, TXT find/create, a token made from a Global API Key —
 * docs/spec.md FR-SET-3/3a, FR-DOM-3 (`dns`). Facts: docs/research/cloudflare-dns-api.md. Tokens are kept
 * by CloudflareConnections (ADR-0004); a Global API Key is never kept (ADR-0005).
 */

import { zoneCandidates } from '@shared/domains';
import { LIMITS, RateLimitedError, RateLimiter } from '@shared/rate';
import { HttpError, redactSecrets as redact, TransientError } from '@/background/errors';
import { type Fetch, requestJson } from '@/background/http';

const BASE = 'https://api.cloudflare.com/client/v4';

export interface CfCredential {
  token: string;
  /** Set for an account-owned token (`cfat_…`): verified through the account endpoint. */
  accountId?: string;
}

/** ADR-0005: the Global API Key with the e-mail of its own login. Used for one request, never kept. */
export interface GlobalKey {
  email: string;
  key: string;
}

type CfAuth = CfCredential | GlobalKey;

export interface CfAccount {
  id: string;
  name: string;
}

/**
 * Permission groups of the token a Global Key creates: Zone Read, DNS Write. The docs list no IDs and
 * fetch them with a Bearer token only; these come from a working integration (U-20).
 */
const PERM_ZONE_READ = 'c8fed203ed3043cba015a93ad1616f1f';
const PERM_DNS_WRITE = '4755a26eedb94da69e1066d98aa820be';

/** List Accounts: `per_page` 5–50. */
const ACCOUNTS_PAGE = 50;

interface Envelope<T> {
  success: boolean;
  errors?: { code: number; message: string }[];
  result: T;
  result_info?: ResultInfo;
}

export interface Zone {
  id: string;
  name: string;
  /** "The account the zone belongs to" (List Zones). */
  account?: { id: string; name: string };
  /** `initializing` | `pending` | `active` | `moved` (ADR-0006); optional in the schema. */
  status?: string;
  /** `full` (the default) | `partial` | `secondary` | `internal` (ADR-0006). */
  type?: string;
  /** The nameservers Cloudflare assigned: what the registrar must point to. */
  name_servers?: string[];
}

/**
 * ADR-0006: can a TXT created in this zone become public? `active` — yes; `ns_pending` — once the
 * registrar points to Cloudflare; `moved` / `not_authoritative` — no, Cloudflare does not serve the
 * domain. A field the answer lacks counts as the usual case (`full`, `active`).
 */
export type ZoneState = 'active' | 'ns_pending' | 'moved' | 'not_authoritative';

export function zoneState(zone: Pick<Zone, 'status' | 'type'>): ZoneState {
  if ((zone.type ?? 'full') !== 'full') return 'not_authoritative';
  if (zone.status === 'moved') return 'moved';
  if (zone.status === 'pending' || zone.status === 'initializing') return 'ns_pending';
  return 'active';
}

const zoneFields = (z: Zone): Zone => ({
  id: z.id,
  name: z.name,
  account: z.account,
  status: z.status,
  type: z.type,
  name_servers: z.name_servers,
});

/** List Zones: `per_page` 5–50 (docs/research/cloudflare-dns-api.md). */
const ZONES_PAGE = 50;

interface ResultInfo {
  page?: number;
  total_pages?: number;
}

interface DnsRecord {
  id: string;
  type: string;
  name: string;
  content: string;
}

/** List DNS Records: 100 a page (the default); a Free zone holds 200 (research, ADR-0018). */
const RECORDS_PAGE = 100;
/** A bound on the pages read: 5000 records. */
const RECORD_PAGES = 50;

/** A record as the zone has it (ADR-0018: compared with the ones to copy). */
export interface CfRecord {
  type: string;
  name: string;
  content: string;
  priority?: number;
}

/** A record to create (ADR-0018 p. 3): `content`, or `data` for CAA. */
export interface CfNewRecord {
  type: string;
  name: string;
  content?: string;
  data?: { flags: number; tag: string; value: string };
  priority?: number;
  /** DNS-only, as on the old DNS: `proxied` is left out (it defaults to false). */
  ttl: number;
}

/** TXT content as Cloudflare stores it may be quoted (RFC 1035 character strings); compare unquoted. */
export function unquoteTxt(content: string): string {
  return content.split(/"\s+"/).join('').replace(/^"|"$/g, '');
}

export { zoneCandidates };

export class CloudflareClient {
  private readonly limiter: RateLimiter;

  constructor(
    private readonly fetchImpl: Fetch = (...a) => fetch(...a),
    now: () => number = Date.now,
  ) {
    this.limiter = new RateLimiter(LIMITS.cloudflare, now);
  }

  /** FR-SET-3: the token must be active before it is kept. Returns its id ("Token identifier tag"). */
  async verify(cred: CfCredential): Promise<string> {
    const path = cred.accountId
      ? `/accounts/${encodeURIComponent(cred.accountId)}/tokens/verify`
      : '/user/tokens/verify';
    const result = await this.call<{ id?: string; status: string }>(cred, path);
    if (result.status !== 'active') throw redact(new Error(`Cloudflare token is ${result.status}`), cred.token);
    if (!result.id) throw new Error('Cloudflare did not return the token id');
    return result.id;
  }

  /** Every zone the token can see, page by page (ADR-0004: one list per connection, not per domain). */
  async listZones(cred: CfCredential, maxPages = Number.POSITIVE_INFINITY): Promise<Zone[]> {
    const zones: Zone[] = [];
    for (let page = 1; page <= maxPages; page++) {
      const { result, info } = await this.page<Zone[]>(cred, `/zones?per_page=${ZONES_PAGE}&page=${page}`);
      zones.push(...result.map(zoneFields));
      if (result.length < ZONES_PAGE || !info?.total_pages || page >= info.total_pages) break;
    }
    return zones;
  }

  /** One zone, read fresh: a pending zone's activation is polled with it (ADR-0006). */
  async getZone(cred: CfCredential, zoneId: string): Promise<Zone> {
    return zoneFields(await this.call<Zone>(cred, `/zones/${encodeURIComponent(zoneId)}`));
  }

  /** The zone named exactly `name` this token sees (ADR-0007: before creating one), or null. */
  async zoneByName(cred: CfCredential, name: string): Promise<Zone | null> {
    const zones = await this.call<Zone[]>(cred, `/zones?name=${encodeURIComponent(name)}`);
    const zone = zones.find((z) => z.name.toLowerCase() === name.toLowerCase());
    return zone ? zoneFields(zone) : null;
  }

  /** ADR-0007: adds `name` to the account as a full zone; it starts `pending` with its `name_servers`. */
  async createZone(cred: CfCredential, accountId: string, name: string): Promise<Zone> {
    const zone = await this.call<Zone>(cred, '/zones', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, account: { id: accountId }, type: 'full' }),
    });
    return zoneFields(zone);
  }

  /** ADR-0007: asks Cloudflare to look at the nameservers again (Zone Write; hourly on Free). */
  async activationCheck(cred: CfCredential, zoneId: string): Promise<void> {
    await this.call(cred, `/zones/${encodeURIComponent(zoneId)}/activation_check`, { method: 'PUT' });
  }

  /** The zone serving `domain`, searching up its labels; null when the account has none. */
  async findZone(cred: CfCredential, domain: string): Promise<Zone | null> {
    for (const name of zoneCandidates(domain)) {
      const zones = await this.call<Zone[]>(cred, `/zones?name=${encodeURIComponent(name)}`);
      const zone = zones.find((z) => z.name.toLowerCase() === name);
      if (zone) return { id: zone.id, name: zone.name };
    }
    return null;
  }

  /** Is a TXT record `name` with exactly this value already there? Content is compared here, unquoted. */
  async hasTxt(cred: CfCredential, zoneId: string, name: string, value: string): Promise<boolean> {
    const q = new URLSearchParams({ type: 'TXT', name });
    const records = await this.call<DnsRecord[]>(cred, `/zones/${encodeURIComponent(zoneId)}/dns_records?${q}`);
    return records.some((r) => unquoteTxt(r.content) === value);
  }

  /** Creates the TXT record. Content goes unquoted: Cloudflare takes and returns it so (U-4, live 2026-12-12). */
  async createTxt(cred: CfCredential, zoneId: string, name: string, value: string): Promise<string> {
    const record = await this.call<DnsRecord>(cred, `/zones/${encodeURIComponent(zoneId)}/dns_records`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'TXT', name, content: value, ttl: 1 }),
    });
    return record.id;
  }

  /** FR-DOM-10: the types of the records on exactly this name (the `name` filter is exact). */
  async recordTypes(cred: CfCredential, zoneId: string, name: string): Promise<string[]> {
    const q = new URLSearchParams({ name });
    const records = await this.call<DnsRecord[]>(cred, `/zones/${encodeURIComponent(zoneId)}/dns_records?${q}`);
    return records.map((r) => String(r.type));
  }

  /** FR-DOM-10: a site record (`A` or `CNAME`), automatic TTL; `proxied` as the user chose. */
  async createSiteRecord(
    cred: CfCredential,
    zoneId: string,
    record: { type: 'A' | 'CNAME'; name: string; content: string; proxied: boolean },
  ): Promise<string> {
    const created = await this.call<DnsRecord>(cred, `/zones/${encodeURIComponent(zoneId)}/dns_records`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...record, ttl: 1 }),
    });
    return created.id;
  }

  /** ADR-0018: every record of the zone, page by page (looked at before a copy). */
  async listRecords(cred: CfCredential, zoneId: string): Promise<CfRecord[]> {
    const out: CfRecord[] = [];
    for (let page = 1; page <= RECORD_PAGES; page++) {
      const path = `/zones/${encodeURIComponent(zoneId)}/dns_records?per_page=${RECORDS_PAGE}&page=${page}`;
      const { result, info } = await this.page<CfRecord[]>(cred, path);
      out.push(
        ...result.map(({ type, name, content, priority }) => ({
          type: String(type),
          name: String(name),
          content: String(content ?? ''),
          ...(priority === undefined ? {} : { priority }),
        })),
      );
      if (result.length < RECORDS_PAGE || !info?.total_pages || page >= info.total_pages) break;
    }
    return out;
  }

  /**
   * ADR-0018: new records in one transaction (`batch` → `posts`): all are written, or none is and the
   * first refusal is thrown.
   */
  async createRecords(cred: CfCredential, zoneId: string, posts: readonly CfNewRecord[]): Promise<void> {
    await this.call(cred, `/zones/${encodeURIComponent(zoneId)}/dns_records/batch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ posts }),
    });
  }

  /** ADR-0005: the accounts the key's login sees, page by page; ADR-0007: also a token's. */
  async listAccounts(key: CfAuth): Promise<CfAccount[]> {
    const accounts: CfAccount[] = [];
    for (let page = 1; ; page++) {
      const { result, info } = await this.page<CfAccount[]>(key, `/accounts?per_page=${ACCOUNTS_PAGE}&page=${page}`);
      accounts.push(...result.map((a) => ({ id: a.id, name: a.name })));
      if (result.length < ACCOUNTS_PAGE || !info?.total_pages || page >= info.total_pages) return accounts;
    }
  }

  /**
   * ADR-0007: the ID of the zone-management write group ("Zone Write", named "Zone Edit" elsewhere in
   * the docs, which print no ID — U-24), asked of the account by scope. null when not found or refused:
   * the token is then made without it.
   */
  async zoneEditGroup(key: GlobalKey, accountId: string): Promise<string | null> {
    const q = new URLSearchParams({ scope: 'com.cloudflare.api.account.zone' });
    try {
      const groups = await this.call<{ id: string; name: string }[]>(
        key,
        `/accounts/${encodeURIComponent(accountId)}/tokens/permission_groups?${q}`,
      );
      return groups.find((g) => g.name === 'Zone Write' || g.name === 'Zone Edit')?.id ?? null;
    } catch (e) {
      if (e instanceof TransientError || e instanceof RateLimitedError) throw e;
      return null;
    }
  }

  /**
   * ADR-0005/0007: an account token with Zone Read + DNS Write (+ Zone Edit when its group is known) on
   * every zone of `accountId`, no expiry — the token the setup hint asks for. Its value exists only in
   * this answer; `zoneEdit` says whether it can add domains.
   */
  async createZoneToken(
    key: GlobalKey,
    accountId: string,
    name: string,
  ): Promise<{ id?: string; value?: string; zoneEdit: boolean }> {
    const zoneEdit = await this.zoneEditGroup(key, accountId);
    const result = await this.call<{ id?: string; value?: string }>(
      key,
      `/accounts/${encodeURIComponent(accountId)}/tokens`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name,
          policies: [
            {
              effect: 'allow',
              // "All zones in an account" (create-via-api).
              resources: { [`com.cloudflare.api.account.${accountId}`]: { 'com.cloudflare.api.account.zone.*': '*' } },
              permission_groups: [
                { id: PERM_ZONE_READ },
                { id: PERM_DNS_WRITE },
                ...(zoneEdit ? [{ id: zoneEdit }] : []),
              ],
            },
          ],
        }),
      },
    );
    // The caller checks both: with only an id the token exists and must be taken back.
    return { id: result?.id, value: result?.value, zoneEdit: zoneEdit !== null };
  }

  /** Deletes an account token (one this extension just made and could not keep). */
  async deleteToken(key: GlobalKey, accountId: string, tokenId: string): Promise<void> {
    await this.call(key, `/accounts/${encodeURIComponent(accountId)}/tokens/${encodeURIComponent(tokenId)}`, {
      method: 'DELETE',
    });
  }

  private async call<T>(auth: CfAuth, path: string, init: RequestInit = {}): Promise<T> {
    return (await this.page<T>(auth, path, init)).result;
  }

  private async page<T>(auth: CfAuth, path: string, init: RequestInit = {}): Promise<{ result: T; info?: ResultInfo }> {
    await this.limiter.acquire();
    const headers = new Headers(init.headers);
    // Global Key: its two headers, never Bearer (rule cf-auth).
    const secrets = 'key' in auth ? [auth.key, auth.email] : [auth.token];
    if ('key' in auth) {
      headers.set('X-Auth-Email', auth.email);
      headers.set('X-Auth-Key', auth.key);
    } else {
      headers.set('Authorization', `Bearer ${auth.token}`);
    }
    const url = `${BASE}${path}`;
    let body: Envelope<T>;
    try {
      body = await requestJson<Envelope<T>>(url, { ...init, headers }, this.fetchImpl, secrets);
    } catch (e) {
      throw redact(e, ...secrets);
    }
    if (!body?.success) throw redact(new HttpError(200, JSON.stringify(body?.errors ?? body), url), ...secrets);
    return { result: body.result, info: body.result_info };
  }
}
