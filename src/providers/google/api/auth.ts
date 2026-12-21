/**
 * Google OAuth in the background — docs/spec.md FR-AUTH-1..7, ADR-0003, ADR-0004.
 * The panel runs the interactive launchWebAuthFlow (so login does not depend on the MV3 worker lifetime)
 * and hands over only the code and PKCE verifier; the token exchange, refresh and revoke happen here.
 *
 * Several accounts, one OAuth client. Each account is one record `google:<sub>` in the extension's
 * IndexedDB (`sub` from the id_token is the account; email is for display): refresh token, email and
 * label together, changed only in one transaction (SecretStore.update). `GoogleAuth` serves one
 * account; `GoogleAccounts` signs accounts in and out and hands out their `GoogleAuth`. The user's own
 * client secret is shared by all accounts; access tokens live only in worker memory.
 */

import type { GoogleAccountInfo, GoogleStatus } from '@shared/messaging';
import { CLIENT_CHANGED, RELAY_DOWN, WRONG_ACCOUNT } from '@shared/messaging';
import {
  type Build,
  idClaims,
  RELAY_TOKEN_ENDPOINT,
  REQUIRED_SCOPES,
  REVOKE_ENDPOINT,
  relayCallback,
  SCOPES,
  TOKEN_ENDPOINT,
} from '@shared/oauth';
import { BlockedError, HttpError, redactSecrets, StepFailed, TransientError } from '@/background/errors';
import { type Fetch, form, requestJson } from '@/background/http';
import type { SecretStore } from '@/background/store';

const PREFIX = 'google:';
/** The single-account record before ADR-0004: it has no `sub`, so it is dropped, not migrated. */
const LEGACY_KEY = 'google';
const CLIENT_SECRET_KEY = 'googleClientSecret';
/** Refresh this long before the access token expires (FR-AUTH-3). */
const EARLY_MS = 60_000;

export interface GoogleAccountRecord {
  sub: string;
  email?: string;
  label: string;
  /** Gone when Google revoked the grant: the account stays listed, to sign in to again. */
  refreshToken?: string;
  addedAt: number;
}

interface TokenResponse {
  access_token: string;
  expires_in: number;
  refresh_token?: string;
  id_token?: string;
  scope?: string;
}

export interface GoogleAuthDeps {
  secrets: SecretStore;
  /** The user's own client ID from settings; none — the publisher's client, if `publisher` (FR-AUTH-6). */
  clientId: () => Promise<string | undefined>;
  /** FR-AUTH-1b: this build's name at the relay, when the relay can send sign-ins back to it. */
  publisher?: Build | null;
  fetch?: Fetch;
  now?: () => number;
  /** FR-AUTH-4: Google declared this account's refresh token dead and it was dropped. */
  onLost?: (sub: string) => void;
}

/** The only origin a Google access token is ever sent to (Search Console v3, Site Verification). */
export const GOOGLE_API_ORIGIN = 'https://www.googleapis.com';

const keyOf = (sub: string) => PREFIX + sub;

/**
 * Where a token request goes (FR-AUTH-6): the user's own client straight to Google with its ID and
 * secret; else the publisher's client through the relay, which adds both (FR-AUTH-1b).
 */
interface TokenClient {
  relay: boolean;
  /** The own client's ID; null for the publisher's (FR-AUTH-6). */
  ownId: string | null;
  endpoint: string;
  fields: Record<string, string | undefined>;
  /** Masked in errors (NFR-SEC-1). */
  secrets: string[];
  /** The redirect URI Google knows for the publisher's client; the own client uses the extension's. */
  callback?: string;
}

async function tokenClient(deps: GoogleAuthDeps): Promise<TokenClient | null> {
  const clientId = await deps.clientId();
  if (clientId) {
    const secret = await deps.secrets.get<string>(CLIENT_SECRET_KEY);
    return {
      relay: false,
      ownId: clientId,
      endpoint: TOKEN_ENDPOINT,
      fields: { client_id: clientId, client_secret: secret },
      secrets: [secret ?? ''],
    };
  }
  if (!deps.publisher) return null;
  return {
    relay: true,
    ownId: null,
    endpoint: RELAY_TOKEN_ENDPOINT,
    fields: {},
    secrets: [],
    callback: relayCallback(deps.publisher),
  };
}

/** A 2xx token response must still carry the documented fields before anything is stored. */
function isTokenResponse(res: unknown): res is TokenResponse {
  const r = res as Partial<TokenResponse> | null;
  return (
    typeof r?.access_token === 'string' &&
    r.access_token.length > 0 &&
    typeof r.expires_in === 'number' &&
    Number.isFinite(r.expires_in) &&
    r.expires_in > 0
  );
}

