/** Messages between the panel, the background and the GSC content script — docs/spec.md §5, NFR-SEC-3. */

import type { ReasonKey } from './indexing';
import type { Needs } from './jobs/attention';
import type {
  IndexingOutcome,
  Item,
  Job,
  JobKind,
  JobState,
  PageCause,
  UnknownAction,
  ValidationOutcome,
} from './jobs/types';
import type { Build } from './oauth';
import type { Site } from './sitemaps';
import type { Wrapper } from './vault/crypto';
import type { EntryInput, EntryView } from './vault/entries';

export type PanelRequest =
  | { type: 'JOBS_LIST' }
  | { type: 'JOB_ITEMS'; jobId: string }
  /** `seenAt`: the job's `updatedAt` the panel decided on — a job changed since is refused (`job_changed`). */
  | { type: 'JOB_CONTROL'; jobId: string; control: 'active' | 'paused'; seenAt?: number }
  | { type: 'JOB_CANCEL'; jobId: string }
  | { type: 'JOB_DELETE'; jobId: string }
  /** FR-JOB-1 "Delete finished": the jobs the panel showed as finished; one no longer finished stays. */
  | { type: 'JOBS_DELETE_FINISHED'; jobIds: string[] }
  /** `itemIds` (+ `seen`, their `updatedAt` as shown): "Retry selected" — only those (FR-JOB-1). */
  | { type: 'JOB_RETRY'; jobId: string; itemIds?: string[]; seen?: Record<string, number> }
  /** FR-JOB-1 "Cancel selected": the items the user ticked, each as the panel showed it (`seen`). */
  | { type: 'JOB_ITEMS_CANCEL'; jobId: string; itemIds: string[]; seen: Record<string, number> }
  /** FR-IDX-7: the user's choice for outcome_unknown URLs — all of the job's, or only `itemIds`. */
  /**
   * FR-IDX-7: `seen` — each URL's `updatedAt` as the panel showed it: a URL that broke again since (a
   * retry from another panel) is a new unknown outcome, never decided by this answer.
   */
  | { type: 'JOB_UNKNOWN'; jobId: string; action: UnknownAction; itemIds?: string[]; seen?: Record<string, number> }
  /**
   * FR-IDX-12: Continue on a job whose validation is due — the step goes to the GSC tab `tabId`; the panel
   * then sends it IDX_VAL_RUN. `seenAt`: the job's `updatedAt` the panel decided on.
   */
  | { type: 'JOB_VALIDATE'; jobId: string; tabId: number; seenAt: number }
  /** FR-IDX-12: the user closes the validation (outcome_unknown, or a due one skipped). `seenAt`: its `at`. */
  | { type: 'JOB_VALIDATION'; jobId: string; action: 'requested' | 'skip'; seenAt: number }
  | { type: 'ENGINE_STATUS' }
  /** FR-MAP-1 targets: the Search Console properties of one Google account (its `sub`). */
  | { type: 'SITES_LIST'; account: string }
  /** `account`: the Google account (`sub`) for kinds that call Google (FR-AUTH-7). */
  | {
      type: 'JOB_CREATE';
      kind: JobKind;
      inputs: string[];
      account?: string;
      createZone?: { connectionId: string; accountId: string };
      /** FR-DOM-10: the site address as typed (checked by the background), only with `createZone`. */
      siteRecord?: { address: string; proxied: boolean };
      /** FR-DOM-12: switch the nameservers of `ns_pending` domains at Namecheap. */
      switchNs?: boolean;
      /** FR-IDX-3: indexing only — the property of the GSC tab (ADR-0009 p. 3). */
      resource?: string;
      /** FR-IDX-2a: indexing only — the reason whose fix is validated at the end (ADR-0010). */
      reason?: string;
    }
  /** FR-DOM-2: what a domain job would meet — ownership in `account` and each domain's Cloudflare zone. */
  | { type: 'DOMAINS_PREVIEW'; account: string; domains: string[] }
  /** FR-DOM-7: waiting DNS items of the job are checked at once. */
  | { type: 'JOB_CHECK_NOW'; jobId: string }
  /** FR-IDX-1: URLs requested in the last 7 days or still waiting in indexing jobs ("already requested"). */
  | { type: 'IDX_RECENT' }
  /** FR-FIND-4: every domain the Cloudflare and Namecheap connections see; `refresh` reads them again. */
  | { type: 'FIND_LIST'; refresh?: boolean }
  | AuthRequest
  | VaultRequest;

