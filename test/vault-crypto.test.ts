import { argon2idAsync } from '@noble/hashes/argon2.js';
import { describe, expect, it } from 'vitest';
import {
  checkKdf,
  deriveKek,
  type KdfParams,
  newKdf,
  newVaultId,
  openVault,
  parseContainer,
  randomBytes,
  sealVault,
  toBase64,
  unwrapDek,
  VaultAuthError,
  VaultFormatError,
  wrapDek,
} from '@/shared/vault/crypto';
import { applyInput, checkPlain, MAX_ENTRIES, view } from '@/shared/vault/entries';
import { runKdf } from '@/shared/vault/kdf-ops';
import { base32Decode, hotp, parseTotp, totpCode } from '@/shared/vault/totp';

const hex = (b: Uint8Array) => Buffer.from(b).toString('hex');
const SALT = toBase64(Uint8Array.from({ length: 16 }, (_, i) => i));
const OURS: KdfParams = { name: 'argon2id', v: 19, m: 65_536, t: 3, p: 1, salt: SALT };

describe('Argon2id (FR-VAULT-3, docs/research/vault-crypto.md)', () => {
  it('RFC 9106 §5.3 test vector', async () => {
    const tag = await argon2idAsync(new Uint8Array(32).fill(1), new Uint8Array(16).fill(2), {
      key: new Uint8Array(8).fill(3),
      personalization: new Uint8Array(12).fill(4),
      m: 32,
      t: 3,
      p: 4,
      version: 0x13,
      dkLen: 32,
    });
    expect(hex(tag)).toBe('0d640df58d78766c08c037a34a8b53c9d01ef0452d75b65eb52520e96b01e659');
  });

  // Independent: Node's OpenSSL argon2Sync (which reproduces the RFC vector), not @noble/hashes.
  it.each([
    ['correct horse battery staple', '0d1a3c6523c8f06e4e0af9c515aa5b5448cfebd6838f2d52c3d8b6ef8ddc3c2e'],
    ['пароль с пробелом', '12eb193996b9dab2875a544164f7d43a49e79122758a544f7b1ba473c424fb77'],
  ])('our parameters (64 MiB, t 3, p 1): %s', async (password, kek) => {
    expect(hex(await deriveKek(password, OURS))).toBe(kek);
  });

  it('the password is NFC — not NFD, not NFKC (Node vector of the NFC bytes)', async () => {
    // "ﬁ" stays under NFC but is "fi" under NFKC; the decomposed é is composed by NFC only.
    const fast: KdfParams = { ...OURS, m: 19_456, t: 2, salt: toBase64(new Uint8Array(16).fill(0x33)) };
    const nfc = '5a678a90e03d7f43b769b41efd2e7a9114f036ee704ccd1db0c9228c66ae056c';
    expect(hex(await deriveKek('caf\u00e9 \ufb01le pass', fast))).toBe(nfc);
    expect(hex(await deriveKek('cafe\u0301 \ufb01le pass', fast))).toBe(nfc);
  });

  it('parameters out of bounds are refused before any work', async () => {
    expect(() => checkKdf({ ...OURS, m: 19_455 })).toThrow(VaultFormatError);
    expect(() => checkKdf({ ...OURS, m: 262_145 })).toThrow(VaultFormatError);
    expect(() => checkKdf({ ...OURS, t: 1 })).toThrow(VaultFormatError); // OWASP: 19 MiB needs t = 2
    expect(() => checkKdf({ ...OURS, t: 7 })).toThrow(VaultFormatError);
    // A promise that rejects, not a throw past the caller's .catch().
    await expect(deriveKek('x', { ...OURS, t: 0 })).rejects.toThrow(VaultFormatError);
    expect(() => checkKdf({ ...OURS, p: 5 })).toThrow(VaultFormatError);
    expect(() => checkKdf({ ...OURS, v: 16 })).toThrow(VaultFormatError);
    expect(() => checkKdf({ ...OURS, salt: toBase64(new Uint8Array(8)) })).toThrow(VaultFormatError);
    expect(newKdf()).toMatchObject({ name: 'argon2id', v: 19, m: 65_536, t: 3, p: 1 });
  });
});

