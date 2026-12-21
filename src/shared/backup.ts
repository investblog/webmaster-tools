/**
 * The backup file — docs/spec.md FR-SET-6, ADR-0011: the Google client, Cloudflare connections and job
 * settings, encrypted with the user's password (PBKDF2-SHA256 → AES-256-GCM, WebCrypto;
 * docs/research/backup-crypto.md). Outside: only the format, its version and the cipher's parameters.
 * Runs in the background: the panel never holds the secrets in it.
 */

import type { JobSettings } from './settings';

export const BACKUP_FORMAT = 'webmaster-tools-backup';
export const BACKUP_VERSION = 1;
/** OWASP's figure for PBKDF2-HMAC-SHA256 (docs/research/backup-crypto.md). */
export const BACKUP_ITERATIONS = 600_000;
/** What a file may ask for: fewer is a weakened file, more would hang the background. */
export const MIN_ITERATIONS = 100_000;
export const MAX_ITERATIONS = 10_000_000;
export const MIN_PASSWORD = 8;

/** Not JSON, another format or version, parameters or sizes out of bounds, or a content we cannot read. */
export const BACKUP_NOT_FILE = 'backup_not_file';
/** The decryption failed: a wrong password or a damaged file — AES-GCM cannot tell which. */
export const BACKUP_WRONG_PASSWORD = 'backup_wrong_password';
export const BACKUP_PASSWORD_SHORT = 'backup_password_short';
/** The file would be over MAX_FILE: import would refuse it, so it is not made. */
export const BACKUP_TOO_BIG = 'backup_too_big';
/** The largest file, in characters, made and read (the panel does not read a bigger one either). */
export const MAX_FILE = 1_000_000;

export interface BackupConnection {
  id: string;
  label: string;
  accountId?: string;
  token: string;
  addedAt: number;
}

/** FR-SET-3c, ADR-0016 p. 7: a Namecheap connection; `id` is the user name in lower case. */
export interface BackupNamecheap {
  id: string;
  user: string;
  key: string;
  label: string;
  clientIp: string;
  addedAt: number;
}

/** What the file holds once decrypted. */
export interface BackupData {
  version: 1;
  exportedAt: number;
  google?: { clientId: string; clientSecret?: string };
  cloudflare: BackupConnection[];
  /** Optional in version 1: a file made before Namecheap has none, and an older build ignores it. */
  namecheap?: BackupNamecheap[];
  /** FR-VAULT-8: the vault container as stored, still under the master password; checked by the importer. */
  vault?: Record<string, unknown>;
  settings: JobSettings;
}

interface Envelope {
  format: typeof BACKUP_FORMAT;
  version: number;
  kdf: { name: 'PBKDF2'; hash: 'SHA-256'; iterations: number; salt: string };
  cipher: { name: 'AES-GCM'; iv: string };
  data: string;
}

function toBase64(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}

