/**
 * Steps of a domain job item — docs/spec.md FR-DOM-2..5/9, ADR-0006, ADR-0007:
 * `start` (already an owner? → exists) → `token` → `dns` → [`zone_create` → `dns` when the job adds
 * domains to Cloudflare] → [`zone` while NS are not at Cloudflare] → `verify` (on the FR-DOM-4
 * schedule) → `add` → `confirm`.
 *
 * One step per call: each result (TXT value, chosen zone, record id) is committed before the next step
 * uses it. The step to run is `item.step`; the waiting mode (`waiting_dns` / `manual_dns`) and its reason
 * live in `result`, because unblocking hands an item back as `working`.
 */

import { isRootDomain } from '@shared/domains';
import type { DomainResult, DnsWait as Wait, WaitReason } from '@shared/jobs/domain-result';
import type { Item, SiteRecord } from '@shared/jobs/types';
import type { DomainPreview, DomainsPreview, ZoneTarget } from '@shared/messaging';
import { RateLimitedError, ZONE_CREATE } from '@shared/rate';
import type { Site } from '@shared/sitemaps';
import { type CfCredential, type CloudflareClient, type Zone, zoneState } from '@/providers/cloudflare/client';
import { type CfConnection, type CloudflareConnections, credential } from '@/providers/cloudflare/connections';
import type { SearchConsole } from '@/providers/google/api/search-console';
import type { SiteVerification } from '@/providers/google/api/site-verification';
import {
  isNotInAccount,
  type NamecheapClient,
  NamecheapError,
  NC_NOT_OUR_DNS,
  type NcHosts,
  sameNameservers,
} from '@/providers/namecheap/client';
import { ncCredential } from '@/providers/namecheap/connections';
import type { ZoneMatch } from './cf-zones';
import { describe, type HoldReason, planImport } from './dns-import';
import { MAX_TRANSIENT, type StepHandler } from './engine';
import { BlockedError, HttpError, StepFailed, TransientError } from './errors';
import { REQUEST_TIMEOUT_MS } from './http';
import type { NcListing, NcMatch } from './nc-domains';
import type { ItemUpdate } from './store';

const MIN = 60_000;
/** FR-DOM-4: the wait before check number `n` (0-based): 1, 5, 15 minutes, then hourly. */
const SCHEDULE = [1, 5, 15].map((m) => m * MIN);
const checkDelay = (n: number): number => SCHEDULE[n] ?? 60 * MIN;
/** FR-DOM-4: how long a record may stay invisible, from its creation or from `manual_dns`. */
export const WAIT_LIMIT_MS = 72 * 60 * MIN;
/** The `start` check reuses one sites.list per account for this long (1000 domains, one list). */
const SITES_TTL_MS = MIN;
const CF_API = 'https://api.cloudflare.com/';
/** ADR-0007 p. 6: `activation_check` is allowed hourly on Free. */
const ACTIVATION_EVERY_MS = 60 * MIN;
/** "Zone already exists" — Cloudflare Tools' code, not in the docs (U-23). */
const CF_ZONE_EXISTS = 1061;
/** Missing permission, whatever the HTTP status (Cloudflare Tools' code; ADR-0007 p. 3). */
const CF_NO_PERMISSION = 9109;
/**
 * "You have exceeded the limit for adding zones. Please activate some zones." — seen live 2026-12-20 as
 * HTTP 429 on a new account with one zone pending (U-23); matched whatever the status.
 */
const CF_ZONE_LIMIT = 1118;
/**
 * A `zone_limit` wait is over (the zone made or found): its reason, limit and check count go, so the DNS
 * wait that follows starts its own (Codex review) — `result` is merged, not replaced.
 */
const WAIT_OVER = { deadlineAt: null, result: { reason: null, checks: 0 } } as const;
/** Cloudflare's code in a refusal: an HttpError's body, or a TransientError's `HTTP 429: <body>` text. */
const hasCfCode = (e: unknown, code: number): boolean =>
  e instanceof HttpError
    ? e.url.startsWith(CF_API) && cfCodes(e).includes(code)
    : e instanceof TransientError && new RegExp(`"code"\\s*:\\s*${code}\\b`).test(e.message);
/** FR-DOM-10: record types that already make a name's site address — never added beside, never changed. */
const SITE_TYPES = new Set(['A', 'AAAA', 'CNAME']);
const SITE_SKIPPED = 'site records skipped: the zone was already in Cloudflare, not added by this step';
/**
 * ADR-0007 p. 4: a bound on when a zone-create answer comes after its slot is taken — the limiter's
 * waits (a minute covers its per-minute window; a longer one throws before sending) + the timeout.
 */
const SLOT_RESERVE_MS = 60_000 + REQUEST_TIMEOUT_MS;

