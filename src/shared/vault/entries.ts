/**
 * The logins vault's entries — FR-VAULT-1. One per Cloudflare account (`cf:<account ID>`), Namecheap
 * connection (`nc:<connection ID>`) or Google account (`g:<sub>`). The background holds them decrypted
 * only while unlocked; the panel sees `EntryView`: no password, TOTP secret or note (it may hold 2FA
 * backup codes) — those on request.
 */

import type { Totp } from './totp';
import { parseTotp } from './totp';

export interface VaultEntry {
  key: string;
  name: string;
  login: string;
  password: string;
  totp?: Totp;
  note: string;
  updatedAt: number;
}

/** What the panel may see of an entry (FR-VAULT-4). */
export interface EntryView {
  key: string;
  name: string;
  login: string;
  hasPassword: boolean;
  hasTotp: boolean;
  hasNote: boolean;
  updatedAt: number;
}

/** The decrypted vault. */
export interface VaultPlain {
  version: 1;
  entries: VaultEntry[];
}

/** `cf:<account id>`, `nc:<connection id>`, `g:<Google account sub>` (FR-VAULT-1). */
const KEY = /^(cf|nc|g):[A-Za-z0-9._-]{1,64}$/;
export const MAX_ENTRIES = 5000;
const MAX = { name: 200, login: 320, password: 1024, note: 2000, entries: MAX_ENTRIES } as const;

export const isEntryKey = (key: unknown): key is string => typeof key === 'string' && KEY.test(key);

export const view = (e: VaultEntry): EntryView => ({
  key: e.key,
  name: e.name,
  login: e.login,
  hasPassword: e.password.length > 0,
  hasTotp: Boolean(e.totp),
  hasNote: e.note.length > 0,
  updatedAt: e.updatedAt,
});

const str = (value: unknown, max: number): string | null =>
  typeof value === 'string' && value.length <= max ? value : null;

/** One stored entry checked against its full shape; null when it is not one. */
function checkEntry(value: unknown): VaultEntry | null {
  const e = value as Partial<VaultEntry> | null;
  if (!e || !isEntryKey(e.key)) return null;
  const name = str(e.name, MAX.name);
  const login = str(e.login, MAX.login);
  const password = str(e.password, MAX.password);
  const note = str(e.note, MAX.note);
  if (name === null || login === null || password === null || note === null) return null;
  if (typeof e.updatedAt !== 'number' || !Number.isFinite(e.updatedAt)) return null;
  let totp: Totp | undefined;
  if (e.totp !== undefined) {
    const t = e.totp as Partial<Totp>;
    const parsed = typeof t?.secret === 'string' ? parseTotp(t.secret) : null;
    if (!parsed) return null;
    if (![6, 7, 8].includes(t.digits as number)) return null;
    if (!Number.isInteger(t.period) || (t.period as number) < 15 || (t.period as number) > 120) return null;
    if (!['SHA-1', 'SHA-256', 'SHA-512'].includes(t.algorithm as string)) return null;
    totp = {
      secret: parsed.secret,
      digits: t.digits as Totp['digits'],
      period: t.period as number,
      algorithm: t.algorithm as Totp['algorithm'],
    };
  }
  return { key: e.key, name, login, password, ...(totp ? { totp } : {}), note, updatedAt: e.updatedAt };
}

/** The decrypted vault, checked before use: a damaged or foreign plaintext is refused whole. */
export function checkPlain(value: unknown): VaultPlain {
  const p = value as Partial<VaultPlain> | null;
  if (p?.version !== 1 || !Array.isArray(p.entries) || p.entries.length > MAX.entries) {
    throw new Error('vault_format: entries');
  }
  const entries: VaultEntry[] = [];
  const seen = new Set<string>();
  for (const raw of p.entries) {
    const e = checkEntry(raw);
    if (!e || seen.has(e.key)) throw new Error('vault_format: entry');
    seen.add(e.key);
    entries.push(e);
  }
  return { version: 1, entries };
}

/**
 * FR-VAULT-1: an entry the panel sends to save. `password` / `totp` / `note`: undefined keeps the stored
 * value, '' removes it (the panel may never have had them to send back). `totp` is a base32 secret or an
 * otpauth URI.
 */
export interface EntryInput {
  key: string;
  name: string;
  login: string;
  password?: string;
  totp?: string;
  note?: string;
}

/** The entry to store, or an error code: `vault_bad_entry` / `vault_bad_totp`. */
export function applyInput(input: unknown, old: VaultEntry | undefined, now: number): VaultEntry {
  const i = input as Partial<EntryInput> | null;
  if (!i || !isEntryKey(i.key)) throw new Error('vault_bad_entry');
  const name = str(i.name, MAX.name);
  const login = str(i.login, MAX.login);
  const note = i.note === undefined ? (old?.note ?? '') : str(i.note, MAX.note);
  if (name === null || login === null || note === null) throw new Error('vault_bad_entry');
  let password = old?.password ?? '';
  if (i.password !== undefined) {
    const p = str(i.password, MAX.password);
    if (p === null) throw new Error('vault_bad_entry');
    password = p;
  }
  let totp = old?.totp;
  if (i.totp !== undefined) {
    if (typeof i.totp !== 'string') throw new Error('vault_bad_totp');
    if (i.totp.trim() === '') totp = undefined;
    else {
      const parsed = parseTotp(i.totp);
      if (!parsed) throw new Error('vault_bad_totp');
      totp = parsed;
    }
  }
  return {
    key: i.key,
    name: name.trim(),
    login: login.trim(),
    password,
    ...(totp ? { totp } : {}),
    note,
    updatedAt: now,
  };
}
