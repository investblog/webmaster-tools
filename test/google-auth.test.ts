import 'fake-indexeddb/auto';
import { WRONG_ACCOUNT } from '@shared/messaging';
import { buildAuthUrl, createPkce, idClaims, parseRedirect, SCOPES } from '@shared/oauth';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BlockedError, type HttpError, TransientError } from '@/background/errors';
import { requestJson } from '@/background/http';
import { type JobStore, openStore } from '@/background/store';
import { GoogleAccounts } from '@/providers/google/api/auth';
import { SiteVerification } from '@/providers/google/api/site-verification';

const API = 'https://www.googleapis.com/webmasters/v3/sites';
const GRANTED = SCOPES.join(' ');

function idToken(claims: object): string {
  const b64 = btoa(JSON.stringify(claims)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `h.${b64}.s`;
}

type Reply = { status: number; body: unknown };
interface Call {
  url: string;
  body: URLSearchParams | null;
  auth: string | null;
}

/** Scripted fetch: replies in order per URL prefix, records every call. */
function scripted(replies: Record<string, Reply[]>) {
  const calls: Call[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({
      url,
      body: init?.body instanceof URLSearchParams ? init.body : null,
      auth: new Headers(init?.headers).get('Authorization'),
    });
    const key = Object.keys(replies).find((k) => url.startsWith(k));
    const reply = key ? replies[key]?.shift() : undefined;
    if (!reply) throw new TypeError(`unexpected fetch ${url}`);
    return new Response(typeof reply.body === 'string' ? reply.body : JSON.stringify(reply.body), {
      status: reply.status,
    });
  }) as typeof fetch;
  return { calls, fetchImpl };
}

const TOKEN = 'https://oauth2.googleapis.com/token';
const REVOKE = 'https://oauth2.googleapis.com/revoke';
const ok = (access: string, extra: object = {}): Reply => ({
  status: 200,
  body: { access_token: access, expires_in: 3600, scope: GRANTED, token_type: 'Bearer', ...extra },
});
/** A sign-in answer for account `sub`. */
const signedIn = (access: string, sub: string, refresh = `r-${sub}`, email = `${sub}@x.com`) =>
  ok(access, { refresh_token: refresh, id_token: idToken({ sub, email }) });

let store: JobStore;
let t = 1_000_000;

beforeEach(async () => {
  t = 1_000_000;
  store = await openStore(new IDBFactory());
});
afterEach(() => store.close());

function accounts(fetchImpl: typeof fetch, clientId: string | null = 'cid') {
  return new GoogleAccounts({
    secrets: store.secrets,
    clientId: async () => clientId ?? undefined,
    fetch: fetchImpl,
    now: () => t,
  });
}

const record = (sub: string, refreshToken = 'r1') => ({ sub, label: sub, refreshToken, addedAt: 1 });