/** The error codes of a Cloudflare v4 answer body (`errors[].code`). */
function cfCodes(e: HttpError): number[] {
  try {
    const body = JSON.parse(e.body) as { errors?: { code?: number }[] } | { code?: number }[];
    const errors = Array.isArray(body) ? body : (body.errors ?? []);
    return errors.map((x) => Number(x.code)).filter(Number.isFinite);
  } catch {
    return [];
  }
}

export interface DomainGoogle {
  sub: string;
  sv: Pick<SiteVerification, 'getToken' | 'insert'>;
  sc: Pick<SearchConsole, 'listSites' | 'addSite'>;
}

/** ADR-0007: where a job adds domains that are in no Cloudflare connection. */
export interface CreateZoneTarget {
  connectionId: string;
  accountId: string;
}

export interface DomainDeps {
  /** Google clients of the item's job account (FR-AUTH-7); throws BlockedError if it has none. */
  google: (item: Item) => Promise<DomainGoogle>;
  zones: { resolve(domain: string): Promise<ZoneMatch>; forget?(): void };
  cf: Pick<
    CloudflareClient,
    | 'hasTxt'
    | 'createTxt'
    | 'getZone'
    | 'zoneByName'
    | 'createZone'
    | 'activationCheck'
    | 'recordTypes'
    | 'createSiteRecord'
    | 'listRecords'
    | 'createRecords'
  >;
  /** ADR-0007: the job's `params.createZone`; null (or absent) — the job does not add zones. */
  createTarget?: (item: Item) => Promise<CreateZoneTarget | null>;
  /** FR-DOM-10: the job's `params.siteRecord`; null (or absent) — no site records. */
  siteRecord?: (item: Item) => Promise<SiteRecord | null>;
  /** ADR-0007 p. 5: the connection that holds an account now (`connectionFor`); throws when Cloudflare is not reached. */
  connectionFor?: (accountId: string) => Promise<string | undefined>;
  /**
   * ADR-0007 p. 4: where the times of created zones are kept (one read-modify-write per slot), so the
   * 25-in-10-minutes window survives the worker's restarts.
   */
  stamps: { update<T>(key: string, fn: (old: T | undefined) => T | undefined): Promise<T | undefined> };
  connections: Pick<CloudflareConnections, 'get' | 'list'>;
  now: () => number;
  /** FR-DOM-4 / FR-SET-4: the DNS wait limit of the item's job; WAIT_LIMIT_MS when not given. */
  waitLimit?: (item: Item) => Promise<number>;
  /** FR-DOM-12, ADR-0016: nameservers at Namecheap; absent — never switched. */
  namecheap?: {
    /** The job's `params.switchNs`. */
    switchNs: (item: Item) => Promise<boolean>;
    find: (domain: string) => Promise<NcMatch>;
    client: Pick<NamecheapClient, 'nameservers' | 'setNameservers' | 'hosts'>;
  };
}

const property = (domain: string) => `sc-domain:${domain}`;
const isOwned = (sites: Site[], domain: string) =>
  sites.some((s) => s.siteUrl === property(domain) && s.permissionLevel === 'siteOwner');

/**
 * FR-DOM-2 preview: the same ownership test and zone choice the steps make (`start`, `dns`), so what
 * the user sees before Start is what the job will meet. No token leaves the background.
 */
export async function previewDomains(
  domains: string[],
  sites: Site[],
  resolve: (domain: string) => Promise<ZoneMatch>,
  targets: () => Promise<ZoneTarget[]> = async () => [],
  registrars?: () => Promise<NcListing[]>,
): Promise<DomainsPreview> {
  const out: DomainPreview[] = [];
  // FR-DOM-12: the name a registrar holds — the zone's apex (blog.x.com waits on x.com).
  const apex = new Map<DomainPreview, string>();
  for (const domain of domains) {
    const match = await resolve(domain);
    const base = { domain, exists: isOwned(sites, domain) };
    if (match.kind === 'none') out.push({ ...base, zone: 'none' });
    else if (match.kind === 'blocked') out.push({ ...base, zone: 'blocked', connection: match.label });
    else {
      const zone = zoneState(match.zone);
      const d: DomainPreview = {
        ...base,
        zone,
        connection: match.connection.label,
        ...(zone === 'ns_pending' ? { nameServers: match.zone.name_servers ?? [] } : {}),
      };
      apex.set(d, match.zone.name);
      out.push(d);
    }
  }
  // ADR-0007: where the new root domains not in Cloudflare could go — asked only when there are such.
  const isCreatable = (d: DomainPreview) => !d.exists && d.zone === 'none' && isRootDomain(d.domain);
  const creatable = out.some(isCreatable);
  const preview: DomainsPreview = { properties: sites.length, domains: out, targets: creatable ? await targets() : [] };
  // FR-DOM-12: the domains whose NS a job could switch — waiting for them, or to be added to Cloudflare.
  const switchable = out.filter((d) => !d.exists && (d.zone === 'ns_pending' || isCreatable(d)));
  if (registrars && switchable.length) {
    let listings: NcListing[];
    try {
      listings = await registrars();
    } catch (e) {
      // Namecheap not reached (or our own limiter): the preview stands, the switch is just not offered.
      return {
        ...preview,
        registrarFailed: [{ label: 'Namecheap', error: e instanceof Error ? e.message : String(e) }],
      };
    }
    for (const d of switchable) {
      const name = (apex.get(d) ?? d.domain).toLowerCase();
      const hit = listings.find((l) => l.names?.has(name));
      if (hit) d.registrar = hit.conn.label;
    }
    const failed = listings.filter((l) => !l.names).map((l) => ({ label: l.conn.label, error: l.error ?? '' }));
    if (failed.length) preview.registrarFailed = failed;
  }
  return preview;
}

