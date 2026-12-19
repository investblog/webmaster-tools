import 'fake-indexeddb/auto';
import { encodePair } from '@shared/sitemaps';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Engine } from '@/background/engine';

import { jobConsole, sitemapStep } from '@/background/sitemap-steps';
import { type JobStore, openStore } from '@/background/store';
import { GoogleAccounts } from '@/providers/google/api/auth';
import { SearchConsole, searchConsoles } from '@/providers/google/api/search-console';

let store: JobStore;
let t = 1_000_000;
const now = () => t;

beforeEach(async () => {
  t = 1_000_000;
  store = await openStore(new IDBFactory());
});
afterEach(() => store.close());

const PAIR = encodePair('sc-domain:a.com', 'https://a.com/sitemap.xml');

function fakeSc(listed: object[] = []) {
  return {
    submitSitemap: vi.fn(async () => {}),
    listSitemaps: vi.fn(async () => listed as never),
  };
}

async function runUntilIdle(engine: Engine, ticks = 5) {
  for (let i = 0; i < ticks; i++) await engine.tick();
}

describe('sitemap job steps (FR-MAP-3/4)', () => {
  it('submit → status: reports lastSubmitted, pending, errors and warnings', async () => {
    const sc = fakeSc([
      { path: 'https://a.com/other.xml' },
      {
        path: 'https://a.com/sitemap.xml',
        lastSubmitted: '2026-12-11T00:00:00Z',
        isPending: true,
        errors: '2',
        warnings: 0,
      },
    ]);
    const job = await store.createJob('sitemaps', [PAIR], {}, t);
    await runUntilIdle(new Engine(store, { sitemaps: sitemapStep(async () => sc, now) }, { now }));
    const item = (await store.getItems(job.id))[0];
    expect(sc.submitSitemap).toHaveBeenCalledWith('sc-domain:a.com', 'https://a.com/sitemap.xml');
    expect(item).toMatchObject({
      status: 'done',
      step: 'status',
      result: { lastSubmitted: '2026-12-11T00:00:00Z', isPending: true, errors: 2, warnings: 0 },
    });
    expect(item?.log.map((l) => l.outcome)).toEqual(['submitted', 'listed']);
  });

  it('a sitemap without a property fails as no_property without any request', async () => {
    const sc = fakeSc();
    const job = await store.createJob('sitemaps', [encodePair(null, 'https://x.net/s.xml')], {}, t);
    await new Engine(store, { sitemaps: sitemapStep(async () => sc, now) }, { now }).tick();
    const item = (await store.getItems(job.id))[0];
    expect(item).toMatchObject({ status: 'failed' });
    expect(item?.log.at(-1)).toMatchObject({ outcome: 'no_property', isError: true });
    expect(sc.submitSitemap).not.toHaveBeenCalled();
  });

  it('not listed right after submit → retried later; submit is not repeated', async () => {
    const sc = fakeSc([]);
    const job = await store.createJob('sitemaps', [PAIR], {}, t);
    const engine = new Engine(store, { sitemaps: sitemapStep(async () => sc, now) }, { now, random: () => 0.5 });
    await runUntilIdle(engine);
    const item = (await store.getItems(job.id))[0];
    expect(item).toMatchObject({ status: 'working', step: 'status', attempt: 1, nextAttemptAt: t + 30_000 });
    sc.listSitemaps.mockResolvedValue([{ path: 'https://a.com/sitemap.xml' }] as never);
    t += 30_000;
    await engine.tick();
    expect((await store.getItems(job.id))[0]?.status).toBe('done');
    expect(sc.submitSitemap).toHaveBeenCalledTimes(1);
  });

  it('a 403 on submit fails the item as google_permission with Google’s answer', async () => {
    // Real GoogleAuth + SearchConsole; only the network is fake.
    await store.secrets.set('google:s1', { sub: 's1', label: 's1', refreshToken: 'r1', addedAt: 1 });
    const fetchImpl = (async (input: RequestInfo | URL) =>
      String(input).startsWith('https://oauth2.googleapis.com/token')
        ? new Response(JSON.stringify({ access_token: 'access-token-1', expires_in: 3600 }))
        : new Response('{"error":{"message":"denied"}}', { status: 403 })) as typeof fetch;
    const google = new GoogleAccounts({ secrets: store.secrets, clientId: async () => 'cid', fetch: fetchImpl, now });
    const sc = searchConsoles(google, now);
    const job = await store.createJob('sitemaps', [PAIR], {}, t);
    await new Engine(store, { sitemaps: sitemapStep(async () => sc('s1'), now) }, { now }).tick();
    const item = (await store.getItems(job.id))[0];
    expect(item).toMatchObject({ status: 'failed', failedStep: 'start' });
    expect(item?.log.at(-1)).toMatchObject({ outcome: 'google_permission', isError: true });
    expect(item?.log.at(-1)?.detail).toContain('denied');
  });
});

