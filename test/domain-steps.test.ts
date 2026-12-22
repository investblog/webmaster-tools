import 'fake-indexeddb/auto';
import { itemNeed } from '@shared/jobs/attention';
import type { DomainResult } from '@shared/jobs/domain-result';
import { type Item, jobCreateZone, jobDnsWait, jobSiteRecord, jobSwitchNs } from '@shared/jobs/types';
import { RateLimitedError } from '@shared/rate';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { connectionFor } from '@/background/auth-api';
import type { ZoneMatch } from '@/background/cf-zones';
import { domainStep, WAIT_LIMIT_MS } from '@/background/domain-steps';
import { Engine } from '@/background/engine';
import { BlockedError, HttpError, TransientError } from '@/background/errors';
import type { NcMatch } from '@/background/nc-domains';
import { type JobStore, openStore } from '@/background/store';
import type { CfNewRecord, CfRecord, Zone } from '@/providers/cloudflare/client';
import type { CfConnection } from '@/providers/cloudflare/connections';
import { isTokenNotFound, SiteVerification } from '@/providers/google/api/site-verification';
import { NamecheapError, type NcHosts } from '@/providers/namecheap/client';
import type { NcConnection } from '@/providers/namecheap/connections';

const MIN = 60_000;
const D = 'a.com';
const TXT = 'google-site-verification=abc';
const CF = 'https://api.cloudflare.com/client/v4/zones/z1/dns_records';

let store: JobStore;
let t: number;
const now = () => t;

/** The fake world: Google sees the TXT when `visible`; Cloudflare holds `records` in zone `zone`. */
let owners: Set<string>;
let visible: boolean;
let zone: Zone;
let match: () => ZoneMatch;
let records: string[];
let connected: boolean;
/** A connection removed by id; whether a new connection for account acc1 was added (ADR-0007 p. 5). */
let gone: string;
let replaced: boolean;
let insertError: (() => never) | null;
let cfError: (() => never) | null;
/** ADR-0007: zones of the account the job adds domains to (by name); what creating a zone throws. */
let account: Zone[];
let createError: (() => never) | null;
/** FR-DOM-10: records by name and type in the created zone; what creating a site record throws. */
let sites: { name: string; type: string }[];
let siteError: ((name: string) => void) | null;
/** ADR-0018: other records in the zone (copied ones land here); what the batch throws, before or after writing. */
let zoneRecords: CfRecord[];
let batchError: (() => never) | null;
let batchLost: boolean;

const sv = {
  getToken: vi.fn(async () => TXT),
  insert: vi.fn(async (): Promise<'verified' | 'not_visible'> => {
    if (insertError) insertError();
    return visible ? 'verified' : 'not_visible';
  }),
};
const sc = {
  listSites: vi.fn(async () => [...owners].map((siteUrl) => ({ siteUrl, permissionLevel: 'siteOwner' as const }))),
  addSite: vi.fn(async (site: string) => {
    if (visible) owners.add(site);
  }),
};
const cf = {
  hasTxt: vi.fn(async (_c: unknown, _z: string, _n: string, v: string) => {
    if (cfError) cfError();
    return records.includes(v);
  }),
  createTxt: vi.fn(async (_c: unknown, _z: string, name: string, v: string) => {
    if (cfError) cfError();
    records.push(v);
    return `rec-${name}`;
  }),
  getZone: vi.fn(async () => ({ ...zone })),
  zoneByName: vi.fn(async (_c: unknown, name: string) => account.find((z) => z.name === name) ?? null),
  createZone: vi.fn(async (_c: unknown, _a: string, name: string) => {
    if (createError) createError();
    const made = { ...zone, name };
    account.push(made);
    return made;
  }),
  activationCheck: vi.fn(async (_c: unknown, _z: string) => {}),
  // FR-DOM-10: the records on a name (`sites`), and the site records made.
  recordTypes: vi.fn(async (_c: unknown, _z: string, name: string) =>
    sites.filter((s) => s.name === name).map((s) => s.type),
  ),
  createSiteRecord: vi.fn(
    async (_c: unknown, _z: string, r: { type: 'A' | 'CNAME'; name: string; content: string; proxied: boolean }) => {
      if (siteError) siteError(r.name);
      sites.push({ name: r.name, type: r.type });
      return `site-${r.name}`;
    },
  ),
  listAccounts: vi.fn(async (_c: { token: string }): Promise<{ id: string; name: string }[]> => []),
  // ADR-0018: the zone as a list — our TXT, the site records and the rest; the batch writes all or nothing.
  listRecords: vi.fn(
    async (_c: unknown, _z: string): Promise<CfRecord[]> => [
      ...records.map((v) => ({ type: 'TXT', name: D, content: v })),
      ...sites.map((r) => ({ ...r, content: '192.0.2.1' })),
      ...zoneRecords,
    ],
  ),
  createRecords: vi.fn(async (_c: unknown, _z: string, posts: readonly CfNewRecord[]) => {
    if (batchError) batchError();
    // As Cloudflare lists them: an MX with its priority, a CAA's data as its content.
    for (const r of posts) {
      const content = r.data ? `${r.data.flags} ${r.data.tag} "${r.data.value}"` : (r.content ?? '');
      zoneRecords.push({
        type: r.type,
        name: r.name,
        content,
        ...(r.priority === undefined ? {} : { priority: r.priority }),
      });
    }
    // The answer lost after Cloudflare wrote the records.
    if (batchLost) {
      batchLost = false;
      throw new TransientError('HTTP 502: lost');
    }
  }),
};
const zones = { resolve: vi.fn(async () => match()), forget: vi.fn() };
const connections = {
  get: vi.fn(async (id: string) =>
    connected && id !== gone ? { id, token: 'tok', label: 'Main', addedAt: 1 } : undefined,
  ),
  // ADR-0007 p. 5: the connections there are; `replaced` — a new one for the job's account.
  list: vi.fn(
    async (): Promise<CfConnection[]> =>
      replaced ? [{ id: 'c3', token: 'tok3', accountId: 'acc1', label: 'New', addedAt: 2 }] : [],
  ),
};
const google = vi.fn(
  async (_item?: Item): Promise<{ sub: string; sv: typeof sv; sc: typeof sc }> => ({ sub: 's1', sv, sc }),
);

const found = (): ZoneMatch => ({ kind: 'found', connection: { id: 'c1', label: 'Main' }, zone: { ...zone } });

/** FR-DOM-12: the Namecheap world — which account has the domain, its NS now, what a call throws. */
let ncMatch: NcMatch;
let ncNs: { namecheapDns: boolean; nameservers: string[] };
let ncError: (() => never) | null;
let ncHosts: NcHosts;
const ncConn: NcConnection = {
  id: 'ncuser',
  user: 'NcUser',
  key: 'nckey',
  clientIp: '203.0.113.7',
  label: 'Reg',
  addedAt: 1,
};
const nc = {
  find: vi.fn(async (_d: string) => ncMatch),
  client: {
    nameservers: vi.fn(async (_c: unknown, _d: string) => {
      if (ncError) ncError();
      return { ...ncNs };
    }),
    setNameservers: vi.fn(async (_c: unknown, _d: string, ns: readonly string[]) => {
      if (ncError) ncError();
      ncNs = { namecheapDns: false, nameservers: [...ns] };
    }),
    hosts: vi.fn(async (_c: unknown, _d: string): Promise<NcHosts> => {
      if (ncError) ncError();
      return structuredClone(ncHosts);
    }),
  },
};

function engine() {
  const waitLimit = async (i: Item) => jobDnsWait((await store.getJob(i.jobId)) ?? { params: {} }) ?? WAIT_LIMIT_MS;
  const createTarget = async (i: Item) => jobCreateZone((await store.getJob(i.jobId)) ?? { params: {} }) ?? null;
  const siteRecord = async (i: Item) => jobSiteRecord((await store.getJob(i.jobId)) ?? { params: {} }) ?? null;
  const handler = domainStep({
    google,
    zones,
    cf,
    connections,
    now,
    waitLimit,
    createTarget,
    siteRecord,
    // The real rule (ADR-0007 p. 5) over the fakes: account tokens by their account, user tokens by listAccounts.
    connectionFor: (accountId: string) =>
      connectionFor(
        { cf, cfConnections: { ...connections, setZonesAccount: vi.fn() } } as unknown as Parameters<
          typeof connectionFor
        >[0],
        accountId,
      ),
    stamps: store.secrets,
    namecheap: {
      switchNs: async (i: Item) => jobSwitchNs((await store.getJob(i.jobId)) ?? { params: {} }),
      find: nc.find,
      client: nc.client,
    },
  });
  return new Engine(store, { domains: handler }, { now });
}

async function run(ticks = 8) {
  const e = engine();
  for (let i = 0; i < ticks; i++) await e.tick();
}

async function job(params: Record<string, unknown> = { google: { sub: 's1' }, dnsWaitMs: WAIT_LIMIT_MS }) {
  return (await store.createJob('domains', [D], params, t)).id;
}

async function item(jobId: string): Promise<Item & { result: DomainResult }> {
  return (await store.getItems(jobId))[0] as Item & { result: DomainResult };
}

beforeEach(async () => {
  vi.resetAllMocks();
  t = 1_000_000_000;
  store = await openStore(new IDBFactory());
  owners = new Set();
  visible = false;
  zone = { id: 'z1', name: D, status: 'active', type: 'full', name_servers: ['ada.ns.cloudflare.com'] };
  match = found;
  records = [];
  connected = true;
  gone = '';
  replaced = false;
  insertError = null;
  cfError = null;
  account = [];
  createError = null;
  sites = [];
  siteError = null;
  ncMatch = { found: ncConn, failed: [] };
  ncNs = { namecheapDns: true, nameservers: ['dns1.registrar-servers.com', 'dns2.registrar-servers.com'] };
  ncError = null;
  ncHosts = { hosts: [] };
  zoneRecords = [];
  batchError = null;
  batchLost = false;
});
afterEach(() => store.close());

