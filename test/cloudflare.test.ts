import { looksLikeGlobalKey } from '@shared/cf-key';
import { describe, expect, it } from 'vitest';
import { HttpError } from '@/background/errors';
import { CloudflareClient, unquoteTxt, zoneCandidates, zoneState } from '@/providers/cloudflare/client';

const BASE = 'https://api.cloudflare.com/client/v4';
const cred = { token: 'tok' };

interface Call {
  method: string;
  url: string;
  auth: string | null;
  body: unknown;
}

/** Answers by path (without query) with a Cloudflare v4 envelope; records calls. */
function cfFetch(routes: Record<string, (url: URL) => unknown>) {
  const calls: Call[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    calls.push({
      method: init?.method ?? 'GET',
      url: String(input),
      auth: new Headers(init?.headers).get('Authorization'),
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
    });
    const route = routes[url.pathname.replace('/client/v4', '')];
    if (!route)
      return new Response(JSON.stringify({ success: false, errors: [{ code: 7003 }], result: null }), { status: 404 });
    return new Response(JSON.stringify({ success: true, errors: [], result: route(url) }));
  }) as typeof fetch;
  return { calls, client: new CloudflareClient(fetchImpl) };
}

describe('helpers', () => {
  it('zone candidates walk up the labels, never to a bare TLD', () => {
    expect(zoneCandidates('a.blog.example.com')).toEqual(['a.blog.example.com', 'blog.example.com', 'example.com']);
    expect(zoneCandidates('example.com.')).toEqual(['example.com']);
  });

  it('zone state (ADR-0006): missing fields mean full + active', () => {
    expect(zoneState({})).toBe('active');
    expect(zoneState({ status: 'active', type: 'full' })).toBe('active');
    expect(zoneState({ status: 'pending' })).toBe('ns_pending');
    expect(zoneState({ status: 'initializing' })).toBe('ns_pending');
    expect(zoneState({ status: 'moved' })).toBe('moved');
    for (const type of ['partial', 'secondary', 'internal']) {
      expect(zoneState({ status: 'active', type })).toBe('not_authoritative');
    }
    expect(zoneState({ status: 'pending', type: 'partial' })).toBe('not_authoritative');
  });

  it('unquotes TXT content, joining split character strings', () => {
    expect(unquoteTxt('"google-site-verification=abc"')).toBe('google-site-verification=abc');
    expect(unquoteTxt('"part1" "part2"')).toBe('part1part2');
    expect(unquoteTxt('plain')).toBe('plain');
  });
});

