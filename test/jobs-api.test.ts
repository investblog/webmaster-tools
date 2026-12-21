import 'fake-indexeddb/auto';
import type { Item } from '@shared/jobs/types';
import type { JobSummary, PanelRequest } from '@shared/messaging';
import { DEFAULT_SETTINGS } from '@shared/settings';
import { encodePair } from '@shared/sitemaps';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ABANDONED_MS, IndexingSessions } from '@/background/indexing-session';
import { handleJobs, type JobsApiDeps } from '@/background/jobs-api';
import { type JobStore, openStore } from '@/background/store';

const RES = 'https://a.com/';

let store: JobStore;
let deps: JobsApiDeps;

beforeEach(async () => {
  store = await openStore(new IDBFactory());
  deps = {
    store,
    now: () => 1000,
    creatable: new Set(['sitemaps']),
    listSites: async (account) =>
      account === 's1' ? [{ siteUrl: 'sc-domain:a.com', permissionLevel: 'siteOwner' }] : [],
    googleAccount: async (account) => (account === 's1' ? { sub: 's1', email: 'a@x.com' } : undefined),
    settings: async () => ({ ...DEFAULT_SETTINGS, dnsWaitHours: 24 }),
    resolveZone: async () => ({ kind: 'none' }),
    zoneTargets: async () => [{ connectionId: 'c1', label: 'Main', accountId: 'acc1' }],
    changed: vi.fn(),
    freed: async () => {},
    storageFull: () => false,
  };
});
afterEach(() => store.close());

describe('JOBS_DELETE_FINISHED (FR-JOB-1)', () => {
  it('deletes the finished ones of the given jobs, frees storage once; a bad list is refused', async () => {
    const done = await store.createJob('domains', ['a.com'], {}, 1);
    await store.cancelJob(done.id, 1);
    const open = await store.createJob('domains', ['b.com'], {}, 2);
    const freed = vi.fn(async () => {});
    deps.freed = freed;
    const ask = (jobIds: unknown) => handleJobs({ type: 'JOBS_DELETE_FINISHED', jobIds } as PanelRequest, deps);
    expect(await ask([done.id, open.id, done.id])).toEqual({ deleted: 1 });
    expect((await store.listJobs()).map((j) => j.id)).toEqual([open.id]);
    expect(freed).toHaveBeenCalledOnce();
    expect(deps.changed).toHaveBeenCalledOnce();
    expect(await ask([open.id])).toEqual({ deleted: 0 });
    expect(freed).toHaveBeenCalledOnce(); // nothing deleted: nothing to free or announce
    for (const bad of [undefined, 'x', [1]]) await expect(ask(bad)).rejects.toThrow('Bad jobIds');
  });
});

describe('JOB_ITEMS_CANCEL and JOB_RETRY with a selection (FR-JOB-1)', () => {
  it('cancels the selection and wakes the panels; a selection without its versions is refused', async () => {
    const job = await store.createJob('domains', ['a.com', 'b.com'], {}, 1);
    const [a] = await store.getItems(job.id);
    if (!a) throw new Error('item missing');
    const ask = (m: object) => handleJobs({ type: 'JOB_ITEMS_CANCEL', jobId: job.id, ...m } as PanelRequest, deps);
    expect(await ask({ itemIds: [a.id], seen: { [a.id]: a.updatedAt } })).toEqual({ cancelled: 1 });
    expect(deps.changed).toHaveBeenCalledOnce();
    expect(await ask({ itemIds: [a.id], seen: { [a.id]: a.updatedAt } })).toEqual({ cancelled: 0 });
    expect(deps.changed).toHaveBeenCalledOnce(); // nothing changed: nothing announced
    await expect(ask({ itemIds: [a.id] })).rejects.toThrow('Bad seen');
    await expect(ask({ seen: {} })).rejects.toThrow('Bad itemIds');
    await expect(ask({ itemIds: [1], seen: {} })).rejects.toThrow('Bad itemIds');
    const retry = (m: object) => handleJobs({ type: 'JOB_RETRY', jobId: job.id, ...m } as PanelRequest, deps);
    await expect(retry({ itemIds: [a.id] })).rejects.toThrow('Bad seen'); // never widened to every error
    await expect(retry({ seen: { [a.id]: 1 } })).rejects.toThrow('Bad itemIds');
  });
});