describe('domain steps (FR-DOM-3)', () => {
  it('active zone: token → dns creates the TXT → no insert in that pass → verify → add → confirm → done', async () => {
    const id = await job();
    await run();
    let it1 = await item(id);
    expect(it1).toMatchObject({ status: 'waiting_dns', step: 'verify', nextAttemptAt: t + MIN });
    expect(it1.result).toMatchObject({ txt: TXT, recordId: `rec-${D}`, cf: { connectionId: 'c1', zoneId: 'z1' } });
    expect(cf.createTxt).toHaveBeenCalledWith({ token: 'tok', accountId: undefined }, 'z1', D, TXT);
    // The lesson of the PHP plugin: never verify in the pass that created the record.
    expect(sv.insert).not.toHaveBeenCalled();

    visible = true;
    t += MIN;
    await run();
    it1 = await item(id);
    expect(it1.status).toBe('done');
    expect(sc.addSite).toHaveBeenCalledWith(`sc-domain:${D}`);
    expect(it1.log.map((l) => `${l.step}:${l.outcome}`)).toEqual([
      'start:not_owner',
      'token:token',
      'dns:created',
      'verify:verified',
      'add:added',
      'confirm:owner',
    ]);
  });

  it('already siteOwner → exists without getToken (FR-DOM-2)', async () => {
    owners.add(`sc-domain:${D}`);
    const id = await job();
    await run();
    expect(await item(id)).toMatchObject({ status: 'exists' });
    expect(sv.getToken).not.toHaveBeenCalled();
  });

  it('one sites.list serves many domains in a minute', async () => {
    await store.createJob('domains', ['a.com', 'b.com', 'c.com'], { google: { sub: 's1' } }, t);
    owners = new Set(['sc-domain:a.com', 'sc-domain:b.com', 'sc-domain:c.com']);
    await run();
    expect(sc.listSites).toHaveBeenCalledTimes(1);
  });

  it('the same TXT already there → verify at once, no second record', async () => {
    records = [TXT];
    visible = true;
    const id = await job();
    await run();
    expect(await item(id)).toMatchObject({ status: 'done' });
    expect(cf.createTxt).not.toHaveBeenCalled();
    expect((await item(id)).log.map((l) => l.outcome)).toContain('exists');
  });

  it('no zone in any connection → manual_dns with the TXT value; checks on the schedule', async () => {
    match = () => ({ kind: 'none' });
    const id = await job();
    await run();
    expect(await item(id)).toMatchObject({
      status: 'manual_dns',
      step: 'verify',
      result: { txt: TXT, reason: 'no_zone', wait: 'manual_dns' },
      deadlineAt: t + WAIT_LIMIT_MS,
    });
    t += MIN;
    await run();
    expect(sv.insert).toHaveBeenCalledTimes(1);
    expect(await item(id)).toMatchObject({ status: 'manual_dns', nextAttemptAt: t + 5 * MIN });
  });

  it('no connections or a dead one → blocked_cf; a new connection resumes the same step', async () => {
    match = () => ({ kind: 'blocked' });
    const id = await job();
    await run();
    expect(await item(id)).toMatchObject({ status: 'blocked_cf', step: 'dns' });
    match = found;
    await store.unblock('blocked_cf', t);
    await run();
    expect(await item(id)).toMatchObject({ status: 'waiting_dns', step: 'verify' });
    expect(cf.createTxt).toHaveBeenCalledTimes(1);
  });

  it('Cloudflare 401 → blocked_cf; 403 → failed: cf_permission', async () => {
    cfError = () => {
      throw new HttpError(401, '{}', CF);
    };
    const a = await job();
    await run();
    expect(await item(a)).toMatchObject({ status: 'blocked_cf' });
    cfError = () => {
      throw new HttpError(403, '{}', CF);
    };
    const b = await job();
    await run();
    expect(await item(b)).toMatchObject({ status: 'failed', failedStep: 'dns' });
    expect((await item(b)).log.at(-1)).toMatchObject({ outcome: 'cf_permission', isError: true });
  });

  it('a failed dns step chooses the zone again on retry; later steps use only the pinned one', async () => {
    cfError = () => {
      throw new HttpError(403, '{}', CF);
    };
    const id = await job();
    await run();
    expect((await item(id)).result.cf).toBeUndefined();
    cfError = null;
    await store.retryFailed(id, t);
    await run();
    expect(zones.resolve).toHaveBeenCalledTimes(2);
    expect(await item(id)).toMatchObject({
      status: 'waiting_dns',
      result: { cf: { connectionId: 'c1', zoneId: 'z1' } },
    });
    // The pending poll goes through the pinned connection, never through the resolver.
    zone.status = 'pending';
    const b = await job();
    await run();
    t += MIN;
    await run();
    expect(connections.get).toHaveBeenLastCalledWith('c1');
    expect(cf.getZone).toHaveBeenCalledWith({ token: 'tok', accountId: undefined }, 'z1');
    expect(zones.resolve).toHaveBeenCalledTimes(3);
    expect(await item(b)).toMatchObject({ step: 'zone' });
  });

  it('the pinned connection removed during a pending wait → checks go to Google instead', async () => {
    zone.status = 'pending';
    const id = await job();
    await run();
    connected = false;
    visible = true;
    t += MIN;
    await run();
    expect(cf.getZone).not.toHaveBeenCalled();
    expect(await item(id)).toMatchObject({ status: 'done' });
  });
});

