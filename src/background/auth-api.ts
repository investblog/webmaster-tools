/** Panel requests about connections — docs/spec.md FR-SET-1/3/3a/5, FR-AUTH-1..7, ADR-0004/0005. */

import { type BackupData, decryptBackup, encryptBackup } from '@shared/backup';
import { looksLikeGlobalKey } from '@shared/cf-key';
import {
  type AuthRequest,
  type BackupImport,
  CF_ACCOUNT_CONNECTED,
  CF_KEY_NEEDS_EMAIL,
  CF_KEY_REJECTED,
  CF_TOKEN_LEFT,
  type CloudflareList,
  GOOGLE_SIGNED_IN,
  type NamecheapList,
  NC_NEEDS_IP,
  NC_REFUSED,
  type Responses,
  type ZoneTarget,
} from '@shared/messaging';
import { RateLimitedError } from '@shared/rate';
import { type Area, type JobSettings, loadSettings, saveSettings, validateSettings } from '@shared/settings';
import type { CfAccount, CfCredential, CloudflareClient } from '@/providers/cloudflare/client';
import { type CfConnection, type CloudflareConnections, credential } from '@/providers/cloudflare/connections';
import type { GoogleAccounts } from '@/providers/google/api/auth';
import { isIpv4, type NamecheapClient, NamecheapError, refusal } from '@/providers/namecheap/client';
import { connectionId, type NamecheapConnections, ncCredential } from '@/providers/namecheap/connections';
import { HttpError, TransientError } from './errors';
import type { JobStore } from './store';
import type { Vault } from './vault';

export interface AuthApiDeps {
  /** FR-VAULT-8: the backup file carries the vault container as stored. */
  vault?: Pick<Vault, 'exportContainer' | 'importContainer'>;
  google: GoogleAccounts;
  cf: CloudflareClient;
  cfConnections: CloudflareConnections;
  /** A connection changed: zone lists must be read again (ZoneResolver.forget). */
  cfChanged?: () => void;
  store: JobStore;
  now: () => number;
  /** Stores the user's (non-secret) client ID in settings; null removes it — the publisher's client then (FR-AUTH-6). */
  setClientId: (clientId: string | null) => Promise<void>;
  /** Jobs changed: wake the engine, notify panels. */
  changed: () => void;
  /** Where the job settings live (storage.local): the backup file carries them (FR-SET-6). */
  settings: Area;
  /** FR-SET-3c, ADR-0016: Namecheap keys. */
  nc: Pick<NamecheapClient, 'domainsPage' | 'myIp'>;
  ncConnections: NamecheapConnections;
  /** A Namecheap connection changed: its domain lists must be read again (NamecheapDomains.forget). */
  ncChanged?: () => void;
}

async function ncList(deps: AuthApiDeps, domains?: number): Promise<NamecheapList> {
  return { connections: await deps.ncConnections.info(), ...(domains === undefined ? {} : { domains }) };
}

/** FR-SET-3c: a refusal in the panel's terms (NC_REFUSED); `ip` names the IPv4 to whitelist. */
async function ncRefused(deps: AuthApiDeps, e: NamecheapError): Promise<Error> {
  const kind = refusal(e);
  const detail = kind === 'ip' ? ((await deps.nc.myIp().catch(() => null)) ?? '') : `${e.code} ${e.text}`;
  return new Error(`${NC_REFUSED}:${kind}:${detail}`);
}

/**
 * FR-SET-3c: a key is kept only once Namecheap listed the account's domains with it. The IPv4 sent as
 * `ClientIp` is the one typed, else the trace's; none → NC_NEEDS_IP, and the panel asks for it.
 */