describe('JOB_CREATE', () => {
  it('creates a sitemap job in input order and wakes the engine', async () => {
    const inputs = [encodePair('sc-domain:a.com', 'https://a.com/1.xml'), encodePair(null, 'https://b.com/2.xml')];
    const { jobId } = (await handleJobs({ type: 'JOB_CREATE', kind: 'sitemaps', inputs, account: 's1' }, deps)) as {
      jobId: string;
    };
    expect((await store.getItems(jobId)).map((i) => i.input)).toEqual(inputs);
    expect(deps.changed).toHaveBeenCalledOnce();
  });

  it('binds a sitemap job to its Google account; none or a signed-out one is refused (FR-AUTH-7)', async () => {
    const inputs = [encodePair('sc-domain:a.com', 'https://a.com/1.xml')];
    const { jobId } = (await handleJobs({ type: 'JOB_CREATE', kind: 'sitemaps', inputs, account: 's1' }, deps)) as {
      jobId: string;
    };
    expect((await store.getJob(jobId))?.params).toEqual({ google: { sub: 's1', email: 'a@x.com' } });
    for (const account of [undefined, 'gone']) {
      await expect(handleJobs({ type: 'JOB_CREATE', kind: 'sitemaps', inputs, account }, deps)).rejects.toThrow(
        'blocked_google',
      );
    }
    expect(await store.listJobs()).toHaveLength(1);
  });

  it('an indexing job keeps the property of its GSC tab; none or a malformed one is refused (ADR-0009)', async () => {
    deps.creatable = new Set(['indexing']);
    const inputs = ['https://a.com/1'];
    for (const resource of ['sc-domain:a.com', 'https://a.com/']) {
      const { jobId } = (await handleJobs({ type: 'JOB_CREATE', kind: 'indexing', inputs, resource }, deps)) as {
        jobId: string;
      };
      expect((await store.getJob(jobId))?.params).toEqual({ resource });
    }
    for (const resource of [undefined, '', 'a.com', 'sc-domain:', 'sc-domain:a', 'ftp://a.com/'])
      await expect(handleJobs({ type: 'JOB_CREATE', kind: 'indexing', inputs, resource }, deps)).rejects.toThrow(
        /property/,
      );
    expect(await store.listJobs()).toHaveLength(2);
  });

  it('FR-IDX-2a: an indexing job keeps a known reason; another reason, or one on another kind, is refused', async () => {
    deps.creatable = new Set(['indexing', 'sitemaps']);
    const inputs = ['https://a.com/1'];
    const resource = 'https://a.com/';
    for (const reason of ['CAMYFyAC', 'CAMYFiAC']) {
      const { jobId } = (await handleJobs(
        { type: 'JOB_CREATE', kind: 'indexing', inputs, resource, reason },
        deps,
      )) as {
        jobId: string;
      };
      expect((await store.getJob(jobId))?.params).toEqual({ resource, reason });
    }
    for (const reason of ['', 'CAMYFxAC', 'camyfyac'])
      await expect(
        handleJobs({ type: 'JOB_CREATE', kind: 'indexing', inputs, resource, reason }, deps),
      ).rejects.toThrow(/reason/);
    await expect(
      handleJobs(
        {
          type: 'JOB_CREATE',
          kind: 'sitemaps',
          inputs: [encodePair('sc-domain:a.com', 'https://a.com/s.xml')],
          reason: 'CAMYFyAC',
        },
        deps,
      ),
    ).rejects.toThrow(/reason/);
    expect(await store.listJobs()).toHaveLength(2);
  });

  it('indexing URLs: http(s) only, each once (also written another way) — FR-IDX-1', async () => {
    deps.creatable = new Set(['indexing']);
    const make = (inputs: string[]) =>
      handleJobs({ type: 'JOB_CREATE', kind: 'indexing', inputs, resource: 'https://a.com/' }, deps);
    await expect(make(['https://a.com/1', 'https://a.com/1'])).rejects.toThrow('Duplicate URLs');
    await expect(make(['https://a.com', 'https://a.com/'])).rejects.toThrow('Duplicate URLs');
    await expect(make(['https://a.com/1#top', 'https://a.com/1'])).rejects.toThrow('Duplicate URLs');
    await expect(make(['ftp://a.com/1'])).rejects.toThrow('http(s)');
    const { jobId } = (await make(['https://a.com:443/1', 'https://A.com/2#part'])) as { jobId: string };
    // Kept as the page and the property check compare them.
    expect((await store.getItems(jobId)).map((i) => i.input)).toEqual(['https://a.com/1', 'https://a.com/2']);
  });

  it('refuses kinds without step handlers, empty, oversized and malformed inputs', async () => {
    const ok = encodePair('sc-domain:a.com', 'https://a.com/s.xml');
    await expect(handleJobs({ type: 'JOB_CREATE', kind: 'domains', inputs: ['a.com'] }, deps)).rejects.toThrow(
      /not available/,
    );
    await expect(handleJobs({ type: 'JOB_CREATE', kind: 'sitemaps', inputs: [] }, deps)).rejects.toThrow();
    await expect(
      handleJobs({ type: 'JOB_CREATE', kind: 'sitemaps', inputs: Array(1001).fill(ok) }, deps),
    ).rejects.toThrow(/1000/);
    await expect(
      handleJobs(
        { type: 'JOB_CREATE', kind: 'sitemaps', inputs: [encodePair('sc-domain:a.com', 'javascript:x')] },
        deps,
      ),
    ).rejects.toThrow(/http/);
    expect(await store.listJobs()).toHaveLength(0);
  });

  it('a domain job takes normalized hostnames only, bound to its account (FR-DOM-1, FR-AUTH-7)', async () => {
    deps.creatable = new Set(['domains']);
    const { jobId } = (await handleJobs(
      { type: 'JOB_CREATE', kind: 'domains', inputs: ['a.com', 'xn--e1afmkfd.xn--p1ai'], account: 's1' },
      deps,
    )) as { jobId: string };
    // FR-SET-4: the DNS wait limit is copied from the settings at creation (24 h here).
    expect((await store.getJob(jobId))?.params).toEqual({
      google: { sub: 's1', email: 'a@x.com' },
      dnsWaitMs: 24 * 3_600_000,
    });
    await expect(
      handleJobs({ type: 'JOB_CREATE', kind: 'domains', inputs: ['b.com', 'c.com', 'b.com'], account: 's1' }, deps),
    ).rejects.toThrow(/Duplicate/);
    for (const bad of ['A.com', 'https://a.com/', 'пример.рф', 'a', 'a.com.']) {
      await expect(
        handleJobs({ type: 'JOB_CREATE', kind: 'domains', inputs: ['b.com', bad], account: 's1' }, deps),
      ).rejects.toThrow(/hostname/);
    }
    expect(await store.listJobs()).toHaveLength(1);
  });

  it('JOB_RETRY resumes failed items at their failed step, keeping results; refused when cancelled', async () => {
    const { jobId } = (await handleJobs(
      {
        type: 'JOB_CREATE',
        kind: 'sitemaps',
        inputs: [encodePair('sc-domain:a.com', 'https://a.com/s.xml')],
        account: 's1',
      },
      deps,
    )) as { jobId: string };
    const item = (await store.getItems(jobId))[0];
    if (!item) throw new Error('item missing');
    const lease = await store.claim(item.id, 1000, 120_000);
    if (!lease) throw new Error('not claimed');
    await store.commit(
      item.id,
      lease,
      { status: 'failed', failedStep: 'status', step: 'status', result: { x: 1 } },
      1000,
    );
    expect(await handleJobs({ type: 'JOB_RETRY', jobId }, deps)).toEqual({ retried: 1 });
    expect(await store.getItem(item.id)).toMatchObject({
      status: 'working',
      step: 'status',
      failedStep: null,
      attempt: 0,
      nextAttemptAt: 1000,
      result: { x: 1 },
    });
    await store.cancelJob(jobId, 1000);
    await expect(handleJobs({ type: 'JOB_RETRY', jobId }, deps)).rejects.toThrow();
  });

  it('JOB_RETRY while the job’s Google account is signed out: the step waits for it (FR-AUTH-5)', async () => {
    const { jobId } = (await handleJobs(
      {
        type: 'JOB_CREATE',
        kind: 'sitemaps',
        inputs: [encodePair('sc-domain:a.com', 'https://a.com/s.xml')],
        account: 's1',
      },
      deps,
    )) as { jobId: string };
    const item = (await store.getItems(jobId))[0];
    if (!item) throw new Error('item missing');
    const lease = await store.claim(item.id, 1000, 120_000);
    if (!lease) throw new Error('not claimed');
    await store.commit(item.id, lease, { status: 'failed', failedStep: 'status', step: 'status' }, 1000);
    deps.googleAccount = async () => undefined; // signed out since
    expect(await handleJobs({ type: 'JOB_RETRY', jobId }, deps)).toEqual({ retried: 1 });
    expect(await store.getItem(item.id)).toMatchObject({
      status: 'blocked_google',
      step: 'status',
      failedStep: null,
      resume: { status: 'working', nextAttemptAt: 1000 },
    });
    await store.unblock('blocked_google', 2000, 's1');
    expect(await store.getItem(item.id)).toMatchObject({ status: 'working', nextAttemptAt: 2000 });
  });

  it('SITES_LIST returns the properties', async () => {
    expect(await handleJobs({ type: 'SITES_LIST', account: 's1' }, deps)).toEqual({
      sites: [{ siteUrl: 'sc-domain:a.com', permissionLevel: 'siteOwner' }],
    });
  });
});

