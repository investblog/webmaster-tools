/** ADR-0014: the exchange server auth.webmaster.software (site/auth/worker.mjs). */
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
// @ts-expect-error — plain .mjs Worker, no types
import worker from '../site/auth/worker.mjs';

const ORIGIN = 'https://auth.webmaster.software';
const env = {
  PUBLIC_ORIGIN: ORIGIN,
  GOOGLE_CLIENT_ID: 'publisher.apps.googleusercontent.com',
  GOOGLE_CLIENT_SECRET: 'the-secret',
  REDIRECT_CHROME: 'https://iddcaknmbnpcnjoabjkpfjngfjghhgao.chromiumapp.org/',
  REDIRECT_EDGE: 'https://ohafcgkbcdhohnlaolbahlbbemenhblk.chromiumapp.org/',
  REDIRECT_FIREFOX: 'https://0123456789abcdef0123456789abcdef01234567.extensions.allizom.org/',
};
const call = (path: string, init?: RequestInit, e: Record<string, string> = env) =>
  worker.fetch(new Request(`${ORIGIN}${path}`, init), e) as Promise<Response>;
const post = (fields: Record<string, string>) =>
  call('/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(fields),
  });

/** Google's token endpoint, as the Worker sees it. */
function google(status = 200, body = '{"access_token":"at","expires_in":3599}') {
  const sent: { url: string; body: URLSearchParams }[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit) => {
      sent.push({ url, body: new URLSearchParams(String(init.body)) });
      return new Response(body, { status, headers: { 'Content-Type': 'application/json; charset=utf-8' } });
    }),
  );
  return sent;
}

afterEach(() => vi.unstubAllGlobals());

describe('callbacks: a fixed extension address per browser, never one from the request', () => {
  it.each([
    ['chrome', env.REDIRECT_CHROME],
    ['edge', env.REDIRECT_EDGE],
    ['firefox', env.REDIRECT_FIREFOX],
  ])('/cb/%s answers 302 to its own address with the query untouched', async (browser, target) => {
    const res = await call(`/cb/${browser}?code=4%2F0Ab&state=s.1&scope=openid%20email`);
    expect(res.status).toBe(302);
    expect(res.headers.get('Location')).toBe(`${target}?code=4%2F0Ab&state=s.1&scope=openid%20email`);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(res.headers.get('Referrer-Policy')).toBe('no-referrer');
  });

  it('a Google error goes to the extension the same way', async () => {
    const res = await call('/cb/edge?error=access_denied&state=x');
    expect(res.headers.get('Location')).toBe(`${env.REDIRECT_EDGE}?error=access_denied&state=x`);
  });

  it('parameters naming another target change nothing', async () => {
    const res = await call('/cb/chrome?code=c&redirect_uri=https://evil.example/&target=https://evil.example/');
    expect(res.headers.get('Location')?.startsWith(env.REDIRECT_CHROME)).toBe(true);
  });

  it('unknown paths and browsers are 404; a browser without its address is 404', async () => {
    for (const path of ['/', '/cb/safari?code=c', '/cb/chrome/x?code=c', '/cb/?code=c', '/callback?code=c'])
      expect((await call(path)).status, path).toBe(404);
    expect((await call('/cb/firefox?code=c', undefined, { ...env, REDIRECT_FIREFOX: '' })).status).toBe(404);
  });

  it('only GET reaches a callback', async () => {
    expect((await call('/cb/chrome?code=c', { method: 'POST' })).status).toBe(405);
  });
});

describe('/start: the sign-in start for Firefox, whose launchWebAuthFlow refuses a foreign redirect_uri', () => {
  const AUTH = 'https://accounts.google.com/o/oauth2/v2/auth';
  const location = async (path: string, e: Record<string, string> = env) => {
    const res = await call(path, undefined, e);
    return { res, url: new URL(res.headers.get('Location') ?? 'about:blank') };
  };

  it.each(['chrome', 'edge', 'firefox'])('/start/%s answers 302 to Google with our client and callback', async (b) => {
    const { res, url } = await location(
      `/start/${b}?response_type=code&scope=openid%20email&state=s.1&code_challenge=ch&code_challenge_method=S256`,
    );
    expect(res.status).toBe(302);
    expect(`${url.origin}${url.pathname}`).toBe(AUTH);
    expect(url.searchParams.get('redirect_uri')).toBe(`${ORIGIN}/cb/${b}`);
    expect(url.searchParams.get('client_id')).toBe(env.GOOGLE_CLIENT_ID);
    expect(url.searchParams.get('scope')).toBe('openid email');
    expect(url.searchParams.get('state')).toBe('s.1');
    expect(url.searchParams.get('code_challenge')).toBe('ch');
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(res.headers.get('Referrer-Policy')).toBe('no-referrer');
  });

  it('a redirect_uri or client_id in the request is replaced, never passed on', async () => {
    const { url } = await location('/start/firefox?client_id=other&redirect_uri=https://evil.example/&state=s');
    expect(url.searchParams.getAll('redirect_uri')).toEqual([`${ORIGIN}/cb/firefox`]);
    expect(url.searchParams.getAll('client_id')).toEqual([env.GOOGLE_CLIENT_ID]);
  });

  it('a browser without its address, an unknown browser or a non-GET → no redirect', async () => {
    expect((await call('/start/firefox?state=s', undefined, { ...env, REDIRECT_FIREFOX: '' })).status).toBe(404);
    expect((await call('/start/safari?state=s')).status).toBe(404);
    expect((await call('/start/chrome?state=s', { method: 'POST' })).status).toBe(405);
  });
});