async function saveNamecheap(
  deps: AuthApiDeps,
  msg: Extract<AuthRequest, { type: 'AUTH_NC_SAVE' }>,
): Promise<NamecheapList> {
  const user = msg.user.trim();
  const key = msg.key.trim();
  if (!user || !key) throw new Error('Namecheap user or key is empty');
  const typed = msg.clientIp?.trim();
  if (typed && !isIpv4(typed)) throw new Error(NC_NEEDS_IP);
  let clientIp = typed;
  try {
    clientIp ||= (await deps.nc.myIp()) ?? undefined;
    if (!clientIp) throw new Error(NC_NEEDS_IP);
    const { total } = await deps.nc.domainsPage({ user, key, clientIp }, 1);
    const id = connectionId(user);
    const existing = await deps.ncConnections.get(id);
    await deps.ncConnections.save({
      id,
      user,
      key,
      clientIp,
      label: msg.label?.trim() || existing?.label || user,
      addedAt: existing?.addedAt ?? deps.now(),
    });
    deps.ncChanged?.();
    return ncList(deps, total);
  } catch (e) {
    if (e instanceof NamecheapError) throw await ncRefused(deps, e);
    throw e;
  }
}

/** A new or updated Cloudflare connection releases every `blocked_cf` item. */
/** What the Cloudflare account helpers use. */
type CfDeps = Pick<AuthApiDeps, 'cf' | 'cfConnections'>;

async function releaseCf(deps: AuthApiDeps): Promise<void> {
  if ((await deps.store.unblock('blocked_cf', deps.now())) > 0) deps.changed();
}

async function cfList(deps: AuthApiDeps): Promise<CloudflareList> {
  return { connections: await deps.cfConnections.info() };
}

/** FR-SET-5: the account name of the token's first zone, else "Cloudflare N". */
async function defaultCfLabel(deps: AuthApiDeps, cred: CfCredential): Promise<string> {
  const zones = await deps.cf.listZones(cred, 1).catch(() => []);
  const name = zones[0]?.account?.name?.trim();
  return name || `Cloudflare ${(await deps.cfConnections.list()).length + 1}`;
}

/** A refusal gives `fallback`; with `strict`, Cloudflare not reached (or our own limiter) is thrown on. */
const soft =
  <T>(strict: boolean, fallback: T) =>
  (e: unknown): T => {
    if (strict && (e instanceof TransientError || e instanceof RateLimitedError)) throw e;
    return fallback;
  };

/**
 * ADR-0005 p. 8: the one account the token's zones are in (first page); `""` when several; undefined
 * when it cannot tell now (no zones, or Cloudflare not reached) — asked again next time.
 */
async function zonesAccount(deps: CfDeps, cred: CfCredential, strict = false): Promise<string | undefined> {
  const zones = await deps.cf.listZones(cred, 1).catch(soft(strict, null));
  const ids = new Set((zones ?? []).map((z) => z.account?.id).filter(Boolean));
  if (!ids.size) return undefined;
  return ids.size === 1 ? [...ids][0] : '';
}

/** The account a connection holds: its own, else the one all its zones are in (found once, then kept). */
async function accountOf(deps: CfDeps, conn: CfConnection, strict = false): Promise<string | undefined> {
  if (conn.accountId) return conn.accountId;
  if (conn.zonesAccount !== undefined) return conn.zonesAccount || undefined;
  const found = await zonesAccount(deps, credential(conn), strict);
  if (found !== undefined) await deps.cfConnections.setZonesAccount(conn.id, found);
  return found || undefined;
}

/**
 * ADR-0007 p. 1: where one connection may add domains. An account token — its own account; a user
 * token — every account it lists (labelled by the account when several), else the one all its zones
 * are in. `strict`: Cloudflare not reached throws instead of the connection offering nothing.
 */