/** Google login (FR-AUTH, FR-SET-1). Only extension pages may send these: never content scripts. */
export type AuthRequest =
  | { type: 'AUTH_STATUS' }
  /** `clientSecret`: undefined keeps the stored one, '' removes it (NFR-SEC-4). */
  | { type: 'AUTH_SET_CLIENT'; clientId: string; clientSecret?: string }
  /** FR-AUTH-6: forget the own client (ID and secret) — back to the publisher's; signs every account out. */
  | { type: 'AUTH_RESET_CLIENT' }
  /**
   * The panel ran launchWebAuthFlow; the background exchanges the code. `account`: the `sub` the user
   * meant to sign in to again — another account in the answer is refused (ADR-0004). `client`: the own
   * client ID the sign-in started with, null — the publisher's; another one in use now is refused (FR-AUTH-6).
   */
  | {
      type: 'AUTH_COMPLETE';
      code: string;
      verifier: string;
      redirectUri: string;
      account?: string;
      client: string | null;
      /** Scopes reported in Google's authorization redirect, when present. */
      grantedScope?: string;
    }
  /** Sign out of one account; it leaves the list (FR-AUTH-5). */
  /**
   * FR-AUTH-5. `signedOutOnly`: the panel's "Remove" of an account Google dropped — refused
   * (`google_signed_in`) if it was signed in again meanwhile, so a fresh login is never revoked by it.
   */
  | { type: 'AUTH_SIGN_OUT'; account: string; signedOutOnly?: true }
  | { type: 'AUTH_GOOGLE_LABEL'; account: string; label: string }
  /** Cloudflare connections (FR-SET-3/5, ADR-0004): a token is verified before it is kept. */
  | { type: 'AUTH_CF_LIST' }
  /**
   * `token` may be a Global API Key (FR-SET-3a, ADR-0005): then `email` is its login's, and `accounts`
   * the accounts chosen from `choose` of an earlier answer. Neither the key nor the e-mail is kept.
   */
  | {
      type: 'AUTH_CF_SAVE';
      token: string;
      accountId?: string;
      label?: string;
      email?: string;
      accounts?: string[];
    }
  | { type: 'AUTH_CF_LABEL'; id: string; label: string }
  | { type: 'AUTH_CF_REMOVE'; id: string }
  /** Namecheap connections (FR-SET-3c, ADR-0016): a key is checked before it is kept. */
  | { type: 'AUTH_NC_LIST' }
  /** FR-SET-3c: the IPv4 Namecheap sees (null — the trace did not say); needs the host granted. */
  | { type: 'AUTH_NC_IP' }
  /** `clientIp`: typed by the user when the trace did not answer; otherwise the background finds it. */
  | { type: 'AUTH_NC_SAVE'; user: string; key: string; label?: string; clientIp?: string }
  | { type: 'AUTH_NC_LABEL'; id: string; label: string }
  | { type: 'AUTH_NC_REMOVE'; id: string }
  /** FR-SET-3c "Check": one page of the domain list with the saved key — its total, or the refusal. */
  | { type: 'AUTH_NC_CHECK'; id: string }
  /** FR-SET-6, ADR-0011: the backup file, encrypted by the background with this password. */
  | { type: 'AUTH_EXPORT'; password: string }
  /** FR-SET-6: `file` — the backup file's text; merged, nothing removed. */
  | { type: 'AUTH_IMPORT'; file: string; password: string };

