/**
 * The publisher's OAuth client through auth.webmaster.software — docs/spec.md FR-AUTH-1b, FR-AUTH-2,
 * FR-AUTH-6, ADR-0014.
 */
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { CLIENT_CHANGED, RELAY_DOWN } from '@shared/messaging';
import { type Build, buildAuthUrl, PUBLISHER_REDIRECTS, publisherBuild, relayCallback } from '@shared/oauth';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BlockedError, TransientError } from '@/background/errors';
import { type JobStore, openStore } from '@/background/store';
import { GoogleAccounts } from '@/providers/google/api/auth';
import config, { CHROME_ID, EDGE_ID } from '../wxt.config';

const RELAY = 'https://auth.webmaster.software/token';
const GOOGLE = 'https://oauth2.googleapis.com/token';
const SCOPE =
  'https://www.googleapis.com/auth/webmasters https://www.googleapis.com/auth/siteverification.verify_only openid https://www.googleapis.com/auth/userinfo.email';

const idToken = (claims: object) => `h.${btoa(JSON.stringify(claims)).replace(/=+$/, '')}.s`;

type Reply = { status: number; body: unknown };
interface Call {
  url: string;
  body: URLSearchParams;
}

function scripted(replies: Reply[]) {
  const calls: Call[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(input), body: new URLSearchParams(init?.body as URLSearchParams) });
    const reply = replies.shift();
    if (!reply) throw new TypeError(`unexpected fetch ${String(input)}`);
    return new Response(typeof reply.body === 'string' ? reply.body : JSON.stringify(reply.body), {
      status: reply.status,
    });
  }) as typeof fetch;
  return { calls, fetchImpl };
}

const signedIn = (scope = SCOPE): Reply => ({
  status: 200,
  body: {
    access_token: 'a1',
    expires_in: 3600,
    refresh_token: 'r1',
    scope,
    id_token: idToken({ sub: 's1', email: 's1@x.com' }),
  },
});

let store: JobStore;
let t = 1_000_000;
beforeEach(async () => {
  t = 1_000_000;
  store = await openStore(new IDBFactory());
});
afterEach(() => store.close());

function accounts(fetchImpl: typeof fetch, own?: string, publisher: Build | null = 'firefox') {
  return new GoogleAccounts({
    secrets: store.secrets,
    clientId: async () => own,
    publisher,
    fetch: fetchImpl,
    now: () => t,
  });
}

