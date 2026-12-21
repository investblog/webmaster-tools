/**
 * What the panel's KDF worker does — FR-VAULT-3/4, ADR-0017 p. 3. The password and the derived key stay
 * in the worker; the panel gets back only the wrapped key and the data key (base64) it hands to the
 * background. Plain functions, so the tests run them without a Worker.
 */

import {
  deriveKek,
  newKdf,
  newVaultId,
  randomBytes,
  toBase64,
  unwrapDek,
  VaultAuthError,
  type Wrapper,
  wrapDek,
} from './crypto';

/** FR-VAULT-2: the shortest master password (checked where the password is: here, and in the form). */
export const MIN_MASTER = 10;

/** Too short, counted in code points as the user sees characters. */
export const tooShort = (password: string): boolean => [...password.normalize('NFC')].length < MIN_MASTER;

export type KdfRequest =
  | { op: 'create'; password: string }
  | { op: 'unwrap'; password: string; vaultId: string; wrapper: Wrapper }
  | { op: 'rekey'; password: string; newPassword: string; vaultId: string; wrapper: Wrapper };

export type KdfResult =
  | { op: 'create'; vaultId: string; wrapper: Wrapper; dek: string }
  | { op: 'unwrap'; dek: string }
  | { op: 'rekey'; dek: string; wrapper: Wrapper; newDek: string }
  /** `wrong`: the password does not open the vault; `short`: a new password under MIN_MASTER. */
  | { op: 'error'; error: 'wrong' | 'short' | 'failed'; detail?: string };

/**
 * A new wrapper opens again before it leaves the worker: the background cannot check it (it has no
 * KEK), and a wrapper that does not open would lose the vault at the next lock.
 */
async function checked(kek: Uint8Array, wrapper: Wrapper, vaultId: string, dek: Uint8Array): Promise<Wrapper> {
  const back = await unwrapDek(kek, wrapper, vaultId);
  if (back.length !== dek.length || back.some((b, i) => b !== dek[i])) throw new Error('wrapper self-check failed');
  return wrapper;
}

/** `progress`: 0..1 of the current derivation (a rekey derives twice). */
export async function runKdf(req: KdfRequest, progress?: (done: number) => void): Promise<KdfResult> {
  if (req.op === 'create' && tooShort(req.password)) return { op: 'error', error: 'short' };
  if (req.op === 'rekey' && tooShort(req.newPassword)) return { op: 'error', error: 'short' };
  try {
    switch (req.op) {
      case 'create': {
        const kdf = newKdf();
        const vaultId = newVaultId();
        const dek = randomBytes(32);
        const kek = await deriveKek(req.password, kdf, progress);
        const wrapper = await checked(kek, await wrapDek(kek, dek, vaultId, kdf), vaultId, dek);
        return { op: 'create', vaultId, wrapper, dek: toBase64(dek) };
      }
      case 'unwrap': {
        const kek = await deriveKek(req.password, req.wrapper.kdf, progress);
        return { op: 'unwrap', dek: toBase64(await unwrapDek(kek, req.wrapper, req.vaultId)) };
      }
      case 'rekey': {
        const half = (base: number) => (p: number) => progress?.(base + p / 2);
        const old = await unwrapDek(await deriveKek(req.password, req.wrapper.kdf, half(0)), req.wrapper, req.vaultId);
        const kdf = newKdf();
        const newDek = randomBytes(32);
        const kek = await deriveKek(req.newPassword, kdf, half(0.5));
        const wrapper = await checked(kek, await wrapDek(kek, newDek, req.vaultId, kdf), req.vaultId, newDek);
        return { op: 'rekey', dek: toBase64(old), wrapper, newDek: toBase64(newDek) };
      }
    }
  } catch (e) {
    if (e instanceof VaultAuthError) return { op: 'error', error: 'wrong' };
    return { op: 'error', error: 'failed', detail: e instanceof Error ? e.message : String(e) };
  }
}
