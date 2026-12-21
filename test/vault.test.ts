import { beforeEach, describe, expect, it } from 'vitest';
import { type Hold, memoryHold, sessionHold, Vault, waitFor } from '@/background/vault';
import {
  fromBase64,
  type KdfParams,
  newVaultId,
  randomBytes,
  toBase64,
  unwrapDek,
  wrapDek,
} from '@/shared/vault/crypto';

/** The panel's worker, without Argon2id: a random KEK stands for the derived one (crypto is in vault-crypto). */
const KDF: KdfParams = { name: 'argon2id', v: 19, m: 65_536, t: 3, p: 1, salt: toBase64(new Uint8Array(16)) };
const B32 = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';

let secrets: Map<string, unknown>;
let now: number;
let hold: Hold;
let vault: Vault;
let kek: Uint8Array;
/** Holds every storage read while set: a request stays in flight. */
let gate: Promise<void> = Promise.resolve();

function make(h: Hold = memoryHold()) {
  hold = h;
  vault = new Vault({
    secrets: {
      get: async <T>(k: string) => {
        await gate;
        return structuredClone(secrets.get(k)) as T | undefined;
      },
      set: async (k, v) => {
        secrets.set(k, structuredClone(v));
      },
      delete: async (k) => {
        secrets.delete(k);
      },
    },
    hold,
    now: () => now,
  });
}

async function create() {
  kek = randomBytes(32);
  const dek = randomBytes(32);
  const vaultId = newVaultId();
  return vault.create(vaultId, await wrapDek(kek, dek, vaultId, KDF), toBase64(dek));
}

/** The handshake as the panel runs it, with `key` standing for the password's KEK. */
async function unlock(key = kek) {
  const { vaultId, wrapper, ticket } = await vault.begin();
  const dek = await unwrapDek(key, wrapper, vaultId); // a wrong password fails here, in the panel
  return vault.unlock(ticket, toBase64(dek));
}

const entry = { key: 'cf:acc1', name: 'Main', login: 'me@x.com', password: 'p4ss', totp: B32, note: '' };

beforeEach(() => {
  secrets = new Map();
  now = 1_000_000;
  make();
});