describe('publisher client: addresses (FR-AUTH-1b)', () => {
  it('sign-in starts at the relay for this build, with no client ID or redirect of ours', () => {
    const url = new URL(buildAuthUrl({ client: { relay: 'firefox' }, challenge: 'ch', state: 'st' }));
    expect(url.origin + url.pathname).toBe('https://auth.webmaster.software/start/firefox');
    expect(url.searchParams.has('client_id')).toBe(false);
    expect(url.searchParams.has('redirect_uri')).toBe(false);
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      response_type: 'code',
      code_challenge: 'ch',
      code_challenge_method: 'S256',
      state: 'st',
      access_type: 'offline',
    });
    expect(url.searchParams.get('scope')?.split(' ')).toContain(
      'https://www.googleapis.com/auth/siteverification.verify_only',
    );
    expect(url.searchParams.get('scope')).not.toMatch(/siteverification( |$)/);
  });

  it('the publisher client is offered only where the relay sends the user back to this extension', () => {
    expect(publisherBuild('chrome', PUBLISHER_REDIRECTS.chrome)).toBe('chrome');
    expect(publisherBuild('edge', PUBLISHER_REDIRECTS.edge)).toBe('edge');
    expect(publisherBuild('firefox', PUBLISHER_REDIRECTS.firefox)).toBe('firefox');
    // An unkeyed dev build, a fork, or the Chrome build installed in Edge keeps its own address.
    expect(publisherBuild('chrome', 'https://abcdefghijklmnopabcdefghijklmnop.chromiumapp.org/')).toBeNull();
    expect(publisherBuild('edge', PUBLISHER_REDIRECTS.chrome)).toBeNull();
    expect(publisherBuild('safari', PUBLISHER_REDIRECTS.chrome)).toBeNull();
    expect(publisherBuild(undefined, PUBLISHER_REDIRECTS.chrome)).toBeNull();
  });

  it('the redirects match the server config and the store IDs', () => {
    const toml = readFileSync('site/auth/wrangler.toml', 'utf8');
    for (const b of ['chrome', 'edge', 'firefox'] as const) {
      const m = new RegExp(`^REDIRECT_${b.toUpperCase()} = "([^"]+)"`, 'm').exec(toml);
      expect(m?.[1], b).toBe(PUBLISHER_REDIRECTS[b]);
    }
    expect(PUBLISHER_REDIRECTS.chrome).toBe(`https://${CHROME_ID}.chromiumapp.org/`);
    expect(PUBLISHER_REDIRECTS.edge).toBe(`https://${EDGE_ID}.chromiumapp.org/`);
    expect(relayCallback('edge')).toBe('https://auth.webmaster.software/cb/edge');
  });

  it('every build may reach the relay (NFR-PERM): no reliance on its CORS answer in Firefox MV2', () => {
    for (const browser of ['chrome', 'edge', 'firefox']) {
      // biome-ignore lint/suspicious/noExplicitAny: the WXT manifest function's own types are not needed here
      const m = (config.manifest as any)({ browser, manifestVersion: 3, mode: 'production' });
      expect(m.host_permissions, browser).toContain('https://auth.webmaster.software/*');
    }
  });
});