/** FR-SET-6: what an import did. */
export interface BackupImport {
  /**
   * `imported` — none was saved; `secret_added` — the same client, its secret was missing; `same` — the
   * same client, nothing to add; `other_kept` — another client is saved and stays; `none` — not in the file.
   */
  client: 'imported' | 'secret_added' | 'same' | 'other_kept' | 'none';
  cfAdded: number;
  /** Connections already here (the same token id). */
  cfSkipped: number;
  /** FR-SET-3c: Namecheap connections added, and skipped (the same user already here). */
  ncAdded: number;
  ncSkipped: number;
  /** `invalid`: the file's settings did not pass the check; the current ones stay. */
  settings: 'imported' | 'invalid';
  /** FR-VAULT-8: the file's vault — added where none was, `kept` the one here; absent when none in the file. */
  vault?: 'imported' | 'kept' | 'invalid';
}

/** FR-VAULT-2: auto-lock in minutes; 0 — while the browser runs. */
export type AutoLock = 1 | 5 | 15 | 60 | 0;

/** FR-VAULT: what the panel knows of the vault. */
export interface VaultStatus {
  exists: boolean;
  unlocked: boolean;
  autoLock: AutoLock;
  /** FR-VAULT-5: the wait before the next unlock may start, ms; 0 — none. */
  waitMs: number;
  /** Only while unlocked: names and logins, never a password or a TOTP secret (FR-VAULT-4). */
  entries?: EntryView[];
}

/**
 * FR-VAULT: only extension pages may send these. Base64 keys (`dek`, `newDek`) go from the panel's KDF
 * worker to the background, never the other way.
 */
export type VaultRequest =
  | { type: 'VAULT_STATUS' }
  | { type: 'VAULT_CREATE'; vaultId: string; wrapper: Wrapper; dek: string }
  /** Step 1 of an unlock (or of a password change): counted as a wrong try until step 2 succeeds. */
  | { type: 'VAULT_BEGIN' }
  | { type: 'VAULT_UNLOCK'; ticket: string; dek: string }
  | { type: 'VAULT_LOCK' }
  /** `copyFrom`: a new entry takes that entry's password and TOTP unless it gives its own. */
  | { type: 'VAULT_SAVE'; entry: EntryInput; copyFrom?: string }
  | { type: 'VAULT_REMOVE'; key: string }
  /** "Copy password" or "Show note" only (a note may hold 2FA backup codes). */
  | { type: 'VAULT_SECRET'; key: string; field: 'password' | 'note' }
  | { type: 'VAULT_CODE'; key: string }
  | { type: 'VAULT_AUTOLOCK'; minutes: AutoLock }
  | { type: 'VAULT_REKEY'; ticket: string; dek: string; wrapper: Wrapper; newDek: string }
  | { type: 'VAULT_DESTROY' };

/** A saved Cloudflare connection as the panel sees it: never the token. */
export interface CfConnectionInfo {
  /** Cloudflare's token id ("Token identifier tag"). */
  id: string;
  label: string;
  /** Only for an account token (`cfat_`). */
  accountId?: string;
  /**
   * FR-VAULT-7: the account its login is saved under — its own, else the one all its zones are in, as
   * found so far (no request here). Absent: not known; the row has no login button then.
   */
  account?: string;
  addedAt: number;
}

export interface CloudflareList {
  connections: CfConnectionInfo[];
  /** A Global API Key whose login sees several accounts: pick, then save again with `accounts`. */
  choose?: { id: string; name: string; connected?: boolean }[];
  /** Accounts whose token could not be made or kept, while others were (`error`: a message or code). */
  failed?: { id: string; name: string; error: string }[];
  /** A token just saved whose account other connections already hold: their labels (ADR-0005 p. 9). */
  sameAccount?: string[];
  /** ADR-0007: tokens made by a key without Zone Edit (its group not found): they cannot add domains. */
  noZoneEdit?: string[];
}