describe('nameservers at Namecheap (FR-DOM-12, ADR-0016)', () => {
  const PAIR = ['ada.ns.cloudflare.com', 'bob.ns.cloudflare.com'];
  const switching = () => job({ google: { sub: 's1' }, dnsWaitMs: WAIT_LIMIT_MS, switchNs: true });
  const trail = async (id: string) => (await item(id)).log.map((l) => `${l.step}:${l.outcome}`);

  beforeEach(() => {
    zone.status = 'pending';
    zone.name_servers = PAIR;
  });

  it('without the choice: not a single Namecheap call, the usual wait', async () => {
    const id = await job();
    await run();
    expect(await item(id)).toMatchObject({ status: 'waiting_dns', step: 'zone' });
    expect(nc.find).not.toHaveBeenCalled();
    expect(nc.client.setNameservers).not.toHaveBeenCalled();
  });

  it('pending zone: the pair is set at the account that has the domain, then the zone wait → done', async () => {
    const id = await switching();
    await run();
    let it1 = await item(id);
    expect(it1).toMatchObject({
      status: 'waiting_dns',
      step: 'zone',
      nextAttemptAt: t + MIN,
      result: { reason: 'ns_pending', nameServers: PAIR, recordId: `rec-${D}` },
    });
    expect(nc.client.setNameservers).toHaveBeenCalledWith(
      { user: 'NcUser', key: 'nckey', clientIp: '203.0.113.7' },
      D,
      PAIR,
    );
    expect(await trail(id)).toEqual(['start:not_owner', 'token:token', 'dns:created_ns_pending', 'ns_switch:switched']);
    expect(it1.log.at(-1)?.detail).toBe(`Reg: nothing to copy; Namecheap DNS → ${PAIR.join(', ')}`);
    expect(it1.log.at(-1)?.isError).toBeUndefined();
    expect(sv.insert).not.toHaveBeenCalled();

    zone.status = 'active';
    visible = true;
    t += MIN;
    await run();
    t += MIN;
    await run();
    it1 = await item(id);
    expect(it1.status).toBe('done');
    expect(nc.client.setNameservers).toHaveBeenCalledOnce();
  });

  it('a subdomain asks Namecheap about its zone apex, never about itself', async () => {
    const id = (
      await store.createJob(
        'domains',
        [`blog.${D}`],
        { google: { sub: 's1' }, dnsWaitMs: WAIT_LIMIT_MS, switchNs: true },
        t,
      )
    ).id;
    await run();
    expect(nc.find).toHaveBeenCalledWith(D);
    expect(nc.client.nameservers).toHaveBeenCalledWith(expect.anything(), D);
    expect(nc.client.setNameservers).toHaveBeenCalledWith(expect.anything(), D, PAIR);
    expect((await trail(id)).at(-1)).toBe('ns_switch:switched');
  });

  it('the pair already set (any order and case): read, not set again', async () => {
    ncNs = { namecheapDns: false, nameservers: ['BOB.ns.cloudflare.com', 'ada.ns.cloudflare.com'] };
    const id = await switching();
    await run();
    expect(nc.client.setNameservers).not.toHaveBeenCalled();
    expect((await trail(id)).at(-1)).toBe('ns_switch:already');
    expect(await item(id)).toMatchObject({ status: 'waiting_dns', step: 'zone' });
  });

  it('an active zone never asks Namecheap', async () => {
    zone.status = 'active';
    const id = await switching();
    await run();
    expect(nc.find).not.toHaveBeenCalled();
    expect(await item(id)).toMatchObject({ status: 'waiting_dns', step: 'verify' });
  });

  it('not at any Namecheap account, or a list that failed: logged, the usual wait', async () => {
    ncMatch = { failed: [] };
    const a = await switching();
    await run();
    expect((await item(a)).log.at(-1)).toMatchObject({ step: 'ns_switch', outcome: 'not_at_namecheap' });
    expect((await item(a)).log.at(-1)?.isError).toBeUndefined();
    expect(await item(a)).toMatchObject({ status: 'waiting_dns', step: 'zone' });

    ncMatch = { failed: [{ label: 'Reg', error: '1011150 Parameter RequestIP is invalid' }] };
    const b = (await store.createJob('domains', ['b.com'], { google: { sub: 's1' }, switchNs: true }, t)).id;
    await run();
    const ib = (await store.getItems(b))[0];
    expect(ib?.log.at(-1)).toMatchObject({ outcome: 'not_at_namecheap', isError: true });
    expect(ib?.log.at(-1)?.detail).toContain('Reg: 1011150');
    expect(ib).toMatchObject({ status: 'waiting_dns', step: 'zone' });
    expect(nc.client.setNameservers).not.toHaveBeenCalled();
  });

  it('a Namecheap refusal never fails the item: an error in the log, the usual wait', async () => {
    ncError = () => {
      throw new NamecheapError('1011150', 'Parameter RequestIP is invalid');
    };
    const id = await switching();
    await run();
    const it1 = await item(id);
    expect(it1).toMatchObject({ status: 'waiting_dns', step: 'zone', result: { reason: 'ns_pending' } });
    expect(it1.log.at(-1)).toMatchObject({ step: 'ns_switch', outcome: 'namecheap_refused', isError: true });
    expect(it1.log.at(-1)?.detail).toContain('Reg: Namecheap 1011150');
  });

  it('the domain left the account since the list was read: logged as not there, no error', async () => {
    ncError = () => {
      throw new NamecheapError('2016166', 'Domain is not associated with your account');
    };
    const id = await switching();
    await run();
    expect((await item(id)).log.at(-1)).toMatchObject({ outcome: 'not_at_namecheap' });
    expect((await item(id)).log.at(-1)?.isError).toBeUndefined();
  });

  it('Namecheap not reached: retried; the run of failures gives up into the wait, never failed', async () => {
    ncError = () => {
      throw new TransientError('HTTP 503: down');
    };
    const id = await switching();
    await run();
    expect(await item(id)).toMatchObject({ status: 'working', step: 'ns_switch' });
    for (let i = 0; i < 12; i++) {
      t += 31 * MIN;
      await run(2);
    }
    const it1 = await item(id);
    expect(it1.status).toBe('waiting_dns');
    expect(it1.failedStep ?? null).toBeNull();
    // The engine logs the transient tries on the step too; the last one is the give-up.
    const tries = it1.log.filter((l) => l.step === 'ns_switch');
    expect(tries.at(-1)).toMatchObject({ outcome: 'namecheap_refused', isError: true });
  });

  describe('the records first (ADR-0018)', () => {
    const SITE = [
      { name: '@', type: 'A', address: '198.51.100.7', ttl: 1800 },
      { name: 'www', type: 'CNAME', address: `${D}.`, ttl: 1800 },
      { name: '@', type: 'MX', address: 'mx.mail.example.', mxPref: 10, ttl: 1800 },
      { name: '@', type: 'TXT', address: 'v=spf1 include:mail.example ~all', ttl: 1800 },
    ];
    const held = async (id: string) => {
      const last = (await item(id)).log.at(-1);
      expect(last).toMatchObject({ step: 'ns_switch', outcome: 'ns_held' });
      expect(nc.client.setNameservers).not.toHaveBeenCalled();
      expect(await item(id)).toMatchObject({ status: 'waiting_dns', step: 'zone', result: { reason: 'ns_pending' } });
      return last;
    };

    it('copies the records of Namecheap’s DNS in one batch, then switches; the log has no contents', async () => {
      ncHosts = { hosts: SITE };
      const id = await switching();
      await run();
      expect(cf.createRecords).toHaveBeenCalledOnce();
      expect(cf.createRecords.mock.calls[0]?.[2]).toEqual([
        { type: 'A', name: D, content: '198.51.100.7', ttl: 1800 },
        { type: 'CNAME', name: `www.${D}`, content: D, ttl: 1800 },
        { type: 'MX', name: D, content: 'mx.mail.example', priority: 10, ttl: 1800 },
        { type: 'TXT', name: D, content: 'v=spf1 include:mail.example ~all', ttl: 1800 },
      ]);
      expect(nc.client.setNameservers).toHaveBeenCalledWith(expect.anything(), D, PAIR);
      const last = (await item(id)).log.at(-1);
      expect(last).toMatchObject({ step: 'ns_switch', outcome: 'switched' });
      expect(last?.detail).toBe(
        `Reg: 4 records copied (A @, CNAME www, MX @, TXT @); Namecheap DNS → ${PAIR.join(', ')}`,
      );
      expect(JSON.stringify((await item(id)).log)).not.toMatch(/198\.51|mail\.example|spf1/);
      // The batch went before the switch.
      expect(cf.createRecords.mock.invocationCallOrder[0]).toBeLessThan(
        nc.client.setNameservers.mock.invocationCallOrder[0] ?? 0,
      );
    });

    it('DNS elsewhere: nothing read or written, the switch is held without an error', async () => {
      ncNs = { namecheapDns: false, nameservers: ['ns1.host.example', 'ns2.host.example'] };
      const id = await switching();
      await run();
      const last = await held(id);
      expect(last?.detail).toBe('dns_elsewhere — Reg: ns1.host.example, ns2.host.example');
      expect(last?.isError).toBeUndefined();
      expect(nc.client.hosts).not.toHaveBeenCalled();
      expect(cf.createRecords).not.toHaveBeenCalled();
    });

    it('a redirect elsewhere, Namecheap mail or an unknown type: held, nothing written', async () => {
      const cases: [NcHosts, string][] = [
        [{ hosts: [{ name: '@', type: 'URL301', address: 'https://other.example/' }] }, 'not_portable — Reg: URL301 @'],
        [{ emailType: 'FWD', hosts: SITE }, 'mail — Reg: EmailType FWD'],
        [
          { hosts: [...SITE, { name: '_sip._tcp', type: 'SRV', address: '10 5 5060 sip.example' }] },
          'not_portable — Reg: SRV _sip._tcp',
        ],
      ];
      for (const [hosts, detail] of cases) {
        ncHosts = hosts;
        const id = (await store.createJob('domains', [D], { google: { sub: 's1' }, switchNs: true }, t)).id;
        await run();
        expect((await held(id))?.detail).toBe(detail);
      }
      expect(cf.createRecords).not.toHaveBeenCalled();
    });

    it('a parked domain is switched: its redirect to itself is left out, the rest copied', async () => {
      ncHosts = {
        hosts: [
          { name: '@', type: 'URL', address: `http://www.${D}/` },
          { name: 'www', type: 'CNAME', address: 'parkingpage.namecheap.com.' },
        ],
      };
      const id = await switching();
      await run();
      expect(cf.createRecords.mock.calls[0]?.[2]).toEqual([
        { type: 'CNAME', name: `www.${D}`, content: 'parkingpage.namecheap.com', ttl: 1 },
      ]);
      expect((await item(id)).log.at(-1)?.detail).toBe(
        `Reg: 1 records copied (CNAME www); left out: URL @ (parking); Namecheap DNS → ${PAIR.join(', ')}`,
      );
    });

    it('Cloudflare refuses the batch: nothing written, held as an error', async () => {
      ncHosts = { hosts: SITE };
      batchError = () => {
        throw new HttpError(400, '{"code":81053}', CF);
      };
      const id = await switching();
      await run();
      const last = await held(id);
      expect(last?.isError).toBe(true);
      expect(last?.detail).toContain('import_failed — Reg: Cloudflare: ');
      expect(zoneRecords).toEqual([]);
    });

    it('the batch answer lost after writing: the retry finds the records, adds nothing, switches', async () => {
      ncHosts = { hosts: SITE };
      batchLost = true;
      const id = await switching();
      await run();
      expect(await item(id)).toMatchObject({ status: 'working', step: 'ns_switch' });
      t += 31 * MIN;
      await run();
      expect(cf.createRecords).toHaveBeenCalledOnce();
      expect(nc.client.setNameservers).toHaveBeenCalledOnce();
      expect((await item(id)).log.at(-1)?.detail).toBe(
        `Reg: nothing to copy; left out: A @ (the zone has its own), CNAME www (the zone has its own), MX @ (already there), TXT @ (already there); Namecheap DNS → ${PAIR.join(', ')}`,
      );
    });

    it('the job’s site records win on @ and www; our own TXT is not added twice', async () => {
      ncHosts = {
        hosts: [...SITE, { name: '@', type: 'TXT', address: TXT }],
      };
      const id = (
        await store.createJob(
          'domains',
          [D],
          {
            google: { sub: 's1' },
            switchNs: true,
            createZone: { connectionId: 'c1', accountId: 'acc1' },
            siteRecord: { type: 'A', content: '203.0.113.9', proxied: false },
          },
          t,
        )
      ).id;
      match = () => (account.length ? { ...found(), zone: { ...account[0], name: D } as Zone } : { kind: 'none' });
      await run(12);
      expect(sites.map((s) => s.name).sort()).toEqual([D, `www.${D}`]);
      expect(cf.createRecords.mock.calls[0]?.[2]?.map((r) => `${r.type} ${r.name}`)).toEqual([`MX ${D}`, `TXT ${D}`]);
      expect((await item(id)).log.at(-1)?.detail).toContain(
        'left out: A @ (the zone has its own), CNAME www (the zone has its own), TXT @ (already there)',
      );
    });

    it('records that cannot be read hold the switch: other DNS by now, a refusal, the last transient', async () => {
      const cases: [() => never, string, boolean][] = [
        [
          () => {
            throw new NamecheapError('2030288', 'not using proper DNS servers');
          },
          'dns_elsewhere — Reg: Namecheap 2030288',
          false,
        ],
        [
          () => {
            throw new NamecheapError('unreadable', 'No DomainDNSGetHostsResult in the answer');
          },
          'import_failed — Reg: Namecheap: Namecheap unreadable',
          true,
        ],
      ];
      for (const [error, detail, isError] of cases) {
        nc.client.hosts.mockImplementationOnce(async () => error());
        const id = (await store.createJob('domains', [D], { google: { sub: 's1' }, switchNs: true }, t)).id;
        await run();
        const last = await held(id);
        expect(last?.detail).toContain(detail);
        expect(last?.isError).toBe(isError || undefined);
      }
      // Not reached ten times in a row: retried, then held — never switched.
      nc.client.hosts.mockImplementation(async () => {
        throw new TransientError('HTTP 503: down');
      });
      const id = await switching();
      for (let i = 0; i < 12; i++) {
        await run(2);
        t += 31 * MIN;
      }
      // The zone wait polls on after the hold: the ns_switch entry is the last of its step.
      const last = (await item(id)).log.filter((l) => l.step === 'ns_switch').at(-1);
      expect(last).toMatchObject({ outcome: 'ns_held', isError: true });
      expect(last?.detail).toContain('import_failed');
      expect(nc.client.setNameservers).not.toHaveBeenCalled();
    });

    it('Cloudflare refuses the token during the copy: held, not blocked, not switched', async () => {
      ncHosts = { hosts: SITE };
      batchError = () => {
        throw new HttpError(401, 'Invalid token', CF);
      };
      const id = await switching();
      await run();
      expect((await held(id))?.detail).toContain('import_failed');
    });

    it('the switch refused after the copy: the retry adds nothing, then switches', async () => {
      ncHosts = {
        hosts: [
          ...SITE,
          { name: '@', type: 'CAA', address: '0 issue "letsencrypt.org"' },
          { name: 'dev', type: 'NS', address: 'ns1.other.example.' },
        ],
      };
      nc.client.setNameservers.mockImplementationOnce(async () => {
        throw new TransientError('HTTP 502: down');
      });
      const id = await switching();
      await run();
      t += 31 * MIN;
      await run();
      expect(cf.createRecords).toHaveBeenCalledOnce();
      expect(nc.client.setNameservers).toHaveBeenCalledTimes(2);
      expect((await item(id)).log.at(-1)).toMatchObject({ outcome: 'switched' });
      expect((await item(id)).log.at(-1)?.detail).toContain('nothing to copy');
    });

    it('the zone’s connection gone: held, Namecheap’s records not even read', async () => {
      // Removed while the step runs: after `dns` pinned the zone, before the copy.
      nc.find.mockImplementationOnce(async () => {
        gone = 'c1';
        return ncMatch;
      });
      const id = await switching();
      await run();
      const last = (await item(id)).log.at(-1);
      expect(last).toMatchObject({ outcome: 'ns_held' });
      expect(last?.detail).toContain('no_connection');
      expect(nc.client.hosts).not.toHaveBeenCalled();
    });
  });
});