describe('DOMAINS_PREVIEW (FR-DOM-2, ADR-0006)', () => {
  it('ownership from the account, zone state and nameservers per domain; never a token', async () => {
    const ns = ['ada.ns.cloudflare.com', 'bob.ns.cloudflare.com'];
    deps.resolveZone = async (domain) => {
      const zone = (status: string, type = 'full') => ({ id: 'z', name: domain, status, type, name_servers: ns });
      const connection = { id: 'c1', label: 'Main' };
      switch (domain) {
        case 'a.com':
          return { kind: 'found', connection, zone: zone('active') };
        case 'p.com':
          return { kind: 'found', connection, zone: zone('pending') };
        case 'm.com':
          return { kind: 'found', connection, zone: zone('moved') };
        case 's.com':
          return { kind: 'found', connection, zone: zone('active', 'secondary') };
        case 'dead.com':
          return { kind: 'blocked', label: 'Old' };
        default:
          return { kind: 'none' };
      }
    };
    const domains = ['a.com', 'p.com', 'm.com', 's.com', 'dead.com', 'x.com'];
    const answer = await handleJobs({ type: 'DOMAINS_PREVIEW', account: 's1', domains }, deps);
    expect(answer).toEqual({
      properties: 1,
      domains: [
        { domain: 'a.com', exists: true, zone: 'active', connection: 'Main' },
        { domain: 'p.com', exists: false, zone: 'ns_pending', connection: 'Main', nameServers: ns },
        { domain: 'm.com', exists: false, zone: 'moved', connection: 'Main' },
        { domain: 's.com', exists: false, zone: 'not_authoritative', connection: 'Main' },
        { domain: 'dead.com', exists: false, zone: 'blocked', connection: 'Old' },
        { domain: 'x.com', exists: false, zone: 'none' },
      ],
      // ADR-0007: x.com is a root domain in no connection — where it could be added is offered.
      targets: [{ connectionId: 'c1', label: 'Main', accountId: 'acc1' }],
    });
  });

  it('targets are asked only when a new root domain is in no connection (ADR-0007)', async () => {
    const zoneTargets = vi.fn(async () => [{ connectionId: 'c1', label: 'Main', accountId: 'acc1' }]);
    deps.zoneTargets = zoneTargets;
    // a.com is owned already; blog.x.com is a subdomain — nothing could be added.
    const answer = await handleJobs({ type: 'DOMAINS_PREVIEW', account: 's1', domains: ['a.com', 'blog.x.com'] }, deps);
    expect(answer).toMatchObject({ targets: [] });
    expect(zoneTargets).not.toHaveBeenCalled();
  });

  it('checks the list as JOB_CREATE does', async () => {
    for (const domains of [[], ['A.com'], ['a.com', 'a.com']]) {
      await expect(handleJobs({ type: 'DOMAINS_PREVIEW', account: 's1', domains }, deps)).rejects.toThrow();
    }
  });
});