/** A saved Namecheap connection as the panel sees it: never the key (FR-SET-3c). */
export interface NcConnectionInfo {
  /** The user name in lower case. */
  id: string;
  /** The user name as typed. */
  user: string;
  label: string;
  addedAt: number;
}

export interface NamecheapList {
  connections: NcConnectionInfo[];
  /** The account of the key just saved: how many domains it has. */
  domains?: number;
}

/**
 * FR-SET-3c: Namecheap refused (`namecheap_refused:<kind>:<detail>`): `kind` is `key`, `ip`, `user`,
 * `access` or `other`; for `ip`, `detail` is the IPv4 to whitelist (may be empty), else Namecheap's text.
 */
export const NC_REFUSED = 'namecheap_refused';
/** FR-SET-3c: the trace did not give the IPv4 — the panel asks the user to type it. */
export const NC_NEEDS_IP = 'namecheap_needs_ip';

/** A Google account as the panel sees it: never its tokens. */
export interface GoogleAccountInfo {
  /** The account id from the id_token (ADR-0004). */
  sub: string;
  email?: string;
  label: string;
  /** false: its refresh token was revoked or expired — sign in to it again (FR-AUTH-4). */
  signedIn: boolean;
  addedAt: number;
}

export interface GoogleStatus {
  /** The user's own client; null — the publisher's client is used, if `publisher` is set (FR-AUTH-6). */
  clientId: string | null;
  hasClientSecret: boolean;
  /** FR-AUTH-1b: this build can sign in with the publisher's client, through the relay's start address. */
  publisher?: Build;
  /** Oldest first. */
  accounts: GoogleAccountInfo[];
}

/** Thrown (as the message) when the code-exchange server could not serve a sign-in (FR-AUTH-1b). */
export const RELAY_DOWN = 'google_relay_down';

/** Thrown (as the message) when the client changed while the user was signing in (FR-AUTH-6). */
export const CLIENT_CHANGED = 'google_client_changed';

/** Thrown (as the message) when Google signed in another account than the one asked for. */
export const WRONG_ACCOUNT = 'google_wrong_account';

/** FR-AUTH-5: "Remove" of a dropped account refused — it was signed in again meanwhile. */
export const GOOGLE_SIGNED_IN = 'google_signed_in';

/** FR-SET-3a: a Global API Key was pasted without the e-mail of its login. */
export const CF_KEY_NEEDS_EMAIL = 'cf_key_needs_email';
/** FR-SET-3a: Cloudflare refused the key with this e-mail. */
export const CF_KEY_REJECTED = 'cf_key_rejected';
/** A job control the background refuses: the job is cancelled for good (FR-JOB-1). */
export const JOB_CANCELLED = 'job_cancelled';
/** The job is gone: deleted in another panel. */
export const JOB_GONE = 'job_gone';
/** ADR-0009 p. 8: a Continue decided on a view of the job that has changed since (a pause meanwhile). */
export const JOB_CHANGED = 'job_changed';
/** ADR-0008: a job is not deleted while a click of it waits for Google's answer. */
export const JOB_REQUESTING = 'job_requesting';
/** FR-AUTH-7: a job made before its Google account was recorded cannot run its steps again. */
export const JOB_NO_GOOGLE = 'job_no_google';

/** FR-JOB-1: Cancel refused — the job finished while the confirmation was open. */
export const JOB_FINISHED = 'job_finished';
/** FR-SET-3a: `cf_token_left:<name>` — a token was made, could not be kept nor deleted. */
export const CF_TOKEN_LEFT = 'cf_token_left';
/** FR-SET-3a: `cf_account_connected:<name>` — the account already has a connection; no token made. */
export const CF_ACCOUNT_CONNECTED = 'cf_account_connected';

/**
 * FR-DOM-2, ADR-0006: where a domain's TXT would go. `active` / `ns_pending` / `moved` /
 * `not_authoritative` — a Cloudflare zone in that state; `none` — in no connection; `blocked` — a
 * connection is missing or refused, so the zone may be there unseen.
 */
export type ZonePreview = 'active' | 'ns_pending' | 'moved' | 'not_authoritative' | 'none' | 'blocked';

