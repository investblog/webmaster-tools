/**
 * The logins vault in the background — docs/spec.md FR-VAULT, ADR-0017. Holds the container (IndexedDB
 * `secrets`), the unlocked data key (the session area: gone on a browser restart), the wrong-password
 * count and the auto-lock time. The entries are decrypted here only; the panel's worker derives the
 * key from the master password and hands over the data key (the unlock handshake, FR-VAULT-4).
 */

import type { AutoLock, Responses, VaultRequest, VaultStatus } from '@shared/messaging';
import {
  fromBase64,
  openVault,
  parseContainer,
  randomBytes,
  sealVault,
  toBase64,
  VaultAuthError,
  type VaultContainer,
  type Wrapper,
} from '@shared/vault/crypto';
import { applyInput, checkPlain, isEntryKey, type VaultEntry, type VaultPlain, view } from '@shared/vault/entries';
import { totpCode } from '@shared/vault/totp';

const CONTAINER_KEY = 'vault';
const META_KEY = 'vault-meta';
/** FR-VAULT-2: the auto-lock choices, in minutes; 0 — while the browser runs. */
export const AUTO_LOCK_CHOICES: readonly AutoLock[] = [1, 5, 15, 60, 0];
const AUTO_LOCK_DEFAULT: AutoLock = 15;
/** FR-VAULT-5: free tries, then 2^(n−5) s after the last, at most 5 minutes. */
const FREE_TRIES = 5;
const MAX_WAIT_MS = 5 * 60_000;
/** A ticket outlives the slowest derivation by far; an old one is refused. */
const TICKET_MS = 2 * 60_000;

/** Errors the panel turns into texts. */
export const VAULT_LOCKED = 'vault_locked';
export const VAULT_EXISTS = 'vault_exists';
export const VAULT_NONE = 'vault_none';
export const VAULT_TICKET = 'vault_ticket';
export const VAULT_WRONG = 'vault_wrong';
export const VAULT_NO_ENTRY = 'vault_no_entry';
/** `vault_wait:<ms>` — FR-VAULT-5. */
export const VAULT_WAIT = 'vault_wait';

interface Meta {
  /** Unlock starts not followed by a success. */
  tries: number;
  lastTry: number;
  autoLock: AutoLock;
}

/** What the session keeps while unlocked; a ticket between the two unlock steps. */
export interface Held {
  dek?: string;
  vaultId?: string;
  lastUse?: number;
  ticket?: { id: string; vaultId: string; at: number };
}

/** The session area (storage.session) or, where there is none, memory. A failed write locks. */
export interface Hold {
  get(): Promise<Held>;
  set(held: Held): Promise<void>;
}

export interface VaultDeps {
  secrets: {
    get<T>(key: string): Promise<T | undefined>;
    set(key: string, value: unknown): Promise<void>;
    delete(key: string): Promise<void>;
  };
  hold: Hold;
  now: () => number;
}

export interface UnlockStart {
  vaultId: string;
  wrapper: Wrapper;
  ticket: string;
}

/** FR-VAULT-5: how long the next try waits. */
export function waitFor(meta: Pick<Meta, 'tries' | 'lastTry'>, now: number): number {
  if (meta.tries < FREE_TRIES) return 0;
  const wait = Math.min(2 ** (meta.tries - FREE_TRIES) * 1000, MAX_WAIT_MS);
  // Clamped: a clock set back after the last try must not turn 5 minutes into a day.
  return Math.min(Math.max(0, meta.lastTry + wait - now), MAX_WAIT_MS);
}

/** Where there is no session area (Firefox MV2, ADR-0017 p. 4): memory, gone with the background. */
export const memoryHold = (): Hold => {
  let held: Held = {};
  return {
    get: async () => ({ ...held }),
    set: async (h) => {
      held = { ...h };
    },
  };
};

const HELD_KEY = 'vault';

/** storage.session (TRUSTED_CONTEXTS: no content script reads it); cleared by a browser restart. */
export const sessionHold = (area: {
  get(key: string): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
  remove(key: string): Promise<void>;
}): Hold => ({
  get: async () => ((await area.get(HELD_KEY))[HELD_KEY] as Held | undefined) ?? {},
  set: (held) => (held.dek || held.ticket ? area.set({ [HELD_KEY]: held }) : area.remove(HELD_KEY)),
});

function dekBytes(text: unknown): Uint8Array {
  if (typeof text !== 'string') throw new Error(VAULT_WRONG);
  let dek: Uint8Array;
  try {
    dek = fromBase64(text);
  } catch {
    throw new Error(VAULT_WRONG);
  }
  if (dek.length !== 32) throw new Error(VAULT_WRONG);
  return dek;
}