describe('JOB_CREATE adding domains to Cloudflare (ADR-0007)', () => {
  beforeEach(() => {
    deps.creatable = new Set(['domains']);
  });

  it('the chosen connection and account go into the params, checked against what the background offers', async () => {
    const msg: PanelRequest = {
      type: 'JOB_CREATE',
      kind: 'domains',
      inputs: ['x.com'],
      account: 's1',
      createZone: { connectionId: 'c1', accountId: 'acc1' },
    };
    const { jobId } = (await handleJobs(msg, deps)) as { jobId: string };
    expect((await store.getJob(jobId))?.params.createZone).toEqual({ connectionId: 'c1', accountId: 'acc1' });
  });

  it('without a choice no createZone; a connection that cannot add domains is refused', async () => {
    const plain = (await handleJobs(
      { type: 'JOB_CREATE', kind: 'domains', inputs: ['x.com'], account: 's1' },
      deps,
    )) as {
      jobId: string;
    };
    expect((await store.getJob(plain.jobId))?.params.createZone).toBeUndefined();
    const msg: PanelRequest = {
      type: 'JOB_CREATE',
      kind: 'domains',
      inputs: ['x.com'],
      account: 's1',
      createZone: { connectionId: 'c1', accountId: 'other' }, // an account this connection does not offer
    };
    await expect(handleJobs(msg, deps)).rejects.toThrow(/cannot add domains/);
  });

  it('switchNs (FR-DOM-12): kept only for a domain job with a Namecheap connection', async () => {
    const msg = { type: 'JOB_CREATE', kind: 'domains', inputs: ['x.com'], account: 's1', switchNs: true } as const;
    deps.hasRegistrar = async () => false;
    await expect(handleJobs({ ...msg, inputs: ['x.com'] }, deps)).rejects.toThrow(/no Namecheap/);
    deps.hasRegistrar = async () => true;
    const { jobId } = (await handleJobs({ ...msg, inputs: ['x.com'] }, deps)) as { jobId: string };
    expect((await store.getJob(jobId))?.params.switchNs).toBe(true);
    const plain = (await handleJobs({ ...msg, inputs: ['y.com'], switchNs: undefined }, deps)) as { jobId: string };
    expect((await store.getJob(plain.jobId))?.params.switchNs).toBeUndefined();
  });

  describe('site records (FR-DOM-10): checked here, never taken from the panel as is', () => {
    const base = {
      type: 'JOB_CREATE',
      kind: 'domains',
      inputs: ['x.com', 'y.com'],
      account: 's1',
      createZone: { connectionId: 'c1', accountId: 'acc1' },
    } as const;
    const create = (siteRecord: { address: string; proxied: boolean }, extra: object = {}) =>
      handleJobs({ ...base, inputs: [...base.inputs], siteRecord, ...extra } as PanelRequest, deps);

    it('IPv4 → A, host → CNAME (lowercased); proxied only when true', async () => {
      const a = (await create({ address: ' 203.0.113.7 ', proxied: false })) as { jobId: string };
      expect((await store.getJob(a.jobId))?.params.siteRecord).toEqual({
        type: 'A',
        content: '203.0.113.7',
        proxied: false,
      });
      const c = (await create({ address: 'LB.Example.net', proxied: true })) as { jobId: string };
      expect((await store.getJob(c.jobId))?.params.siteRecord).toEqual({
        type: 'CNAME',
        content: 'lb.example.net',
        proxied: true,
      });
      const odd = (await create({ address: '203.0.113.7', proxied: 'yes' as unknown as boolean })) as {
        jobId: string;
      };
      expect((await store.getJob(odd.jobId))?.params.siteRecord).toMatchObject({ proxied: false });
    });

    it('refused: a bad address, a CNAME onto a domain of the job or its www, or no zones added', async () => {
      await expect(create({ address: 'https://lb.example.net', proxied: false })).rejects.toThrow(/site address/);
      await expect(create({ address: 'y.com', proxied: false })).rejects.toThrow(/one of the domains/);
      await expect(create({ address: 'www.x.com', proxied: false })).rejects.toThrow(/one of the domains/);
      await expect(create({ address: '203.0.113.7', proxied: false }, { createZone: undefined })).rejects.toThrow(
        /added to Cloudflare/,
      );
    });
  });
});