describe('inactive Cloudflare zones (ADR-0006)', () => {
  it('pending: the TXT is created, then only the zone is polled — no insert until it is active', async () => {
    zone.status = 'pending';
    const id = await job();
    await run();
    expect(await item(id)).toMatchObject({
      status: 'waiting_dns',
      step: 'zone',
      result: { reason: 'ns_pending', nameServers: ['ada.ns.cloudflare.com'], recordId: `rec-${D}` },
    });
    for (const wait of [1, 5, 15, 60]) {
      t += wait * MIN;
      await run();
    }
    expect(cf.getZone).toHaveBeenCalledTimes(4);
    expect(sv.insert).not.toHaveBeenCalled();
    expect(await item(id)).toMatchObject({ status: 'waiting_dns', step: 'zone', result: { checks: 4 } });

    zone.status = 'active';
    visible = true;
    t += 60 * MIN;
    await run();
    expect(await item(id)).toMatchObject({ status: 'waiting_dns', step: 'verify', nextAttemptAt: t + MIN });
    expect(sv.insert).not.toHaveBeenCalled();
    t += MIN;
    await run();
    expect(await item(id)).toMatchObject({ status: 'done', result: { reason: null } });
  });

  it('pending with our record already there (webmaster.tg): still waits for the zone, no insert', async () => {
    zone.status = 'pending';
    records = [TXT];
    visible = true;
    const id = await job();
    await run();
    expect(await item(id)).toMatchObject({ status: 'waiting_dns', step: 'zone' });
    expect(cf.createTxt).not.toHaveBeenCalled();
    expect(sv.insert).not.toHaveBeenCalled();
  });

  it('pending until the limit → failed: dns_timeout with the reason', async () => {
    zone.status = 'initializing';
    const id = await job();
    await run();
    t += WAIT_LIMIT_MS;
    await run();
    const it1 = await item(id);
    expect(it1).toMatchObject({ status: 'failed', failedStep: 'zone' });
    expect(it1.log.at(-1)).toMatchObject({ outcome: 'dns_timeout' });
    expect(it1.log.at(-1)?.detail).toContain('ns_pending');
  });

  it('moved or not authoritative → manual_dns at once, no record touched', async () => {
    zone.status = 'moved';
    const a = await job();
    await run();
    expect(await item(a)).toMatchObject({ status: 'manual_dns', result: { reason: 'zone_moved', txt: TXT } });
    zone = { ...zone, status: 'active', type: 'partial' };
    const b = await job();
    await run();
    expect(await item(b)).toMatchObject({ status: 'manual_dns', result: { reason: 'zone_not_authoritative' } });
    expect(cf.hasTxt).not.toHaveBeenCalled();
    expect(cf.createTxt).not.toHaveBeenCalled();
  });

  it('a pending zone that moves away → manual_dns, its own limit from now', async () => {
    zone.status = 'pending';
    const id = await job();
    await run();
    zone.status = 'moved';
    t += MIN;
    await run();
    expect(await item(id)).toMatchObject({
      status: 'manual_dns',
      step: 'verify',
      result: { reason: 'zone_moved' },
      deadlineAt: t + WAIT_LIMIT_MS,
    });
  });
});

describe('the check schedule and its limit (FR-DOM-4/5)', () => {
  it('1, 5, 15 minutes, then hourly; never past the limit; then one final check → dns_timeout', async () => {
    const id = await job();
    await run();
    const created = t;
    const gaps: number[] = [];
    let last = t;
    for (let i = 0; i < 6; i++) {
      t = (await item(id)).nextAttemptAt;
      gaps.push((t - last) / MIN);
      last = t;
      await run();
    }
    expect(gaps).toEqual([1, 5, 15, 60, 60, 60]);
    // Asleep past the limit: the next check is the final one.
    t = created + WAIT_LIMIT_MS + 5 * 60 * MIN;
    await run();
    const it1 = await item(id);
    expect(it1).toMatchObject({ status: 'failed', failedStep: 'verify' });
    expect(it1.log.at(-1)).toMatchObject({ outcome: 'dns_timeout' });
    expect(sv.insert).toHaveBeenCalledTimes(7);
  });

  it('long waits keep the history: repeated checks add no entries (FR-DOM-8)', async () => {
    const id = await job();
    await run();
    for (let i = 0; i < 25; i++) {
      t = (await item(id)).nextAttemptAt;
      await run();
    }
    const outcomes = (await item(id)).log.map((l) => `${l.step}:${l.outcome}`);
    expect(outcomes).toEqual(['start:not_owner', 'token:token', 'dns:created', 'verify:not_visible']);
    visible = true;
    t = (await item(id)).nextAttemptAt;
    await run();
    expect((await item(id)).log.map((l) => l.outcome).slice(-3)).toEqual(['verified', 'added', 'owner']);
  });

  it('the last check before the limit falls on the limit itself', async () => {
    const id = await job();
    await run();
    const deadline = (await item(id)).deadlineAt as number;
    for (let i = 0; i < 3; i++) {
      t = (await item(id)).nextAttemptAt;
      await run();
    }
    // Hourly now; 10 minutes before the limit the next check goes on the limit itself.
    t = deadline - 10 * MIN;
    await run();
    expect((await item(id)).nextAttemptAt).toBe(deadline);
  });

  it('retry after dns_timeout: the limit starts again; no new getToken, no second TXT', async () => {
    const id = await job();
    await run();
    t += WAIT_LIMIT_MS;
    await run();
    expect(await item(id)).toMatchObject({ status: 'failed' });
    t += 60 * MIN;
    expect(await store.retryFailed(id, t)).toBe(1);
    await run();
    const it1 = await item(id);
    expect(it1).toMatchObject({ status: 'waiting_dns', step: 'verify', deadlineAt: t + WAIT_LIMIT_MS });
    expect(it1.nextAttemptAt).toBe(t + 5 * MIN);
    expect(sv.getToken).toHaveBeenCalledTimes(1);
    expect(cf.createTxt).toHaveBeenCalledTimes(1);
  });

  it('the limit is the job’s own (FR-SET-4), not the default', async () => {
    const id = await job({ google: { sub: 's1' }, dnsWaitMs: 24 * 60 * MIN });
    await run();
    expect(await item(id)).toMatchObject({ deadlineAt: t + 24 * 60 * MIN });
  });

  it('retry starts the limit at the retry itself, even if the first check is blocked', async () => {
    const id = await job();
    await run();
    t += WAIT_LIMIT_MS;
    await run();
    const retried = t + 60 * MIN;
    t = retried;
    insertError = () => {
      throw new BlockedError('blocked_google');
    };
    await store.retryFailed(id, t);
    expect(await item(id)).toMatchObject({ deadlineAt: retried + WAIT_LIMIT_MS });
    await run();
    expect(await item(id)).toMatchObject({ status: 'blocked_google' });
    // Signed in again 70 hours later: 2 hours of the limit are left, not 72.
    insertError = null;
    t += 70 * 60 * MIN;
    await store.unblock('blocked_google', t, 's1');
    await run();
    expect(await item(id)).toMatchObject({ status: 'waiting_dns', deadlineAt: retried + WAIT_LIMIT_MS });
  });

  it('manual_dns past its limit → failed: dns_timeout', async () => {
    match = () => ({ kind: 'none' });
    const id = await job();
    await run();
    t += WAIT_LIMIT_MS;
    await run();
    const it1 = await item(id);
    expect(it1).toMatchObject({ status: 'failed', failedStep: 'verify' });
    expect(it1.log.at(-1)?.detail).toContain('no_zone');
  });

  it('paused across the limit: after resume one final check, then dns_timeout (FR-DOM-4)', async () => {
    const id = await job();
    await run();
    await store.setControl(id, 'paused', t);
    t += WAIT_LIMIT_MS + 10 * 60 * MIN;
    await run();
    expect(sv.insert).not.toHaveBeenCalled();
    await store.setControl(id, 'active', t);
    await run();
    expect(sv.insert).toHaveBeenCalledTimes(1);
    expect(await item(id)).toMatchObject({ status: 'failed', failedStep: 'verify' });
  });

  it('paused across the limit, and the record is visible by then: the final check succeeds', async () => {
    const id = await job();
    await run();
    await store.setControl(id, 'paused', t);
    t += WAIT_LIMIT_MS + 10 * 60 * MIN;
    visible = true;
    await store.setControl(id, 'active', t);
    await run();
    expect(await item(id)).toMatchObject({ status: 'done' });
  });

  it('the pending poll: Cloudflare 401 → blocked_cf; a run of transient errors keeps the schedule', async () => {
    zone.status = 'pending';
    const id = await job();
    await run();
    cf.getZone.mockImplementationOnce(async () => {
      throw new HttpError(401, '{}', 'https://api.cloudflare.com/client/v4/zones/z1');
    });
    t += MIN;
    await run();
    expect(await item(id)).toMatchObject({ status: 'blocked_cf', step: 'zone' });
    await store.unblock('blocked_cf', t);
    cf.getZone.mockImplementation(async () => {
      throw new TransientError('HTTP 502');
    });
    for (let i = 0; i < 10; i++) {
      await run(1);
      t = (await item(id)).nextAttemptAt;
    }
    expect(await item(id)).toMatchObject({ status: 'waiting_dns', step: 'zone', attempt: 0 });
    expect(sv.insert).not.toHaveBeenCalled();
    cf.getZone.mockImplementation(async () => ({ ...zone }));
  });

  it('status changes outside a step are in the history with their time (FR-DOM-8)', async () => {
    match = () => ({ kind: 'none' });
    const id = await job();
    await run();
    t += 1;
    await store.blockGoogle('s1', t);
    t += 1;
    await store.unblock('blocked_google', t, 's1');
    t += 1;
    await store.cancelJob(id, t);
    const tail = (await item(id)).log.slice(-3);
    const t0 = tail[0]?.at ?? 0;
    expect(tail.map((l) => [l.step, l.outcome, l.at - t0])).toEqual([
      ['verify', 'signed_out', 0],
      ['verify', 'unblocked', 1],
      ['verify', 'cancelled', 2],
    ]);
  });

  it('cancel stops manual_dns and blocked items alike', async () => {
    match = () => ({ kind: 'none' });
    const a = await job();
    await run();
    match = () => ({ kind: 'blocked' });
    const b = await job();
    await run();
    expect((await item(a)).status).toBe('manual_dns');
    expect((await item(b)).status).toBe('blocked_cf');
    await store.cancelJob(a, t);
    await store.cancelJob(b, t);
    t += MIN;
    await run();
    expect((await item(a)).status).toBe('cancelled');
    expect((await item(b)).status).toBe('cancelled');
    expect(sv.insert).not.toHaveBeenCalled();
  });

  it('a run of transient failures on verify continues the schedule instead of failing', async () => {
    const id = await job();
    await run();
    insertError = () => {
      throw new TransientError('HTTP 503');
    };
    t += MIN;
    for (let i = 0; i < 10; i++) {
      await run(1);
      t = (await item(id)).nextAttemptAt;
    }
    expect(await item(id)).toMatchObject({ status: 'waiting_dns', attempt: 0, result: { checks: 1 } });
  });

  it('another 400 from insert → failed: api_error with the raw answer', async () => {
    insertError = () => {
      throw new HttpError(400, '{"error":{"message":"Invalid domain"}}', 'https://www.googleapis.com/x');
    };
    const id = await job();
    await run();
    t += MIN;
    await run();
    const it1 = await item(id);
    expect(it1).toMatchObject({ status: 'failed', failedStep: 'verify' });
    expect(it1.log.at(-1)).toMatchObject({ outcome: 'api_error' });
    expect(it1.log.at(-1)?.detail).toContain('Invalid domain');
  });

  it('sign-in lost while waiting → blocked_google; after sign-in the wait goes on in its own mode', async () => {
    match = () => ({ kind: 'none' });
    const id = await job();
    await run();
    insertError = () => {
      throw new BlockedError('blocked_google');
    };
    t += MIN;
    await run();
    expect(await item(id)).toMatchObject({ status: 'blocked_google', step: 'verify' });
    insertError = null;
    await store.unblock('blocked_google', t, 's1');
    await run();
    expect(await item(id)).toMatchObject({ status: 'manual_dns', step: 'verify' });
  });
});