/** Google answered that the refresh token is no longer valid — the user must sign in again (FR-AUTH-4). */
function isInvalidGrant(e: unknown): boolean {
  if (!(e instanceof HttpError)) return false;
  try {
    return (JSON.parse(e.body) as { error?: unknown } | null)?.error === 'invalid_grant';
  } catch {
    return false; // not Google's OAuth answer (an error page): nothing says the token is dead
  }
}

function info(r: GoogleAccountRecord): GoogleAccountInfo {
  return { sub: r.sub, email: r.email, label: r.label, signedIn: Boolean(r.refreshToken), addedAt: r.addedAt };
}

/** One Google account: access token, refresh, API calls, sign-out. */
/**
 * NFR-SEC-1: every request to Google goes here — an error that echoes what was sent as a secret (the
 * bearer token, the refresh token, the client secret, the code and its verifier) is masked before it
 * reaches a log, a CSV or the panel.
 */
async function googleCall<T>(fetchImpl: Fetch, url: string, init: RequestInit, secrets: string[]): Promise<T> {
  try {
    return await requestJson<T>(url, init, fetchImpl, secrets);
  } catch (e) {
    throw redactSecrets(e, ...secrets);
  }
}

export class GoogleAuth {
  /** `grant`: the refresh token this access token came from — the one to drop if it proves dead. */
  private access: { token: string; expiresAt: number; grant: string } | null = null;
  private refreshing: Promise<string> | null = null;
  /** Bumped on sign-in/sign-out: a refresh started before must not cache its token after. */
  private epoch = 0;
  private readonly fetch: Fetch;
  private readonly now: () => number;
  private readonly key: string;

  constructor(
    private readonly deps: GoogleAuthDeps,
    readonly sub: string,
  ) {
    this.fetch = deps.fetch ?? ((...a) => fetch(...a));
    this.now = deps.now ?? Date.now;
    this.key = keyOf(sub);
  }

  /** Sign-in just stored this account's refresh token: start from the access token it came with. */
  adopt(accessToken: string, expiresIn: number, grant: string): void {
    this.epoch++;
    this.refreshing = null;
    this.access = { token: accessToken, expiresAt: this.now() + expiresIn * 1000, grant };
  }

  /** FR-AUTH-5: revoke at Google (best effort), then forget locally whatever the answer. */
  async signOut(): Promise<{ revoked: boolean }> {
    const stored = await this.deps.secrets.get<GoogleAccountRecord>(this.key);
    this.forget();
    await this.deps.secrets.delete(this.key);
    if (!stored?.refreshToken) return { revoked: true };
    try {
      await googleCall(this.fetch, REVOKE_ENDPOINT, { method: 'POST', body: form({ token: stored.refreshToken }) }, [
        stored.refreshToken,
      ]);
      return { revoked: true };
    } catch {
      return { revoked: false };
    }
  }

  /** A valid access token; refreshes once for all concurrent callers. Throws BlockedError without login. */
  async accessToken(): Promise<string> {
    if (this.access && this.access.expiresAt - EARLY_MS > this.now()) return this.access.token;
    this.refreshing ??= this.refresh().finally(() => {
      this.refreshing = null;
    });
    return this.refreshing;
  }

  /** A Google API call with the bearer token; on 401 refreshes once and retries, then blocks (FR-AUTH-3). */
  async api<T>(url: string, init: RequestInit = {}): Promise<T> {
    // Host permissions also cover Cloudflare: never let a wrong URL carry the Google token elsewhere.
    if (new URL(url).origin !== GOOGLE_API_ORIGIN) throw new Error(`Not a Google API URL: ${new URL(url).origin}`);
    const token = await this.accessToken();
    try {
      return await googleCall<T>(this.fetch, url, this.withAuth(init, token), [token]);
    } catch (e) {
      if (e instanceof HttpError && e.status === 403) throw new StepFailed('google_permission', e.message);
      if (!(e instanceof HttpError && e.status === 401)) throw e;
    }
    if (this.access?.token === token) this.access = null;
    const fresh = await this.accessToken();
    try {
      return await googleCall<T>(this.fetch, url, this.withAuth(init, fresh), [fresh]);
    } catch (e) {
      if (e instanceof HttpError && e.status === 403) throw new StepFailed('google_permission', e.message);
      if (!(e instanceof HttpError && e.status === 401)) throw e;
      // A freshly issued token is rejected too: the grant is dead. Drop it so the panel offers a new
      // sign-in to this account instead of showing it as signed in (FR-AUTH-4).
      if (this.access?.token === fresh) {
        const dead = this.access.grant;
        this.epoch++;
        this.access = null;
        await this.dropRefreshToken(dead);
      }
      throw new BlockedError('blocked_google');
    }
  }