describe('IDX_RECENT (FR-IDX-1)', () => {
  it('asks the store for URLs requested within 7 days of now', async () => {
    const day = 24 * 60 * 60 * 1000;
    deps.now = () => 10 * day;
    const spy = vi.spyOn(store, 'indexingRecent').mockResolvedValue(['https://a.com/1']);
    expect(await handleJobs({ type: 'IDX_RECENT' }, deps)).toEqual({ urls: ['https://a.com/1'] });
    expect(spy).toHaveBeenCalledWith(3 * day);
  });
});

describe('JOB_CHECK_NOW (FR-DOM-7)', () => {
  it('waiting DNS items become due now; the limit, blocked and running items stay', async () => {
    const job = await store.createJob('domains', ['a.com', 'b.com', 'c.com', 'd.com'], {}, 1000);
    const ids = (await store.getItems(job.id)).map((i) => i.id);
    const put = async (n: number, fields: Record<string, unknown>) => {
      const id = ids[n] as string;
      const lease = await store.claim(id, 1000, 1);
      await store.commit(id, lease as string, fields, 1000);
    };
    await put(0, { status: 'waiting_dns', nextAttemptAt: 90_000, deadlineAt: 500_000 });
    await put(1, { status: 'manual_dns', nextAttemptAt: 90_000, deadlineAt: 500_000 });
    await put(2, { status: 'blocked_cf' });
    await put(3, { status: 'waiting_dns', nextAttemptAt: 90_000 });
    await store.claim(ids[3] as string, 90_000, 60_000); // its step runs now
    expect(await handleJobs({ type: 'JOB_CHECK_NOW', jobId: job.id }, deps)).toEqual({ checked: 2 });
    expect(deps.changed).toHaveBeenCalledOnce();
    const after = await store.getItems(job.id);
    expect(after.map((i) => [i.status, i.nextAttemptAt, i.deadlineAt])).toEqual([
      ['waiting_dns', 1000, 500_000],
      ['manual_dns', 1000, 500_000],
      ['blocked_cf', Number.MAX_SAFE_INTEGER, null],
      ['waiting_dns', 90_000, null],
    ]);
    expect(after[0]?.log.at(-1)).toMatchObject({ outcome: 'check_now' });
  });

  it('an overdue check (the alarm has not fired yet) still wakes the engine; a cancelled job does nothing', async () => {
    const job = await store.createJob('domains', ['a.com'], {}, 1000);
    const [id] = (await store.getItems(job.id)).map((i) => i.id) as [string];
    const lease = await store.claim(id, 1000, 1);
    await store.commit(id, lease as string, { status: 'waiting_dns', nextAttemptAt: 500 }, 1000);
    expect(await handleJobs({ type: 'JOB_CHECK_NOW', jobId: job.id }, deps)).toEqual({ checked: 1 });
    expect(deps.changed).toHaveBeenCalledOnce();
    expect((await store.getItems(job.id))[0]?.nextAttemptAt).toBe(500); // already due: left as it was

    await store.cancelJob(job.id, 1000);
    vi.mocked(deps.changed).mockClear();
    expect(await handleJobs({ type: 'JOB_CHECK_NOW', jobId: job.id }, deps)).toEqual({ checked: 0 });
    expect(deps.changed).not.toHaveBeenCalled();
  });
});