describe('jobs run as their own Google account (FR-AUTH-7, ADR-0004)', () => {
  it("job A sends A's token, job B sends B's; a job without an account is parked, not run", async () => {
    await store.secrets.set('google:s1', { sub: 's1', label: 'A', refreshToken: 'r-s1', addedAt: 1 });
    await store.secrets.set('google:s2', { sub: 's2', label: 'B', refreshToken: 'r-s2', addedAt: 2 });
    const auths: string[] = [];
    const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith('https://oauth2.googleapis.com/token')) {
        const refresh = new URLSearchParams(init?.body as URLSearchParams | undefined).get('refresh_token');
        return new Response(JSON.stringify({ access_token: `a-for-${refresh}`, expires_in: 3600 }));
      }
      auths.push(`${new Headers(init?.headers).get('Authorization')} ${url.includes('a.com') ? 'A' : 'B'}`);
      return new Response('');
    }) as typeof fetch;
    const google = new GoogleAccounts({ secrets: store.secrets, clientId: async () => 'cid', fetch: fetchImpl, now });
    const scFor = jobConsole((id) => store.getJob(id), searchConsoles(google, now));
    const a = await store.createJob('sitemaps', [PAIR], { google: { sub: 's1' } }, t);
    const b = await store.createJob(
      'sitemaps',
      [encodePair('sc-domain:b.com', 'https://b.com/sitemap.xml')],
      { google: { sub: 's2' } },
      t,
    );
    const none = await store.createJob('sitemaps', [PAIR], {}, t);
    await runUntilIdle(new Engine(store, { sitemaps: sitemapStep(scFor, now) }, { now }), 3);
    expect([...new Set(auths)].sort()).toEqual(['Bearer a-for-r-s1 A', 'Bearer a-for-r-s2 B']);
    expect((await store.getItems(a.id))[0]?.step).toBe('status');
    expect((await store.getItems(b.id))[0]?.step).toBe('status');
    expect((await store.getItems(none.id))[0]?.status).toBe('blocked_google');
  });
});

describe('SearchConsole client', () => {
  it('encodes siteUrl and feedpath into the documented paths', async () => {
    const urls: [string, string | undefined][] = [];
    const sc = new SearchConsole({
      api: (async (url: string, init?: RequestInit) => {
        urls.push([url, init?.method]);
        return url.endsWith('/sites')
          ? { siteEntry: [{ siteUrl: 'sc-domain:a.com', permissionLevel: 'siteOwner' }] }
          : null;
      }) as never,
    });
    expect(await sc.listSites()).toEqual([{ siteUrl: 'sc-domain:a.com', permissionLevel: 'siteOwner' }]);
    await sc.submitSitemap('sc-domain:a.com', 'https://a.com/sitemap.xml');
    expect(await sc.listSitemaps('https://a.com/')).toEqual([]);
    await sc.addSite('sc-domain:a.com');
    expect(urls.pop()).toEqual(['https://www.googleapis.com/webmasters/v3/sites/sc-domain%3Aa.com', 'PUT']);
    expect(urls).toEqual([
      ['https://www.googleapis.com/webmasters/v3/sites', undefined],
      [
        'https://www.googleapis.com/webmasters/v3/sites/sc-domain%3Aa.com/sitemaps/https%3A%2F%2Fa.com%2Fsitemap.xml',
        'PUT',
      ],
      ['https://www.googleapis.com/webmasters/v3/sites/https%3A%2F%2Fa.com%2F/sitemaps', undefined],
    ]);
  });

  it('one client per account, each calling with its own account (ADR-0004)', async () => {
    const callers: string[] = [];
    const sc = searchConsoles({
      account: (sub) => ({
        api: (async () => {
          callers.push(sub);
          return null;
        }) as never,
      }),
    });
    expect(sc('s1')).toBe(sc('s1'));
    expect(sc('s1')).not.toBe(sc('s2'));
    await sc('s2').listSites();
    await sc('s1').listSites();
    expect(callers).toEqual(['s2', 's1']);
  });
});