  private async refresh(): Promise<string> {
    const epoch = this.epoch;
    const stored = await this.deps.secrets.get<GoogleAccountRecord>(this.key);
    const client = await tokenClient(this.deps);
    if (!stored?.refreshToken || !client) throw new BlockedError('blocked_google');
    const grant = stored.refreshToken;
    // Every client change signs the accounts out first (FR-AUTH-6): a token read before it must not go
    // out with the client chosen after it.
    if (epoch !== this.epoch) throw new BlockedError('blocked_google');
    let res: TokenResponse;
    try {
      res = await googleCall<TokenResponse>(
        this.fetch,
        client.endpoint,
        { method: 'POST', body: form({ ...client.fields, grant_type: 'refresh_token', refresh_token: grant }) },
        [grant, ...client.secrets],
      );
    } catch (e) {
      // 429/5xx/network stay transient. invalid_grant: the token is dead — drop it. Other 4xx of an own
      // client (wrong ID or secret) need the user, but keep the token in case only settings are wrong.
      // Through the relay anything else (4xx, a malformed answer) is the publisher's trouble, not the
      // user's (FR-AUTH-1b).
      if (isInvalidGrant(e)) await this.dropRefreshToken(grant);
      else if (client.relay && !(e instanceof TransientError)) {
        throw new TransientError(`Sign-in server: ${e instanceof Error ? e.message : String(e)}`);
      }
      if (e instanceof HttpError) throw new BlockedError('blocked_google');
      throw e;
    }
    if (epoch !== this.epoch) throw new BlockedError('blocked_google');
    if (!isTokenResponse(res)) throw new TransientError('Google returned a malformed token response');
    this.access = { token: res.access_token, expiresAt: this.now() + res.expires_in * 1000, grant };
    return res.access_token;
  }

  /**
   * Keeps the account listed (to sign in again), without its token. Only the dead token itself is
   * dropped, checked inside the write: a sign-in that stored a new one meanwhile keeps it.
   */
  private async dropRefreshToken(dead: string): Promise<void> {
    let dropped = false;
    await this.deps.secrets.update<GoogleAccountRecord>(this.key, (r) => {
      if (r?.refreshToken !== dead) return r;
      dropped = true;
      const { refreshToken: _dead, ...rest } = r;
      return rest;
    });
    if (dropped) this.deps.onLost?.(this.sub);
  }

  private forget(): void {
    this.epoch++;
    this.access = null;
    this.refreshing = null;
  }

  private withAuth(init: RequestInit, token: string): RequestInit {
    const headers = new Headers(init.headers);
    headers.set('Authorization', `Bearer ${token}`);
    return { ...init, headers };
  }
}

/** The list of Google accounts and the shared OAuth client (ADR-0004). */
export class GoogleAccounts {
  /** One instance per account for the worker's life: its epoch guards refreshes across sign-ins. */
  private readonly auths = new Map<string, GoogleAuth>();
  private readonly fetch: Fetch;
  private readonly now: () => number;

  constructor(private readonly deps: GoogleAuthDeps) {
    this.fetch = deps.fetch ?? ((...a) => fetch(...a));
    this.now = deps.now ?? Date.now;
  }

  account(sub: string): GoogleAuth {
    let auth = this.auths.get(sub);
    if (!auth) {
      auth = new GoogleAuth(this.deps, sub);
      this.auths.set(sub, auth);
    }
    return auth;
  }

  /** Oldest first. */
  async list(): Promise<GoogleAccountInfo[]> {
    const all = await this.deps.secrets.values<GoogleAccountRecord>(PREFIX);
    return all.sort((a, b) => a.addedAt - b.addedAt || a.sub.localeCompare(b.sub)).map(info);
  }

  async get(sub: string): Promise<GoogleAccountInfo | undefined> {
    const r = await this.deps.secrets.get<GoogleAccountRecord>(keyOf(sub));
    return r && info(r);
  }

  async status(): Promise<GoogleStatus> {
    return {
      clientId: (await this.deps.clientId()) ?? null,
      hasClientSecret: Boolean(await this.deps.secrets.get<string>(CLIENT_SECRET_KEY)),
      ...(this.deps.publisher ? { publisher: this.deps.publisher } : {}),
      accounts: await this.list(),
    };
  }