export class Vault {
  /** One change at a time: two saves must not seal over each other. */
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly deps: VaultDeps) {}

  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn);
    this.queue = run.catch(() => {});
    return run;
  }

  private async meta(): Promise<Meta> {
    const m = await this.deps.secrets.get<Partial<Meta>>(META_KEY);
    const autoLock = AUTO_LOCK_CHOICES.includes(m?.autoLock as AutoLock)
      ? (m?.autoLock as AutoLock)
      : AUTO_LOCK_DEFAULT;
    const tries = Number.isInteger(m?.tries) && (m?.tries as number) > 0 ? (m?.tries as number) : 0;
    const lastTry = typeof m?.lastTry === 'number' ? m.lastTry : 0;
    return { tries, lastTry, autoLock };
  }

  private async container(): Promise<VaultContainer | undefined> {
    const raw = await this.deps.secrets.get<unknown>(CONTAINER_KEY);
    return raw === undefined ? undefined : parseContainer(raw);
  }

  /** Drops the key (and any ticket). A failed write leaves nothing usable behind either. */
  private async forget(): Promise<void> {
    await this.deps.hold.set({});
  }

  /**
   * The unlocked key and the plaintext, or null when locked. Locks first when the auto-lock time has
   * passed; `use` counts this request as use (FR-VAULT-2).
   */
  private async opened(use: boolean): Promise<{ dek: Uint8Array; c: VaultContainer; plain: VaultPlain } | null> {
    const held = await this.deps.hold.get();
    if (!held.dek) return null;
    const c = await this.container();
    const { autoLock } = await this.meta();
    const now = this.deps.now();
    const lastUse = held.lastUse ?? 0;
    // A clock set back (now before the last use) locks too: the time without use is unknown.
    const expired = autoLock > 0 && (now < lastUse || now - lastUse >= autoLock * 60_000);
    if (!c || c.vaultId !== held.vaultId || expired) {
      await this.forget();
      return null;
    }
    const dek = dekBytes(held.dek);
    let plain: VaultPlain;
    try {
      plain = checkPlain(await openVault(dek, c));
    } catch (e) {
      await this.forget();
      throw e;
    }
    if (use) {
      try {
        await this.deps.hold.set({ ...held, lastUse: now });
      } catch (e) {
        await this.forget().catch(() => {});
        throw e;
      }
    }
    return { dek, c, plain };
  }

  private async unlocked() {
    const o = await this.opened(true);
    if (!o) throw new Error(VAULT_LOCKED);
    return o;
  }

  private async report(): Promise<VaultStatus> {
    const [c, meta] = await Promise.all([this.container(), this.meta()]);
    const o = c ? await this.opened(false) : null;
    return {
      exists: Boolean(c),
      unlocked: Boolean(o),
      autoLock: meta.autoLock,
      waitMs: waitFor(meta, this.deps.now()),
      ...(o ? { entries: o.plain.entries.map(view).sort((a, b) => a.name.localeCompare(b.name)) } : {}),
    };
  }

  /*
   * Every public method runs in the queue: each reads the session hold and writes it back, and a request
   * in flight must not write the key back after a Lock (or drop a ticket `begin` just wrote).
   */

  status(): Promise<VaultStatus> {
    return this.serial(() => this.report());
  }

  /** The pulse (every minute): locks a vault whose time has passed. */
  sweep(): Promise<void> {
    return this.serial(async () => {
      await this.opened(false).catch(() => {});
    });
  }

  /** FR-VAULT-2: a new vault — the panel's worker made the key and wrapped it. */
  create(vaultId: string, wrapper: Wrapper, dekText: string): Promise<VaultStatus> {
    return this.serial(async () => {
      if (await this.container()) throw new Error(VAULT_EXISTS);
      const dek = dekBytes(dekText);
      const empty: VaultPlain = { version: 1, entries: [] };
      const c = parseContainer(await sealVault(dek, vaultId, wrapper, empty));
      await this.deps.secrets.set(CONTAINER_KEY, c);
      await this.deps.hold.set({ dek: toBase64(dek), vaultId: c.vaultId, lastUse: this.deps.now() });
      return this.report();
    });
  }

  /** FR-VAULT-4/5: step 1 — counted as a wrong try until step 2 succeeds. */
  begin(): Promise<UnlockStart> {
    return this.serial(async () => {
      const c = await this.container();
      if (!c) throw new Error(VAULT_NONE);
      const meta = await this.meta();
      const now = this.deps.now();
      const wait = waitFor(meta, now);
      if (wait > 0) throw new Error(`${VAULT_WAIT}:${wait}`);
      await this.deps.secrets.set(META_KEY, { ...meta, tries: meta.tries + 1, lastTry: now });
      const ticket = toBase64(randomBytes(18));
      const held = await this.deps.hold.get();
      await this.deps.hold.set({ ...held, ticket: { id: ticket, vaultId: c.vaultId, at: now } });
      return { vaultId: c.vaultId, wrapper: c.wrapper, ticket };
    });
  }

  /** Takes the ticket: current, of this vault, used once. */
  private async takeTicket(ticket: unknown, c: VaultContainer): Promise<Held> {
    const held = await this.deps.hold.get();
    const t = held.ticket;
    const { ticket: _, ...rest } = held;
    await this.deps.hold.set(rest);
    if (!t || typeof ticket !== 'string' || t.id !== ticket || t.vaultId !== c.vaultId) throw new Error(VAULT_TICKET);
    if (this.deps.now() - t.at > TICKET_MS) throw new Error(VAULT_TICKET);
    return rest;
  }

  /** FR-VAULT-4: step 2 — the key is taken only if it opens the stored vault. */
  unlock(ticket: string, dekText: string): Promise<VaultStatus> {
    return this.serial(async () => {
      const c = await this.container();
      if (!c) throw new Error(VAULT_NONE);
      await this.takeTicket(ticket, c);
      const dek = dekBytes(dekText);
      try {
        checkPlain(await openVault(dek, c));
      } catch (e) {
        if (e instanceof VaultAuthError) throw new Error(VAULT_WRONG);
        throw e;
      }
      try {
        await this.deps.hold.set({ dek: toBase64(dek), vaultId: c.vaultId, lastUse: this.deps.now() });
      } catch (e) {
        await this.forget().catch(() => {});
        throw e;
      }
      const meta = await this.meta();
      await this.deps.secrets.set(META_KEY, { ...meta, tries: 0 });
      return this.report();
    });
  }

  lock(): Promise<VaultStatus> {
    return this.serial(async () => {
      await this.forget();
      return this.report();
    });
  }

  /** Checked as a read would check it: a vault written here always opens again (no 5001st entry). */
  private async write(dek: Uint8Array, c: VaultContainer, entries: VaultEntry[]) {
    const plain = checkPlain({ version: 1, entries } satisfies VaultPlain);
    await this.deps.secrets.set(CONTAINER_KEY, await sealVault(dek, c.vaultId, c.wrapper, plain));
  }

  /**
   * FR-VAULT-1: adds or changes an entry. `copyFrom` — a new entry takes that entry's password and TOTP
   * (one Cloudflare login reaches several accounts) unless the input gives its own.
   */
  save(input: unknown, copyFrom?: string): Promise<VaultStatus> {
    return this.serial(async () => {
      const { dek, c, plain } = await this.unlocked();
      const key = (input as { key?: unknown } | null)?.key;
      const old = plain.entries.find((e) => e.key === key);
      const source = !old && copyFrom ? plain.entries.find((e) => e.key === copyFrom) : undefined;
      if (copyFrom && !old && !source) throw new Error(VAULT_NO_ENTRY);
      // FR-VAULT-1: the login, password and 2FA of one sign-in — never the other entry's note.
      const base = old ?? (source ? { ...source, key: String(key), note: '' } : undefined);
      const entry = applyInput(input, base, this.deps.now());
      await this.write(dek, c, [...plain.entries.filter((e) => e.key !== entry.key), entry]);
      return this.report();
    });
  }

  remove(key: string): Promise<VaultStatus> {
    return this.serial(async () => {
      const { dek, c, plain } = await this.unlocked();
      if (!plain.entries.some((e) => e.key === key)) throw new Error(VAULT_NO_ENTRY);
      await this.write(
        dek,
        c,
        plain.entries.filter((e) => e.key !== key),
      );
      return this.report();
    });
  }

  private async entry(key: unknown, use: boolean): Promise<VaultEntry> {
    if (!isEntryKey(key)) throw new Error(VAULT_NO_ENTRY);
    const o = await this.opened(use);
    if (!o) throw new Error(VAULT_LOCKED);
    const e = o.plain.entries.find((x) => x.key === key);
    if (!e) throw new Error(VAULT_NO_ENTRY);
    return e;
  }

  /** FR-VAULT-4: a password ("Copy password") or a note ("Show note"), on the user's click — use. */
  secret(key: string, field: 'password' | 'note'): Promise<string> {
    return this.serial(async () => {
      const e = await this.entry(key, true);
      return field === 'note' ? e.note : e.password;
    });
  }

  /** FR-VAULT-1: the current code, never the secret. Not use: the panel refreshes it on a timer. */
  code(key: string): Promise<{ code: string; left: number }> {
    return this.serial(async () => {
      const e = await this.entry(key, false);
      if (!e.totp) throw new Error(VAULT_NO_ENTRY);
      return totpCode(e.totp, this.deps.now());
    });
  }

  setAutoLock(minutes: unknown): Promise<VaultStatus> {
    return this.serial(async () => {
      if (!AUTO_LOCK_CHOICES.includes(minutes as AutoLock)) throw new Error('vault_bad_autolock');
      // Counted as use: a shorter time does not lock at once a vault the user is working in.
      await this.opened(true);
      await this.deps.secrets.set(META_KEY, { ...(await this.meta()), autoLock: minutes });
      return this.report();
    });
  }

  /**
   * FR-VAULT-6: a new master password — the worker unwrapped the current key with the current password
   * (ticket from `begin`), made a new key and wrapped it with the new password; every entry is sealed
   * again under the new key.
   */
  rekey(ticket: string, oldDekText: string, wrapper: Wrapper, newDekText: string): Promise<VaultStatus> {
    return this.serial(async () => {
      const c = await this.container();
      if (!c) throw new Error(VAULT_NONE);
      await this.takeTicket(ticket, c);
      const oldDek = dekBytes(oldDekText);
      let plain: VaultPlain;
      try {
        plain = checkPlain(await openVault(oldDek, c));
      } catch (e) {
        if (e instanceof VaultAuthError) throw new Error(VAULT_WRONG);
        throw e;
      }
      const newDek = dekBytes(newDekText);
      const next = parseContainer(await sealVault(newDek, c.vaultId, wrapper, plain));
      await this.deps.secrets.set(CONTAINER_KEY, next);
      const meta = await this.meta();
      await this.deps.secrets.set(META_KEY, { ...meta, tries: 0 });
      await this.deps.hold.set({ dek: toBase64(newDek), vaultId: c.vaultId, lastUse: this.deps.now() });
      return this.report();
    });
  }

  /** FR-VAULT-6: "Forgot the password" — the vault goes; connections stay. */
  destroy(): Promise<VaultStatus> {
    return this.serial(async () => {
      await this.forget();
      await this.deps.secrets.delete(CONTAINER_KEY);
      const meta = await this.meta();
      await this.deps.secrets.set(META_KEY, { ...meta, tries: 0, lastTry: 0 });
      return this.report();
    });
  }

  /** FR-VAULT-8: the stored container for the backup file, as it is. */
  exportContainer(): Promise<VaultContainer | undefined> {
    return this.serial(() => this.container());
  }

  /** Routes a panel request (only extension pages reach here: NFR-SEC-3). */
  async handle(msg: VaultRequest): Promise<Responses[VaultRequest['type']]> {
    switch (msg.type) {
      case 'VAULT_STATUS':
        return this.status();
      case 'VAULT_CREATE':
        return this.create(msg.vaultId, msg.wrapper, msg.dek);
      case 'VAULT_BEGIN':
        return this.begin();
      case 'VAULT_UNLOCK':
        return this.unlock(msg.ticket, msg.dek);
      case 'VAULT_LOCK':
        return this.lock();
      case 'VAULT_SAVE':
        return this.save(msg.entry, msg.copyFrom);
      case 'VAULT_REMOVE':
        return this.remove(msg.key);
      case 'VAULT_SECRET':
        return { value: await this.secret(msg.key, msg.field === 'note' ? 'note' : 'password') };
      case 'VAULT_CODE':
        return this.code(msg.key);
      case 'VAULT_AUTOLOCK':
        return this.setAutoLock(msg.minutes);
      case 'VAULT_REKEY':
        return this.rekey(msg.ticket, msg.dek, msg.wrapper, msg.newDek);
      case 'VAULT_DESTROY':
        return this.destroy();
      default:
        throw new Error(`Unknown message type: ${(msg as { type?: unknown }).type}`);
    }
  }

  /** FR-VAULT-8: a file's vault, only where there is none. */
  importContainer(raw: unknown): Promise<'imported' | 'kept' | 'invalid'> {
    return this.serial(async () => {
      let c: VaultContainer;
      try {
        c = parseContainer(raw);
      } catch {
        return 'invalid';
      }
      if (await this.container()) return 'kept';
      await this.deps.secrets.set(CONTAINER_KEY, c);
      return 'imported';
    });
  }
}