async function targetsOf(deps: CfDeps, conn: CfConnection, strict: boolean): Promise<ZoneTarget[]> {
  const target = (accountId: string, account?: string) => ({
    connectionId: conn.id,
    label: account ? `${conn.label} · ${account}` : conn.label,
    accountId,
  });
  if (conn.accountId) return [target(conn.accountId)];
  let refused = false;
  const accounts = await deps.cf.listAccounts(credential(conn)).catch((e: unknown) => {
    refused = e instanceof HttpError && e.status === 401;
    return soft(strict, [])(e);
  });
  if (accounts.length) return accounts.map((a) => target(a.id, accounts.length > 1 ? a.name : undefined));
  // A job's step never takes a token Cloudflare refuses now, even with its zones' account remembered.
  if (strict && refused) return [];
  const accountId = await accountOf(deps, conn, strict);
  return accountId ? [target(accountId)] : [];
}

/** ADR-0007 p. 1: where a domain job may add domains — what the panel offers. */
export async function zoneTargets(deps: CfDeps): Promise<ZoneTarget[]> {
  const out: ZoneTarget[] = [];
  for (const conn of await deps.cfConnections.list()) out.push(...(await targetsOf(deps, conn, false)));
  return out;
}

/**
 * ADR-0007 p. 5: the connection that holds `accountId` now, by the same rule (a job's connection was
 * replaced). One connection that Cloudflare does not answer for does not hide another that matches; it
 * is thrown, for the engine to retry, only when none matched. Any other error (a full disk) at once.
 */
export async function connectionFor(deps: CfDeps, accountId: string): Promise<string | undefined> {
  let failure: unknown;
  for (const conn of await deps.cfConnections.list()) {
    try {
      if ((await targetsOf(deps, conn, true)).some((x) => x.accountId === accountId)) return conn.id;
    } catch (e) {
      if (!(e instanceof TransientError || e instanceof RateLimitedError)) throw e;
      failure ??= e;
    }
  }
  if (failure) throw failure;
  return undefined;
}

/** Cloudflare refused the key and e-mail (codes from a working integration, research U-20). */
function keyRefused(e: unknown): boolean {
  return (
    e instanceof HttpError &&
    (e.status === 401 || e.status === 403 || /"code":\s*(9103|9106|9107|10000)\b/.test(e.body))
  );
}

type CfSave = Extract<AuthRequest, { type: 'AUTH_CF_SAVE' }>;

/**
 * FR-SET-3a, ADR-0005: a Global API Key makes, on each chosen account, the token the setup hint asks
 * for, and that token is kept as a connection. The key and its e-mail live only in this call.
 */
