/**
 * The logins vault's crypto — FR-VAULT-3, ADR-0017. Envelope encryption after OTP.pink's scheme:
 * a random data key (DEK) encrypts the entries (AES-256-GCM); a key derived from the master password
 * with Argon2id wraps the DEK (AES-256-GCM). Each GCM operation authenticates a context string, the
 * format version and the vault ID, and the wrapper also its KDF name, parameters and salt — so a
 * swapped salt, weakened parameters or another vault's part fail the tag. A wrong password fails the
 * wrapper's tag: no verifier is stored. Facts: docs/research/vault-crypto.md.
 *
 * Shared by the panel's KDF worker (derive, wrap, unwrap) and the background (seal, open).
 */

import { argon2idAsync } from '@noble/hashes/argon2.js';

export const VAULT_FORMAT = 'webmaster-tools-vault';
export const VAULT_VERSION = 1;
const WRAP_CONTEXT = 'webmaster-tools/v1/vault-wrap';
const DATA_CONTEXT = 'webmaster-tools/v1/vault-data';

/** FR-VAULT-3: what new vaults use — RFC 9106's second option, one lane (the JS runs lanes in turn). */
export const KDF_DEFAULT = { m: 65_536, t: 3, p: 1 } as const;
/**
 * Bounds for parameters read from storage or a file: at least OWASP's floor (19 MiB with t = 2), at most
 * ~8 s (256 MiB, p = 4 and t = 10 took 12.8 s in Node; the default takes ~1 s).
 */
const KDF_BOUNDS = { m: [19_456, 262_144], t: [2, 6], p: [1, 4] } as const;
const SALT_BYTES = 16;
const NONCE_BYTES = 12;
const KEY_BYTES = 32;

export interface KdfParams {
  name: 'argon2id';
  /** Argon2 version 0x13. */
  v: 19;
  /** KiB. */
  m: number;
  t: number;
  p: number;
  /** base64, 16 bytes. */
  salt: string;
}

export interface Wrapper {
  kdf: KdfParams;
  /** base64, 12 bytes. */
  nonce: string;
  /** base64: the DEK under the KEK, with the 16-byte tag. */
  wrapped: string;
}

/** The stored vault (and what a backup file carries): everything but `data` is readable. */
export interface VaultContainer {
  format: typeof VAULT_FORMAT;
  v: typeof VAULT_VERSION;
  /** Random, base64url: binds every part to this vault. */
  vaultId: string;
  wrapper: Wrapper;
  nonce: string;
  data: string;
}

/** The wrapper or the data does not open: a wrong password, another vault's part, or damage. */
export class VaultAuthError extends Error {
  constructor() {
    super('vault_auth');
    this.name = 'VaultAuthError';
  }
}

/** A container or its parameters are not ours or out of bounds. */
export class VaultFormatError extends Error {
  constructor(what: string) {
    super(`vault_format: ${what}`);
    this.name = 'VaultFormatError';
  }
}

export const randomBytes = (n: number): Uint8Array => crypto.getRandomValues(new Uint8Array(n));

export function toBase64(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}

export function fromBase64(text: string): Uint8Array {
  const s = atob(text);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

const utf8 = new TextEncoder();
/** The additional data of a GCM operation: JSON of an object built here with a fixed key order. */
const aad = (value: Record<string, unknown>) => utf8.encode(JSON.stringify(value));

const wrapAad = (vaultId: string, kdf: KdfParams) =>
  aad({
    ctx: WRAP_CONTEXT,
    v: VAULT_VERSION,
    vaultId,
    name: kdf.name,
    kv: kdf.v,
    m: kdf.m,
    t: kdf.t,
    p: kdf.p,
    salt: kdf.salt,
  });
const dataAad = (vaultId: string) => aad({ ctx: DATA_CONTEXT, format: VAULT_FORMAT, v: VAULT_VERSION, vaultId });

/** A copy in a fresh ArrayBuffer: WebCrypto's BufferSource rejects views over a SharedArrayBuffer type. */
const buf = (bytes: Uint8Array): Uint8Array<ArrayBuffer> => new Uint8Array(bytes);

async function gcmKey(raw: Uint8Array, use: KeyUsage): Promise<CryptoKey> {
  if (raw.length !== KEY_BYTES) throw new VaultFormatError('key length');
  return crypto.subtle.importKey('raw', buf(raw), 'AES-GCM', false, [use]);
}

async function seal(key: Uint8Array, plain: Uint8Array, additionalData: Uint8Array) {
  const nonce = randomBytes(NONCE_BYTES);
  const sealed = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: buf(nonce), additionalData: buf(additionalData) },
    await gcmKey(key, 'encrypt'),
    buf(plain),
  );
  return { nonce: toBase64(nonce), sealed: toBase64(new Uint8Array(sealed)) };
}

async function open(key: Uint8Array, nonce: string, sealed: string, additionalData: Uint8Array): Promise<Uint8Array> {
  let iv: Uint8Array;
  let data: Uint8Array;
  try {
    iv = fromBase64(nonce);
    data = fromBase64(sealed);
  } catch {
    throw new VaultFormatError('base64');
  }
  if (iv.length !== NONCE_BYTES) throw new VaultFormatError('nonce length');
  try {
    const plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: buf(iv), additionalData: buf(additionalData) },
      await gcmKey(key, 'decrypt'),
      buf(data),
    );
    return new Uint8Array(plain);
  } catch {
    throw new VaultAuthError();
  }
}