describe('CloudflareClient', () => {
  it('verifies a user token at /user/tokens/verify and an account token at the account endpoint', async () => {
    const { calls, client } = cfFetch({
      '/user/tokens/verify': () => ({ id: '1', status: 'active' }),
      '/accounts/acc1/tokens/verify': () => ({ id: '2', status: 'active' }),
    });
    await client.verify(cred);
    await client.verify({ token: 'cfat_x', accountId: 'acc1' });
    expect(calls.map((c) => [c.url, c.auth])).toEqual([
      [`${BASE}/user/tokens/verify`, 'Bearer tok'],
      [`${BASE}/accounts/acc1/tokens/verify`, 'Bearer cfat_x'],
    ]);
  });

  it('verify returns the token id (ADR-0004: the connection key)', async () => {
    const { client } = cfFetch({ '/user/tokens/verify': () => ({ id: 'tid', status: 'active' }) });
    expect(await client.verify(cred)).toBe('tid');
  });

  it('lists zones page by page with their accounts; maxPages stops early', async () => {
    const pages: string[] = [];
    const zone = (n: number) => ({ id: `z${n}`, name: `d${n}.com`, account: { id: 'a1', name: 'Acc' }, extra: 1 });
    const client = new CloudflareClient((async (input: RequestInfo | URL) => {
      const u = new URL(String(input));
      pages.push(`${u.searchParams.get('page')}/${u.searchParams.get('per_page')}`);
      const page = Number(u.searchParams.get('page'));
      const result = page === 1 ? Array.from({ length: 50 }, (_, i) => zone(i)) : [zone(50)];
      return new Response(JSON.stringify({ success: true, result, result_info: { page, total_pages: 2 } }));
    }) as typeof fetch);
    const all = await client.listZones(cred);
    expect(all).toHaveLength(51);
    expect(all[50]).toEqual({ id: 'z50', name: 'd50.com', account: { id: 'a1', name: 'Acc' } });
    expect(pages).toEqual(['1/50', '2/50']);
    expect(await client.listZones(cred, 1)).toHaveLength(50);
  });

  it('keeps status, type and nameservers of a zone; getZone reads one zone fresh', async () => {
    const z1 = {
      id: 'z1',
      name: 'a.com',
      status: 'pending',
      type: 'full',
      name_servers: ['x.ns.cloudflare.com'],
      plan: {},
    };
    const { calls, client } = cfFetch({ '/zones': () => [z1], '/zones/z1': () => ({ ...z1, status: 'active' }) });
    expect(await client.listZones(cred)).toEqual([
      { id: 'z1', name: 'a.com', status: 'pending', type: 'full', name_servers: ['x.ns.cloudflare.com'] },
    ]);
    expect(await client.getZone(cred, 'z1')).toMatchObject({ status: 'active', name_servers: ['x.ns.cloudflare.com'] });
    expect(calls.at(-1)?.url).toBe(`${BASE}/zones/z1`);
  });

  it('ADR-0007: zone by exact name, zone creation (full, in the account) and the activation check', async () => {
    const z = { id: 'z9', name: 'new.com', status: 'pending', type: 'full', name_servers: ['a.ns', 'b.ns'] };
    const { calls, client } = cfFetch({
      '/zones': (u) => (u.searchParams.get('name') === 'new.com' ? [z] : z),
      '/zones/z9/activation_check': () => ({ id: 'z9' }),
    });
    expect(await client.zoneByName(cred, 'new.com')).toMatchObject({ id: 'z9', name_servers: ['a.ns', 'b.ns'] });
    expect(calls[0]?.url).toBe(`${BASE}/zones?name=new.com`);
    expect(await client.createZone(cred, 'acc1', 'new.com')).toMatchObject({ id: 'z9', status: 'pending' });
    expect(calls[1]).toMatchObject({
      method: 'POST',
      url: `${BASE}/zones`,
      auth: 'Bearer tok',
      body: { name: 'new.com', account: { id: 'acc1' }, type: 'full' },
    });
    await client.activationCheck(cred, 'z9');
    expect(calls[2]).toMatchObject({ method: 'PUT', url: `${BASE}/zones/z9/activation_check` });
  });

  it('FR-DOM-10: record types on exactly one name; a site record with automatic TTL and the chosen proxying', async () => {
    const { calls, client } = cfFetch({
      '/zones/z9/dns_records': (u) =>
        u.searchParams.get('name') === 'www.a.com'
          ? [{ id: 'r1', type: 'CNAME', name: 'www.a.com', content: 'x' }]
          : { id: 'r2', type: 'A', name: 'a.com', content: '203.0.113.7' },
    });
    expect(await client.recordTypes(cred, 'z9', 'www.a.com')).toEqual(['CNAME']);
    expect(calls[0]?.url).toBe(`${BASE}/zones/z9/dns_records?name=www.a.com`);
    const id = await client.createSiteRecord(cred, 'z9', {
      type: 'A',
      name: 'a.com',
      content: '203.0.113.7',
      proxied: false,
    });
    expect(id).toBe('r2');
    expect(calls[1]).toMatchObject({
      method: 'POST',
      url: `${BASE}/zones/z9/dns_records`,
      body: { type: 'A', name: 'a.com', content: '203.0.113.7', proxied: false, ttl: 1 },
    });
  });

  it('ADR-0018: the zone’s records by pages of 100; new ones in one batch of posts', async () => {
    const { calls, client } = cfFetch({
      '/zones/z9/dns_records': () => [
        { id: 'r1', type: 'MX', name: 'a.com', content: 'mx.example', priority: 5, ttl: 1, proxied: false },
        { id: 'r2', type: 'TXT', name: 'a.com', content: '"x"' },
      ],
      '/zones/z9/dns_records/batch': () => ({ posts: [] }),
    });
    expect(await client.listRecords(cred, 'z9')).toEqual([
      { type: 'MX', name: 'a.com', content: 'mx.example', priority: 5 },
      { type: 'TXT', name: 'a.com', content: '"x"' },
    ]);
    expect(calls[0]?.url).toBe(`${BASE}/zones/z9/dns_records?per_page=100&page=1`);
    const posts = [{ type: 'CAA', name: 'a.com', data: { flags: 0, tag: 'issue', value: 'ca.example' }, ttl: 1 }];
    await client.createRecords(cred, 'z9', posts);
    expect(calls[1]).toMatchObject({ method: 'POST', url: `${BASE}/zones/z9/dns_records/batch`, body: { posts } });
  });

  it('a disabled token is refused', async () => {
    const { client } = cfFetch({ '/user/tokens/verify': () => ({ id: '1', status: 'disabled' }) });
    await expect(client.verify(cred)).rejects.toThrow(/disabled/);
  });

  it('finds the zone of a subdomain by walking up; null when there is none', async () => {
    const { calls, client } = cfFetch({
      '/zones': (u) => (u.searchParams.get('name') === 'example.com' ? [{ id: 'z1', name: 'example.com' }] : []),
    });
    expect(await client.findZone(cred, 'blog.example.com')).toEqual({ id: 'z1', name: 'example.com' });
    expect(calls.map((c) => new URL(c.url).searchParams.get('name'))).toEqual(['blog.example.com', 'example.com']);
    expect(await client.findZone(cred, 'other.org')).toBeNull();
  });

  it('finds an existing TXT with the same value, ignoring quotes', async () => {
    const { calls, client } = cfFetch({
      '/zones/z1/dns_records': () => [
        { id: 'r0', type: 'TXT', name: 'example.com', content: '"v=spf1 -all"' },
        { id: 'r1', type: 'TXT', name: 'example.com', content: '"google-site-verification=abc"' },
      ],
    });
    expect(await client.hasTxt(cred, 'z1', 'example.com', 'google-site-verification=abc')).toBe(true);
    expect(await client.hasTxt(cred, 'z1', 'example.com', 'google-site-verification=zzz')).toBe(false);
    const q = new URL(calls[0]?.url ?? '').searchParams;
    expect([q.get('type'), q.get('name')]).toEqual(['TXT', 'example.com']);
  });

  it('creates a TXT record: full name, unquoted content, automatic TTL', async () => {
    const { calls, client } = cfFetch({ '/zones/z1/dns_records': () => ({ id: 'new1' }) });
    expect(await client.createTxt(cred, 'z1', 'example.com', 'google-site-verification=abc')).toBe('new1');
    expect(calls[0]).toMatchObject({
      method: 'POST',
      body: { type: 'TXT', name: 'example.com', content: 'google-site-verification=abc', ttl: 1 },
    });
  });

  it('a 403 is an HttpError with the body; success:false on 200 too', async () => {
    const forbidden = new CloudflareClient(
      (async () =>
        new Response(JSON.stringify({ success: false, errors: [{ code: 10000, message: 'Authentication error' }] }), {
          status: 403,
        })) as typeof fetch,
    );
    await expect(forbidden.findZone(cred, 'a.com')).rejects.toMatchObject({ status: 403 });
    const odd = new CloudflareClient(
      (async () =>
        new Response(
          JSON.stringify({ success: false, errors: [{ code: 1, message: 'x' }], result: null }),
        )) as typeof fetch,
    );
    await expect(odd.findZone(cred, 'a.com')).rejects.toBeInstanceOf(HttpError);
  });

  it('never puts the token into an error message', async () => {
    const forbidden = new CloudflareClient(
      (async () => new Response('{"success":false}', { status: 403 })) as typeof fetch,
    );
    const err = await forbidden.verify({ token: 'SECRET-TOKEN' }).catch((e) => e);
    expect(String(err.message)).not.toContain('SECRET-TOKEN');
  });

  it('a response that echoes the token has it masked, for 4xx, 5xx and success:false', async () => {
    for (const status of [400, 503, 200]) {
      const echo = new CloudflareClient(
        (async () =>
          new Response(JSON.stringify({ success: false, errors: [{ message: 'bad token SECRET-TOKEN' }] }), {
            status,
          })) as typeof fetch,
      );
      const err = await echo.listZones({ token: 'SECRET-TOKEN' }).catch((e) => e);
      expect(err).toBeInstanceOf(Error);
      expect(`${err.message} ${err.body ?? ''}`).not.toContain('SECRET-TOKEN');
      expect(err.message).toContain('[token]');
    }
  });

  it('a malformed body or a status that echoes the token is masked too', async () => {
    const reply = (body: string) =>
      new CloudflareClient((async () => new Response(body)) as typeof fetch).verify({ token: 'SECRET-TOKEN' });
    const bad = await reply('{"oops SECRET-TOKEN').catch((e) => e);
    const odd = await reply(JSON.stringify({ success: true, result: { id: 'i', status: 'SECRET-TOKEN' } })).catch(
      (e) => e,
    );
    for (const err of [bad, odd]) {
      expect(err).toBeInstanceOf(Error);
      expect(String(err.message)).not.toContain('SECRET-TOKEN');
    }
  });
});