async function saveWithKey(deps: AuthApiDeps, msg: CfSave, key: string): Promise<CloudflareList> {
  const email = msg.email?.trim() ?? '';
  if (!email) throw new Error(CF_KEY_NEEDS_EMAIL);
  const auth = { email, key };
  let all: CfAccount[];
  try {
    all = await deps.cf.listAccounts(auth);
  } catch (e) {
    throw keyRefused(e) ? new Error(CF_KEY_REJECTED) : e;
  }
  const named = msg.accountId?.trim();
  const picked = named ? [named] : (msg.accounts ?? (all.length === 1 ? all.map((a) => a.id) : undefined));
  // An account named twice is asked once: a second turn would make a second token if the first was not kept.
  const wanted = picked && [...new Set(picked)];
  // One lookup per connection in this request: an account not found now is asked again next time,
  // not once per selected account.
  const lookups = new Map<string, Promise<string | undefined>>();
  const lookup = (c: CfConnection) => {
    let found = lookups.get(c.id);
    if (!found) {
      found = accountOf(deps, c);
      lookups.set(c.id, found);
    }
    return found;
  };
  /** Accounts that already have a connection: a key does not make them a second token. */
  const connected = async () => new Set(await Promise.all((await deps.cfConnections.list()).map(lookup)));
  // Several accounts and none chosen yet: the panel asks which, the connected ones marked.
  if (!wanted) {
    const have = await connected();
    return { ...(await cfList(deps)), choose: all.map((a) => (have.has(a.id) ? { ...a, connected: true } : a)) };
  }
  if (!wanted.length) throw new Error('Choose at least one Cloudflare account');
  if (!named && wanted.some((id) => !all.some((a) => a.id === id))) throw new Error('Unknown Cloudflare account');
  const name = `Webmaster Tools ${new Date(deps.now()).toISOString().slice(0, 10)}`;
  const label = (accountId: string) =>
    (wanted.length === 1 && msg.label?.trim()) || all.find((a) => a.id === accountId)?.name || '';

  /** One account: make its token and keep it; a token made but not kept is taken back or named. */
  const makeOne = async (accountId: string): Promise<void> => {
    // Read afresh: an account listed twice is connected by its first turn.
    if ((await connected()).has(accountId))
      throw new Error(`${CF_ACCOUNT_CONNECTED}:${all.find((a) => a.id === accountId)?.name || accountId}`);
    const made = await deps.cf.createZoneToken(auth, accountId, name);
    try {
      if (!made.id || !made.value) throw new Error('Cloudflare did not return the new token');
      const cred = { token: made.value, accountId };
      const shown = label(accountId) || (await defaultCfLabel(deps, cred));
      await deps.cfConnections.save({ id: made.id, ...cred, label: shown, addedAt: deps.now() });
      if (!made.zoneEdit) noZoneEdit.push(shown);
    } catch (e) {
      // Take it back while the key is at hand; without its id it cannot be — name it for the dashboard.
      const gone = made.id
        ? await deps.cf.deleteToken(auth, accountId, made.id).then(
            () => true,
            () => false,
          )
        : false;
      throw gone ? e : new Error(`${CF_TOKEN_LEFT}:${name}`);
    }
  };

  // Each account on its own: one failing does not hide the ones already kept (the panel shows both).
  const failed: NonNullable<CloudflareList['failed']> = [];
  // ADR-0007: kept tokens made without Zone Edit (its group not found) — they cannot add domains.
  const noZoneEdit: string[] = [];
  for (const accountId of wanted) {
    await makeOne(accountId).catch((e) => {
      failed.push({
        id: accountId,
        name: label(accountId) || accountId,
        error: e instanceof Error ? e.message : String(e),
      });
    });
  }
  if (failed.length < wanted.length) {
    deps.cfChanged?.();
    // With failures to report (maybe a token left at Cloudflare), a failed release must not hide them:
    // the jobs are released by the next save.
    await releaseCf(deps).catch((e) => {
      if (!failed.length) throw e;
      console.error('[webmaster-tools] release blocked_cf', e);
    });
  } else if (wanted.length === 1) {
    throw new Error(failed[0]?.error);
  }
  return {
    ...(await cfList(deps)),
    ...(failed.length ? { failed } : {}),
    ...(noZoneEdit.length ? { noZoneEdit } : {}),
  };
}

/** FR-SET-3a: 40 lowercase hex is both a legacy key's and a legacy token's shape — a token if it verifies. */
async function legacyTokenId(deps: AuthApiDeps, cred: CfCredential, email: string | undefined): Promise<string | null> {
  if (email?.trim() || !/^[a-f0-9]{40}$/.test(cred.token)) return null;
  try {
    return await deps.cf.verify(cred);
  } catch (e) {
    // Cloudflare said no: not a token. A network error or 429 says nothing — the user tries again.
    if (e instanceof HttpError || (e instanceof Error && e.message.startsWith('Cloudflare token is'))) return null;
    throw e;
  }
}