  /** FR-SET-6: the stored client secret, for the backup file only — never to the panel. */
  async clientSecret(): Promise<string | undefined> {
    return (await this.deps.secrets.get<string>(CLIENT_SECRET_KEY)) || undefined;
  }

  /** The user's own client secret, only if their client type needs it (NFR-SEC-4); empty clears it. */
  async setClientSecret(secret: string): Promise<void> {
    if (secret) await this.deps.secrets.set(CLIENT_SECRET_KEY, secret);
    else await this.deps.secrets.delete(CLIENT_SECRET_KEY);
  }

  /** ADR-0004: the record from before several accounts has no `sub` — the user signs in again. */
  dropLegacy(): Promise<void> {
    return this.deps.secrets.delete(LEGACY_KEY);
  }

  /**
   * Exchanges the code from the panel's launchWebAuthFlow. `expected`: the account the user meant to
   * sign in to again; Google signing in another one is refused (WRONG_ACCOUNT) and nothing is stored.
   */
  async completeSignIn(
    code: string,
    verifier: string,
    redirectUri: string,
    expected?: string,
    /** The own client ID the sign-in started with, null — the publisher's; undefined — not checked. */
    startedWith?: string | null,
    /** Scopes reported by the authorization redirect, if Google supplied them. */
    authorizedScope?: string,
  ): Promise<GoogleAccountInfo> {
    const client = await tokenClient(this.deps);
    if (!client) throw new Error('Google OAuth client ID is not set');
    // The code belongs to the client its sign-in started with: a source switched meanwhile (another
    // panel) would send it to the wrong client (FR-AUTH-6).
    if (startedWith !== undefined && startedWith !== client.ownId) throw new Error(CLIENT_CHANGED);
    let res: TokenResponse;
    try {
      res = await googleCall<TokenResponse>(
        this.fetch,
        client.endpoint,
        {
          method: 'POST',
          body: form({
            ...client.fields,
            code,
            code_verifier: verifier,
            grant_type: 'authorization_code',
            redirect_uri: client.callback ?? redirectUri,
          }),
        },
        [code, verifier, ...client.secrets],
      );
    } catch (e) {
      // FR-AUTH-1b: Google refusing the code is said as is; anything else of the relay is its outage.
      if (client.relay && !isInvalidGrant(e)) throw new Error(RELAY_DOWN);
      throw e;
    }
    if (!isTokenResponse(res))
      throw new Error(client.relay ? RELAY_DOWN : 'Google returned a malformed token response');
    // The token response is authoritative. If it omits scope, use the authorization
    // response when available. RFC 6749 §5.1 permits omission for an unchanged scope.
    const scope = res.scope === undefined ? authorizedScope : res.scope;
    const granted = new Set<string>(scope === undefined ? SCOPES : typeof scope === 'string' ? scope.split(/\s+/) : []);
    const missing = REQUIRED_SCOPES.filter((any) => !any.some((s) => granted.has(s))).map((any) => any[0]);
    if (missing.length) throw new Error(`Access not granted: ${missing.join(', ')}`);
    const { sub, email } = idClaims(res.id_token);
    if (!sub) throw new Error('Google did not say which account signed in: allow "openid" access');
    if (expected && sub !== expected) throw new Error(WRONG_ACCOUNT);
    const now = this.now();
    let missingToken = false;
    const record = await this.deps.secrets.update<GoogleAccountRecord>(keyOf(sub), (old) => {
      const refreshToken = res.refresh_token ?? old?.refreshToken;
      if (!refreshToken) {
        missingToken = true;
        return old;
      }
      const shown = email ?? old?.email;
      return { sub, email: shown, label: old?.label ?? shown ?? sub, refreshToken, addedAt: old?.addedAt ?? now };
    });
    if (missingToken || !record) throw new Error('Google returned no refresh token; sign in again');
    this.account(sub).adopt(res.access_token, res.expires_in, record.refreshToken as string);
    return info(record);
  }

  /** FR-AUTH-5: this account leaves the list; its token is revoked at Google (best effort). */
  signOut(sub: string): Promise<{ revoked: boolean }> {
    return this.account(sub).signOut();
  }

  async setLabel(sub: string, label: string): Promise<void> {
    let found = false;
    await this.deps.secrets.update<GoogleAccountRecord>(keyOf(sub), (r) => {
      found = Boolean(r);
      return r && { ...r, label };
    });
    if (!found) throw new Error('No such Google account');
  }
}