describe('envelope: wrap and seal (FR-VAULT-3)', () => {
  const kek = randomBytes(32);
  const dek = randomBytes(32);
  const vaultId = newVaultId();

  it('the DEK comes back with the right KEK; a wrong one, another vault or a swapped salt fail', async () => {
    const w = await wrapDek(kek, dek, vaultId, OURS);
    expect(hex(await unwrapDek(kek, w, vaultId))).toBe(hex(dek));
    await expect(unwrapDek(randomBytes(32), w, vaultId)).rejects.toBeInstanceOf(VaultAuthError);
    await expect(unwrapDek(kek, w, newVaultId())).rejects.toBeInstanceOf(VaultAuthError);
    const otherSalt = { ...w, kdf: { ...w.kdf, salt: toBase64(randomBytes(16)) } };
    await expect(unwrapDek(kek, otherSalt, vaultId)).rejects.toBeInstanceOf(VaultAuthError);
    // Every parameter is in the AAD: changed within bounds, the wrapper no longer opens.
    for (const change of [{ t: 2 }, { m: 19_456 }, { p: 2 }]) {
      const weaker = { ...w, kdf: { ...w.kdf, ...change } };
      await expect(unwrapDek(kek, weaker, vaultId)).rejects.toBeInstanceOf(VaultAuthError);
    }
  });

  // Made with node:crypto from the AAD strings written out by hand (scratch script, not our code): a change
  // to the context strings or the AAD layout would leave every stored vault unopenable.
  const FIXTURE = {
    format: 'webmaster-tools-vault',
    v: 1,
    vaultId: 'AAAAAAAAAAAAAAAAAAAAAA',
    wrapper: {
      kdf: { name: 'argon2id', v: 19, m: 65536, t: 3, p: 1, salt: 'MzMzMzMzMzMzMzMzMzMzMw==' },
      nonce: 'RERERERERERERERE',
      wrapped: '7mdqTGgaBhXLsr2/CshVzrro7hmaLx319XHDQR7pCP4JXDKGsIk/cFI/oblsvgmF',
    },
    nonce: 'VVVVVVVVVVVVVVVV',
    data: 'IjCh16uVjJeF51nI2LI9eD8S4haPVm6wruuNhC0ST9s4WDX7L6gGZL7pXDW56hQC1eRB6C+t0oFJA2mpxFp9KHB6IouJinHmHgp/JnA7YD64kByq3AVKTOxaRL3kvMgb9YVWSn7xw+sxCm+soLSLjdngPlTHe6ZixF632CS2CVJmVwF1e5A=',
  };

  it('opens a fixed container made outside our code (the format vector)', async () => {
    const c = parseContainer(FIXTURE);
    const dekOut = await unwrapDek(new Uint8Array(32).fill(0x11), c.wrapper, c.vaultId);
    expect(hex(dekOut)).toBe('22'.repeat(32));
    expect(checkPlain(await openVault(dekOut, c)).entries[0]).toMatchObject({ key: 'cf:acc1', password: 'p4ss' });
  });

  it('the entries open with the DEK only, and only in their own vault', async () => {
    const w = await wrapDek(kek, dek, vaultId, OURS);
    const plain = { version: 1, entries: [] };
    const c = await sealVault(dek, vaultId, w, plain);
    expect(await openVault(dek, c)).toEqual(plain);
    await expect(openVault(randomBytes(32), c)).rejects.toBeInstanceOf(VaultAuthError);
    await expect(openVault(dek, { ...c, vaultId: newVaultId() })).rejects.toBeInstanceOf(VaultAuthError);
    const again = await sealVault(dek, vaultId, w, plain);
    expect(again.nonce).not.toBe(c.nonce); // a new nonce on every write
  });

  it('parseContainer checks the full shape', async () => {
    const c = await sealVault(dek, vaultId, await wrapDek(kek, dek, vaultId, OURS), { version: 1, entries: [] });
    expect(parseContainer(JSON.parse(JSON.stringify(c)))).toEqual(c);
    expect(() => parseContainer({ ...c, format: 'x' })).toThrow(VaultFormatError);
    expect(() => parseContainer({ ...c, v: 2 })).toThrow(VaultFormatError);
    expect(() => parseContainer({ ...c, vaultId: 'short' })).toThrow(VaultFormatError);
    expect(() => parseContainer({ ...c, wrapper: { ...c.wrapper, kdf: { ...OURS, m: 1 } } })).toThrow(VaultFormatError);
    expect(() => parseContainer(null)).toThrow(VaultFormatError);
    // Lengths as written: a damaged file is a format error, not a wrong password (a counted try).
    expect(() => parseContainer({ ...c, wrapper: { ...c.wrapper, wrapped: 'AAAA' } })).toThrow(VaultFormatError);
    expect(() => parseContainer({ ...c, nonce: 'not base64!' })).toThrow(VaultFormatError);
    expect(() => parseContainer({ ...c, data: 'AAAA' })).toThrow(VaultFormatError);
  });

  it('a decrypted plaintext of a foreign shape is refused whole', () => {
    expect(() => checkPlain({ version: 1, entries: [{ key: 'bad' }] })).toThrow();
    expect(() => checkPlain({ version: 2, entries: [] })).toThrow();
    const e = { key: 'cf:abc', name: 'A', login: 'a@x', password: 'p', note: '', updatedAt: 1 };
    expect(() => checkPlain({ version: 1, entries: [e, e] })).toThrow(); // one key twice
    expect(checkPlain({ version: 1, entries: [e] }).entries).toEqual([e]);
    // The stored TOTP is checked too: a bad secret or parameter refuses the vault.
    const totp = { secret: 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ', digits: 6, period: 30, algorithm: 'SHA-1' };
    expect(checkPlain({ version: 1, entries: [{ ...e, totp }] }).entries[0]?.totp).toEqual(totp);
    for (const bad of [{ secret: 'x!' }, { digits: 9 }, { period: 10 }, { algorithm: 'MD5' }]) {
      expect(() => checkPlain({ version: 1, entries: [{ ...e, totp: { ...totp, ...bad } }] })).toThrow();
    }
    const many = Array.from({ length: MAX_ENTRIES + 1 }, (_, i) => ({ ...e, key: `cf:k${i}` }));
    expect(() => checkPlain({ version: 1, entries: many })).toThrow();
  });
});

describe('entries: what the panel sees and sends (FR-VAULT-1/4)', () => {
  const old = {
    key: 'cf:a',
    name: 'A',
    login: 'me@x',
    password: 'p4ss',
    totp: { secret: 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ', digits: 6 as const, period: 30, algorithm: 'SHA-1' as const },
    note: 'backup codes 1234',
    updatedAt: 1,
  };

  it('the view has no password, TOTP secret or note', () => {
    const v = view(old);
    expect(v).toEqual({
      key: 'cf:a',
      name: 'A',
      login: 'me@x',
      hasPassword: true,
      hasTotp: true,
      hasNote: true,
      updatedAt: 1,
    });
    expect(JSON.stringify(v)).not.toMatch(/p4ss|GEZD|backup/);
  });

  it('an input keeps what it leaves out, removes what it sends empty, refuses a bad TOTP', () => {
    expect(applyInput({ key: 'cf:a', name: ' B ', login: 'me@x' }, old, 5)).toEqual({
      ...old,
      name: 'B',
      updatedAt: 5,
    });
    const cleared = applyInput({ key: 'cf:a', name: 'A', login: '', password: '', totp: '', note: '' }, old, 5);
    expect(cleared).toEqual({ key: 'cf:a', name: 'A', login: '', password: '', note: '', updatedAt: 5 });
    expect(() => applyInput({ ...old, totp: 'ABCDEFGHI' }, old, 5)).toThrow('vault_bad_totp');
    expect(() => applyInput({ key: 'gsc:a', name: 'A', login: '' }, undefined, 5)).toThrow('vault_bad_entry');
    expect(() => applyInput({ key: 'cf:a', name: 'x'.repeat(201), login: '' }, undefined, 5)).toThrow(
      'vault_bad_entry',
    );
  });
});

describe('KDF worker ops (FR-VAULT-2/3/6)', () => {
  it('create → unwrap → rekey; a wrong password is `wrong`; a short new one is `short`', async () => {
    expect(await runKdf({ op: 'create', password: '123456789' })).toEqual({ op: 'error', error: 'short' });
    const made = await runKdf({ op: 'create', password: 'ten chars!' });
    if (made.op !== 'create') throw new Error(JSON.stringify(made));
    const { vaultId, wrapper } = made;
    expect(await runKdf({ op: 'unwrap', password: 'ten chars!', vaultId, wrapper })).toEqual({
      op: 'unwrap',
      dek: made.dek,
    });
    expect(await runKdf({ op: 'unwrap', password: 'ten chars?', vaultId, wrapper })).toEqual({
      op: 'error',
      error: 'wrong',
    });
    expect(await runKdf({ op: 'rekey', password: 'ten chars!', newPassword: 'short', vaultId, wrapper })).toEqual({
      op: 'error',
      error: 'short',
    });
    const re = await runKdf({ op: 'rekey', password: 'ten chars!', newPassword: 'another one', vaultId, wrapper });
    if (re.op !== 'rekey') throw new Error(JSON.stringify(re));
    expect(re.dek).toBe(made.dek);
    expect(re.newDek).not.toBe(made.dek);
    expect(re.wrapper.kdf.salt).not.toBe(wrapper.kdf.salt);
    expect(await runKdf({ op: 'unwrap', password: 'another one', vaultId, wrapper: re.wrapper })).toEqual({
      op: 'unwrap',
      dek: re.newDek,
    });
  }, 30_000);
});

describe('TOTP (RFC 6238 Appendix B)', () => {
  const ascii = (s: string) => new TextEncoder().encode(s);
  const seeds = {
    'SHA-1': ascii('12345678901234567890'),
    'SHA-256': ascii('12345678901234567890123456789012'),
    'SHA-512': ascii('1234567890123456789012345678901234567890123456789012345678901234'),
  } as const;
  const cases: [number, string, string, string][] = [
    [59, '94287082', '46119246', '90693936'],
    [1111111109, '07081804', '68084774', '25091201'],
    [1111111111, '14050471', '67062674', '99943326'],
    [1234567890, '89005924', '91819424', '93441116'],
    [2000000000, '69279037', '90698825', '38618901'],
    [20000000000, '65353130', '77737706', '47863826'],
  ];
  it.each(cases)('T=%i', async (time, sha1, sha256, sha512) => {
    const step = Math.floor(time / 30);
    expect(await hotp(seeds['SHA-1'], step, 8, 'SHA-1')).toBe(sha1);
    expect(await hotp(seeds['SHA-256'], step, 8, 'SHA-256')).toBe(sha256);
    expect(await hotp(seeds['SHA-512'], step, 8, 'SHA-512')).toBe(sha512);
  });

  it('base32 secrets and otpauth URIs', async () => {
    const b32 = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ'; // "12345678901234567890"
    expect(hex(base32Decode('gezd gnbv-gy3t qojq gezd gnbv gy3t qojq') as Uint8Array)).toBe(hex(seeds['SHA-1']));
    const t = parseTotp(`otpauth://totp/Cloudflare:me@x.com?secret=${b32}&issuer=Cloudflare&digits=8`);
    expect(t).toEqual({ secret: b32, digits: 8, period: 30, algorithm: 'SHA-1' });
    expect(await totpCode(t as NonNullable<typeof t>, 59_000)).toEqual({ code: '94287082', left: 1 });
    expect(parseTotp(b32)).toEqual({ secret: b32, digits: 6, period: 30, algorithm: 'SHA-1' });
    expect(parseTotp(`otpauth://hotp/x?secret=${b32}`)).toBeNull();
    expect(parseTotp(`otpauth://totp/x?secret=${b32}&digits=9`)).toBeNull();
    expect(parseTotp(`otpauth://totp/x?secret=${b32}&algorithm=MD5`)).toBeNull();
    expect(parseTotp('not base32!')).toBeNull();
    expect(parseTotp('ABCD')).toBeNull(); // under 80 bits
    // RFC 4648: 17 characters (8 + 1) is no length base32 makes — a typo, refused rather than truncated.
    expect(base32Decode(`${b32.slice(0, 16)}A`)).toBeNull();
    expect(base32Decode(b32.slice(0, 16))).not.toBeNull();
  });
});