/** FR-SET-6, ADR-0011: the client, the Cloudflare connections and the settings — no Google accounts. */
async function exportBackup(deps: AuthApiDeps, password: string): Promise<string> {
  const clientId = (await deps.google.status()).clientId;
  const clientSecret = clientId ? await deps.google.clientSecret() : undefined;
  const data: BackupData = {
    version: 1,
    exportedAt: deps.now(),
    ...(clientId ? { google: { clientId, ...(clientSecret ? { clientSecret } : {}) } } : {}),
    // Without the background's `zonesAccount` cache: it is found again.
    cloudflare: (await deps.cfConnections.list()).map(({ id, label, accountId, token, addedAt }) => ({
      id,
      label,
      token,
      addedAt,
      ...(accountId ? { accountId } : {}),
    })),
    namecheap: (await deps.ncConnections.list()).map(({ id, user, key, label, clientIp, addedAt }) => ({
      id,
      user,
      key,
      label,
      clientIp,
      addedAt,
    })),
    settings: await loadSettings(deps.settings),
  };
  const vault = await deps.vault?.exportContainer();
  if (vault) data.vault = { ...vault };
  return encryptBackup(data, password);
}

/** The file's settings, if they have the shape and pass the check (FR-SET-4). */
function fileSettings(s: Record<string, unknown>): JobSettings | null {
  const { sitemapTemplate, indexPauseMinSec, indexPauseMaxSec, dnsWaitHours } = s;
  if (typeof sitemapTemplate !== 'string') return null;
  if ([indexPauseMinSec, indexPauseMaxSec, dnsWaitHours].some((n) => typeof n !== 'number')) return null;
  const out = { sitemapTemplate, indexPauseMinSec, indexPauseMaxSec, dnsWaitHours } as JobSettings;
  return validateSettings(out) ? null : out;
}

/**
 * FR-SET-6, ADR-0011 p. 6: merged, nothing removed. Another client is never replaced here: a new
 * client signs every account out (AUTH_SET_CLIENT). A connection id already here is the same token.
 * Cloudflare is not asked: the token was checked when it was first saved.
 */
async function importBackup(deps: AuthApiDeps, file: string, password: string): Promise<BackupImport> {
  const data = await decryptBackup(file, password);
  // The connections in one transaction, and their jobs released at once (ADR-0011 p. 6). A write that
  // fails later (client, settings) stops the import; importing the file again finishes it.
  const ids = new Set(data.cloudflare.map((c) => c.id));
  const cfAdded = await deps.cfConnections.addMissing(data.cloudflare);
  const cfSkipped = ids.size - cfAdded;
  if (cfAdded) deps.cfChanged?.();
  // Also with none added: a release that failed after the write is done by importing the file again.
  if (ids.size) await releaseCf(deps);
  // FR-SET-3c: Namecheap is not asked either; the host may still need the user's grant (ADR-0016 p. 2).
  const nc = data.namecheap ?? [];
  const ncIds = new Set(nc.map((c) => c.id));
  const ncAdded = await deps.ncConnections.addMissing(nc);
  if (ncAdded) deps.ncChanged?.();
  let client: BackupImport['client'] = 'none';
  if (data.google) {
    const { clientId, clientSecret } = data.google;
    const { clientId: saved, accounts } = await deps.google.status();
    if (!saved && accounts.length) {
      // On the publisher's client with accounts: taking the file's client would sign them all out
      // (FR-AUTH-6) — that is the Google wizard's call, with its warning.
      client = 'other_kept';
    } else if (!saved) {
      // The secret first, the client ID last: an import cut between them finds no client next time.
      // A secret left without its client (none saved) is not this client's.
      await deps.google.setClientSecret(clientSecret ?? '');
      await deps.setClientId(clientId);
      client = 'imported';
    } else if (saved !== clientId) {
      client = 'other_kept';
    } else if (clientSecret && !(await deps.google.clientSecret())) {
      await deps.google.setClientSecret(clientSecret);
      client = 'secret_added';
    } else {
      client = 'same';
    }
  }
  const settings = fileSettings(data.settings as unknown as Record<string, unknown>);
  if (settings) await saveSettings(deps.settings, settings);
  // FR-VAULT-8: added only where there is none; the vault here is never replaced.
  const vault = data.vault && deps.vault ? await deps.vault.importContainer(data.vault) : undefined;
  return {
    ...(vault ? { vault } : {}),
    client,
    cfAdded,
    cfSkipped,
    ncAdded,
    ncSkipped: ncIds.size - ncAdded,
    settings: settings ? 'imported' : 'invalid',
  };
}