describe('JOB_CONTROL', () => {
  it('continues an interrupted job; a cancelled job stays cancelled; only pause and continue are accepted', async () => {
    const job = await store.createJob('indexing', ['https://a.com/1'], { resource: RES }, 1000);
    await store.setControl(job.id, 'interrupted', 1000);
    await handleJobs({ type: 'JOB_CONTROL', jobId: job.id, control: 'active' }, deps);
    expect((await store.getJob(job.id))?.control).toBe('active');
    for (const control of ['cancelled', 'interrupted', 'deleted'])
      await expect(
        handleJobs({ type: 'JOB_CONTROL', jobId: job.id, control } as unknown as PanelRequest, deps),
      ).rejects.toThrow('Unknown control');
    await store.cancelJob(job.id, 1000);
    for (const control of ['active', 'paused'] as const)
      await expect(handleJobs({ type: 'JOB_CONTROL', jobId: job.id, control }, deps)).rejects.toThrow('job_cancelled');
    expect((await store.getJob(job.id))?.control).toBe('cancelled');
  });

  it('ADR-0009 p. 8: `seenAt` — a job changed since the panel decided is refused and left as it is', async () => {
    const job = await store.createJob('indexing', ['https://a.com/1'], { resource: RES }, 1000);
    await store.setControl(job.id, 'paused', 2000);
    // Continued and paused again meanwhile: the late Continue decided on the record of 2000.
    await store.setControl(job.id, 'active', 3000);
    await store.setControl(job.id, 'paused', 4000);
    await expect(
      handleJobs({ type: 'JOB_CONTROL', jobId: job.id, control: 'active', seenAt: 2000 }, deps),
    ).rejects.toThrow('job_changed');
    expect((await store.getJob(job.id))?.control).toBe('paused');
    await handleJobs({ type: 'JOB_CONTROL', jobId: job.id, control: 'active', seenAt: 4000 }, deps);
    expect((await store.getJob(job.id))?.control).toBe('active');
    await expect(
      handleJobs(
        { type: 'JOB_CONTROL', jobId: job.id, control: 'paused', seenAt: '1' } as unknown as PanelRequest,
        deps,
      ),
    ).rejects.toThrow('Bad seenAt');
  });

  it('Codex 01a26fa0 round 2: changes within one millisecond are still told apart (no ABA)', async () => {
    const job = await store.createJob('indexing', ['https://a.com/1'], { resource: RES }, 1000);
    await store.setControl(job.id, 'paused', 1000);
    const seen = (await store.getJob(job.id))?.updatedAt ?? -1;
    await store.setControl(job.id, 'active', 1000); // the clock has not moved
    await store.setControl(job.id, 'paused', 1000);
    await expect(
      handleJobs({ type: 'JOB_CONTROL', jobId: job.id, control: 'active', seenAt: seen }, deps),
    ).rejects.toThrow('job_changed');
    expect((await store.getJob(job.id))?.control).toBe('paused');
  });

  it('Codex 01a26fa0 round 2: a job deleted while the tab was checked is gone, not continued', async () => {
    const job = await store.createJob('indexing', ['https://a.com/1'], { resource: RES }, 1000);
    await store.deleteJob(job.id);
    await expect(
      handleJobs({ type: 'JOB_CONTROL', jobId: job.id, control: 'active', seenAt: 1000 }, deps),
    ).rejects.toThrow('job_gone');
  });
});