function fromBase64(text: unknown): Uint8Array<ArrayBuffer> | null {
  if (typeof text !== 'string') return null;
  try {
    const s = atob(text);
    const out = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

async function keyFrom(password: string, salt: Uint8Array<ArrayBuffer>, iterations: number): Promise<CryptoKey> {
  const material = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, [
    'deriveKey',
  ]);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

/** The file's text. A new salt and IV every time: never one IV twice under one key. */
export async function encryptBackup(data: BackupData, password: string): Promise<string> {
  if (password.length < MIN_PASSWORD) throw new Error(BACKUP_PASSWORD_SHORT);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await keyFrom(password, salt, BACKUP_ITERATIONS);
  const plain = new TextEncoder().encode(JSON.stringify(data));
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plain));
  const envelope: Envelope = {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    kdf: { name: 'PBKDF2', hash: 'SHA-256', iterations: BACKUP_ITERATIONS, salt: toBase64(salt) },
    cipher: { name: 'AES-GCM', iv: toBase64(iv) },
    data: toBase64(sealed),
  };
  const file = `${JSON.stringify(envelope, null, 2)}\n`;
  // The bound import keeps to: what is exported must import (a real backup is a few kilobytes).
  if (file.length > MAX_FILE) throw new Error(BACKUP_TOO_BIG);
  return file;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isText = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '';

function readConnection(v: unknown): BackupConnection | null {
  if (!isObject(v) || !isText(v.id) || !isText(v.token) || typeof v.label !== 'string') return null;
  if (typeof v.addedAt !== 'number' || !Number.isFinite(v.addedAt)) return null;
  if (v.accountId !== undefined && !isText(v.accountId)) return null;
  return {
    id: v.id,
    label: v.label,
    token: v.token,
    addedAt: v.addedAt,
    ...(v.accountId ? { accountId: v.accountId as string } : {}),
  };
}

function readNamecheap(v: unknown): BackupNamecheap | null {
  if (!isObject(v) || !isText(v.user) || !isText(v.key) || !isText(v.clientIp)) return null;
  if (typeof v.label !== 'string' || typeof v.addedAt !== 'number' || !Number.isFinite(v.addedAt)) return null;
  // The id is the user's, as the extension makes it: a file that says otherwise is not ours.
  if (v.id !== v.user.trim().toLowerCase()) return null;
  return { id: v.id, user: v.user, key: v.key, label: v.label, clientIp: v.clientIp, addedAt: v.addedAt };
}

/** The decrypted content, checked field by field: anything unexpected is not our file. */
function readData(v: unknown): BackupData {
  const bad = () => new Error(BACKUP_NOT_FILE);
  if (!isObject(v) || v.version !== 1 || typeof v.exportedAt !== 'number') throw bad();
  let google: BackupData['google'];
  if (v.google !== undefined) {
    const g = v.google;
    if (!isObject(g) || !isText(g.clientId)) throw bad();
    const secret = g.clientSecret;
    if (secret !== undefined && typeof secret !== 'string') throw bad();
    google = { clientId: g.clientId, ...(secret ? { clientSecret: secret } : {}) };
  }
  if (!Array.isArray(v.cloudflare) || !isObject(v.settings)) throw bad();
  const cloudflare = v.cloudflare.map(readConnection);
  if (cloudflare.some((c) => c === null)) throw bad();
  let namecheap: BackupNamecheap[] | undefined;
  if (v.namecheap !== undefined) {
    if (!Array.isArray(v.namecheap)) throw bad();
    const read = v.namecheap.map(readNamecheap);
    if (read.some((c) => c === null)) throw bad();
    namecheap = read as BackupNamecheap[];
  }
  if (v.vault !== undefined && !isObject(v.vault)) throw bad();
  // Settings are checked by the importer (validateSettings): a bad one is reported, not fatal.
  return {
    version: 1,
    exportedAt: v.exportedAt,
    ...(google ? { google } : {}),
    cloudflare: cloudflare as BackupConnection[],
    ...(namecheap ? { namecheap } : {}),
    ...(isObject(v.vault) ? { vault: v.vault } : {}),
    settings: v.settings as unknown as JobSettings,
  };
}

export async function decryptBackup(text: string, password: string): Promise<BackupData> {
  const bad = () => new Error(BACKUP_NOT_FILE);
  // One bound for everything inside (count and lengths): a hostile file cannot hold the background long.
  if (text.length > MAX_FILE) throw bad();
  let env: unknown;
  try {
    env = JSON.parse(text);
  } catch {
    throw bad();
  }
  if (!isObject(env) || env.format !== BACKUP_FORMAT || env.version !== BACKUP_VERSION) throw bad();
  const { kdf, cipher } = env;
  if (!isObject(kdf) || kdf.name !== 'PBKDF2' || kdf.hash !== 'SHA-256') throw bad();
  if (!isObject(cipher) || cipher.name !== 'AES-GCM') throw bad();
  const iterations = kdf.iterations;
  if (
    typeof iterations !== 'number' ||
    !Number.isInteger(iterations) ||
    iterations < MIN_ITERATIONS ||
    iterations > MAX_ITERATIONS
  )
    throw bad();
  const salt = fromBase64(kdf.salt);
  const iv = fromBase64(cipher.iv);
  const sealed = fromBase64(env.data);
  if (salt?.length !== 16 || iv?.length !== 12 || !sealed || sealed.length < 16) throw bad();
  const key = await keyFrom(password, salt, iterations);
  let plain: ArrayBuffer;
  try {
    plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, sealed);
  } catch {
    throw new Error(BACKUP_WRONG_PASSWORD);
  }
  let data: unknown;
  try {
    data = JSON.parse(new TextDecoder().decode(plain));
  } catch {
    throw bad();
  }
  return readData(data);
}