describe('oauth helpers', () => {
  it('PKCE: 43-char verifier, S256 challenge; a new account picks at Google, a known one is hinted', async () => {
    const { verifier, challenge } = await createPkce();
    expect(verifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const base = { client: { clientId: 'cid', redirectUri: 'https://x/' }, challenge, state: 's' };
    const fresh = new URL(buildAuthUrl(base));
    expect(fresh.origin + fresh.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(Object.fromEntries(fresh.searchParams)).toMatchObject({
      client_id: 'cid',
      redirect_uri: 'https://x/',
      code_challenge: challenge,
      code_challenge_method: 'S256',
      access_type: 'offline',
      prompt: 'select_account consent',
      response_type: 'code',
    });
    expect(fresh.searchParams.has('login_hint')).toBe(false);
    const again = new URL(buildAuthUrl({ ...base, account: 'sub1' }));
    expect(again.searchParams.get('prompt')).toBe('consent');
    expect(again.searchParams.get('login_hint')).toBe('sub1');
  });

  it('parseRedirect checks state and Google errors', () => {
    expect(parseRedirect('https://x/?code=c1&state=s', 's')).toBe('c1');
    expect(() => parseRedirect('https://x/?code=c1&state=other', 's')).toThrow(/state/);
    expect(() => parseRedirect('https://x/?error=access_denied&state=s', 's')).toThrow(/access_denied/);
    expect(() => parseRedirect('https://x/?error=access_denied&state=other', 's')).toThrow(/state/);
  });

  it('reads sub and email from an id_token, tolerates garbage', () => {
    expect(idClaims(idToken({ sub: '42', email: 'a@b.c' }))).toEqual({ sub: '42', email: 'a@b.c' });
    expect(idClaims(idToken({ sub: '', email: 7 }))).toEqual({ sub: undefined, email: undefined });
    expect(idClaims('garbage')).toEqual({});
    expect(idClaims(undefined)).toEqual({});
  });
});

describe('GoogleAccounts — sign-in (ADR-0004)', () => {
  it('stores the account under its sub with email and label, not the access token; sends PKCE verifier', async () => {
    const { calls, fetchImpl } = scripted({ [TOKEN]: [signedIn('a1', 's1', 'r1', 'u@x.com')] });
    const g = accounts(fetchImpl);
    expect(await g.completeSignIn('code1', 'ver1', 'https://redir/')).toEqual({
      sub: 's1',
      email: 'u@x.com',
      label: 'u@x.com',
      signedIn: true,
      addedAt: t,
    });
    expect(calls[0]?.body?.get('code_verifier')).toBe('ver1');
    expect(calls[0]?.body?.has('client_secret')).toBe(false);
    expect(await store.secrets.get('google:s1')).toEqual({
      sub: 's1',
      email: 'u@x.com',
      label: 'u@x.com',
      refreshToken: 'r1',
      addedAt: t,
    });
    expect(await g.status()).toMatchObject({ clientId: 'cid', accounts: [{ sub: 's1', signedIn: true }] });
    expect(JSON.stringify(await g.status())).not.toContain('r1');
    expect(await g.account('s1').accessToken()).toBe('a1');
  });

  it('two accounts side by side, oldest first; the same account again keeps its label and age', async () => {
    const { fetchImpl } = scripted({
      [TOKEN]: [signedIn('a1', 's1'), signedIn('a2', 's2'), ok('a3', { id_token: idToken({ sub: 's1' }) })],
    });
    const g = accounts(fetchImpl);
    await g.completeSignIn('c', 'v', 'https://r/');
    t += 1000;
    await g.completeSignIn('c', 'v', 'https://r/');
    await g.setLabel('s1', 'Main');
    t += 1000;
    // Signed in again, no new refresh token in the answer: the stored one stays.
    await g.completeSignIn('c', 'v', 'https://r/', 's1');
    const list = await g.list();
    expect(list.map((a) => [a.sub, a.label, a.addedAt])).toEqual([
      ['s1', 'Main', 1_000_000],
      ['s2', 's2@x.com', 1_001_000],
    ]);
    expect(await store.secrets.get('google:s1')).toMatchObject({ refreshToken: 'r-s1' });
    expect(await g.account('s1').accessToken()).toBe('a3');
    expect(await g.account('s2').accessToken()).toBe('a2');
  });

  it('signing in again lands on another account → refused, nothing stored for either', async () => {
    await store.secrets.set('google:s1', record('s1'));
    const { fetchImpl } = scripted({ [TOKEN]: [signedIn('a2', 's2')] });
    const g = accounts(fetchImpl);
    await expect(g.completeSignIn('c', 'v', 'https://r/', 's1')).rejects.toThrow(WRONG_ACCOUNT);
    expect(await store.secrets.get('google:s2')).toBeUndefined();
    expect(await store.secrets.get('google:s1')).toEqual(record('s1'));
  });

  it('no sub (openid declined) or a partial grant is refused and nothing is stored', async () => {
    const noSub = scripted({ [TOKEN]: [ok('a1', { refresh_token: 'r1' })] });
    await expect(accounts(noSub.fetchImpl).completeSignIn('c', 'v', 'https://r/')).rejects.toThrow(/openid/);
    const partial = scripted({
      [TOKEN]: [ok('a1', { refresh_token: 'r1', scope: 'openid email', id_token: idToken({ sub: 's1' }) })],
    });
    await expect(accounts(partial.fetchImpl).completeSignIn('c', 'v', 'https://r/')).rejects.toThrow(/not granted/);
    expect(await accounts(noSub.fetchImpl).list()).toEqual([]);
  });

  it('accepts a token response without scope when the requested scope was granted', async () => {
    const { fetchImpl } = scripted({
      [TOKEN]: [
        {
          status: 200,
          body: { access_token: 'a1', expires_in: 3600, refresh_token: 'r1', id_token: idToken({ sub: 's1' }) },
        },
      ],
    });
    const g = accounts(fetchImpl);
    expect(await g.completeSignIn('c', 'v', 'https://r/')).toMatchObject({ sub: 's1', signedIn: true });
    expect(await store.secrets.get('google:s1')).toMatchObject({ refreshToken: 'r1' });
  });

  it.each(['', null])('rejects an explicitly invalid scope %s', async (scope) => {
    const { fetchImpl } = scripted({
      [TOKEN]: [ok('a1', { scope, refresh_token: 'r1', id_token: idToken({ sub: 's1' }) })],
    });
    const g = accounts(fetchImpl);
    await expect(g.completeSignIn('c', 'v', 'https://r/')).rejects.toThrow(/not granted/);
    expect(await g.list()).toEqual([]);
  });

  it('sends the user client secret only when one is set', async () => {
    const { calls, fetchImpl } = scripted({ [TOKEN]: [signedIn('a1', 's1')] });
    const g = accounts(fetchImpl);
    await g.setClientSecret('own-secret');
    await g.completeSignIn('c', 'v', 'https://redir/');
    expect(calls[0]?.body?.get('client_secret')).toBe('own-secret');
  });

  it('a malformed token response stores nothing', async () => {
    const bad: Reply = { status: 200, body: { refresh_token: 'r1', scope: GRANTED } };
    const { fetchImpl } = scripted({ [TOKEN]: [bad] });
    await expect(accounts(fetchImpl).completeSignIn('c', 'v', 'https://r/')).rejects.toThrow(/malformed/);
    expect(await accounts(fetchImpl).list()).toEqual([]);
  });

  it('the pre-ADR-0004 record (no sub) is dropped, not shown as an account', async () => {
    await store.secrets.set('google', { refreshToken: 'old' });
    const g = accounts(scripted({}).fetchImpl);
    await g.dropLegacy();
    expect(await store.secrets.get('google')).toBeUndefined();
    expect(await g.list()).toEqual([]);
  });
});

describe('GoogleAuth — one account', () => {
  it('refreshes 60 s before expiry, once for concurrent callers', async () => {
    const { calls, fetchImpl } = scripted({ [TOKEN]: [signedIn('a1', 's1', 'r1'), ok('a2')] });
    const g = accounts(fetchImpl);
    await g.completeSignIn('c', 'v', 'https://r/');
    t += 3600_000 - 59_000;
    const a = g.account('s1');
    expect(await Promise.all([a.accessToken(), a.accessToken()])).toEqual(['a2', 'a2']);
    expect(calls).toHaveLength(2);
    expect(calls[1]?.body?.get('grant_type')).toBe('refresh_token');
    expect(calls[1]?.body?.get('refresh_token')).toBe('r1');
  });

  it('after a worker restart (no access token in memory) refreshes from the stored token', async () => {
    await store.secrets.set('google:s1', record('s1'));
    const { fetchImpl } = scripted({ [TOKEN]: [ok('a9')] });
    expect(await accounts(fetchImpl).account('s1').accessToken()).toBe('a9');
  });

  it('invalid_grant: blocked_google; the account stays listed, without its token (FR-AUTH-4)', async () => {
    await store.secrets.set('google:s1', { ...record('s1'), label: 'Main' });
    await store.secrets.set('google:s2', record('s2', 'r2'));
    const { fetchImpl } = scripted({ [TOKEN]: [{ status: 400, body: { error: 'invalid_grant' } }] });
    const g = accounts(fetchImpl);
    const err = await g
      .account('s1')
      .accessToken()
      .catch((e) => e);
    expect(err).toBeInstanceOf(BlockedError);
    expect(err.status).toBe('blocked_google');
    expect(String(err.message)).not.toContain('r1');
    expect(await store.secrets.get('google:s1')).toEqual({ sub: 's1', label: 'Main', addedAt: 1 });
    expect((await g.list()).map((a) => [a.sub, a.signedIn])).toEqual([
      ['s1', false],
      ['s2', true],
    ]);
  });

  it('5xx on refresh stays transient and keeps the token', async () => {
    await store.secrets.set('google:s1', record('s1'));
    const { fetchImpl } = scripted({ [TOKEN]: [{ status: 503, body: 'down' }] });
    await expect(accounts(fetchImpl).account('s1').accessToken()).rejects.toBeInstanceOf(TransientError);
    expect(await store.secrets.get('google:s1')).toEqual(record('s1'));
  });

  it('unknown account, no token or no client ID → blocked_google', async () => {
    const { fetchImpl } = scripted({});
    await expect(accounts(fetchImpl).account('nobody').accessToken()).rejects.toBeInstanceOf(BlockedError);
    await store.secrets.set('google:s1', record('s1'));
    await expect(accounts(fetchImpl, null).account('s1').accessToken()).rejects.toBeInstanceOf(BlockedError);
  });

  it('api(): 401 refreshes once and retries; a second 401 blocks and the account needs sign-in', async () => {
    const { calls, fetchImpl } = scripted({
      [TOKEN]: [signedIn('a1', 's1'), ok('a2'), ok('a3')],
      [API]: [
        { status: 401, body: 'expired' },
        { status: 200, body: { siteEntry: [] } },
        { status: 401, body: 'no' },
        { status: 401, body: 'no' },
      ],
    });
    const g = accounts(fetchImpl);
    await g.completeSignIn('c', 'v', 'https://r/');
    const a = g.account('s1');
    expect(await a.api(API)).toEqual({ siteEntry: [] });
    expect(calls.filter((c) => c.url === API).map((c) => c.auth)).toEqual(['Bearer a1', 'Bearer a2']);
    await expect(a.api(API)).rejects.toBeInstanceOf(BlockedError);
    expect(await g.get('s1')).toMatchObject({ signedIn: false });
  });

  it('api() refuses any origin but www.googleapis.com before touching the token', async () => {
    const { calls, fetchImpl } = scripted({});
    const a = accounts(fetchImpl).account('s1');
    await expect(a.api('https://api.cloudflare.com/client/v4/zones')).rejects.toThrow(/Not a Google API URL/);
    expect(calls).toHaveLength(0);
  });

  it('a malformed refresh answer is transient', async () => {
    await store.secrets.set('google:s1', record('s1'));
    const { fetchImpl } = scripted({ [TOKEN]: [{ status: 200, body: { access_token: 'a', expires_in: 'soon' } }] });
    await expect(accounts(fetchImpl).account('s1').accessToken()).rejects.toBeInstanceOf(TransientError);
  });

  it('sign-out revokes that account in the POST body and forgets it even if revoke fails; others stay', async () => {
    const { calls, fetchImpl } = scripted({
      [TOKEN]: [signedIn('a1', 's1', 'r1'), signedIn('a2', 's2', 'r2')],
      [REVOKE]: [],
    });
    const g = accounts(fetchImpl);
    await g.completeSignIn('c', 'v', 'https://r/');
    await g.completeSignIn('c', 'v', 'https://r/');
    expect(await g.signOut('s1')).toEqual({ revoked: false });
    const revoke = calls.find((c) => c.url.startsWith(REVOKE));
    expect(revoke?.url).toBe(REVOKE);
    expect(revoke?.body?.get('token')).toBe('r1');
    expect(await store.secrets.get('google:s1')).toBeUndefined();
    await expect(g.account('s1').accessToken()).rejects.toBeInstanceOf(BlockedError);
    expect(await g.account('s2').accessToken()).toBe('a2');
  });

  it('a refresh racing sign-out does not resurrect the access token', async () => {
    await store.secrets.set('google:s1', record('s1'));
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const fetchImpl = (async (input: RequestInfo | URL) => {
      if (String(input).startsWith(TOKEN)) {
        await gate;
        return new Response(JSON.stringify({ access_token: 'late', expires_in: 3600, scope: GRANTED }));
      }
      return new Response('');
    }) as typeof fetch;
    const g = accounts(fetchImpl);
    const pending = g
      .account('s1')
      .accessToken()
      .catch((e) => e);
    await new Promise((r) => setTimeout(r, 10));
    await g.signOut('s1');
    release();
    expect(await pending).toBeInstanceOf(BlockedError);
    await expect(g.account('s1').accessToken()).rejects.toBeInstanceOf(BlockedError);
  });

  it('an invalid_grant racing a new sign-in does not drop the new token', async () => {
    await store.secrets.set('google:s1', record('s1', 'old'));
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    let n = 0;
    const fetchImpl = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = init?.body as URLSearchParams;
      if (body.get('grant_type') === 'refresh_token') {
        await gate;
        return new Response(JSON.stringify({ error: 'invalid_grant' }), { status: 400 });
      }
      n++;
      return new Response(
        JSON.stringify({
          access_token: 'fresh',
          expires_in: 3600,
          scope: GRANTED,
          refresh_token: 'new',
          id_token: idToken({ sub: 's1' }),
        }),
      );
    }) as typeof fetch;
    const g = accounts(fetchImpl);
    const pending = g
      .account('s1')
      .accessToken()
      .catch((e) => e);
    await new Promise((r) => setTimeout(r, 10));
    await g.completeSignIn('c', 'v', 'https://r/', 's1');
    release();
    expect(await pending).toBeInstanceOf(BlockedError);
    expect(n).toBe(1);
    expect(await store.secrets.get('google:s1')).toMatchObject({ refreshToken: 'new' });
  });

  it('invalid_grant landing after a sign-in stored its token, before adopt, keeps the new token', async () => {
    await store.secrets.set('google:s1', record('s1', 'old'));
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const fetchImpl = (async () => {
      await gate;
      return new Response(JSON.stringify({ error: 'invalid_grant' }), { status: 400 });
    }) as unknown as typeof fetch;
    const lost: string[] = [];
    const g = new GoogleAccounts({
      secrets: store.secrets,
      clientId: async () => 'cid',
      fetch: fetchImpl,
      onLost: (sub) => lost.push(sub),
    });
    const pending = g
      .account('s1')
      .accessToken()
      .catch((e) => e);
    await new Promise((r) => setTimeout(r, 10));
    // The sign-in's own write (completeSignIn) is done; its adopt() has not run yet.
    await store.secrets.update('google:s1', (r: object | undefined) => ({ ...r, refreshToken: 'new' }));
    release();
    expect(await pending).toBeInstanceOf(BlockedError);
    expect(await store.secrets.get('google:s1')).toMatchObject({ refreshToken: 'new' });
    expect(lost).toEqual([]);
  });

  it('a dropped token is reported once through onLost, with the account (FR-AUTH-4)', async () => {
    await store.secrets.set('google:s1', record('s1'));
    const { fetchImpl } = scripted({ [TOKEN]: [{ status: 400, body: { error: 'invalid_grant' } }] });
    const lost: string[] = [];
    const g = new GoogleAccounts({
      secrets: store.secrets,
      clientId: async () => 'cid',
      fetch: fetchImpl,
      onLost: (sub) => lost.push(sub),
    });
    await expect(g.account('s1').accessToken()).rejects.toBeInstanceOf(BlockedError);
    await expect(g.account('s1').accessToken()).rejects.toBeInstanceOf(BlockedError);
    expect(lost).toEqual(['s1']);
  });
});