describe('JOB_UNKNOWN (FR-IDX-7, ADR-0008 p. 6)', () => {
  async function unknownJob() {
    const job = await store.createJob('indexing', ['https://a.com/1', 'https://a.com/2'], { resource: RES }, 1000);
    const items = await store.getItems(job.id);
    await store.indexingTx(async (s) => {
      for (const item of items) s.items.put({ ...item, status: 'outcome_unknown' });
    });
    return { jobId: job.id, items };
  }
  const statuses = async (jobId: string) => (await store.getItems(jobId)).map((i) => i.status);
  const send = (msg: unknown) => handleJobs(msg as PanelRequest, deps);

  it('applies to the chosen URLs, or to all of the job when none are named', async () => {
    const { jobId, items } = await unknownJob();
    expect(await send({ type: 'JOB_UNKNOWN', jobId, action: 'retry', itemIds: [items[0]?.id] })).toEqual({
      changed: 1,
    });
    expect(await statuses(jobId)).toEqual(['queued', 'outcome_unknown']);
    expect(await send({ type: 'JOB_UNKNOWN', jobId, action: 'skip' })).toEqual({ changed: 1 });
    expect(await statuses(jobId)).toEqual(['queued', 'skipped']);
  });

  it('a malformed list, job or action is refused — never widened to every URL', async () => {
    const { jobId } = await unknownJob();
    for (const bad of [
      { type: 'JOB_UNKNOWN', jobId, action: 'retry', itemIds: 'all' },
      { type: 'JOB_UNKNOWN', jobId, action: 'retry', itemIds: [42] },
      { type: 'JOB_UNKNOWN', jobId, action: 'retry', itemIds: null },
      { type: 'JOB_UNKNOWN', action: 'retry' },
      { type: 'JOB_UNKNOWN', jobId, action: 'delete' },
      { type: 'JOB_UNKNOWN', jobId, action: 'skip', seen: 'x' },
      { type: 'JOB_UNKNOWN', jobId, action: 'skip', seen: { a: 'x' } },
      { type: 'JOB_UNKNOWN', jobId, action: 'skip', seen: null },
    ])
      await expect(send(bad)).rejects.toThrow(/Bad|Unknown/);
    expect(await statuses(jobId)).toEqual(['outcome_unknown', 'outcome_unknown']);
  });

  it('an answer about an earlier outcome of the URL does not decide its new one (two panels)', async () => {
    const { jobId, items } = await unknownJob();
    const a = items[0];
    if (!a) throw new Error('item missing');
    const seenByB = { [a.id]: a.updatedAt }; // panel B looked at the first break
    // Panel A asks again; the new attempt breaks too.
    await send({ type: 'JOB_UNKNOWN', jobId, action: 'retry', itemIds: [a.id], seen: seenByB });
    const sessions = new IndexingSessions(
      store,
      () => 5000,
      vi.fn(),
      () => false,
    );
    const { sessionId } = await sessions.start(jobId, 7, RES);
    const offer = await sessions.next(sessionId, 7);
    if (!offer) throw new Error('nothing offered');
    await sessions.requesting(sessionId, 7, offer.offerId);
    await sessions.tabClosed(7);
    expect((await store.getItem(a.id))?.status).toBe('outcome_unknown');
    // Panel B, not yet redrawn, marks "its" A as requested: refused for the new outcome.
    expect(await send({ type: 'JOB_UNKNOWN', jobId, action: 'requested', itemIds: [a.id], seen: seenByB })).toEqual({
      changed: 0,
    });
    expect((await store.getItem(a.id))?.status).toBe('outcome_unknown');
    const fresh = await store.getItem(a.id);
    expect(
      await send({
        type: 'JOB_UNKNOWN',
        jobId,
        action: 'requested',
        itemIds: [a.id],
        seen: { [a.id]: fresh?.updatedAt },
      }),
    ).toEqual({ changed: 1 });
  });
});

it('JOBS_LIST carries what each job waits for from the user (§8 «Ждёт вас»)', async () => {
  const job = await store.createJob('domains', ['a.com', 'b.com', 'c.com'], {}, 1);
  const [a, b] = (await store.getItems(job.id)) as [Item, Item, Item];
  const lease = async (id: string) => (await store.claim(id, 2, 60_000)) ?? '';
  await store.commit(a.id, await lease(a.id), { status: 'manual_dns', result: { reason: 'no_zone' } }, 3);
  await store.commit(b.id, await lease(b.id), { status: 'waiting_dns', result: { reason: 'ns_pending' } }, 3);
  const listed = ((await handleJobs({ type: 'JOBS_LIST' }, deps)) as { jobs: JobSummary[] }).jobs.find(
    (j) => j.id === job.id,
  );
  expect(listed?.needs).toEqual({ dns_record: 1, name_servers: 1 });
});

