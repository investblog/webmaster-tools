/**
 * Google OAuth pieces shared by the panel (interactive login) and the background (token exchange).
 * docs/spec.md FR-AUTH-1/2; endpoints — docs/research/google-api-facts.md#oauth-в-расширении.
 */

export const AUTH_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth';
export const TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
export const REVOKE_ENDPOINT = 'https://oauth2.googleapis.com/revoke';

/**
 * FR-AUTH-1b, ADR-0014: the publisher's client goes through our code-exchange server. It sets the
 * client ID and its secret itself, so neither is in the build.
 */
export const RELAY_ORIGIN = 'https://auth.webmaster.software';
export const RELAY_TOKEN_ENDPOINT = `${RELAY_ORIGIN}/token`;

/** WXT build targets the relay serves. A Chrome Web Store build installed in Edge is still `chrome`. */
export type Build = 'chrome' | 'edge' | 'firefox';

/** The extension address the relay sends each build back to — `REDIRECT_*` in site/auth/wrangler.toml. */
export const PUBLISHER_REDIRECTS: Record<Build, string> = {
  chrome: 'https://iddcaknmbnpcnjoabjkpfjngfjghhgao.chromiumapp.org/',
  edge: 'https://ohafcgkbcdhohnlaolbahlbbemenhblk.chromiumapp.org/',
  firefox: 'https://feffc3dc47fc1c531728da0cb4ae6337f78af602.extensions.allizom.org/',
};

/** The redirect URI Google knows for the publisher's client: the relay's callback of that build. */
export const relayCallback = (build: Build): string => `${RELAY_ORIGIN}/cb/${build}`;

/**
 * FR-AUTH-1b: the publisher's client works only where the relay sends the user back to this very
 * extension — a build of ours with its store key. An unkeyed dev build or a fork gets null.
 */
export function publisherBuild(target: string | undefined, redirectUrl: string): Build | null {
  const build = target as Build;
  return Object.hasOwn(PUBLISHER_REDIRECTS, build) && PUBLISHER_REDIRECTS[build] === redirectUrl ? build : null;
}

/**
 * FR-AUTH-2. `openid` gives the account id (`sub`, ADR-0004), `email` its display name [U-12].
 * `siteverification.verify_only` is the narrowest scope both called methods (getToken, insert) take.
 */
export const SCOPES = [
  'https://www.googleapis.com/auth/webmasters',
  'https://www.googleapis.com/auth/siteverification.verify_only',
  'openid',
  'email',
] as const;

/**
 * Each feature scope, with the broader one that also covers it: an account signed in before
 * `verify_only` holds `siteverification` and keeps working.
 */
export const REQUIRED_SCOPES: readonly (readonly string[])[] = [
  ['https://www.googleapis.com/auth/webmasters'],
  ['https://www.googleapis.com/auth/siteverification.verify_only', 'https://www.googleapis.com/auth/siteverification'],
];

function base64url(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function randomToken(bytes = 32): string {
  return base64url(crypto.getRandomValues(new Uint8Array(bytes)));
}

/** RFC 7636: verifier of 43 chars from 32 random bytes, S256 challenge. */
export async function createPkce(): Promise<{ verifier: string; challenge: string }> {
  const verifier = randomToken(32);
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return { verifier, challenge: base64url(new Uint8Array(digest)) };
}

/**
 * Own client: Google's address with its client ID and this extension's redirect. Publisher's client
 * (`relay`): the relay's start address of this build; it adds the client ID and its callback
 * (Firefox refuses a start URL whose redirect_uri is not the extension's own).
 */
export function buildAuthUrl(p: {
  client: { clientId: string; redirectUri: string } | { relay: Build };
  challenge: string;
  state: string;
  /**
   * FR-AUTH-1, ADR-0004: signing in again to a known account (its `sub`) hints Google at it; without
   * one the user picks the account. Consent every time, so Google returns a refresh token.
   */
  account?: string;
}): string {
  const q = new URLSearchParams({
    ...('relay' in p.client ? {} : { client_id: p.client.clientId, redirect_uri: p.client.redirectUri }),
    response_type: 'code',
    scope: SCOPES.join(' '),
    code_challenge: p.challenge,
    code_challenge_method: 'S256',
    access_type: 'offline',
    state: p.state,
  });
  if (p.account) {
    q.set('prompt', 'consent');
    q.set('login_hint', p.account);
  } else {
    q.set('prompt', 'select_account consent');
  }
  const base = 'relay' in p.client ? `${RELAY_ORIGIN}/start/${p.client.relay}` : AUTH_ENDPOINT;
  return `${base}?${q}`;
}

/** Reads the redirect URL launchWebAuthFlow returned; throws on a Google error or a state mismatch. */
export function parseRedirect(url: string, expectedState: string): string {
  const q = new URL(url).searchParams;
  if (q.get('state') !== expectedState) throw new Error('OAuth state mismatch');
  const error = q.get('error');
  if (error) throw new Error(`Google: ${error}`);
  const code = q.get('code');
  if (!code) throw new Error('No authorization code in the redirect');
  return code;
}

/**
 * `sub` (the account id, "unique among all Google Accounts and never reused") and `email` of an
 * id_token that came straight from Google's token endpoint over TLS (ADR-0004).
 */
export function idClaims(idToken: string | undefined): { sub?: string; email?: string } {
  const payload = idToken?.split('.')[1];
  if (!payload) return {};
  try {
    const json = atob(payload.replace(/-/g, '+').replace(/_/g, '/'));
    const { sub, email } = JSON.parse(json) as { sub?: unknown; email?: unknown };
    return {
      sub: typeof sub === 'string' && sub ? sub : undefined,
      email: typeof email === 'string' ? email : undefined,
    };
  } catch {
    return {};
  }
}
