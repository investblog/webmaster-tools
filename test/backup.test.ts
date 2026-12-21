import {
  BACKUP_FORMAT,
  BACKUP_ITERATIONS,
  BACKUP_NOT_FILE,
  BACKUP_PASSWORD_SHORT,
  BACKUP_TOO_BIG,
  BACKUP_WRONG_PASSWORD,
  type BackupData,
  decryptBackup,
  encryptBackup,
  MAX_FILE,
} from '@shared/backup';
import { DEFAULT_SETTINGS } from '@shared/settings';
import { describe, expect, it } from 'vitest';

const data: BackupData = {
  version: 1,
  exportedAt: 1000,
  google: { clientId: 'cid.apps.googleusercontent.com', clientSecret: 'GOCSPX-secret' },
  cloudflare: [
    { id: 'id1', label: 'Main', token: 'cf-token-value', addedAt: 1 },
    { id: 'id2', label: 'Acc', token: 'cfat_x', accountId: 'acc', addedAt: 2 },
  ],
  settings: DEFAULT_SETTINGS,
};
const PASSWORD = 'correct horse';

/** The envelope of a file, to tamper with. */
const parse = (file: string) => JSON.parse(file) as Record<string, Record<string, unknown> | string | number>;

describe('backup file (FR-SET-6, ADR-0011)', () => {
  it('round-trips, and shows no secret, label or count outside', async () => {
    const file = await encryptBackup(data, PASSWORD);
    const env = parse(file);
    const { data: sealed, ...outside } = env;
    expect(sealed).toMatch(/^[A-Za-z0-9+/]+=*$/); // base64, not JSON in the clear
    // Salt and IV are random base64 and may hold any short word: checked for shape, not words.
    const kdf = outside.kdf as Record<string, unknown>;
    const cipher = outside.cipher as Record<string, unknown>;
    expect(Buffer.from(String(kdf.salt), 'base64')).toHaveLength(16);
    expect(Buffer.from(String(cipher.iv), 'base64')).toHaveLength(12);
    const fixed = { ...outside, kdf: { ...kdf, salt: '' }, cipher: { ...cipher, iv: '' } };
    for (const word of ['GOCSPX-secret', 'cf-token-value', 'cfat_x', 'Main', 'cid.apps', 'sitemap'])
      expect(JSON.stringify(fixed)).not.toContain(word);
    expect(Object.keys(env).sort()).toEqual(['cipher', 'data', 'format', 'kdf', 'version']);
    expect(env.format).toBe(BACKUP_FORMAT);
    expect(env.kdf).toMatchObject({ name: 'PBKDF2', hash: 'SHA-256', iterations: BACKUP_ITERATIONS });
    expect(await decryptBackup(file, PASSWORD)).toEqual(data);
  });

  it('every export has its own salt and IV', async () => {
    const [a, b] = [parse(await encryptBackup(data, PASSWORD)), parse(await encryptBackup(data, PASSWORD))];
    expect((a.kdf as Record<string, unknown>).salt).not.toBe((b.kdf as Record<string, unknown>).salt);
    expect((a.cipher as Record<string, unknown>).iv).not.toBe((b.cipher as Record<string, unknown>).iv);
  });

  it('refuses a short password', async () => {
    await expect(encryptBackup(data, 'short')).rejects.toThrow(BACKUP_PASSWORD_SHORT);
  });

  it('a wrong password and a damaged file give one error', async () => {
    const file = await encryptBackup(data, PASSWORD);
    await expect(decryptBackup(file, 'wrong password')).rejects.toThrow(BACKUP_WRONG_PASSWORD);
    const env = parse(file);
    const bytes = atob(env.data as string);
    env.data = btoa(`${bytes.slice(0, 5)}${String.fromCharCode(bytes.charCodeAt(5) ^ 1)}${bytes.slice(6)}`);
    await expect(decryptBackup(JSON.stringify(env), PASSWORD)).rejects.toThrow(BACKUP_WRONG_PASSWORD);
  });

  it('is not our file: not JSON, another format or version, bad parameters', async () => {
    const env = parse(await encryptBackup(data, PASSWORD));
    const variants = [
      'not json',
      JSON.stringify({ web: { client_id: 'x' } }),
      JSON.stringify({ ...env, format: 'other' }),
      JSON.stringify({ ...env, version: 2 }),
      JSON.stringify({ ...env, kdf: { ...(env.kdf as object), iterations: 1000 } }),
      JSON.stringify({ ...env, kdf: { ...(env.kdf as object), iterations: 50_000_000 } }),
      JSON.stringify({ ...env, kdf: { ...(env.kdf as object), hash: 'SHA-1' } }),
      JSON.stringify({ ...env, cipher: { name: 'AES-GCM', iv: btoa('short') } }),
      JSON.stringify({ ...env, data: '%%%' }),
    ];
    for (const v of variants) await expect(decryptBackup(v, PASSWORD), v.slice(0, 60)).rejects.toThrow(BACKUP_NOT_FILE);
  });

  it('a content of the wrong shape is not our file either', async () => {
    const odd = { ...data, cloudflare: [{ id: 'id1', label: 'x' }] } as unknown as BackupData;
    await expect(decryptBackup(await encryptBackup(odd, PASSWORD), PASSWORD)).rejects.toThrow(BACKUP_NOT_FILE);
  });

  it('Namecheap (FR-SET-3c): an optional list that round-trips; a bad entry makes it not our file', async () => {
    const nc = { id: 'ncuser', user: 'NcUser', key: 'k', label: 'Reg', clientIp: '203.0.113.7', addedAt: 1 };
    const withNc = { ...data, namecheap: [nc] };
    expect(await decryptBackup(await encryptBackup(withNc, PASSWORD), PASSWORD)).toEqual(withNc);
    for (const bad of [
      { ...nc, id: 'other' },
      { ...nc, key: '' },
      { ...nc, clientIp: 7 },
    ]) {
      const odd = { ...data, namecheap: [bad] } as unknown as BackupData;
      await expect(decryptBackup(await encryptBackup(odd, PASSWORD), PASSWORD)).rejects.toThrow(BACKUP_NOT_FILE);
    }
  });

  it('a salt of another size is not our file', async () => {
    const env = parse(await encryptBackup(data, PASSWORD));
    const salt = btoa(String.fromCharCode(...new Uint8Array(17)));
    await expect(
      decryptBackup(JSON.stringify({ ...env, kdf: { ...(env.kdf as object), salt } }), PASSWORD),
    ).rejects.toThrow(BACKUP_NOT_FILE);
  });

  it('one bound on both ends (ADR-0011 p. 3): what exports imports; over it — not made, not read', async () => {
    const one = data.cloudflare[0] as BackupData['cloudflare'][number];
    // Long values the forms allow (no length limit there) export and import back.
    const long = {
      ...data,
      cloudflare: Array.from({ length: 300 }, (_, i) => ({ ...one, id: `id${i}`, label: 'L'.repeat(500) })),
      settings: { ...data.settings, sitemapTemplate: `https://{domain}/${'x'.repeat(5000)}` },
    };
    expect(await decryptBackup(await encryptBackup(long, PASSWORD), PASSWORD)).toEqual(long);
    // Over the bound: export refuses; a file over it is not read at all.
    const huge = { ...data, cloudflare: [{ ...one, label: 'L'.repeat(MAX_FILE) }] };
    await expect(encryptBackup(huge, PASSWORD)).rejects.toThrow(BACKUP_TOO_BIG);
    await expect(decryptBackup(' '.repeat(MAX_FILE + 1), PASSWORD)).rejects.toThrow(BACKUP_NOT_FILE);
  });
});