export interface DomainPreview {
  domain: string;
  /** Already `siteOwner` of `sc-domain:<domain>`: the job marks it `exists` without requests. */
  exists: boolean;
  zone: ZonePreview;
  /** The connection's label: of the zone, or of the dead connection for `blocked`. */
  connection?: string;
  /** `ns_pending`: the nameservers the registrar must point to. */
  nameServers?: string[];
  /** FR-DOM-12: the label of the Namecheap connection whose account has the domain. */
  registrar?: string;
}

/** ADR-0007: a Cloudflare connection (and its account) a domain job can add domains to. */
export interface ZoneTarget {
  connectionId: string;
  label: string;
  accountId: string;
}

export interface DomainsPreview {
  /** Properties the account has now: Search Console allows up to 1000 (FR-DOM-2). */
  properties: number;
  domains: DomainPreview[];
  /** ADR-0007: where root domains not in Cloudflare can be added; empty when there are none such. */
  targets: ZoneTarget[];
  /** FR-DOM-12: Namecheap connections whose domain list could not be read: label and reason. */
  registrarFailed?: { label: string; error: string }[];
}

/** FR-FIND-1: one Cloudflare zone of a domain. */
export interface FindZone {
  /** `zone.account` of List Zones; absent when Cloudflare did not say. */
  account?: { id: string; name: string };
  /** Labels of the connections that see this zone, oldest first (two may reach one account). */
  connections: string[];
  state: 'active' | 'ns_pending' | 'moved' | 'not_authoritative';
  /** `ns_pending`: the pair the registrar must point to. */
  nameServers?: string[];
}

/** FR-FIND-1: a domain and where it lives. */
export interface FindRow {
  domain: string;
  /** One entry per zone ID, the one that serves the domain first. */
  cloudflare: FindZone[];
  /** The Namecheap connections whose account has it (the ID keys a vault entry, FR-VAULT-1). */
  namecheap: { id: string; label: string }[];
}

export interface FindList {
  rows: FindRow[];
  /** FR-FIND-3: connections whose list could not be read; `access` — Namecheap lacks host access. */
  failed: { provider: 'cloudflare' | 'namecheap'; label: string; error: string; access?: true }[];
}

/** Background → panel broadcast. */
export type PanelEvent = { type: 'STORAGE_FULL' } | { type: 'JOBS_CHANGED' };

export interface JobSummary extends Job {
  state: JobState;
  /** Items per status. */
  counts: Partial<Record<Item['status'], number>>;
  /** §8 «Ждёт вас»: what the job waits for from the user, by category (panel banners, toolbar badge). */
  needs: Needs;
  /** Indexing (FR-IDX-10): the URL the session works on now. */
  current?: string;
  /**
   * Indexing: an indexing session record names this job (ADR-0009 p. 8). Without it an active job has no
   * loop and waits for Continue; without `current` there may still be one, in its pause between URLs.
   */
  live?: true;
  /**
   * The last change to the job or any of its items (§8, start tab). A step changes only its item, so
   * `updatedAt` alone would call a long job that just finished an old one.
   */
  activeAt: number;
}