/** FR-AUTH-5: signing out of an account parks its jobs' items; other accounts' jobs run on. */
async function signOut(deps: AuthApiDeps, account: string): Promise<boolean> {
  const { revoked } = await deps.google.signOut(account);
  if ((await deps.store.blockGoogle(account, deps.now())) > 0) deps.changed();
  return revoked;
}

/** FR-AUTH-4: Google declared an account's token dead — park its jobs, unless it signed in again since. */
async function googleLost(deps: AuthApiDeps, account: string): Promise<void> {
  if ((await deps.google.get(account))?.signedIn) return;
  if ((await deps.store.blockGoogle(account, deps.now())) > 0) deps.changed();
}

/**
 * Connection requests run one at a time, across all open panels: a sign-out waiting on the revoke must
 * not park jobs after a sign-in from another window, nor a slow token save outlive a clear. `lost`
 * (a dead token found by the background) takes its turn in the same queue.
 */
export function serialAuth(deps: AuthApiDeps) {
  let queue: Promise<unknown> = Promise.resolve();
  const serial = <T>(fn: () => Promise<T>): Promise<T> => {
    const run = queue.then(fn);
    queue = run.catch(() => {});
    return run;
  };
  const request = (msg: AuthRequest): Promise<Responses[AuthRequest['type']]> => serial(() => handleAuth(msg, deps));
  return Object.assign(request, { lost: (account: string) => serial(() => googleLost(deps, account)) });
}