/** Cloudflare refusals per the common table: 401 → the user must fix the connection, 403 → failed. */
async function cfCall<T>(task: () => Promise<T>): Promise<T> {
  try {
    return await task();
  } catch (e) {
    if (e instanceof HttpError && e.url.startsWith(CF_API)) {
      if (e.status === 401) throw new BlockedError('blocked_cf');
      // 9109 is a missing permission whatever the status beside it (ADR-0007 p. 3).
      if (e.status === 403 || cfCodes(e).includes(CF_NO_PERMISSION)) throw new StepFailed('cf_permission', e.message);
    }
    throw e;
  }
}

export function domainStep(deps: DomainDeps): StepHandler {
  const { now } = deps;
  /** `at`: when the list was asked for; `seq`: its place among list requests and `add` answers. */
  const sites = new Map<string, { at: number; seq: number; owned: Set<string> }>();
  /**
   * Orders list requests after `add` answers without trusting the clock (two in one millisecond). It
   * lives in memory and restarts at 0 with the worker: an item that remembers a larger number from
   * before then asks for a fresh list at its `confirm` — slower, never wrong.
   */
  let seq = 0;
  /**
   * ADR-0007 p. 4: `wait` — milliseconds until the connection may create a zone (25 in 10 minutes);
   * 0 — now, and the slot is taken. `settle` after the request: `sent` moves the slot to the time of
   * the answer (the window counts from what Cloudflare saw), otherwise gives it back. Kept in storage,
   * not in memory: a restarted worker sees the same window.
   */
  const zoneSlot = async (connectionId: string) => {
    const key = `zones-created:${connectionId}`;
    const t = now();
    // Reserved past the moment the answer can come (limiter waits + request timeout): a worker that
    // stops before `settle` leaves a slot that ends no earlier than the real one.
    const reserved = t + SLOT_RESERVE_MS;
    let wait = 0;
    await deps.stamps.update<number[]>(key, (old) => {
      const stamps = (old ?? []).filter((s) => t - s < ZONE_CREATE.windowMs);
      const oldest = stamps[0];
      if (oldest !== undefined && stamps.length >= ZONE_CREATE.count) {
        wait = oldest + ZONE_CREATE.windowMs - t;
        return stamps;
      }
      return [...stamps, reserved].sort((a, b) => a - b);
    });
    const settle = async (sent: boolean) => {
      const at = now();
      await deps.stamps.update<number[]>(key, (old) => {
        const stamps = [...(old ?? [])];
        const i = stamps.indexOf(reserved);
        if (i < 0) return old;
        if (sent) stamps[i] = Math.max(t, at);
        else stamps.splice(i, 1);
        return stamps.sort((a, b) => a - b);
      });
    };
    return { wait, settle };
  };

  /**
   * The account's owned properties. `afterAdd` given: a list asked for after that `add` answered will
   * do (`confirm` — one list serves the many items that added before it); otherwise one asked for
   * within the last minute (`start`).
   */
  const owned = async (g: DomainGoogle, afterAdd?: number): Promise<Set<string>> => {
    const hit = sites.get(g.sub);
    const fresh = afterAdd === undefined ? hit && now() - hit.at < SITES_TTL_MS : hit && hit.seq > afterAdd;
    if (hit && fresh) return hit.owned;
    const entry = { at: now(), seq: ++seq };
    const list = await g.sc.listSites();
    const set = new Set(list.filter((s) => s.permissionLevel === 'siteOwner').map((s) => s.siteUrl));
    sites.set(g.sub, { ...entry, owned: set });
    return set;
  };

  const log = (step: string, outcome: string, detail?: string): ItemUpdate['log'] => ({
    at: now(),
    step,
    outcome,
    ...(detail ? { detail } : {}),
  });

  /** Begins a wait: the FR-DOM-4 schedule and limit start now; the first check in a minute. */
  const startWait = (
    limit: number,
    step: string,
    next: 'zone' | 'verify' | 'zone_create',
    wait: Wait,
    extra: DomainResult,
    outcome: string,
  ): ItemUpdate => ({
    status: wait,
    step: next,
    nextAttemptAt: now() + checkDelay(0),
    deadlineAt: now() + limit,
    result: { ...extra, wait, checks: 0 },
    log: log(step, outcome),
  });

  /**
   * A check found nothing yet: next one on the schedule, never past the limit; past it (also after a
   * pause or sleep — this was the one final check) → `failed: dns_timeout`.
   */
  const notYet = (limit: number, item: Item, r: DomainResult, outcome: string): ItemUpdate => {
    const t = now();
    // No limit yet: the record was already there, so the wait begins with this first check.
    const deadline = item.deadlineAt ?? t + limit;
    const checks = (r.checks ?? 0) + 1;
    const step = item.step ?? 'verify';
    if (t >= deadline) throw new StepFailed('dns_timeout', `${outcome}; reason ${r.reason ?? 'not_visible'}`);
    // FR-DOM-8: a wait of many checks logs its first one only; the capped log keeps the history
    // (token, record creation) instead of filling up with the same answer.
    const last = item.log.at(-1);
    const same = last?.step === step && last.outcome === outcome;
    return {
      status: r.wait ?? 'waiting_dns',
      nextAttemptAt: Math.min(t + checkDelay(checks), deadline),
      deadlineAt: deadline,
      result: { checks },
      ...(same ? {} : { log: log(step, outcome) }),
    };
  };

  /** The connection's credential, or null when the connection was removed. */
  const credOf = async (r: DomainResult): Promise<CfCredential | null> => {
    const conn = r.cf && (await deps.connections.get(r.cf.connectionId));
    return conn ? credential(conn) : null;
  };

  async function dns(limit: number, item: Item, r: DomainResult): Promise<ItemUpdate> {
    const domain = item.input;
    const txt = r.txt;
    if (!txt) throw new StepFailed('api_error', 'No TXT value saved by the token step');
    let zone: Zone;
    let pin: NonNullable<DomainResult['cf']>;
    let cred = r.zoneCreated && r.zoneCreated === r.cf?.zoneId ? await credOf(r) : null;
    if (cred && r.cf) {
      // ADR-0007: the zone this job made (or found) is used as pinned — the resolver's cached lists
      // may not have it yet. Its connection removed since: chosen anew below, like any domain.
      pin = r.cf;
      const pinned = cred;
      const zoneId = pin.zoneId;
      zone = await cfCall(() => deps.cf.getZone(pinned, zoneId));
    } else {
      // The pin is committed only with this step's outcome: a failed or blocked dns step chooses again
      // (from the resolver's cached lists); later steps use only the pinned connection and zone.
      const match = await deps.zones.resolve(domain);
      if (match.kind === 'blocked') throw new BlockedError('blocked_cf');
      if (match.kind === 'none') {
        // ADR-0007: the job adds a root domain to Cloudflare instead of leaving it to the user.
        if (isRootDomain(domain) && (await deps.createTarget?.(item))) {
          return { status: 'working', step: 'zone_create', log: log('dns', 'no_zone') };
        }
        return startWait(limit, 'dns', 'verify', 'manual_dns', { reason: 'no_zone' }, 'no_zone');
      }
      zone = match.zone;
      pin = { connectionId: match.connection.id, label: match.connection.label, zoneId: zone.id, zone: zone.name };
      cred = await credOf({ cf: pin });
    }
    if (!cred) throw new BlockedError('blocked_cf');
    const auth = cred;
    const state = zoneState(zone);
    if (state === 'moved')
      return startWait(limit, 'dns', 'verify', 'manual_dns', { cf: pin, reason: 'zone_moved' }, 'zone_moved');
    if (state === 'not_authoritative') {
      const reason = 'zone_not_authoritative';
      return startWait(limit, 'dns', 'verify', 'manual_dns', { cf: pin, reason }, reason);
    }
    const zoneId = pin.zoneId;
    // Never a second record: look first (FR-DOM-5, FR-JOB-5).
    const had = await cfCall(() => deps.cf.hasTxt(auth, zoneId, domain, txt));
    const recordId = had ? undefined : await cfCall(() => deps.cf.createTxt(auth, zoneId, domain, txt));
    const created = recordId ? { recordId } : {};
    if (state === 'ns_pending') {
      const pending = {
        cf: pin,
        ...created,
        reason: 'ns_pending' as const,
        // The pair saved for this same zone stays when a read leaves the field out; never another zone's.
        nameServers: zone.name_servers ?? (r.cf?.zoneId === pin.zoneId ? r.nameServers : undefined) ?? [],
      };
      const outcome = had ? 'ns_pending' : 'created_ns_pending';
      // FR-DOM-12: the job points the domain to the pair at Namecheap first, then waits as below.
      if (await deps.namecheap?.switchNs(item)) {
        return { status: 'working', step: 'ns_switch', result: pending, log: log('dns', outcome) };
      }
      // ADR-0006: the record waits for the NS switch; only the zone is polled meanwhile.
      return startWait(limit, 'dns', 'zone', 'waiting_dns', pending, outcome);
    }
    if (had) {
      // The same record was already there: verify now, in this pass's next step.
      return {
        status: 'working',
        step: 'verify',
        result: { cf: pin, wait: 'waiting_dns', reason: null },
        log: log('dns', 'exists'),
      };
    }
    // Created just now: never verified in the same pass (lesson of the PHP plugin).
    return startWait(limit, 'dns', 'verify', 'waiting_dns', { cf: pin, ...created, reason: null }, 'created');
  }

  /**
   * ADR-0007 p. 5: the job's connection was replaced (a new token for the same account) — the
   * connection that holds that account now, by the same rule the panel offers it (`zoneTargets`).
   * Undefined when none does; Cloudflare not reached throws for the engine to retry.
   */
  const replacement = async (accountId: string): Promise<CfConnection | undefined> => {
    const id = await deps.connectionFor?.(accountId);
    return id ? (await deps.connections.list()).find((c) => c.id === id) : undefined;
  };

  /**
   * ADR-0007 p. 3: adds the domain to the account the job chose, then hands it to `dns` pinned. Looks
   * first, so a step cut short after Cloudflare answered never makes a second zone.
   */
  async function zoneCreate(limit: number, item: Item, r: DomainResult): Promise<ItemUpdate> {
    const domain = item.input;
    const target = await deps.createTarget?.(item);
    if (!target) throw new StepFailed('api_error', 'The job does not add domains to Cloudflare');
    const conn = (await deps.connections.get(target.connectionId)) ?? (await replacement(target.accountId));
    if (!conn) throw new BlockedError('blocked_cf');
    const cred = credential(conn);
    let zone = await cfCall(() => deps.cf.zoneByName(cred, domain));
    let outcome = 'found';
    if (!zone) {
      // Another job (or connection) may have added the domain meanwhile: then `dns` takes that zone.
      const seen = await deps.zones.resolve(domain);
      if (seen.kind === 'blocked') throw new BlockedError('blocked_cf');
      if (seen.kind === 'found') {
        // Pinned at once, as a zone made here would be: a later `dns` never picks another one.
        const skipped = (await deps.siteRecord?.(item)) ? SITE_SKIPPED : undefined;
        return {
          status: 'working',
          step: 'dns',
          ...WAIT_OVER,
          result: {
            cf: {
              connectionId: seen.connection.id,
              label: seen.connection.label,
              zoneId: seen.zone.id,
              zone: seen.zone.name,
            },
            zoneCreated: seen.zone.id,
            nameServers: seen.zone.name_servers ?? [],
            ...WAIT_OVER.result,
          },
          log: log('zone_create', 'exists', skipped),
        };
      }
      const stamp = await zoneSlot(conn.id);
      // Cloudflare's 25 in 10 minutes: wait for a slot, without spending the step's retries.
      if (stamp.wait > 0) throw new RateLimitedError(stamp.wait);
      try {
        zone = await cfCall(() => deps.cf.createZone(cred, target.accountId, domain));
        outcome = 'created';
        await stamp.settle(true);
      } catch (e) {
        // Not sent (our own limiter): the slot is given back; sent: it counts from the answer.
        const sent = !(e instanceof RateLimitedError);
        await stamp.settle(sent);
        // The answer may be lost after Cloudflare made the zone (a timeout): other jobs look afresh.
        if (sent) deps.zones.forget?.();
        const denied =
          (e instanceof StepFailed && e.reason === 'cf_permission') ||
          (e instanceof HttpError && e.url.startsWith(CF_API) && cfCodes(e).includes(CF_NO_PERMISSION));
        if (denied) {
          const detail = e instanceof Error ? e.message : String(e);
          throw new StepFailed('cf_permission', `The token cannot add domains (it needs Zone Edit): ${detail}`);
        }
        // FR-DOM-9: the account takes no more zones until a pending one is active — not an error: the
        // step is repeated on the FR-DOM-4 schedule, its limit counted from the first refusal.
        if (hasCfCode(e, CF_ZONE_LIMIT)) {
          return r.reason === 'zone_limit'
            ? notYet(limit, item, r, 'zone_limit')
            : startWait(limit, 'zone_create', 'zone_create', 'waiting_dns', { reason: 'zone_limit' }, 'zone_limit');
        }
        if (!(e instanceof HttpError) || !e.url.startsWith(CF_API) || e.status >= 500) throw e;
        // Already a zone: ours (seen now) is taken; one this connection cannot see is in another account.
        const exists = cfCodes(e).includes(CF_ZONE_EXISTS);
        zone = exists ? await cfCall(() => deps.cf.zoneByName(cred, domain)) : null;
        if (!zone) throw new StepFailed(exists ? 'zone_elsewhere' : 'zone_create', e.message);
      }
    }
    deps.zones.forget?.();
    // FR-DOM-10: site records only into a zone this step's POST made. One found instead (another job
    // added it, or an earlier answer was lost) is pinned but gets none — said in the log.
    const site = !!(await deps.siteRecord?.(item));
    return {
      status: 'working',
      step: site && outcome === 'created' ? 'site' : 'dns',
      ...WAIT_OVER,
      result: {
        cf: { connectionId: conn.id, label: conn.label, zoneId: zone.id, zone: zone.name },
        zoneCreated: zone.id,
        // Kept with the pin: the report has the nameservers even if the next read of the zone fails.
        nameServers: zone.name_servers ?? [],
        ...WAIT_OVER.result,
      },
      log: log('zone_create', outcome, site && outcome !== 'created' ? SITE_SKIPPED : undefined),
    };
  }

  /**
   * FR-DOM-10: the site records (root and `www`) in the zone this job added — never in another one.
   * Looks first per name: an `A`/`AAAA`/`CNAME` already there is left as is, so a step cut short makes
   * no second record. A refusal is logged and the item goes on to `dns`: site records never hold up
   * the verification.
   */
  async function siteStep(item: Item, r: DomainResult): Promise<ItemUpdate> {
    const next = { status: 'working', step: 'dns' } as const;
    const record = await deps.siteRecord?.(item);
    if (!record || !r.cf || r.zoneCreated !== r.cf.zoneId) return next;
    // The connection replaced since (ADR-0007 p. 5): the one that holds the job's account now; the
    // calls below go to this zone id, so a token that cannot reach it fails them (logged).
    const skip = (detail: string): ItemUpdate => ({
      ...next,
      log: { at: now(), step: 'site', outcome: 'site_failed', isError: true, detail },
    });
    let cred = await credOf(r);
    if (!cred) {
      const target = await deps.createTarget?.(item);
      try {
        const conn = target ? await replacement(target.accountId) : undefined;
        cred = conn ? credential(conn) : null;
      } catch (e) {
        // As with the records below: retried, and the 10th failure in a row skips them — never holds up
        // `dns`. Anything but Cloudflare not reached (our limiter, a full disk) goes to the engine.
        if (!(e instanceof TransientError) || item.attempt + 1 < MAX_TRANSIENT) throw e;
        return skip(`site records skipped: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    if (!cred) return skip('site records skipped: the connection that added the zone is gone');
    const zoneId = r.cf.zoneId;
    const done: string[] = [];
    const failed: string[] = [];
    for (const name of [item.input, `www.${item.input}`]) {
      try {
        const types = await cfCall(() => deps.cf.recordTypes(cred, zoneId, name));
        if (types.some((type) => SITE_TYPES.has(type))) {
          done.push(`${name} exists`);
          continue;
        }
        const { type, content, proxied } = record;
        await cfCall(() => deps.cf.createSiteRecord(cred, zoneId, { type, name, content, proxied }));
        done.push(`${name} ${type} created`);
      } catch (e) {
        if (e instanceof BlockedError || e instanceof RateLimitedError) throw e;
        // 429/5xx: the step again (the names done are seen next time); the 10th in a row skips them.
        if (e instanceof TransientError && item.attempt + 1 < MAX_TRANSIENT) throw e;
        failed.push(`${name}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    if (failed.length) {
      return {
        ...next,
        log: {
          at: now(),
          step: 'site',
          outcome: 'site_failed',
          isError: true,
          detail: [...done, ...failed].join('; '),
        },
      };
    }
    return { ...next, log: log('site', 'done', done.join('; ')) };
  }

  /**
   * FR-DOM-12, ADR-0016: points the domain to the zone's pair at the Namecheap account that has it —
   * after reading the NS now, so a pair already set is not set again, and after copying the records of
   * Namecheap's DNS into the zone (ADR-0018) — or holding the switch. Whatever happens, the item goes on
   * to the `ns_pending` wait it would have had without Namecheap (p. 5): a registrar never fails it.
   */
  async function nsSwitch(limit: number, item: Item, r: DomainResult): Promise<ItemUpdate> {
    // The registrar holds the zone's apex, not a subdomain of it (blog.x.com waits on x.com).
    const domain = r.cf?.zone ?? item.input;
    const pair = r.nameServers ?? [];
    const go = (outcome: string, detail?: string, isError = false): ItemUpdate => ({
      ...startWait(limit, 'ns_switch', 'zone', 'waiting_dns', { reason: 'ns_pending' }, outcome),
      log: { at: now(), step: 'ns_switch', outcome, ...(detail ? { detail } : {}), ...(isError ? { isError } : {}) },
    });
    const nc = deps.namecheap;
    if (!nc || pair.length === 0) return go('skipped', 'no nameservers to set');
    let label = '';
    try {
      const match = await nc.find(domain);
      if (!match.found) {
        const failed = match.failed.map((f) => `${f.label}: ${f.error}`).join('; ');
        return go('not_at_namecheap', failed || undefined, !!failed);
      }
      label = match.found.label;
      const cred = ncCredential(match.found);
      const before = await nc.client.nameservers(cred, domain);
      if (!before.namecheapDns && sameNameservers(before.nameservers, pair)) {
        return go('already', `${label}: ${pair.join(', ')}`);
      }
      // ADR-0018: the records come only from Namecheap's own DNS; on other nameservers nobody can say
      // they are all copied, so the switch is left to the user.
      const held = (reason: HoldReason, detail: string, isError = false) =>
        go('ns_held', `${reason} — ${label}: ${detail}`, isError);
      if (!before.namecheapDns) return held('dns_elsewhere', before.nameservers.join(', ') || 'no nameservers');
      const zone = r.cf;
      const cf = zone && (await credOf(r));
      if (!zone || !cf) return held('no_connection', 'the zone’s Cloudflare connection is gone');
      let answer: NcHosts;
      try {
        answer = await nc.client.hosts(cred, domain);
      } catch (e) {
        // p. 2: records that cannot be read hold the switch. Our limiter, or Namecheap not reached: retried.
        if (e instanceof RateLimitedError) throw e;
        if (e instanceof TransientError && item.attempt + 1 < MAX_TRANSIENT) throw e;
        const why = e instanceof Error ? e.message : String(e);
        if (e instanceof NamecheapError && e.code === NC_NOT_OUR_DNS) return held('dns_elsewhere', why);
        return held('import_failed', `Namecheap: ${why}`, true);
      }
      let copied: string;
      try {
        const plan = planImport(domain, answer, await cfCall(() => deps.cf.listRecords(cf, zone.zoneId)));
        if (plan.kind === 'hold') return held(plan.reason, plan.detail);
        if (plan.posts.length) await cfCall(() => deps.cf.createRecords(cf, zone.zoneId, plan.posts));
        const left = plan.left.length ? `; left out: ${plan.left.join(', ')}` : '';
        copied = plan.posts.length
          ? `${plan.posts.length} records copied (${describe(plan.posts, domain)})${left}`
          : `nothing to copy${left}`;
      } catch (e) {
        // Cloudflare: a slot of our limiter, or not reached — the step again, which reads the zone anew.
        // Otherwise the switch is held: a refused batch wrote nothing (all or nothing); after the last
        // lost answer the records may be in the zone, and a later job adds nothing twice.
        if (e instanceof RateLimitedError) throw e;
        if (e instanceof TransientError && item.attempt + 1 < MAX_TRANSIENT) throw e;
        return held('import_failed', `Cloudflare: ${e instanceof Error ? e.message : String(e)}`, true);
      }
      await nc.client.setNameservers(cred, domain, pair);
      return go('switched', `${label}: ${copied}; Namecheap DNS → ${pair.join(', ')}`);
    } catch (e) {
      // Our own limiter: wait for a slot. Namecheap not reached: the usual retries, then give up.
      if (e instanceof RateLimitedError) throw e;
      if (e instanceof TransientError && item.attempt + 1 < MAX_TRANSIENT) throw e;
      const detail = `${label ? `${label}: ` : ''}${e instanceof Error ? e.message : String(e)}`;
      // Not in the account the list named (moved out meanwhile): the user switches by hand, no error.
      if (isNotInAccount(e)) return go('not_at_namecheap', detail);
      return go('namecheap_refused', detail, true);
    }
  }

  /**
   * ADR-0007 p. 6: asks Cloudflare to look at the nameservers again, at most hourly per zone — the
   * time is kept per zone in storage and taken before the call, so items sharing a zone, retries and
   * restarts never repeat it within the hour. Best effort: a token without Zone Edit, or any other
   * refusal, only means the usual wait.
   */
  const activation = async (cred: CfCredential, zoneId: string): Promise<void> => {
    const t = now();
    const key = `zone-activation:${zoneId}`;
    let due = false;
    let before: number | undefined;
    await deps.stamps.update<number>(key, (last) => {
      before = last;
      due = last === undefined || t - last >= ACTIVATION_EVERY_MS;
      return due ? t : last;
    });
    if (!due) return;
    try {
      await deps.cf.activationCheck(cred, zoneId);
    } catch (e) {
      if (e instanceof RateLimitedError) {
        // Never sent (our own limiter): the hour is given back, so the retry asks.
        await deps.stamps.update<number>(key, (last) => (last === t ? before : last));
        throw e;
      }
    }
  };

  /** ADR-0006 `ns_pending`: read the zone only; Google is not asked until it is active. */
  async function zonePoll(limit: number, item: Item, r: DomainResult): Promise<ItemUpdate> {
    const cred = await credOf(r);
    // The connection is gone: the zone cannot be read, so ask Google on the schedule instead.
    if (!cred || !r.cf) return { status: r.wait ?? 'waiting_dns', step: 'verify', log: log('zone', 'no_connection') };
    const zoneId = r.cf.zoneId;
    let zone: Zone;
    try {
      zone = await cfCall(() => deps.cf.getZone(cred, zoneId));
    } catch (e) {
      if (e instanceof TransientError && item.attempt + 1 >= MAX_TRANSIENT) return notYet(limit, item, r, 'transient');
      throw e;
    }
    const state = zoneState(zone);
    if (state === 'active') {
      return {
        status: 'waiting_dns',
        step: 'verify',
        nextAttemptAt: now() + checkDelay(0),
        result: { reason: null },
        log: log('zone', 'active'),
      };
    }
    if (state !== 'ns_pending') {
      const reason: WaitReason = state === 'moved' ? 'zone_moved' : 'zone_not_authoritative';
      return startWait(limit, 'zone', 'verify', 'manual_dns', { reason }, reason);
    }
    // After the read and the limit (`notYet` may end the wait), as the last call: whenever the check
    // ran, its time is committed — a failed read or a timed-out wait never repeats it within the hour.
    const later = notYet(limit, item, r, 'ns_pending');
    await activation(cred, zoneId);
    return later;
  }

  async function verify(limit: number, item: Item, g: DomainGoogle, r: DomainResult): Promise<ItemUpdate> {
    let answer: 'verified' | 'not_visible';
    try {
      answer = await g.sv.insert(item.input);
    } catch (e) {
      // FR-DOM-3: for verify, a run of transient failures continues the schedule instead of failing.
      if (e instanceof TransientError && item.attempt + 1 >= MAX_TRANSIENT) return notYet(limit, item, r, 'transient');
      throw e;
    }
    if (answer === 'not_visible') return notYet(limit, item, r, 'not_visible');
    return { status: 'working', step: 'add', result: { reason: null }, log: log('verify', 'verified') };
  }

  return async (item: Item) => {
    const r = item.result as DomainResult;
    const step = item.step ?? 'start';
    const limit = deps.waitLimit ? await deps.waitLimit(item) : WAIT_LIMIT_MS;
    if (step === 'zone') return zonePoll(limit, item, r);
    if (step === 'dns') return dns(limit, item, r);
    if (step === 'zone_create') return zoneCreate(limit, item, r);
    if (step === 'site') return siteStep(item, r);
    if (step === 'ns_switch') return nsSwitch(limit, item, r);

    const g = await deps.google(item);
    const domain = item.input;
    switch (step) {
      case 'start': {
        if ((await owned(g)).has(property(domain))) {
          return { status: 'exists', log: log('start', 'exists') };
        }
        return { status: 'working', step: 'token', log: log('start', 'not_owner') };
      }
      case 'token': {
        // FR-DOM-5: a value already saved is never asked for again.
        if (r.txt) return { status: 'working', step: 'dns' };
        const txt = await g.sv.getToken(domain);
        return { status: 'working', step: 'dns', result: { txt }, log: log('token', 'token') };
      }
      case 'verify':
        return verify(limit, item, g, r);
      case 'add':
        await g.sc.addSite(property(domain));
        // Numbered after sites.add answered: a list numbered higher includes this property.
        return { status: 'working', step: 'confirm', result: { addSeq: ++seq }, log: log('add', 'added') };
      case 'confirm': {
        if ((await owned(g, r.addSeq ?? Number.POSITIVE_INFINITY)).has(property(domain))) {
          return { status: 'done', log: log('confirm', 'owner') };
        }
        if (r.readded) throw new StepFailed('not_owner', `${property(domain)} is not siteOwner after sites.add`);
        return { status: 'working', step: 'add', result: { readded: true }, log: log('confirm', 'not_owner') };
      }
      default:
        throw new StepFailed('api_error', `Unknown step ${step}`);
    }
  };
}