export interface Responses {
  JOBS_LIST: { jobs: JobSummary[] };
  JOB_ITEMS: { items: Item[] };
  JOB_CONTROL: { ok: true };
  JOB_CANCEL: { ok: true };
  JOB_DELETE: { ok: true };
  JOBS_DELETE_FINISHED: { deleted: number };
  JOB_RETRY: { retried: number };
  JOB_ITEMS_CANCEL: { cancelled: number };
  JOB_UNKNOWN: { changed: number };
  JOB_VALIDATE: { resource: string; reason: ReasonKey };
  JOB_VALIDATION: { ok: true };
  ENGINE_STATUS: { storageFull: boolean };
  SITES_LIST: { sites: Site[] };
  JOB_CREATE: { jobId: string };
  DOMAINS_PREVIEW: DomainsPreview;
  JOB_CHECK_NOW: { checked: number };
  IDX_RECENT: { urls: string[] };
  FIND_LIST: FindList;
  AUTH_STATUS: GoogleStatus;
  AUTH_SET_CLIENT: GoogleStatus;
  AUTH_RESET_CLIENT: GoogleStatus;
  AUTH_COMPLETE: GoogleStatus;
  AUTH_SIGN_OUT: GoogleStatus & { revoked: boolean };
  AUTH_GOOGLE_LABEL: GoogleStatus;
  AUTH_CF_LIST: CloudflareList;
  AUTH_CF_SAVE: CloudflareList;
  AUTH_CF_LABEL: CloudflareList;
  AUTH_CF_REMOVE: CloudflareList;
  AUTH_NC_LIST: NamecheapList;
  AUTH_NC_IP: { ip: string | null };
  AUTH_NC_SAVE: NamecheapList;
  AUTH_NC_LABEL: NamecheapList;
  AUTH_NC_REMOVE: NamecheapList;
  AUTH_NC_CHECK: { domains: number };
  AUTH_EXPORT: { file: string };
  AUTH_IMPORT: BackupImport;
  VAULT_STATUS: VaultStatus;
  VAULT_CREATE: VaultStatus;
  VAULT_BEGIN: { vaultId: string; wrapper: Wrapper; ticket: string };
  VAULT_UNLOCK: VaultStatus;
  VAULT_LOCK: VaultStatus;
  VAULT_SAVE: VaultStatus;
  VAULT_REMOVE: VaultStatus;
  VAULT_SECRET: { value: string };
  VAULT_CODE: { code: string; left: number };
  VAULT_AUTOLOCK: VaultStatus;
  VAULT_REKEY: VaultStatus;
  VAULT_DESTROY: VaultStatus;
}

/**
 * Content script → background (ADR-0008). The background takes the tab from the sender, never from
 * the message.
 */
export type ContentRequest =
  /** FR-IDX-3: the script has started on a GSC page — the panel asks its active tab again. */
  | { type: 'IDX_READY' }
  /** `resource`: the property of the tab (ADR-0009 p. 3). */
  | { type: 'IDX_START'; jobId: string; resource: string }
  | { type: 'IDX_HEARTBEAT'; sessionId: string }
  | { type: 'IDX_NEXT'; sessionId: string }
  | { type: 'IDX_REQUESTING'; sessionId: string; offerId: string }
  /**
   * `refused`: the error is Google's "try again later" after the click (FR-IDX-8) — counted, not a pause at
   * once. `rejected`: the error is Google's live test rejecting this URL after the click — no pause, not counted.
   */
  | {
      type: 'IDX_RESULT';
      sessionId: string;
      offerId: string;
      outcome: IndexingOutcome;
      detail?: string;
      refused?: true;
      rejected?: true;
    }
  /**
   * `broken`: the tab left the job's property or the page failed — the job is interrupted (ADR-0009 p. 4.2).
   * `detail`: what the page showed when a click got no recognised answer (logged with outcome_unknown).
   * `cause`: why the loop ended, for the interrupted job's banner (FR-IDX-9).
   */
  | { type: 'IDX_END'; sessionId: string; broken?: boolean; detail?: string; cause?: PageCause }
  /** ADR-0010 p. 4: sent once, on the reason page the content script itself moved to for this job. */
  | { type: 'IDX_VAL_ASK'; jobId: string; resource: string; reason: string }
  /** ADR-0010 p. 5: written before the "Validate fix" click; the click only after the answer. */
  | { type: 'IDX_VAL_REQUESTING'; jobId: string; offerId: string }
  | { type: 'IDX_VAL_RESULT'; jobId: string; offerId: string; outcome: ValidationOutcome; detail?: string };