describe('add and confirm (FR-DOM-3, U-6)', () => {
  it('not siteOwner after add → add once more → failed: not_owner', async () => {
    visible = true;
    records = [TXT];
    sc.addSite.mockImplementation(async () => {});
    const id = await job();
    await run();
    const it1 = await item(id);
    expect(it1).toMatchObject({ status: 'failed', failedStep: 'confirm' });
    expect(it1.log.at(-1)).toMatchObject({ outcome: 'not_owner' });
    expect(sc.addSite).toHaveBeenCalledTimes(2);
  });

  /** Puts the item at `confirm`, as if `add` had answered with this place in a worker's order. */
  async function atConfirm(jobId: string, addSeq: number) {
    const { id } = await item(jobId);
    const lease = await store.claim(id, t, 1);
    await store.commit(id, lease as string, { status: 'working', step: 'confirm', result: { addSeq } }, t);
  }

  it('a worker restart between add and confirm: the new worker asks for a fresh list', async () => {
    owners.add(`sc-domain:${D}`);
    const id = await job();
    await atConfirm(id, 99); // remembered from the old worker; the new one counts from 0
    await run(1);
    expect(await item(id)).toMatchObject({ status: 'done' });
    expect(sc.listSites).toHaveBeenCalledOnce();
    expect(sc.addSite).not.toHaveBeenCalled();
  });

  it('property lists are kept per account: one account’s list never confirms another’s add', async () => {
    const other = { listSites: vi.fn(async () => []), addSite: vi.fn() } as unknown as typeof sc;
    google.mockImplementation(async (i?: Item) => {
      const params = (await store.getJob(i?.jobId ?? ''))?.params;
      const sub = (params?.google as { sub: string } | undefined)?.sub ?? 's1';
      return { sub, sv, sc: sub === 's1' ? sc : other };
    });
    owners.add(`sc-domain:${D}`);
    const second = await job({ google: { sub: 's2' }, dnsWaitMs: WAIT_LIMIT_MS }); // its start lists s2 first
    t += 1;
    const first = await job();
    await atConfirm(first, 0);
    await run(2);
    expect(other.listSites).toHaveBeenCalledOnce();
    expect(await item(first)).toMatchObject({ status: 'done' });
    expect(sc.addSite).not.toHaveBeenCalled();
    expect((await item(second)).log[0]).toMatchObject({ step: 'start', outcome: 'not_owner' });
  });

  it('cancel after the record was created: no change or delete of any record (FR-DOM-6)', async () => {
    records = ['google-site-verification=someone-else', 'v=spf1 -all'];
    const id = await job();
    await run();
    await store.cancelJob(id, t);
    t += MIN;
    await run();
    expect(await item(id)).toMatchObject({ status: 'cancelled' });
    expect(records).toEqual(['google-site-verification=someone-else', 'v=spf1 -all', TXT]);
    expect(cf.createTxt).toHaveBeenCalledTimes(1);
    expect(sv.insert).not.toHaveBeenCalled();
  });
});