describe('publisher client: exchange and refresh (FR-AUTH-1b, FR-AUTH-6)', () => {
  it('accepts an otherwise valid relay response when Google omits an unchanged scope', async () => {
    const { calls, fetchImpl } = scripted([
      {
        status: 200,
        body: { access_token: 'a1', expires_in: 3600, refresh_token: 'r1', id_token: idToken({ sub: 's1' }) },
      },
    ]);
    const g = accounts(fetchImpl);
    expect(await g.completeSignIn('code', 'ver', 'x')).toMatchObject({ sub: 's1', signedIn: true });
    expect(calls[0]?.url).toBe(RELAY);
  });

  it('uses the redirect scope when the token response omits it, and rejects a partial grant', async () => {
    const reply: Reply = {
      status: 200,
      body: { access_token: 'a1', expires_in: 3600, refresh_token: 'r1', id_token: idToken({ sub: 's1' }) },
    };
    const { fetchImpl } = scripted([reply, reply]);
    const g = accounts(fetchImpl);
    await expect(g.completeSignIn('code', 'ver', 'x', undefined, null, 'openid email')).rejects.toThrow(/not granted/);
    expect(await g.list()).toEqual([]);
    expect(await g.completeSignIn('code', 'ver', 'x', undefined, null, SCOPE)).toMatchObject({ signedIn: true });
  });

  it('checks the actual token scope even when the redirect reports a full grant', async () => {
    const { fetchImpl } = scripted([signedIn('openid email')]);
    const g = accounts(fetchImpl);
    await expect(g.completeSignIn('code', 'ver', 'x', undefined, null, SCOPE)).rejects.toThrow(/not granted/);
    expect(await g.list()).toEqual([]);
  });

  it('no own client: the code goes to the relay with its callback, no client ID or secret', async () => {
    const { calls, fetchImpl } = scripted([signedIn()]);
    const g = accounts(fetchImpl);
    expect(await g.status()).toMatchObject({ clientId: null, publisher: 'firefox' });
    await g.completeSignIn('code', 'ver', 'https://ext.example/');
    expect(calls[0]?.url).toBe(RELAY);
    expect(Object.fromEntries(calls[0]?.body ?? [])).toEqual({
      code: 'code',
      code_verifier: 'ver',
      grant_type: 'authorization_code',
      redirect_uri: 'https://auth.webmaster.software/cb/firefox',
    });
  });

  it('the refresh goes to the relay too, and an own client still goes straight to Google', async () => {
    const pub = scripted([signedIn(), { status: 200, body: { access_token: 'a2', expires_in: 3600 } }]);
    const g = accounts(pub.fetchImpl);
    await g.completeSignIn('code', 'ver', 'x');
    t += 3600_000;
    expect(await g.account('s1').accessToken()).toBe('a2');
    expect(pub.calls[1]?.url).toBe(RELAY);
    expect(Object.fromEntries(pub.calls[1]?.body ?? [])).toEqual({ grant_type: 'refresh_token', refresh_token: 'r1' });

    store.close();
    store = await openStore(new IDBFactory());
    const own = scripted([signedIn()]);
    await accounts(own.fetchImpl, 'mine').completeSignIn('code', 'ver', 'https://ext.example/');
    expect(own.calls[0]?.url).toBe(GOOGLE);
    expect(own.calls[0]?.body.get('client_id')).toBe('mine');
    expect(own.calls[0]?.body.get('redirect_uri')).toBe('https://ext.example/');
  });

  it('relay trouble is transient: a 404 page, invalid_client, 502 — the token stays, nobody is blocked', async () => {
    const answers: Reply[] = [
      { status: 404, body: 'Not found' },
      { status: 401, body: { error: 'invalid_client' } },
      { status: 400, body: { error: 'invalid_request' } },
      { status: 502, body: { error: 'upstream_unavailable' } },
    ];
    const { fetchImpl } = scripted([signedIn(), ...answers]);
    const g = accounts(fetchImpl);
    await g.completeSignIn('code', 'ver', 'x');
    for (const a of answers) {
      t += 3600_000;
      await expect(g.account('s1').accessToken(), JSON.stringify(a)).rejects.toBeInstanceOf(TransientError);
      expect((await g.get('s1'))?.signedIn).toBe(true);
    }
  });

  it('invalid_grant through the relay is Google saying the token is dead: dropped, blocked', async () => {
    const { fetchImpl } = scripted([signedIn(), { status: 400, body: { error: 'invalid_grant' } }]);
    const g = accounts(fetchImpl);
    await g.completeSignIn('code', 'ver', 'x');
    t += 3600_000;
    await expect(g.account('s1').accessToken()).rejects.toBeInstanceOf(BlockedError);
    expect((await g.get('s1'))?.signedIn).toBe(false);
  });

  it('a sign-in the relay cannot serve says so (RELAY_DOWN); Google refusing the code is said as is', async () => {
    const { fetchImpl } = scripted([
      { status: 503, body: 'down' },
      { status: 404, body: 'Not found' },
      { status: 400, body: { error: 'invalid_grant', error_description: 'Bad Request' } },
    ]);
    const g = accounts(fetchImpl);
    await expect(g.completeSignIn('code1', 'verifier1', 'x')).rejects.toThrow(RELAY_DOWN);
    await expect(g.completeSignIn('code1', 'verifier1', 'x')).rejects.toThrow(RELAY_DOWN);
    await expect(g.completeSignIn('code1', 'verifier1', 'x')).rejects.toThrow(/invalid_grant/);
  });

  it('only an exact invalid_grant drops the token; a body merely mentioning it does not', async () => {
    const mention = { error: 'server_error', error_description: 'not invalid_grant' };
    const pub = scripted([signedIn(), { status: 400, body: mention }]);
    const g = accounts(pub.fetchImpl);
    await g.completeSignIn('code', 'ver', 'x');
    t += 3600_000;
    await expect(g.account('s1').accessToken()).rejects.toBeInstanceOf(TransientError);
    expect((await g.get('s1'))?.signedIn).toBe(true);

    store.close();
    store = await openStore(new IDBFactory());
    const own = scripted([signedIn(), { status: 400, body: mention }]);
    const o = accounts(own.fetchImpl, 'mine');
    await o.completeSignIn('code', 'ver', 'x');
    t += 3600_000;
    await expect(o.account('s1').accessToken()).rejects.toBeInstanceOf(BlockedError);
    expect((await o.get('s1'))?.signedIn).toBe(true); // kept: only settings may be wrong
  });

  it('a malformed relay answer is its outage: transient on refresh, RELAY_DOWN at sign-in', async () => {
    const { fetchImpl } = scripted([
      signedIn(),
      { status: 200, body: 'not json' },
      { status: 200, body: {} },
      { status: 200, body: 'not json' },
    ]);
    const g = accounts(fetchImpl);
    await g.completeSignIn('code', 'ver', 'x');
    t += 3600_000;
    await expect(g.account('s1').accessToken()).rejects.toBeInstanceOf(TransientError);
    expect((await g.get('s1'))?.signedIn).toBe(true);
    await expect(g.completeSignIn('code1', 'verifier1', 'x')).rejects.toThrow(RELAY_DOWN);
    await expect(g.completeSignIn('code1', 'verifier1', 'x')).rejects.toThrow(RELAY_DOWN);
  });

  it('the client changed while a refresh read its token: the token goes nowhere (FR-AUTH-6)', async () => {
    let own: string | undefined = 'mine';
    let switching = false;
    const { calls, fetchImpl } = scripted([signedIn(), { status: 200, body: '' }]);
    const g: GoogleAccounts = new GoogleAccounts({
      secrets: store.secrets,
      // The switch lands between the refresh reading the account and choosing the client.
      clientId: async () => {
        if (switching) {
          switching = false;
          await g.signOut('s1');
          own = undefined;
        }
        return own;
      },
      publisher: 'chrome',
      fetch: fetchImpl,
      now: () => t,
    });
    await g.completeSignIn('code', 'ver', 'https://ext.example/');
    t += 3600_000;
    switching = true;
    await expect(g.account('s1').accessToken()).rejects.toBeInstanceOf(BlockedError);
    expect(calls.map((c) => c.url)).toEqual([GOOGLE, 'https://oauth2.googleapis.com/revoke']);
  });

  it('a sign-in finished on another client than it started with is refused before any request', async () => {
    const { calls, fetchImpl } = scripted([]);
    const pub = accounts(fetchImpl);
    await expect(pub.completeSignIn('c', 'v', 'x', undefined, 'mine')).rejects.toThrow(CLIENT_CHANGED);
    const own = accounts(fetchImpl, 'mine');
    await expect(own.completeSignIn('c', 'v', 'x', undefined, null)).rejects.toThrow(CLIENT_CHANGED);
    await expect(own.completeSignIn('c', 'v', 'x', undefined, 'other')).rejects.toThrow(CLIENT_CHANGED);
    expect(calls).toEqual([]);
  });

  it('no own client and no publisher client for this build: no sign-in, no refresh', async () => {
    const { fetchImpl, calls } = scripted([]);
    const g = accounts(fetchImpl, undefined, null);
    expect((await g.status()).publisher).toBeUndefined();
    await expect(g.completeSignIn('c', 'v', 'x')).rejects.toThrow(/client ID is not set/);
    expect(calls).toEqual([]);
  });
});

describe('scopes (FR-AUTH-2)', () => {
  it('verify_only is enough, the broader siteverification of an older sign-in too; neither — refused', async () => {
    const broad = SCOPE.replace('siteverification.verify_only', 'siteverification');
    const without = SCOPE.replace(' https://www.googleapis.com/auth/siteverification.verify_only', '');
    const { fetchImpl } = scripted([signedIn(broad), signedIn(without)]);
    const g = accounts(fetchImpl);
    await expect(g.completeSignIn('c', 'v', 'x')).resolves.toMatchObject({ sub: 's1' });
    await expect(g.completeSignIn('c', 'v', 'x')).rejects.toThrow(/siteverification\.verify_only/);
  });
});