describe('NFR-SEC-1: a Google error that echoes what was sent as a secret does not carry it on', () => {
  const SECRET = 'own-secret-value';
  const echo = (status: number, ...words: string[]): Reply => ({ status, body: `bad request: ${words.join(' ')}` });

  it('sign-in: the code, the verifier and the client secret are masked in the error', async () => {
    const { fetchImpl } = scripted({ [TOKEN]: [echo(400, 'code-123', 'verifier-456', SECRET)] });
    const g = accounts(fetchImpl);
    await g.setClientSecret(SECRET);
    const err = await g.completeSignIn('code-123', 'verifier-456', 'https://r/').catch((e) => e);
    const text = `${err.message} ${err.body ?? ''}`;
    for (const s of ['code-123', 'verifier-456', SECRET]) expect(text).not.toContain(s);
    expect(text).toContain('[token]');
  });

  it('refresh: a 5xx body with the refresh token and the client secret is masked, still transient', async () => {
    await store.secrets.set('google:s1', record('s1', 'refresh-789'));
    const { fetchImpl } = scripted({ [TOKEN]: [echo(503, 'refresh-789', SECRET)] });
    const g = accounts(fetchImpl);
    await g.setClientSecret(SECRET);
    const err = await g
      .account('s1')
      .accessToken()
      .catch((e) => e);
    expect(err).toBeInstanceOf(TransientError);
    expect(err.message).not.toContain('refresh-789');
    expect(err.message).not.toContain(SECRET);
  });

  it('api(): an error body with the bearer token is masked (4xx, 403 permission, 5xx)', async () => {
    for (const status of [400, 403, 500]) {
      await store.secrets.set('google:s1', record('s1'));
      const { fetchImpl } = scripted({ [TOKEN]: [ok('bearer-abc')], [API]: [echo(status, 'Bearer bearer-abc')] });
      const err = (await accounts(fetchImpl)
        .account('s1')
        .api(API)
        .catch((e) => e)) as { message: string; body?: string; detail?: string };
      const text = `${err.message} ${err.body ?? ''} ${err.detail ?? ''}`;
      expect(text).not.toContain('bearer-abc');
      expect(text).toContain('[token]');
    }
  });
});