describe('adding the domain to Cloudflare (ADR-0007, FR-DOM-9)', () => {
  const CREATE = {
    google: { sub: 's1' },
    dnsWaitMs: WAIT_LIMIT_MS,
    createZone: { connectionId: 'c1', accountId: 'acc1' },
  };
  const ZONES = 'https://api.cloudflare.com/client/v4/zones';
  const none = (): ZoneMatch => ({ kind: 'none' });
  const outcomes = (i: Item) => i.log.map((e) => `${e.step}:${e.outcome}`);
  const pending = (id = 'z9'): Zone => ({
    id,
    name: D,
    status: 'pending',
    type: 'full',
    name_servers: ['ada.ns', 'bob.ns'],
  });

  beforeEach(() => {
    match = none;
    zone = pending();
  });

  it('no zone anywhere and the job adds domains: zone made in the account, pinned, TXT made, waits for NS', async () => {
    const id = await job(CREATE);
    await run();
    const it1 = await item(id);
    expect(cf.createZone).toHaveBeenCalledOnce();
    expect(cf.createZone).toHaveBeenCalledWith({ token: 'tok', accountId: undefined }, 'acc1', D);
    expect(zones.forget).toHaveBeenCalled();
    expect(it1).toMatchObject({ status: 'waiting_dns', step: 'zone' });
    expect(it1.result).toMatchObject({
      zoneCreated: 'z9',
      cf: { connectionId: 'c1', zoneId: 'z9', zone: D },
      reason: 'ns_pending',
      nameServers: ['ada.ns', 'bob.ns'],
      recordId: `rec-${D}`,
    });
    expect(cf.createTxt).toHaveBeenCalledWith(expect.anything(), 'z9', D, TXT);
    expect(outcomes(it1)).toEqual(
      expect.arrayContaining(['dns:no_zone', 'zone_create:created', 'dns:created_ns_pending']),
    );
    expect(sv.insert).not.toHaveBeenCalled();
  });

  it('FR-DOM-12: a zone the job made has its NS switched at Namecheap to the new pair', async () => {
    const id = await job({ ...CREATE, switchNs: true });
    await run();
    const it1 = await item(id);
    expect(outcomes(it1)).toEqual(
      expect.arrayContaining(['zone_create:created', 'dns:created_ns_pending', 'ns_switch:switched']),
    );
    expect(nc.client.setNameservers).toHaveBeenCalledWith(expect.anything(), D, ['ada.ns', 'bob.ns']);
    expect(it1).toMatchObject({ status: 'waiting_dns', step: 'zone', result: { cf: { zoneId: 'z9' } } });
  });

  it('a job that does not add domains, or a subdomain: manual DNS as before, no zone made', async () => {
    const plain = await job();
    const sub = (await store.createJob('domains', ['blog.a.com'], CREATE, t)).id;
    await run();
    expect(await item(plain)).toMatchObject({ status: 'manual_dns' });
    expect(await item(sub)).toMatchObject({ status: 'manual_dns' });
    expect(cf.createZone).not.toHaveBeenCalled();
    expect(cf.zoneByName).not.toHaveBeenCalled();
  });

  it('a zone_create cut short after Cloudflare answered: the zone is found, not made twice', async () => {
    account = [pending('z7')];
    const id = await job(CREATE);
    await run();
    const it1 = await item(id);
    expect(cf.createZone).not.toHaveBeenCalled();
    expect(it1.result.cf).toMatchObject({ zoneId: 'z7' });
    expect(outcomes(it1)).toContain('zone_create:found');
  });

  it('"already exists": seen now → taken; not seen by this connection → failed: zone_elsewhere', async () => {
    const exists = () => new HttpError(400, JSON.stringify({ success: false, errors: [{ code: 1061 }] }), ZONES);
    createError = () => {
      account.push(pending('z8')); // made by a step cut short before its answer
      throw exists();
    };
    const taken = await job(CREATE);
    await run();
    expect((await item(taken)).result.cf).toMatchObject({ zoneId: 'z8' });

    account = [];
    createError = () => {
      throw exists();
    };
    const elsewhere = await job(CREATE);
    await run();
    const it2 = await item(elsewhere);
    expect(it2).toMatchObject({ status: 'failed', failedStep: 'zone_create' });
    expect(it2.log.at(-1)).toMatchObject({ outcome: 'zone_elsewhere' });
  });

  it('403 → failed: cf_permission naming Zone Edit; another refusal → failed: zone_create with the answer', async () => {
    createError = () => {
      throw new HttpError(403, '{"success":false,"errors":[{"code":9109}]}', ZONES);
    };
    const denied = await job(CREATE);
    await run();
    expect((await item(denied)).log.at(-1)).toMatchObject({ outcome: 'cf_permission', isError: true });
    expect((await item(denied)).log.at(-1)?.detail).toContain('Zone Edit');

    // Code 9109 means missing permission whatever the HTTP status.
    createError = () => {
      throw new HttpError(400, '{"success":false,"errors":[{"code":9109}]}', ZONES);
    };
    const denied400 = await job(CREATE);
    await run();
    expect((await item(denied400)).log.at(-1)).toMatchObject({ outcome: 'cf_permission', isError: true });

    createError = () => {
      throw new HttpError(400, '{"success":false,"errors":[{"code":1105,"message":"limit"}]}', ZONES);
    };
    const refused = await job(CREATE);
    await run();
    const it2 = await item(refused);
    expect(it2.log.at(-1)).toMatchObject({ outcome: 'zone_create', isError: true });
    expect(it2.log.at(-1)?.detail).toContain('1105');
  });

  it('code 1118 (a new account holds one pending zone): waits with reason zone_limit on the schedule, not an error; made once allowed', async () => {
    const limitBody =
      '{"success":false,"errors":[{"code":1118,"message":"You have exceeded the limit for adding zones. Please activate some zones."}],"messages":[],"result":null}';
    let refuse = true;
    createError = () => {
      if (refuse) throw new TransientError(`HTTP 429: ${limitBody}`);
      return undefined as never;
    };
    const id = await job(CREATE);
    await run();
    const it1 = await item(id);
    expect(it1).toMatchObject({ status: 'waiting_dns', step: 'zone_create' });
    expect(it1.result).toMatchObject({ wait: 'waiting_dns', reason: 'zone_limit' });
    expect(it1.nextAttemptAt).toBe(t + MIN);
    expect(it1.log.some((l) => l.isError)).toBe(false);
    expect(outcomes(it1)).toContain('zone_create:zone_limit');
    // Not "waiting for you": the domain goes on by itself once a pending zone is active.
    expect(itemNeed(it1)).toBeNull();

    // Still refused: the FR-DOM-4 schedule goes on (5 minutes), one log entry for the series.
    t = it1.nextAttemptAt;
    await run();
    const it2 = await item(id);
    expect(it2).toMatchObject({ status: 'waiting_dns', step: 'zone_create' });
    expect(it2.nextAttemptAt).toBe(t + 5 * MIN);
    expect(outcomes(it2).filter((o) => o === 'zone_create:zone_limit')).toHaveLength(1);

    refuse = false;
    t = it2.nextAttemptAt;
    await run();
    const it3 = await item(id);
    expect(it3).toMatchObject({ status: 'waiting_dns', step: 'zone' });
    expect(it3.result).toMatchObject({ reason: 'ns_pending', zoneCreated: 'z9' });
    expect(cf.createZone).toHaveBeenCalledTimes(3);
  });

  it('leaving a zone_limit wait starts the DNS wait afresh: no old deadline or check count (Codex review)', async () => {
    let refuse = true;
    createError = () => {
      if (refuse) throw new TransientError('HTTP 429: {"success":false,"errors":[{"code":1118}]}');
      return undefined as never;
    };
    const id = await job(CREATE);
    await run();
    const it1 = await item(id);
    expect(it1.attempt).toBe(0); // a refusal with 1118 spends none of the engine's transient retries
    // Allowed near the end of the first wait; the zone is already active and the exact TXT is there
    // (another job made it): `dns` goes straight to `verify`, which must not inherit the old limit.
    refuse = false;
    zone = { ...pending(), status: 'active' };
    records.push(TXT);
    t = (it1.deadlineAt as number) - MIN;
    await run();
    const it2 = await item(id);
    expect(it2).toMatchObject({ status: 'waiting_dns', step: 'verify' });
    expect(it2.deadlineAt).toBe(t + WAIT_LIMIT_MS);
    expect(it2.nextAttemptAt).toBe(t + 5 * MIN);
  });

  it('code 1118 past the wait limit → failed: dns_timeout; also as a non-429 answer', async () => {
    createError = () => {
      throw new HttpError(400, '{"success":false,"errors":[{"code":1118}]}', ZONES);
    };
    const id = await job(CREATE);
    await run();
    expect(await item(id)).toMatchObject({ status: 'waiting_dns', step: 'zone_create' });
    t += WAIT_LIMIT_MS + MIN;
    await run();
    const it1 = await item(id);
    expect(it1).toMatchObject({ status: 'failed', failedStep: 'zone_create' });
    expect(it1.log.at(-1)).toMatchObject({ outcome: 'dns_timeout' });
  });

  it("Cloudflare's pace: 25 zones per 10 minutes per connection; the 26th waits, without an error", async () => {
    const domains = Array.from({ length: 26 }, (_, i) => `n${i}.com`);
    const { id } = await store.createJob('domains', domains, CREATE, t);
    const e = engine();
    while (await e.tick()) {}
    expect(cf.createZone).toHaveBeenCalledTimes(25);
    const late = (await store.getItems(id)).filter((i) => i.step === 'zone_create');
    expect(late).toHaveLength(1);
    expect(late[0]).toMatchObject({ status: 'working', attempt: 0 });
    expect(late[0]?.nextAttemptAt).toBeGreaterThan(t);
    expect(late[0]?.log.some((l) => l.isError)).toBe(false);
    t += 10 * MIN;
    while (await e.tick()) {}
    expect(cf.createZone).toHaveBeenCalledTimes(26);
  });

  it('the pace survives a restart of the worker: a new handler sees the zones made before it', async () => {
    await store.createJob(
      'domains',
      Array.from({ length: 10 }, (_, i) => `a${i}.com`),
      CREATE,
      t,
    );
    const first = engine();
    while (await first.tick()) {}
    expect(cf.createZone).toHaveBeenCalledTimes(10);
    t += MIN;
    await store.createJob(
      'domains',
      Array.from({ length: 20 }, (_, i) => `b${i}.com`),
      CREATE,
      t,
    );
    const restarted = engine(); // a fresh domainStep: nothing kept in memory
    while (await restarted.tick()) {}
    expect(cf.createZone).toHaveBeenCalledTimes(25);
  });

  it('the nameservers are kept with the pin, even when the next read of the zone fails', async () => {
    cf.getZone.mockRejectedValue(new TransientError('HTTP 502'));
    const id = await job(CREATE);
    await run();
    const it1 = await item(id);
    expect(it1.step).toBe('dns');
    expect(it1.result).toMatchObject({ zoneCreated: 'z9', nameServers: ['ada.ns', 'bob.ns'] });
  });

  it('activation check at most hourly while waiting for NS; refused → the wait goes on', async () => {
    match = found; // the zone exists already, pending
    const id = await job();
    await run();
    expect(await item(id)).toMatchObject({ status: 'waiting_dns', step: 'zone' });
    t += MIN;
    await run();
    expect(cf.activationCheck).toHaveBeenCalledOnce();
    expect(cf.activationCheck).toHaveBeenCalledWith(expect.anything(), 'z9');
    t += 5 * MIN;
    await run();
    expect(cf.getZone).toHaveBeenCalledTimes(2);
    expect(cf.activationCheck).toHaveBeenCalledOnce(); // not again within the hour
    cf.activationCheck.mockRejectedValue(new HttpError(403, '{"errors":[{"code":9109}]}', ZONES));
    t += 61 * MIN;
    await run();
    expect(cf.activationCheck).toHaveBeenCalledTimes(2);
    expect(await item(id)).toMatchObject({ status: 'waiting_dns', step: 'zone' });
  });

  it('the check comes after a good read of the zone: a failed read never repeats it within the hour', async () => {
    match = found;
    await job();
    await run();
    t += MIN;
    cf.getZone.mockRejectedValueOnce(new TransientError('HTTP 502'));
    await run();
    expect(cf.activationCheck).not.toHaveBeenCalled();
    t += 5 * MIN;
    await run();
    expect(cf.activationCheck).toHaveBeenCalledOnce();
    expect(await store.secrets.get('zone-activation:z9')).toBe(t);
    t += 5 * MIN;
    cf.getZone.mockRejectedValueOnce(new TransientError('HTTP 502'));
    await run();
    t += 5 * MIN;
    await run();
    expect(cf.activationCheck).toHaveBeenCalledOnce();
  });

  it('a wait that times out makes no check, so Retry right after it does not repeat one', async () => {
    match = found;
    const id = await job();
    await run();
    t += MIN;
    await run();
    expect(cf.activationCheck).toHaveBeenCalledOnce();
    t += WAIT_LIMIT_MS;
    await run();
    expect(await item(id)).toMatchObject({ status: 'failed' });
    expect(cf.activationCheck).toHaveBeenCalledOnce(); // the timed-out pass asked nothing
    await store.retryFailed(id, t);
    await run();
    expect(cf.activationCheck).toHaveBeenCalledTimes(2); // the hour has passed: one check, committed
    expect(await store.secrets.get('zone-activation:z9')).toBe(t);
    await store.retryFailed(id, t);
    await run();
    expect(cf.activationCheck).toHaveBeenCalledTimes(2);
  });

  it('a zone read without name_servers keeps the pair saved with the pin', async () => {
    zone = { ...pending(), name_servers: undefined };
    cf.createZone.mockImplementationOnce(async (_c: unknown, _a: string, name: string) => {
      const made = { ...pending(), name };
      account.push(made);
      return made;
    });
    const id = await job(CREATE);
    await run();
    expect((await item(id)).result).toMatchObject({ reason: 'ns_pending', nameServers: ['ada.ns', 'bob.ns'] });
  });

  it('added meanwhile through another connection: that zone is taken, no second POST', async () => {
    let calls = 0;
    // `dns` sees nothing; by the time `zone_create` looks again, another job has added the domain.
    match = () =>
      ++calls === 1
        ? { kind: 'none' }
        : { kind: 'found', connection: { id: 'c2', label: 'Other' }, zone: pending('z5') };
    const id = await job(CREATE);
    await run();
    expect(cf.createZone).not.toHaveBeenCalled();
    const it1 = await item(id);
    expect(it1.result.cf).toMatchObject({ connectionId: 'c2', zoneId: 'z5' });
    expect(it1.log.map((l) => `${l.step}:${l.outcome}`)).toContain('zone_create:exists');
  });

  it('the pin moved to another zone: the old zone neither steers `dns` nor lends its nameservers', async () => {
    cf.getZone.mockRejectedValue(new TransientError('HTTP 502')); // stalls at `dns` after zone_create
    const id = await job(CREATE);
    await run();
    expect(await item(id)).toMatchObject({ step: 'dns', result: { zoneCreated: 'z9' } });
    gone = 'c1'; // its connection removed; the domain is found in another one, pending, no NS listed
    cf.getZone.mockReset();
    match = () => ({
      kind: 'found',
      connection: { id: 'c2', label: 'Other' },
      zone: { id: 'z1', name: D, status: 'pending', type: 'full' },
    });
    t += 60 * MIN;
    await run();
    const it1 = await item(id);
    expect(it1.result).toMatchObject({ cf: { zoneId: 'z1' }, reason: 'ns_pending', nameServers: [] });
  });

  it('the job’s connection replaced by a new one for the same account: that one adds the domain', async () => {
    gone = 'c1';
    replaced = true;
    const id = await job(CREATE);
    await run();
    expect(cf.createZone).toHaveBeenCalledWith({ token: 'tok3', accountId: 'acc1' }, 'acc1', D);
    expect((await item(id)).result.cf).toMatchObject({ connectionId: 'c3', zoneId: 'z9' });
  });

  it('the slot counts from the answer; a request our own limiter never sent gives it back', async () => {
    cf.createZone.mockImplementationOnce(async () => {
      throw new RateLimitedError(5000);
    });
    const id = await job(CREATE);
    await run(1);
    expect((await store.secrets.get<number[]>('zones-created:c1')) ?? []).toEqual([]);
    expect(await item(id)).toMatchObject({ step: 'zone_create', status: 'working' });
    const start = t;
    cf.createZone.mockImplementationOnce(async (_c: unknown, _a: string, name: string) => {
      t += 3000; // the answer comes 3 s after the slot was taken
      const made = { ...pending(), name };
      account.push(made);
      return made;
    });
    t += 5000;
    await run();
    expect(await store.secrets.get('zones-created:c1')).toEqual([start + 8000]);
  });

  it('one activation check an hour per zone, however many items wait on it', async () => {
    match = found;
    await store.createJob('domains', ['a.com', 'blog.a.com'], { google: { sub: 's1' }, dnsWaitMs: WAIT_LIMIT_MS }, t);
    await run();
    t += MIN;
    await run();
    expect(cf.getZone).toHaveBeenCalledTimes(2);
    expect(cf.activationCheck).toHaveBeenCalledOnce();
  });

  it('9109 on the look-up before creating → failed: cf_permission, not api_error', async () => {
    cf.zoneByName.mockRejectedValueOnce(new HttpError(400, '{"success":false,"errors":[{"code":9109}]}', ZONES));
    const id = await job(CREATE);
    await run();
    expect((await item(id)).log.at(-1)).toMatchObject({ outcome: 'cf_permission' });
  });

  it('a POST whose answer is lost (timeout) drops the zone cache; the retry finds the zone, no second POST', async () => {
    cf.createZone.mockImplementationOnce(async (_c: unknown, _a: string, name: string) => {
      account.push({ ...pending(), name }); // Cloudflare made it…
      throw new TransientError('Network error: timeout'); // …but the answer never came
    });
    const id = await job(CREATE);
    await run();
    expect(zones.forget).toHaveBeenCalled();
    t += 10 * MIN;
    await run();
    expect(cf.createZone).toHaveBeenCalledOnce();
    expect((await item(id)).result.cf).toMatchObject({ zoneId: 'z9' });
  });

  it('replaced by a user token that lists the account: that connection adds the domain', async () => {
    gone = 'c1';
    connections.list.mockResolvedValue([{ id: 'u1', token: 'utok', label: 'User', addedAt: 3 }]);
    cf.listAccounts.mockImplementation(async (c: { token: string }) =>
      c.token === 'utok' ? [{ id: 'acc1', name: 'One' }] : [],
    );
    const id = await job(CREATE);
    await run();
    expect(cf.createZone).toHaveBeenCalledWith(expect.objectContaining({ token: 'utok' }), 'acc1', D);
    expect((await item(id)).result.cf).toMatchObject({ connectionId: 'u1' });
  });

  it('Cloudflare not reached while finding the replacement: retried, never blocked_cf', async () => {
    gone = 'c1';
    connections.list.mockResolvedValue([{ id: 'u1', token: 'utok', label: 'User', addedAt: 3 }]);
    cf.listAccounts.mockRejectedValueOnce(new TransientError('HTTP 503'));
    cf.listAccounts.mockImplementation(async () => [{ id: 'acc1', name: 'One' }]);
    const id = await job(CREATE);
    await run(1);
    expect((await item(id)).status).not.toBe('blocked_cf');
    t += 10 * MIN;
    await run();
    expect(cf.createZone).toHaveBeenCalledWith(expect.objectContaining({ token: 'utok' }), 'acc1', D);
  });

  it('an answer later than the reservation keeps its own time: the window is never shortened', async () => {
    const asked = t;
    cf.createZone.mockImplementationOnce(async (_c: unknown, _a: string, name: string) => {
      t += 100_000; // the limiter and a slow answer took longer than the bound
      const made = { ...pending(), name };
      account.push(made);
      return made;
    });
    await job(CREATE);
    await run(1);
    expect(await store.secrets.get('zones-created:c1')).toEqual([asked + 100_000]);
  });

  it('the slot is reserved until the latest possible answer: a stop before the answer never shortens it', async () => {
    let seen: number[] | undefined;
    cf.createZone.mockImplementationOnce(async (_c: unknown, _a: string, name: string) => {
      seen = await store.secrets.get<number[]>('zones-created:c1');
      const made = { ...pending(), name };
      account.push(made);
      return made;
    });
    await job(CREATE);
    await run();
    expect(seen).toEqual([t + 85_000]); // limiter waits up to a minute + request timeout 25 s
    expect(await store.secrets.get('zones-created:c1')).toEqual([t]); // the answer came at once
  });

  it('an activation check our own limiter never sent gives the hour back', async () => {
    match = found;
    const id = await job();
    await run();
    t += MIN;
    cf.activationCheck.mockRejectedValueOnce(new RateLimitedError(2000));
    await run();
    expect(cf.activationCheck).toHaveBeenCalledOnce();
    expect(await store.secrets.get('zone-activation:z9')).toBeUndefined();
    t += 3000;
    await run();
    expect(cf.activationCheck).toHaveBeenCalledTimes(2);
    expect(await item(id)).toMatchObject({ status: 'waiting_dns', step: 'zone' });
  });
});