describe('/token: a thin proxy that adds the client secret', () => {
  const code = {
    grant_type: 'authorization_code',
    code: '4/0Ab',
    code_verifier: 'v'.repeat(43),
    redirect_uri: `${ORIGIN}/cb/chrome`,
  };

  it('code exchange: the server sets client_id and secret; Google status and body come back as they are', async () => {
    const sent = google(200, '{"access_token":"at","expires_in":3599,"refresh_token":"rt","id_token":"a.b.c"}');
    const res = await post({ ...code, client_id: 'someone-else', client_secret: 'theirs' });
    expect(sent).toHaveLength(1);
    expect(sent[0]?.url).toBe('https://oauth2.googleapis.com/token');
    expect(Object.fromEntries(sent[0]?.body ?? [])).toEqual({
      client_id: env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET,
      grant_type: 'authorization_code',
      code: '4/0Ab',
      code_verifier: code.code_verifier,
      redirect_uri: `${ORIGIN}/cb/chrome`,
    });
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('{"access_token":"at","expires_in":3599,"refresh_token":"rt","id_token":"a.b.c"}');
    expect(res.headers.get('Content-Type')).toBe('application/json; charset=utf-8');
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('*');
  });

  it('refresh: only the refresh token goes along', async () => {
    const sent = google();
    await post({ grant_type: 'refresh_token', refresh_token: 'rt', scope: 'extra' });
    expect(Object.fromEntries(sent[0]?.body ?? [])).toEqual({
      client_id: env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET,
      grant_type: 'refresh_token',
      refresh_token: 'rt',
    });
  });

  it("Google's refusal (invalid_grant) reaches the extension as it is", async () => {
    google(400, '{"error":"invalid_grant","error_description":"Token has been expired or revoked."}');
    const res = await post({ grant_type: 'refresh_token', refresh_token: 'dead' });
    expect(res.status).toBe(400);
    expect(await res.text()).toContain('invalid_grant');
  });

  it('Google unreachable → 502 (the extension retries; nothing is dropped)', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('network');
      }),
    );
    const res = await post({ grant_type: 'refresh_token', refresh_token: 'rt' });
    expect(res.status).toBe(502);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('*');
  });

  it.each([
    ['another grant', { grant_type: 'client_credentials' }],
    ['no grant', {}],
    ['a code without PKCE', { ...code, code_verifier: '' }],
    ['a code without code', { ...code, code: '' }],
    ['a redirect_uri not of this server', { ...code, redirect_uri: 'https://evil.example/cb/chrome' }],
    ['a redirect_uri of an unknown browser', { ...code, redirect_uri: `${ORIGIN}/cb/safari` }],
    ['a refresh without token', { grant_type: 'refresh_token' }],
  ])('%s → 400, Google not called', async (_name, fields) => {
    const sent = google();
    const res = await post(fields as Record<string, string>);
    expect(res.status).toBe(400);
    expect(JSON.parse(await res.text())).toEqual({ error: 'invalid_request' });
    expect(sent).toHaveLength(0);
  });

  it('a body over 8 KB → 413, Google not called', async () => {
    const sent = google();
    expect((await post({ grant_type: 'refresh_token', refresh_token: 'x'.repeat(9000) })).status).toBe(413);
    expect(sent).toHaveLength(0);
  });

  it('preflight: 204 with CORS for POST; other methods → 405', async () => {
    const pre = await call('/token', { method: 'OPTIONS' });
    expect(pre.status).toBe(204);
    expect(pre.headers.get('Access-Control-Allow-Origin')).toBe('*');
    expect(pre.headers.get('Access-Control-Allow-Methods')).toBe('POST');
    expect(pre.headers.get('Access-Control-Allow-Headers')).toBe('Content-Type');
    expect((await call('/token')).status).toBe(405);
  });
});

it('the Worker logs nothing and its config turns observability off (ADR-0014: the code is in the URL)', () => {
  const src = readFileSync(new URL('../site/auth/worker.mjs', import.meta.url), 'utf8');
  expect(src).not.toMatch(/console\./);
  const toml = readFileSync(new URL('../site/auth/wrangler.toml', import.meta.url), 'utf8');
  expect(toml).toMatch(/\[observability\]\s*\n\s*enabled\s*=\s*false/);
  expect(toml).toMatch(/pattern\s*=\s*"auth\.webmaster\.software"[\s\S]*custom_domain\s*=\s*true/);
  expect(toml).not.toMatch(/GOOGLE_CLIENT_SECRET\s*=/); // a secret, never a var
});