export interface ContentResponses {
  IDX_READY: { ok: true };
  /** FR-SET-4: the pause between URLs, from the settings at the start of the session. */
  IDX_START: { sessionId: string; pauseMinSec: number; pauseMaxSec: number };
  IDX_HEARTBEAT: { ok: true };
  IDX_NEXT: { offerId: string; url: string } | null;
  IDX_REQUESTING: { ok: true };
  /**
   * `more`: a queued URL is left; false — the session has ended (ADR-0009 p. 4.6). `validate`: the last
   * URL made the validation of this reason due in this tab — the content script opens its page (ADR-0010 p. 3).
   */
  IDX_RESULT: { ok: true; more: boolean; validate?: ReasonKey };
  IDX_END: { ok: true };
  /** null: no step for this tab — the content script does nothing. */
  IDX_VAL_ASK: { offerId: string } | null;
  IDX_VAL_REQUESTING: { ok: true };
  IDX_VAL_RESULT: { ok: true };
}

/** Content scripts may send only indexing messages (FR-IDX), never anything that touches tokens or APIs. */
/**
 * ADR-0009 p. 2: the panel's commands to the content script of the active GSC tab (`tabs.sendMessage`;
 * the background never gets these). `error`: a self-check code (FR-IDX-4) or a refusal of IDX_START.
 */
export type TabCommand =
  | { type: 'IDX_PROBE' }
  | { type: 'IDX_REASON' }
  | { type: 'IDX_RUN'; jobId: string }
  /** FR-IDX-12: Continue on a due validation — the tab moves to the reason page and runs the step there. */
  | { type: 'IDX_VAL_RUN'; jobId: string; resource: string; reason: ReasonKey };
export interface TabResponses {
  /** `reason`: the tab is on the page of a known reason (FR-IDX-2a), told by its address. */
  IDX_PROBE:
    | {
        ok: true;
        resource: string;
        reason: ReasonKey | null;
        /** FR-IDX-2a: the page of this known reason under the report's filter — it gives no URLs. */
        filtered?: ReasonKey;
        /** FR-IDX-4: the console speaks a language whose quota and "Validate fix" texts are not captured. */
        otherLanguage?: string;
      }
    | { ok: false; error: string };
  /** FR-IDX-2a: the reason page's URLs (all rows of its table). */
  IDX_REASON: { ok: true; reason: ReasonKey; resource: string; urls: string[] } | { ok: false; error: string };
  IDX_RUN: { ok: true } | { ok: false; error: string };
  /** `resource_mismatch`: the tab shows another property than the job's. */
  IDX_VAL_RUN: { ok: true } | { ok: false; error: string };
}

export const CONTENT_PREFIX = 'IDX_';
/** Search Console pages, of the first Google account or of another one (`/u/<N>/`, ADR-0009). */
export const GSC_URL = /^https:\/\/search\.google\.com\/(?:u\/\d+\/)?search-console(?:[/?#]|$)/;

export interface SenderLike {
  id?: string;
  url?: string;
  tab?: unknown;
}

/**
 * NFR-SEC-3: accept a message only from this extension; from a content script only on the GSC
 * origin and only indexing types; from extension pages only on the extension's own origin.
 */
export function isAllowedSender(
  sender: SenderLike,
  type: unknown,
  extensionId: string,
  extensionOrigin: string,
): boolean {
  if (sender.id !== extensionId || typeof type !== 'string' || !sender.url) return false;
  // A content script never runs on the extension's own origin, so this URL means an extension page
  // (side panel, or the same page opened in a tab).
  if (sender.url.startsWith(extensionOrigin)) return true;
  return Boolean(sender.tab) && GSC_URL.test(sender.url) && type.startsWith(CONTENT_PREFIX);
}

/** What the background actually sends back: data or an error text. */
export type Envelope<T> = { data: T } | { error: string };

export async function send<T extends PanelRequest>(message: T): Promise<Responses[T['type']]> {
  const reply = (await browser.runtime.sendMessage(message)) as Envelope<Responses[T['type']]> | undefined;
  if (!reply) throw new Error('No response from the background');
  if ('error' in reply) throw new Error(reply.error);
  return reply.data;
}