describe('site records (FR-DOM-10)', () => {
  const SITE = { type: 'A', content: '203.0.113.7', proxied: false };
  const WITH_SITE = {
    google: { sub: 's1' },
    dnsWaitMs: WAIT_LIMIT_MS,
    createZone: { connectionId: 'c1', accountId: 'acc1' },
    siteRecord: SITE,
  };
  const outcomes = (i: Item) => i.log.map((e) => `${e.step}:${e.outcome}`);

  beforeEach(() => {
    match = () => ({ kind: 'none' });
    zone = { id: 'z9', name: D, status: 'pending', type: 'full', name_servers: ['ada.ns', 'bob.ns'] };
  });

  it('in the zone the job added: root and www get the record, not proxied; then the TXT and the NS wait', async () => {
    const id = await job(WITH_SITE);
    await run();
    expect(cf.createSiteRecord.mock.calls.map((c) => c[2])).toEqual([
      { type: 'A', name: D, content: '203.0.113.7', proxied: false },
      { type: 'A', name: `www.${D}`, content: '203.0.113.7', proxied: false },
    ]);
    expect(cf.createSiteRecord.mock.calls.every((c) => c[1] === 'z9')).toBe(true);
    const it1 = await item(id);
    expect(outcomes(it1)).toContain('site:done');
    expect(it1).toMatchObject({ status: 'waiting_dns', step: 'zone', result: { reason: 'ns_pending' } });
    expect(cf.createTxt).toHaveBeenCalledOnce();
  });

  it('a name that already has A, AAAA or CNAME is left as it is', async () => {
    sites = [{ name: `www.${D}`, type: 'CNAME' }];
    await job(WITH_SITE);
    await run();
    expect(cf.createSiteRecord).toHaveBeenCalledOnce();
    expect(cf.createSiteRecord.mock.calls[0]?.[2]).toMatchObject({ name: D });
  });

  it('a step cut short after the first record: the retry makes no second one', async () => {
    let once = true;
    siteError = (name) => {
      if (name === `www.${D}` && once) {
        once = false;
        throw new TransientError('HTTP 502');
      }
    };
    const id = await job(WITH_SITE);
    await run();
    expect(await item(id)).toMatchObject({ step: 'site' });
    t += 10 * MIN;
    await run();
    const roots = cf.createSiteRecord.mock.calls.filter((c) => c[2].name === D);
    expect(roots).toHaveLength(1);
    expect(sites.map((s) => s.name).sort()).toEqual([D, `www.${D}`]);
  });

  it('a refusal is logged as an error and the item goes on to the TXT', async () => {
    siteError = () => {
      throw new HttpError(400, '{"success":false,"errors":[{"code":81053}]}', CF);
    };
    const id = await job(WITH_SITE);
    await run();
    const it1 = await item(id);
    const site = it1.log.find((e) => e.step === 'site');
    expect(site).toMatchObject({ outcome: 'site_failed', isError: true });
    expect(site?.detail).toContain('81053');
    expect(it1).toMatchObject({ status: 'waiting_dns', step: 'zone' });
    expect(cf.createTxt).toHaveBeenCalledOnce();
  });

  it('10 transient failures in a row: the records are skipped with an error, the item goes on', async () => {
    siteError = () => {
      throw new TransientError('HTTP 503');
    };
    const id = await job(WITH_SITE);
    for (let k = 0; k < 12; k++) {
      await run();
      t += 31 * MIN;
    }
    const it1 = await item(id);
    expect(it1.step).not.toBe('site');
    expect(it1.log.some((e) => e.step === 'site' && e.outcome === 'site_failed')).toBe(true);
  });

  it('401 on a site record → blocked_cf, as on any Cloudflare call', async () => {
    siteError = () => {
      throw new HttpError(401, '{"success":false}', CF);
    };
    const id = await job(WITH_SITE);
    await run();
    expect(await item(id)).toMatchObject({ status: 'blocked_cf', step: 'site' });
  });

  it('zone_create finds the zone instead of making it (another job made it): pinned, no site records, said in the log', async () => {
    account = [{ ...zone, id: 'z5' }];
    const id = await job(WITH_SITE);
    await run();
    expect(cf.createZone).not.toHaveBeenCalled();
    expect(cf.recordTypes).not.toHaveBeenCalled();
    const it1 = await item(id);
    expect(it1.result.cf).toMatchObject({ zoneId: 'z5' });
    expect(it1.log.find((e) => e.step === 'zone_create')).toMatchObject({
      outcome: 'found',
      detail: expect.stringContaining('site records skipped'),
    });
  });

  it('blocked on a site record, then the token replaced for the same account: the new one writes them', async () => {
    siteError = () => {
      throw new HttpError(401, '{"success":false}', CF);
    };
    const id = await job(WITH_SITE);
    await run();
    expect(await item(id)).toMatchObject({ status: 'blocked_cf', step: 'site' });
    siteError = null;
    gone = 'c1';
    replaced = true;
    await store.unblock('blocked_cf', t);
    t += MIN;
    await run();
    expect(cf.createSiteRecord).toHaveBeenLastCalledWith(
      expect.objectContaining({ token: 'tok3' }),
      'z9',
      expect.objectContaining({ name: `www.${D}` }),
    );
    expect((await item(id)).log.some((e) => e.step === 'site' && e.outcome === 'done')).toBe(true);
  });

  it('blocked on a site record and the connection removed with no replacement: skipped with an error', async () => {
    siteError = () => {
      throw new HttpError(401, '{"success":false}', CF);
    };
    const id = await job(WITH_SITE);
    await run();
    gone = 'c1';
    await store.unblock('blocked_cf', t);
    t += MIN;
    await run(1);
    const site = (await item(id)).log.filter((e) => e.step === 'site').at(-1);
    expect(site).toMatchObject({ outcome: 'site_failed', isError: true, detail: expect.stringContaining('gone') });
  });

  it('the replacement cannot be looked up 10 times in a row: records skipped with an error, the item goes on', async () => {
    siteError = () => {
      throw new HttpError(401, '{"success":false}', CF);
    };
    const id = await job(WITH_SITE);
    await run();
    gone = 'c1';
    connections.list.mockResolvedValue([{ id: 'u1', token: 'utok', label: 'User', addedAt: 3 }]);
    const asked: number[] = [];
    cf.listAccounts.mockImplementation(async () => {
      asked.push(t);
      throw new TransientError('HTTP 503');
    });
    await store.unblock('blocked_cf', t);
    for (let k = 0; k < 12; k++) {
      t += 31 * MIN;
      await run(1);
    }
    const it1 = await item(id);
    expect(it1.status).not.toBe('failed');
    expect(it1.step).not.toBe('site');
    const skipped = it1.log.filter((e) => e.step === 'site').at(-1);
    expect(skipped).toMatchObject({ outcome: 'site_failed', detail: expect.stringContaining('503') });
    // Exactly the 10th failed look-up skips them, not an earlier one.
    expect(new Set(asked.filter((at) => at <= (skipped?.at ?? 0))).size).toBe(10); // one look-up per tick
  });

  it('another job added the zone meanwhile (seen by all connections): no site records, said in the log', async () => {
    // dns: none → zone_create: another job's zone → afterwards: forgotten (a stale list, a restart).
    const answers: ZoneMatch[] = [{ kind: 'none' }, found()];
    let asked = 0;
    match = () => answers[asked++] ?? { kind: 'none' };
    const id = await job(WITH_SITE);
    await run();
    expect(asked).toBe(2); // the pinned zone is read by id, never looked up again
    expect(cf.getZone).toHaveBeenCalledWith(expect.anything(), 'z9');
    expect(cf.createZone).not.toHaveBeenCalled();
    expect((await item(id)).log.find((e) => e.step === 'zone_create')).toMatchObject({
      outcome: 'exists',
      detail: expect.stringContaining('site records skipped'),
    });
    expect((await item(id)).result).toMatchObject({ cf: { connectionId: 'c1', zoneId: 'z9' }, zoneCreated: 'z9' });
  });

  it('a zone that was already in Cloudflare never gets site records', async () => {
    match = found;
    await job(WITH_SITE);
    await run();
    expect(cf.recordTypes).not.toHaveBeenCalled();
    expect(cf.createSiteRecord).not.toHaveBeenCalled();
  });

  it('the step finds another zone pinned than the one the job added: nothing is written there', async () => {
    const { id } = await item(await job(WITH_SITE));
    const lease = await store.claim(id, t, MIN);
    if (!lease) throw new Error('not claimed');
    await store.commit(
      id,
      lease,
      {
        status: 'working',
        step: 'site',
        result: { cf: { connectionId: 'c1', label: 'A', zoneId: 'z1', zone: D }, zoneCreated: 'z9' },
      },
      t,
    );
    t += MIN;
    await run();
    expect(cf.recordTypes).not.toHaveBeenCalled();
    expect(cf.createSiteRecord).not.toHaveBeenCalled();
  });

  it('no site address in the job: zone_create goes straight to dns', async () => {
    const { siteRecord: _, ...plain } = WITH_SITE;
    await job(plain);
    await run();
    expect(cf.recordTypes).not.toHaveBeenCalled();
    expect(cf.createTxt).toHaveBeenCalledOnce();
  });
});