describe('vault (FR-VAULT)', () => {
  it('a new vault is unlocked and empty; a second one is refused', async () => {
    expect(await vault.status()).toEqual({ exists: false, unlocked: false, autoLock: 15, waitMs: 0 });
    expect(await create()).toMatchObject({ exists: true, unlocked: true, entries: [] });
    await expect(create()).rejects.toThrow('vault_exists');
  });

  it('lock, then the two-step unlock; the stored container has no entry in the clear', async () => {
    await create();
    await vault.save(entry);
    expect(JSON.stringify([...secrets.values()])).not.toContain('p4ss');
    expect(JSON.stringify([...secrets.values()])).not.toContain('me@x.com');
    expect((await vault.lock()).unlocked).toBe(false);
    await expect(vault.secret('cf:acc1', 'password')).rejects.toThrow('vault_locked');
    expect((await unlock()).entries).toHaveLength(1);
  });

  it('the panel sees names and logins, never a password or the TOTP secret', async () => {
    await create();
    const s = await vault.save(entry);
    expect(s.entries).toEqual([
      {
        key: 'cf:acc1',
        name: 'Main',
        login: 'me@x.com',
        hasPassword: true,
        hasTotp: true,
        hasNote: false,
        updatedAt: now,
      },
    ]);
    expect(JSON.stringify(s)).not.toContain('p4ss');
    expect(JSON.stringify(s)).not.toContain(B32);
    expect(await vault.secret('cf:acc1', 'password')).toBe('p4ss');
    // RFC 6238 T=1111111109 with the 6-digit default: the last six of 07081804 (no auto-lock that far on).
    await vault.setAutoLock(0);
    now = 1_111_111_109_000;
    expect(await vault.code('cf:acc1')).toEqual({ code: '081804', left: 1 });
  });

  it('a change keeps what the panel did not send; "" removes it', async () => {
    await create();
    await vault.save(entry);
    await vault.save({ key: 'cf:acc1', name: 'Renamed', login: 'me@x.com', note: 'n' });
    expect(await vault.secret('cf:acc1', 'password')).toBe('p4ss');
    const s = await vault.save({ key: 'cf:acc1', name: 'Renamed', login: 'me@x.com', note: 'n', totp: '' });
    expect(s.entries?.[0]).toMatchObject({ name: 'Renamed', hasTotp: false, hasPassword: true });
    await expect(vault.save({ ...entry, totp: 'not base32!' })).rejects.toThrow('vault_bad_totp');
    await expect(vault.save({ ...entry, key: 'zz:1' })).rejects.toThrow('vault_bad_entry');
  });

  it('copyFrom: a second account of one login takes its password and TOTP', async () => {
    await create();
    await vault.save({ ...entry, note: 'backup codes' });
    const s = await vault.save({ key: 'cf:acc2', name: 'Second', login: 'me@x.com' }, 'cf:acc1');
    // The login's password and 2FA — never the other entry's note (it may hold that account's codes).
    expect(s.entries?.find((e) => e.key === 'cf:acc2')).toMatchObject({
      hasPassword: true,
      hasTotp: true,
      hasNote: false,
    });
    expect(await vault.secret('cf:acc2', 'password')).toBe('p4ss');
    await expect(vault.save({ key: 'cf:acc3', name: 'x', login: '', note: '' }, 'cf:none')).rejects.toThrow(
      'vault_no_entry',
    );
  });

  it('remove', async () => {
    await create();
    await vault.save(entry);
    expect((await vault.remove('cf:acc1')).entries).toEqual([]);
    await expect(vault.remove('cf:acc1')).rejects.toThrow('vault_no_entry');
  });

  it('unlock: a key that does not open the vault, a reused, old or missing ticket — refused', async () => {
    await create();
    await vault.lock();
    let start = await vault.begin();
    await expect(vault.unlock(start.ticket, toBase64(randomBytes(32)))).rejects.toThrow('vault_wrong');
    // The ticket was taken by that try.
    const dek = toBase64(await unwrapDek(kek, start.wrapper, start.vaultId));
    await expect(vault.unlock(start.ticket, dek)).rejects.toThrow('vault_ticket');
    start = await vault.begin();
    now += 2 * 60_000 + 1;
    await expect(vault.unlock(start.ticket, dek)).rejects.toThrow('vault_ticket');
    await expect(vault.unlock('made-up', dek)).rejects.toThrow('vault_ticket');
    expect((await vault.status()).unlocked).toBe(false);
  });

  it('FR-VAULT-5: from the 5th failed try the next waits 1, 2, 4… s, at most 5 min; a success resets', async () => {
    await create();
    await vault.lock();
    for (let i = 0; i < 5; i++) await vault.begin(); // five starts, no success
    expect((await vault.status()).waitMs).toBe(1000);
    await expect(vault.begin()).rejects.toThrow('vault_wait:1000');
    now += 1000;
    await vault.begin();
    await expect(vault.begin()).rejects.toThrow('vault_wait:2000');
    expect(waitFor({ tries: 30, lastTry: 0 }, 0)).toBe(5 * 60_000);
    now += 2000;
    await unlock();
    expect((await vault.status()).waitMs).toBe(0);
    // The count lives with the container, not in the session: a restart does not reset it.
    expect(secrets.get('vault-meta')).toMatchObject({ tries: 0 });
  });

  it('FR-VAULT-2: auto-lock after the chosen time without use; use moves it; 0 — never', async () => {
    await create();
    await vault.setAutoLock(1);
    now += 50_000;
    await vault.save(entry); // use
    now += 50_000;
    expect((await vault.status()).unlocked).toBe(true); // status is not use
    now += 10_001;
    await vault.sweep();
    expect(await hold.get()).toEqual({});
    expect((await vault.status()).unlocked).toBe(false);
    await unlock();
    await vault.setAutoLock(0);
    now += 365 * 24 * 3600_000;
    expect((await vault.status()).unlocked).toBe(true);
    await expect(vault.setAutoLock(7 as never)).rejects.toThrow('vault_bad_autolock');
  });

  it('Lock wins over a request in flight: the key is not written back after it', async () => {
    await create();
    await vault.save(entry);
    let open = () => {};
    gate = new Promise((r) => {
      open = r;
    });
    const copying = vault.secret('cf:acc1', 'password'); // reads the hold, then waits on storage
    const locking = vault.lock();
    open();
    gate = Promise.resolve();
    expect(await copying).toBe('p4ss');
    expect((await locking).unlocked).toBe(false);
    expect(await hold.get()).toEqual({});
  });

  it('the TOTP code is not use (the panel refreshes it); a note comes only on request', async () => {
    await create();
    await vault.setAutoLock(1);
    await vault.save({ ...entry, note: 'backup 1234' });
    const s = await vault.status();
    expect(s.entries?.[0]?.hasNote).toBe(true);
    expect(JSON.stringify(s)).not.toContain('backup 1234');
    expect(await vault.secret('cf:acc1', 'note')).toBe('backup 1234');
    for (let i = 0; i < 2; i++) {
      now += 20_000;
      await vault.code('cf:acc1');
    }
    now += 20_001; // 60 s since the last use: the codes in between did not count
    expect((await vault.status()).unlocked).toBe(false);
  });

  it('a change that would make the vault unreadable is refused before it is written', async () => {
    await create();
    const before = structuredClone(secrets.get('vault'));
    const huge = { ...entry, key: 'cf:big', name: 'x'.repeat(201) };
    await expect(vault.save(huge)).rejects.toThrow('vault_bad_entry');
    expect(secrets.get('vault')).toEqual(before);
  });

  it('a status asked through the router does not drop the ticket of a begin queued after it', async () => {
    await create();
    await vault.setAutoLock(1);
    now += 61_000; // expired, not swept yet: the status locks it on the way
    const status = vault.handle({ type: 'VAULT_STATUS' });
    const start = vault.begin();
    await status;
    const { vaultId, wrapper, ticket } = await start;
    const dek = toBase64(await unwrapDek(kek, wrapper, vaultId));
    expect(await vault.handle({ type: 'VAULT_UNLOCK', ticket, dek })).toMatchObject({ unlocked: true });
  });

  it('a clock set back locks; a clock set forward never waits past 5 minutes', async () => {
    await create();
    await vault.setAutoLock(60);
    now -= 3600_000;
    expect((await vault.status()).unlocked).toBe(false);
    expect(waitFor({ tries: 5, lastTry: now + 86_400_000 }, now)).toBe(5 * 60_000);
  });

  it('auto-lock survives a service-worker restart: a new Vault over the same session and store', async () => {
    await create();
    await vault.setAutoLock(5);
    const kept = hold;
    make(kept);
    expect((await vault.status()).unlocked).toBe(true);
    now += 5 * 60_000;
    make(kept);
    await vault.sweep();
    expect(await kept.get()).toEqual({});
  });

  it('fail-closed: a session write that fails locks the vault', async () => {
    await create();
    const inner = hold;
    let fail = false;
    make({
      get: () => inner.get(),
      set: async (h) => {
        if (fail && h.dek) throw new Error('session write');
        await inner.set(h);
      },
    });
    fail = true;
    await expect(vault.secret('cf:acc1', 'password')).rejects.toThrow('session write');
    expect(await inner.get()).toEqual({});
  });

  it('FR-VAULT-6: a new master password — a new key; the old one opens nothing', async () => {
    await create();
    await vault.save(entry);
    const { vaultId, wrapper, ticket } = await vault.begin();
    const oldDek = await unwrapDek(kek, wrapper, vaultId);
    const newKek = randomBytes(32);
    const newDek = randomBytes(32);
    const s = await vault.rekey(
      ticket,
      toBase64(oldDek),
      await wrapDek(newKek, newDek, vaultId, KDF),
      toBase64(newDek),
    );
    expect(s.entries).toHaveLength(1);
    await vault.lock();
    await expect(unlock(kek)).rejects.toThrow(); // the old password's key no longer unwraps
    expect((await unlock(newKek)).entries).toHaveLength(1);
    expect(await vault.secret('cf:acc1', 'password')).toBe('p4ss');
    expect(fromBase64((await hold.get()).dek as string)).toEqual(newDek);
  });

  it('FR-VAULT-6: "Forgot the password" deletes the vault', async () => {
    await create();
    await vault.lock();
    expect(await vault.destroy()).toEqual({ exists: false, unlocked: false, autoLock: 15, waitMs: 0 });
    expect(secrets.has('vault')).toBe(false);
  });

  it('FR-VAULT-8: a file vault is added only where none is', async () => {
    await create();
    await vault.save(entry);
    const c = await vault.exportContainer();
    const other = secrets;
    secrets = new Map();
    make();
    expect(await vault.importContainer({ format: 'x' })).toBe('invalid');
    expect(await vault.importContainer(c)).toBe('imported');
    expect((await unlock()).entries).toHaveLength(1);
    // Another vault over this one: kept, and the stored container is not touched.
    const mine = structuredClone(secrets.get('vault'));
    const theirs = { ...(c as object), vaultId: newVaultId() };
    expect(await vault.importContainer(theirs)).toBe('kept');
    expect(secrets.get('vault')).toEqual(mine);
    secrets = other;
  });

  it('sessionHold: an empty hold is removed, not written', async () => {
    const area: Record<string, unknown> = {};
    const h = sessionHold({
      get: async (k) => (k in area ? { [k]: area[k] } : {}),
      set: async (items) => {
        Object.assign(area, items);
      },
      remove: async (k) => {
        delete area[k];
      },
    });
    await h.set({ dek: 'x', vaultId: 'v', lastUse: 1 });
    expect(await h.get()).toEqual({ dek: 'x', vaultId: 'v', lastUse: 1 });
    await h.set({});
    expect(area).toEqual({});
  });
});