export async function handleAuth(msg: AuthRequest, deps: AuthApiDeps): Promise<Responses[AuthRequest['type']]> {
  const { google } = deps;
  switch (msg.type) {
    case 'AUTH_STATUS':
      return google.status();
    case 'AUTH_SET_CLIENT': {
      const clientId = msg.clientId.trim();
      if (!clientId) throw new Error('Client ID is empty');
      const before = await google.status();
      // A refresh token belongs to the client that issued it: a new client signs every account out.
      const changedClient = before.clientId !== clientId;
      if (changedClient) for (const a of before.accounts) await signOut(deps, a.sub);
      await deps.setClientId(clientId);
      // A secret belongs to its client too: a new client without a new secret drops the old one.
      const secret = msg.clientSecret ?? (changedClient ? '' : undefined);
      if (secret !== undefined) await google.setClientSecret(secret.trim());
      return google.status();
    }
    case 'AUTH_RESET_CLIENT': {
      // FR-AUTH-6: the accounts' tokens belong to the own client — signed out (revoked) first.
      for (const a of (await google.status()).accounts) await signOut(deps, a.sub);
      await google.setClientSecret('');
      await deps.setClientId(null);
      return google.status();
    }
    case 'AUTH_COMPLETE': {
      const account = await google.completeSignIn(
        msg.code,
        msg.verifier,
        msg.redirectUri,
        msg.account,
        msg.client,
        msg.grantedScope,
      );
      // Only this account's jobs: another account's sign-in must not release them (ADR-0004).
      if ((await deps.store.unblock('blocked_google', deps.now(), account.sub)) > 0) deps.changed();
      return google.status();
    }
    case 'AUTH_SIGN_OUT': {
      // Checked in the auth queue (serialAuth): no sign-in can land between this check and the delete.
      if (msg.signedOutOnly && (await google.get(msg.account))?.signedIn) throw new Error(GOOGLE_SIGNED_IN);
      const revoked = await signOut(deps, msg.account);
      return { ...(await google.status()), revoked };
    }
    case 'AUTH_GOOGLE_LABEL': {
      const label = msg.label.trim();
      if (!label) throw new Error('Label is empty');
      await google.setLabel(msg.account, label);
      return google.status();
    }
    case 'AUTH_CF_LIST':
      return cfList(deps);
    case 'AUTH_CF_SAVE': {
      const cred = { token: msg.token.trim(), accountId: msg.accountId?.trim() || undefined };
      if (!cred.token) throw new Error('Cloudflare token is empty');
      let verified: string | null = null;
      if (looksLikeGlobalKey(cred.token)) {
        verified = await legacyTokenId(deps, cred, msg.email);
        if (!verified) return saveWithKey(deps, msg, cred.token);
      }
      const id = verified ?? (await deps.cf.verify(cred)); // FR-SET-3: a bad token is never kept
      // The same token saved again updates its connection (ADR-0004).
      const existing = await deps.cfConnections.get(id);
      const label = msg.label?.trim() || existing?.label || (await defaultCfLabel(deps, cred));
      const zones = cred.accountId ? undefined : await zonesAccount(deps, cred);
      await deps.cfConnections.save({
        id,
        ...cred,
        label,
        addedAt: existing?.addedAt ?? deps.now(),
        ...(zones === undefined ? {} : { zonesAccount: zones }),
      });
      deps.cfChanged?.();
      await releaseCf(deps);
      // ADR-0005 p. 9: kept, but the panel says which connections already hold this account.
      const account = cred.accountId || zones;
      const others = (await deps.cfConnections.list()).filter((c) => c.id !== id);
      const same: string[] = [];
      if (account) for (const c of others) if ((await accountOf(deps, c)) === account) same.push(c.label);
      return same.length ? { ...(await cfList(deps)), sameAccount: same } : cfList(deps);
    }
    case 'AUTH_CF_LABEL': {
      const label = msg.label.trim();
      if (!label) throw new Error('Label is empty');
      await deps.cfConnections.setLabel(msg.id, label);
      return cfList(deps);
    }
    case 'AUTH_CF_REMOVE':
      // Local only: the token stays valid at Cloudflare until revoked in its dashboard (FR-SET-3).
      await deps.cfConnections.remove(msg.id);
      deps.cfChanged?.();
      return cfList(deps);
    case 'AUTH_NC_LIST':
      return ncList(deps);
    case 'AUTH_NC_IP':
      try {
        // Asked right after the panel got the host granted: lists refused for "no access" are read again.
        deps.ncChanged?.();
        return { ip: await deps.nc.myIp() };
      } catch (e) {
        if (e instanceof NamecheapError) throw await ncRefused(deps, e);
        throw e;
      }
    case 'AUTH_NC_SAVE':
      return saveNamecheap(deps, msg);
    case 'AUTH_NC_LABEL': {
      const label = msg.label.trim();
      if (!label) throw new Error('Label is empty');
      await deps.ncConnections.setLabel(msg.id, label);
      return ncList(deps);
    }
    case 'AUTH_NC_REMOVE':
      // Local only: the key works at Namecheap until it is reset there (FR-SET-3c).
      await deps.ncConnections.remove(msg.id);
      deps.ncChanged?.();
      return ncList(deps);
    case 'AUTH_NC_CHECK': {
      const conn = await deps.ncConnections.get(msg.id);
      if (!conn) throw new Error('No such Namecheap connection');
      // The panel may have just got the host granted: lists refused for "no access" are read again.
      deps.ncChanged?.();
      try {
        return { domains: (await deps.nc.domainsPage(ncCredential(conn), 1)).total };
      } catch (e) {
        if (e instanceof NamecheapError) throw await ncRefused(deps, e);
        throw e;
      }
    }
    case 'AUTH_EXPORT':
      return { file: await exportBackup(deps, msg.password) };
    case 'AUTH_IMPORT':
      return importBackup(deps, msg.file, msg.password);
    default:
      throw new Error(`Unknown message type: ${(msg as { type?: unknown }).type}`);
  }
}