describe('a 1000-domain job (NFR-LIM)', () => {
  it('one request of each kind per domain; property lists shared, not one per domain', async () => {
    const domains = Array.from({ length: 1000 }, (_, i) => `d${i}.com`);
    match = () => found();
    visible = true;
    sv.getToken.mockImplementation(async (domain?: string) => `${TXT}-${domain}`);
    const { id } = await store.createJob('domains', domains, { google: { sub: 's1' }, dnsWaitMs: WAIT_LIMIT_MS }, t);
    const e = engine();
    while (await e.tick()) {}
    t += MIN;
    while (await e.tick()) {}
    const items = await store.getItems(id);
    const counts: Record<string, number> = {};
    for (const i of items) counts[`${i.status}/${i.step}`] = (counts[`${i.status}/${i.step}`] ?? 0) + 1;
    expect(counts).toEqual({ 'done/confirm': 1000 });
    for (const f of [sv.getToken, cf.hasTxt, cf.createTxt, sv.insert, sc.addSite]) {
      expect(f).toHaveBeenCalledTimes(1000);
    }
    // `start` shares one list a minute; `confirm` one per batch of adds (the engine takes 10 at a time).
    expect(sc.listSites.mock.calls.length).toBeLessThanOrEqual(101);
  }, 120_000);
});

describe('SiteVerification client', () => {
  function client(answer: (url: string, init?: RequestInit) => unknown) {
    const calls: [string, string | undefined, unknown][] = [];
    const api = (async (url: string, init?: RequestInit) => {
      calls.push([url, init?.method, init?.body ? JSON.parse(String(init.body)) : undefined]);
      return answer(url, init);
    }) as never;
    return { calls, sv: new SiteVerification({ api }) };
  }
  const notFound = new HttpError(
    400,
    JSON.stringify({
      error: {
        code: 400,
        message: 'The necessary verification token could not be found on your site.',
        errors: [{ reason: 'badRequest' }],
      },
    }),
    'https://www.googleapis.com/siteVerification/v1/webResource',
  );

  it('getToken and insert use the documented URLs and bodies', async () => {
    const { calls, sv } = client((url) => (url.endsWith('/token') ? { method: 'DNS_TXT', token: TXT } : { id: 'x' }));
    expect(await sv.getToken(D)).toBe(TXT);
    expect(await sv.insert(D)).toBe('verified');
    const site = { type: 'INET_DOMAIN', identifier: D };
    expect(calls).toEqual([
      ['https://www.googleapis.com/siteVerification/v1/token', 'POST', { site, verificationMethod: 'DNS_TXT' }],
      ['https://www.googleapis.com/siteVerification/v1/webResource?verificationMethod=DNS_TXT', 'POST', { site }],
    ]);
  });

  it('only 400 with the "token could not be found" message means not visible (U-5)', async () => {
    expect(isTokenNotFound(notFound)).toBe(true);
    expect(isTokenNotFound(new HttpError(400, '{"error":{"message":"Bad"}}', notFound.url))).toBe(false);
    expect(isTokenNotFound(new HttpError(404, notFound.body, notFound.url))).toBe(false);
    expect(isTokenNotFound(new HttpError(400, 'not json', notFound.url))).toBe(false);
    const { sv } = client(() => {
      throw notFound;
    });
    expect(await sv.insert(D)).toBe('not_visible');
    const other = client(() => {
      throw new HttpError(400, '{"error":{"message":"Bad"}}', notFound.url);
    });
    await expect(other.sv.insert(D)).rejects.toBeInstanceOf(HttpError);
  });

  it('getToken without a token is an error, not an empty TXT', async () => {
    const { sv } = client(() => ({ method: 'DNS_TXT' }));
    await expect(sv.getToken(D)).rejects.toThrow(/no token/);
  });
});