/** A new vault's KDF parameters, with a fresh salt. */
export function newKdf(): KdfParams {
  return { name: 'argon2id', v: 19, ...KDF_DEFAULT, salt: toBase64(randomBytes(SALT_BYTES)) };
}

/** FR-VAULT-3: parameters read from storage or a file, checked before any work is done with them. */
export function checkKdf(kdf: unknown): KdfParams {
  const k = kdf as Partial<KdfParams> | null;
  if (k?.name !== 'argon2id' || k.v !== 19) throw new VaultFormatError('kdf');
  for (const key of ['m', 't', 'p'] as const) {
    const [min, max] = KDF_BOUNDS[key];
    const value = k[key];
    if (!Number.isInteger(value) || (value as number) < min || (value as number) > max) {
      throw new VaultFormatError(`kdf ${key}`);
    }
  }
  if (typeof k.salt !== 'string') throw new VaultFormatError('salt');
  let salt: Uint8Array;
  try {
    salt = fromBase64(k.salt);
  } catch {
    throw new VaultFormatError('salt');
  }
  if (salt.length !== SALT_BYTES) throw new VaultFormatError('salt length');
  return { name: 'argon2id', v: 19, m: k.m as number, t: k.t as number, p: k.p as number, salt: k.salt };
}

/** The key-encryption key: Argon2id of the NFC-normalised password. Slow on purpose (~1 s). */
export async function deriveKek(
  password: string,
  kdf: KdfParams,
  onProgress?: (done: number) => void,
): Promise<Uint8Array> {
  const k = checkKdf(kdf);
  return argon2idAsync(utf8.encode(password.normalize('NFC')), fromBase64(k.salt), {
    m: k.m,
    t: k.t,
    p: k.p,
    version: 0x13,
    dkLen: KEY_BYTES,
    maxmem: k.m * 1024 + 1024 * 1024,
    ...(onProgress ? { onProgress } : {}),
  });
}

export async function wrapDek(kek: Uint8Array, dek: Uint8Array, vaultId: string, kdf: KdfParams): Promise<Wrapper> {
  if (dek.length !== KEY_BYTES) throw new VaultFormatError('dek length');
  const { nonce, sealed } = await seal(kek, dek, wrapAad(vaultId, kdf));
  return { kdf, nonce, wrapped: sealed };
}

/** The DEK, or VaultAuthError for a wrong password (or a tampered wrapper). */
export async function unwrapDek(kek: Uint8Array, wrapper: Wrapper, vaultId: string): Promise<Uint8Array> {
  const kdf = checkKdf(wrapper.kdf);
  const dek = await open(kek, wrapper.nonce, wrapper.wrapped, wrapAad(vaultId, kdf));
  if (dek.length !== KEY_BYTES) throw new VaultAuthError();
  return dek;
}

/** A new vault ID: 16 random bytes, base64url. */
export const newVaultId = (): string =>
  toBase64(randomBytes(16)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/** Encrypts `plain` (JSON) under the DEK into a container with this wrapper. */
export async function sealVault(
  dek: Uint8Array,
  vaultId: string,
  wrapper: Wrapper,
  plain: unknown,
): Promise<VaultContainer> {
  const { nonce, sealed } = await seal(dek, utf8.encode(JSON.stringify(plain)), dataAad(vaultId));
  return { format: VAULT_FORMAT, v: VAULT_VERSION, vaultId, wrapper, nonce, data: sealed };
}

/** The container's JSON, or VaultAuthError when this DEK does not open it. */
export async function openVault(dek: Uint8Array, container: VaultContainer): Promise<unknown> {
  const plain = await open(dek, container.nonce, container.data, dataAad(container.vaultId));
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(plain));
  } catch {
    throw new VaultFormatError('data');
  }
}

/** FR-VAULT-8: a container from storage or a backup file, checked against its full shape. */
export function parseContainer(value: unknown): VaultContainer {
  const c = value as Partial<VaultContainer> | null;
  if (!c || typeof c !== 'object' || c.format !== VAULT_FORMAT) throw new VaultFormatError('format');
  if (c.v !== VAULT_VERSION) throw new VaultFormatError('version');
  if (typeof c.vaultId !== 'string' || !/^[A-Za-z0-9_-]{16,64}$/.test(c.vaultId)) throw new VaultFormatError('vaultId');
  const w = c.wrapper as Partial<Wrapper> | undefined;
  // Lengths as we write them: a nonce of 12 bytes, a wrapped key of 32 + the 16-byte tag, data past the tag.
  const bytes = (text: unknown, ok: (n: number) => boolean): text is string => {
    if (typeof text !== 'string') return false;
    try {
      return ok(fromBase64(text).length);
    } catch {
      return false;
    }
  };
  if (!w || !bytes(w.nonce, (n) => n === NONCE_BYTES) || !bytes(w.wrapped, (n) => n === KEY_BYTES + 16)) {
    throw new VaultFormatError('wrapper');
  }
  if (!bytes(c.nonce, (n) => n === NONCE_BYTES) || !bytes(c.data, (n) => n > 16)) throw new VaultFormatError('data');
  return {
    format: VAULT_FORMAT,
    v: VAULT_VERSION,
    vaultId: c.vaultId,
    wrapper: { kdf: checkKdf(w.kdf), nonce: w.nonce, wrapped: w.wrapped },
    nonce: c.nonce,
    data: c.data,
  };
}