describe('NFR-SEC-1: masked before the cut, and in the encoded form', () => {
  it('a 5xx body is masked whole, then cut: no head of a token at the 500-char cut', async () => {
    await store.secrets.set('google:s1', record('s1', 'refresh-token-long-value'));
    const body = `${'x'.repeat(490)}refresh-token-long-value and more`;
    const { fetchImpl } = scripted({ [TOKEN]: [{ status: 503, body }] });
    const err = await accounts(fetchImpl)
      .account('s1')
      .accessToken()
      .catch((e) => e);
    expect(err).toBeInstanceOf(TransientError);
    expect(err.message).not.toContain('refresh-');
  });

  it('an echo of the secret as a form body or a URL encodes it is masked too', async () => {
    const secret = '1//refresh/token~x';
    const asForm = new URLSearchParams({ t: secret }).toString().slice(2);
    const asUrl = encodeURIComponent(secret);
    expect(asForm).not.toBe(asUrl);
    const { fetchImpl } = scripted({ [TOKEN]: [{ status: 400, body: `bad: ${asForm} ${asUrl}` }] });
    const err = (await requestJson(TOKEN, { method: 'POST' }, fetchImpl, [secret]).catch((e) => e)) as HttpError;
    const text = `${err.message} ${err.body}`;
    expect(text).not.toContain(asForm);
    expect(text).not.toContain(asUrl);
    expect(text).toContain('bad: [token] [token]');
  });

  it('getToken answered without a token: the error does not quote the answer', async () => {
    const sv = new SiteVerification({ api: async () => ({ echo: 'bearer-abc' }) as never });
    const err = await sv.getToken('example.com').catch((e) => e);
    expect(err.message).not.toContain('bearer-abc');
  });
});

describe('NFR-SEC-1: JSON escapes and malformed JSON', () => {
  it('an echo of the secret with JSON-escaped slashes is masked', async () => {
    const secret = '1//refresh/token';
    const { fetchImpl } = scripted({ [TOKEN]: [{ status: 400, body: `{"echo":"1\\/\\/refresh\\/token"}` }] });
    const err = (await requestJson(TOKEN, { method: 'POST' }, fetchImpl, [secret]).catch((e) => e)) as HttpError;
    expect(`${err.message} ${err.body}`).not.toContain('refresh\\/token');
    expect(err.body).toBe('{"echo":"[token]"}');
  });

  it('a 200 with malformed JSON: the error quotes nothing of the body', async () => {
    const { fetchImpl } = scripted({ [API]: [{ status: 200, body: `{"bad": secret-body-value` }] });
    const err = (await requestJson(API, {}, fetchImpl).catch((e) => e)) as Error;
    expect(err).toBeInstanceOf(SyntaxError);
    expect(err.message).not.toContain('secret-body');
  });
});