describe('JOBS_LIST current URL (FR-IDX-10)', () => {
  const byId = async (id: string) =>
    ((await handleJobs({ type: 'JOBS_LIST' }, deps)) as { jobs: { id: string; current?: string }[] }).jobs.find(
      (j) => j.id === id,
    )?.current;

  it('the URL handed out, then the one being clicked; none for another job or after the outcome', async () => {
    const job = await store.createJob('indexing', ['https://a.com/1', 'https://a.com/2'], { resource: RES }, 1000);
    const other = await store.createJob('indexing', ['https://b.com/1'], { resource: RES }, 1000);
    const sessions = new IndexingSessions(
      store,
      () => 1000,
      vi.fn(),
      () => false,
    );
    const { sessionId } = await sessions.start(job.id, 7, RES);
    expect(await byId(job.id)).toBeUndefined();
    const offer = await sessions.next(sessionId, 7);
    if (!offer) throw new Error('nothing offered');
    expect(await byId(job.id)).toBe('https://a.com/1');
    expect(await byId(other.id)).toBeUndefined();
    await sessions.requesting(sessionId, 7, offer.offerId);
    expect(await byId(job.id)).toBe('https://a.com/1');
    await sessions.result(sessionId, 7, offer.offerId, 'requested', undefined);
    expect(await byId(job.id)).toBeUndefined();
  });

  it('the panel hears of every change of it: hand-out, the end of the queue, IDX_END; a cancelled URL is not current', async () => {
    const job = await store.createJob('indexing', ['https://a.com/1'], { resource: RES }, 1000);
    const changed = vi.fn();
    const sessions = new IndexingSessions(
      store,
      () => 1000,
      changed,
      () => false,
    );
    const { sessionId } = await sessions.start(job.id, 7, RES);
    changed.mockClear();
    const offer = await sessions.next(sessionId, 7);
    expect(changed).toHaveBeenCalledTimes(1);
    await store.cancelJob(job.id, 1000); // the offered URL → skipped; the session record stays until IDX_NEXT
    expect(await byId(job.id)).toBeUndefined();
    changed.mockClear();
    expect(await sessions.next(sessionId, 7)).toBeNull();
    expect(changed).toHaveBeenCalledTimes(1);

    const again = await store.createJob('indexing', ['https://b.com/1'], { resource: RES }, 1000);
    const s2 = (await sessions.start(again.id, 7, RES)).sessionId;
    await sessions.next(s2, 7);
    changed.mockClear();
    await sessions.end(s2, 7);
    expect(changed).toHaveBeenCalledTimes(1);
    expect(await byId(again.id)).toBeUndefined();
    expect(offer).not.toBeNull();
  });

  it('§8 start tab: `activeAt` is the last change of the job or an item — a step changes only its item', async () => {
    const job = await store.createJob('indexing', ['https://a.com/1'], { resource: RES }, 1000);
    let now = 1000;
    const sessions = new IndexingSessions(
      store,
      () => now,
      vi.fn(),
      () => false,
    );
    const { sessionId } = await sessions.start(job.id, 7, RES);
    const offer = await sessions.next(sessionId, 7);
    if (!offer) throw new Error('nothing offered');
    now = 1000 + ABANDONED_MS / 2; // later than the job (a real job: a day and more), the session still alive
    await sessions.requesting(sessionId, 7, offer.offerId);
    await sessions.result(sessionId, 7, offer.offerId, 'requested', undefined);
    const listed = ((await handleJobs({ type: 'JOBS_LIST' }, deps)) as { jobs: JobSummary[] }).jobs.find(
      (j) => j.id === job.id,
    );
    expect(listed?.updatedAt).toBeLessThan(now);
    expect(listed?.activeAt).toBeGreaterThanOrEqual(now);
  });

  it('ADR-0009 p. 8: `live` while a session record names the job — also between URLs and once abandoned', async () => {
    const live = async (id: string) =>
      ((await handleJobs({ type: 'JOBS_LIST' }, deps)) as { jobs: { id: string; live?: true }[] }).jobs.find(
        (j) => j.id === id,
      )?.live;
    const job = await store.createJob('indexing', ['https://a.com/1', 'https://a.com/2'], { resource: RES }, 1000);
    const other = await store.createJob('indexing', ['https://b.com/1'], { resource: RES }, 1000);
    let now = 1000;
    const sessions = new IndexingSessions(
      store,
      () => now,
      vi.fn(),
      () => false,
    );
    expect(await live(job.id)).toBeUndefined();
    const { sessionId } = await sessions.start(job.id, 7, RES);
    expect(await live(job.id)).toBe(true);
    expect(await live(other.id)).toBeUndefined();
    const offer = await sessions.next(sessionId, 7);
    if (!offer) throw new Error('nothing offered');
    await sessions.requesting(sessionId, 7, offer.offerId);
    await sessions.result(sessionId, 7, offer.offerId, 'requested', undefined);
    expect(await live(job.id)).toBe(true); // the pause between URLs: no current URL, the session goes on
    now += ABANDONED_MS; // abandoned, not yet swept: still the record's — the sweep ends it
    expect(await live(job.id)).toBe(true);
    await sessions.sweep();
    expect(await live(job.id)).toBeUndefined();
  });
});

describe('JOB_RETRY refusals carry codes the panel words (NFR-I18N)', () => {
  it('a cancelled job: job_cancelled; a deleted one: job_gone', async () => {
    const job = await store.createJob('indexing', ['https://a.com/1'], { resource: RES }, 1000);
    await store.cancelJob(job.id, 1000);
    await expect(handleJobs({ type: 'JOB_RETRY', jobId: job.id }, deps)).rejects.toThrow('job_cancelled');
    await store.deleteJob(job.id);
    await expect(handleJobs({ type: 'JOB_RETRY', jobId: job.id }, deps)).rejects.toThrow('job_gone');
  });
});

describe('JOB_RETRY of a job with no Google account recorded (FR-AUTH-7)', () => {
  it('is refused: its dns/zone/site steps would run with no account', async () => {
    const job = await store.createJob('domains', ['a.com'], {}, 1000); // made before FR-AUTH-7
    const item = (await store.getItems(job.id))[0];
    if (!item) throw new Error('item missing');
    const lease = await store.claim(item.id, 1000, 120_000);
    if (!lease) throw new Error('not claimed');
    await store.commit(item.id, lease, { status: 'failed', failedStep: 'dns', step: 'dns' }, 1000);
    await expect(handleJobs({ type: 'JOB_RETRY', jobId: job.id }, deps)).rejects.toThrow('job_no_google');
    expect((await store.getItem(item.id))?.status).toBe('failed');
    const idx = await store.createJob('indexing', ['https://a.com/1'], { resource: RES }, 1000); // indexing needs none
    expect(await handleJobs({ type: 'JOB_RETRY', jobId: idx.id }, deps)).toEqual({ retried: 0 });
  });
});
