// @vitest-environment happy-dom
import 'fake-indexeddb/auto';
import { createHash } from 'node:crypto';
import { PUBLISHER_REDIRECTS, SCOPES } from '@shared/oauth';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { type AuthApiDeps, handleAuth } from '@/background/auth-api';
import { type JobStore, openStore } from '@/background/store';
import { signIn } from '@/panel/connections';
import { GoogleAccounts } from '@/providers/google/api/auth';
// @ts-expect-error — the relay is a plain JavaScript Worker
import worker from '../site/auth/worker.mjs';

const origin = 'https://auth.webmaster.software';
const env = {
  PUBLIC_ORIGIN: origin,
  GOOGLE_CLIENT_ID: 'test-client',
  GOOGLE_CLIENT_SECRET: 'test-secret',
  REDIRECT_CHROME: PUBLISHER_REDIRECTS.chrome,
};
const sites = 'https://www.googleapis.com/webmasters/v3/sites';
const idToken = () => `h.${btoa(JSON.stringify({ sub: 'account-1', email: 'test@example.com' }))}.s`;
const json = (value: unknown) =>
  new Response(JSON.stringify(value), { headers: { 'Content-Type': 'application/json' } });

let store: JobStore | undefined;
afterEach(() => {
  store?.close();
  store = undefined;
  vi.unstubAllGlobals();
});

async function setup(redirectScope: string, tokenScope?: string) {
  const factory = new IDBFactory();
  store = await openStore(factory);
  let challenge = '';
  const grants: string[] = [];
  const route = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    // FR-AUTH-1a: the panel's probe of Google's sign-in page before it opens the window.
    if (url === 'https://accounts.google.com/') return new Response(null, { status: 200 });
    if (url.startsWith(origin)) return worker.fetch(new Request(url, init), env) as Promise<Response>;
    if (url === 'https://oauth2.googleapis.com/token') {
      const body = new URLSearchParams(init?.body as URLSearchParams);
      const grant = body.get('grant_type') ?? '';
      grants.push(grant);
      expect(body.get('client_id')).toBe(env.GOOGLE_CLIENT_ID);
      expect(body.get('client_secret')).toBe(env.GOOGLE_CLIENT_SECRET);
      if (grant === 'authorization_code') {
        expect(body.get('redirect_uri')).toBe(`${origin}/cb/chrome`);
        expect(
          createHash('sha256')
            .update(body.get('code_verifier') ?? '')
            .digest('base64url'),
        ).toBe(challenge);
        return json({
          access_token: 'access-1',
          expires_in: 3600,
          refresh_token: 'refresh-1',
          id_token: idToken(),
          scope: tokenScope,
        });
      }
      expect(grant).toBe('refresh_token');
      expect(body.get('refresh_token')).toBe('refresh-1');
      return json({ access_token: 'access-2', expires_in: 3600 });
    }
    if (url === sites) {
      expect(new Headers(init?.headers).get('Authorization')).toMatch(/^Bearer access-[12]$/);
      return json({ siteEntry: [{ siteUrl: 'sc-domain:example.com' }] });
    }
    throw new Error(`Unexpected test endpoint: ${url}`);
  }) as typeof fetch;
  vi.stubGlobal('fetch', route);
  const makeAccounts = (s: JobStore) =>
    new GoogleAccounts({
      secrets: s.secrets,
      clientId: async () => undefined,
      publisher: 'chrome',
      fetch: route,
    });
  const google = makeAccounts(store);
  const deps = { google, store, now: Date.now, changed: vi.fn() } as unknown as AuthApiDeps;
  vi.stubGlobal('browser', {
    i18n: { getMessage: (key: string) => key },
    identity: {
      getRedirectURL: () => PUBLISHER_REDIRECTS.chrome,
      launchWebAuthFlow: async ({ url }: { url: string }) => {
        const start = await worker.fetch(new Request(url), env);
        const auth = new URL(start.headers.get('location') ?? '');
        challenge = auth.searchParams.get('code_challenge') ?? '';
        const query = new URLSearchParams({
          code: 'test-code',
          state: auth.searchParams.get('state') ?? '',
          scope: redirectScope,
        });
        const callback = await worker.fetch(new Request(`${origin}/cb/chrome?${query}`), env);
        return callback.headers.get('location') ?? undefined;
      },
    },
    runtime: {
      sendMessage: async (message: Parameters<typeof handleAuth>[0]) => {
        try {
          return { data: await handleAuth(message, deps) };
        } catch (e) {
          return { error: e instanceof Error ? e.message : String(e) };
        }
      },
    },
  });
  return { google, grants, factory, makeAccounts };
}

describe('Google sign-in through the relay and background', () => {
  const status = { clientId: null, publisher: 'chrome' as const, hasClientSecret: false, accounts: [] };

  it('signs in, reads Search Console and refreshes after reopening the store', async () => {
    const { google, grants, factory, makeAccounts } = await setup(SCOPES.join(' '));
    const signedIn = await signIn(status);
    expect(signedIn.accounts).toMatchObject([{ sub: 'account-1', signedIn: true }]);
    const expected = { siteEntry: [{ siteUrl: 'sc-domain:example.com' }] };
    expect(await google.account('account-1').api(sites)).toEqual(expected);
    store?.close();
    store = await openStore(factory);
    const reopened = makeAccounts(store);
    expect((await reopened.list())[0]).toMatchObject({ sub: 'account-1', signedIn: true });
    expect(await reopened.account('account-1').api(sites)).toEqual(expected);
    expect(grants).toEqual(['authorization_code', 'refresh_token']);
  });

  it('keeps the account signed out when Google grants only basic identity', async () => {
    const { google } = await setup('openid email');
    await expect(signIn(status)).rejects.toThrow('googleSignInDenied');
    expect(await google.list()).toEqual([]);
  });

  it('uses the token scope if Google explicitly returns a partial grant there', async () => {
    const { google } = await setup(SCOPES.join(' '), 'openid email');
    await expect(signIn(status)).rejects.toThrow('googleSignInDenied');
    expect(await google.list()).toEqual([]);
  });
});