describe('Global API Key (FR-SET-3a, ADR-0005)', () => {
  // cfk_ + 40 characters + checksum (token formats page).
  const KEY = `cfk_${'A1b2C3d4E5'.repeat(4)}0a1b2c3d`;
  const key = { email: 'owner@example.com', key: KEY };

  it('recognises cfk_ and 37–45 lowercase hex, never a token', () => {
    expect(looksLikeGlobalKey(KEY)).toBe(true);
    expect(looksLikeGlobalKey('a'.repeat(37))).toBe(true);
    expect(looksLikeGlobalKey('0123456789abcdef'.repeat(2) + 'abcdef1234567')).toBe(true); // 45
    expect(looksLikeGlobalKey('a'.repeat(36))).toBe(false);
    expect(looksLikeGlobalKey('a'.repeat(46))).toBe(false);
    expect(looksLikeGlobalKey('A'.repeat(40))).toBe(false); // uppercase: not a legacy key
    expect(looksLikeGlobalKey('8M7wS6hCpXVc-DoRnPPY_UCWPgy8aea4Wy6kCe5T')).toBe(false); // a legacy token
    expect(looksLikeGlobalKey(`cfat_${'x'.repeat(40)}`)).toBe(false);
    expect(looksLikeGlobalKey(`cfut_${'x'.repeat(40)}`)).toBe(false);
  });

  it('calls with X-Auth-Email + X-Auth-Key, never Bearer; lists accounts page by page', async () => {
    const headers: Headers[] = [];
    const page = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `${n}-${i}`, name: `Acc ${i}`, type: 'x' }));
    const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
      headers.push(new Headers(init?.headers));
      const p = Number(new URL(String(input)).searchParams.get('page'));
      const result = p === 1 ? page(50) : page(2);
      return new Response(JSON.stringify({ success: true, errors: [], result, result_info: { total_pages: 2 } }));
    }) as typeof fetch;
    const accounts = await new CloudflareClient(fetchImpl).listAccounts(key);
    expect(accounts).toHaveLength(52);
    expect(accounts[0]).toEqual({ id: '50-0', name: 'Acc 0' });
    for (const h of headers) {
      expect(h.get('Authorization')).toBeNull();
      expect(h.get('X-Auth-Email')).toBe('owner@example.com');
      expect(h.get('X-Auth-Key')).toBe(KEY);
    }
  });

  it('creates an account token: Zone Read + DNS Write + Zone Edit on all zones of the account, no expiry', async () => {
    const { calls, client } = cfFetch({
      '/accounts/acc1/tokens/permission_groups': () => [
        { id: 'zr', name: 'Zone Read' },
        { id: 'zw', name: 'Zone Write' },
      ],
      '/accounts/acc1/tokens': () => ({ id: 't1', value: 'cfat_new' }),
    });
    expect(await client.createZoneToken(key, 'acc1', 'Webmaster Tools 2026-12-12')).toEqual({
      id: 't1',
      value: 'cfat_new',
      zoneEdit: true,
    });
    // ADR-0007: the Zone Edit group is asked of the account by scope (its ID is not in the docs, U-24).
    expect(calls[0]).toMatchObject({
      method: 'GET',
      url: `${BASE}/accounts/acc1/tokens/permission_groups?scope=com.cloudflare.api.account.zone`,
      auth: null,
    });
    expect(calls[1]).toMatchObject({ method: 'POST', url: `${BASE}/accounts/acc1/tokens`, auth: null });
    expect(calls[1]?.body).toEqual({
      name: 'Webmaster Tools 2026-12-12',
      policies: [
        {
          effect: 'allow',
          resources: { 'com.cloudflare.api.account.acc1': { 'com.cloudflare.api.account.zone.*': '*' } },
          permission_groups: [
            { id: 'c8fed203ed3043cba015a93ad1616f1f' },
            { id: '4755a26eedb94da69e1066d98aa820be' },
            { id: 'zw' },
          ],
        },
      ],
    });
  });

  it('no Zone Edit group found (or the list refused): the token is made without it, and says so', async () => {
    const { calls, client } = cfFetch({ '/accounts/acc1/tokens': () => ({ id: 't1', value: 'cfat_new' }) });
    expect(await client.createZoneToken(key, 'acc1', 'n')).toEqual({ id: 't1', value: 'cfat_new', zoneEdit: false });
    expect(calls[1]?.body).toMatchObject({
      policies: [
        { permission_groups: [{ id: 'c8fed203ed3043cba015a93ad1616f1f' }, { id: '4755a26eedb94da69e1066d98aa820be' }] },
      ],
    });
  });

  it('an error that echoes the key or its e-mail has both masked', async () => {
    const fetchImpl = (async () =>
      new Response(`bad ${KEY} for owner@example.com`, { status: 400 })) as unknown as typeof fetch;
    const err = await new CloudflareClient(fetchImpl).listAccounts(key).catch((e) => e);
    expect(err).toBeInstanceOf(HttpError);
    expect(err.body).not.toContain(KEY);
    expect(err.body).not.toContain('owner@example.com');
  });
});
