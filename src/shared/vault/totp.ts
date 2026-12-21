/**
 * TOTP codes for the logins vault — FR-VAULT-1. RFC 6238 (TOTP) over RFC 4226 (HOTP) with WebCrypto
 * HMAC; secrets in base32 (RFC 4648) as authenticator apps show them, or an `otpauth://totp/` URI.
 */

export type TotpAlgorithm = 'SHA-1' | 'SHA-256' | 'SHA-512';

export interface Totp {
  /** base32, upper case, no padding or spaces. */
  secret: string;
  digits: 6 | 7 | 8;
  /** Seconds, 15–120. */
  period: number;
  algorithm: TotpAlgorithm;
}

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

/** base32 → bytes; null when the text is not base32 or decodes to fewer than 10 bytes (80 bits). */
export function base32Decode(text: string): Uint8Array | null {
  const clean = text.replace(/[\s-]/g, '').replace(/=+$/, '').toUpperCase();
  if (!/^[A-Z2-7]+$/.test(clean)) return null;
  // RFC 4648 §6: 1, 3 or 6 characters past a full group are not a length base32 makes — a typo, not a key.
  if ([1, 3, 6].includes(clean.length % 8)) return null;
  const out: number[] = [];
  let bits = 0;
  let value = 0;
  for (const ch of clean) {
    value = (value << 5) | ALPHABET.indexOf(ch);
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      out.push((value >>> bits) & 0xff);
    }
  }
  return out.length >= 10 ? new Uint8Array(out) : null;
}

/** A base32 secret as stored: upper case, no spaces, dashes or padding; null if it is not one. */
export function normalizeSecret(text: string): string | null {
  return base32Decode(text) ? text.replace(/[\s-]/g, '').replace(/=+$/, '').toUpperCase() : null;
}

const ALGORITHMS: Record<string, TotpAlgorithm> = { SHA1: 'SHA-1', SHA256: 'SHA-256', SHA512: 'SHA-512' };

/**
 * `otpauth://totp/<label>?secret=…&digits=…&period=…&algorithm=…` → the TOTP, or null when it is not
 * a TOTP URI with a valid secret and supported parameters. A bare base32 secret gives the defaults.
 */
export function parseTotp(input: string): Totp | null {
  const text = input.trim();
  if (!/^otpauth:/i.test(text)) {
    const secret = normalizeSecret(text);
    return secret ? { secret, digits: 6, period: 30, algorithm: 'SHA-1' } : null;
  }
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if (url.host.toLowerCase() !== 'totp') return null;
  const q = url.searchParams;
  const secret = normalizeSecret(q.get('secret') ?? '');
  const digits = Number(q.get('digits') ?? 6);
  const period = Number(q.get('period') ?? 30);
  const algorithm = ALGORITHMS[(q.get('algorithm') ?? 'SHA1').toUpperCase()];
  if (!secret || !algorithm || ![6, 7, 8].includes(digits)) return null;
  if (!Number.isInteger(period) || period < 15 || period > 120) return null;
  return { secret, digits: digits as Totp['digits'], period, algorithm };
}

/** RFC 4226 HOTP for `counter`, with `key` as raw bytes. */
export async function hotp(
  key: Uint8Array,
  counter: number,
  digits: number,
  algorithm: TotpAlgorithm,
): Promise<string> {
  const msg = new Uint8Array(8);
  let c = counter;
  for (let i = 7; i >= 0; i--) {
    msg[i] = c & 0xff;
    c = Math.floor(c / 256);
  }
  const hmacKey = await crypto.subtle.importKey('raw', new Uint8Array(key), { name: 'HMAC', hash: algorithm }, false, [
    'sign',
  ]);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', hmacKey, msg));
  const offset = (mac[mac.length - 1] as number) & 0x0f;
  const bin =
    (((mac[offset] as number) & 0x7f) << 24) |
    ((mac[offset + 1] as number) << 16) |
    ((mac[offset + 2] as number) << 8) |
    (mac[offset + 3] as number);
  return String(bin % 10 ** digits).padStart(digits, '0');
}

/** The code at `nowMs` and the seconds it has left. */
export async function totpCode(t: Totp, nowMs: number): Promise<{ code: string; left: number }> {
  const key = base32Decode(t.secret);
  if (!key) throw new Error('Invalid TOTP secret');
  const step = Math.floor(nowMs / 1000 / t.period);
  const code = await hotp(key, step, t.digits, t.algorithm);
  return { code, left: t.period - (Math.floor(nowMs / 1000) % t.period) };
}
