// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { memoryHold, Vault } from '@/background/vault';
import { mountVault, type VaultUi } from '@/panel/vault';
import type { KdfRunner } from '@/panel/vault-kdf';
import { newKdf, newVaultId, randomBytes, toBase64, unwrapDek, VaultAuthError, wrapDek } from '@/shared/vault/crypto';
import { tooShort } from '@/shared/vault/kdf-ops';

/**
 * The panel against the real background vault (messages go to Vault.handle); only the KDF is fast here:
 * SHA-256 of the password stands for Argon2id (the worker's own code is tested in vault-crypto).
 */
const kekOf = async (password: string) =>
  new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(password)));
const fastKdf: KdfRunner = async (req) => {
  try {
    if (req.op === 'create') {
      if (tooShort(req.password)) return { op: 'error', error: 'short' };
      const vaultId = newVaultId();
      const dek = randomBytes(32);
      const kdf = newKdf();
      return {
        op: 'create',
        vaultId,
        wrapper: await wrapDek(await kekOf(req.password), dek, vaultId, kdf),
        dek: toBase64(dek),
      };
    }
    if (req.op === 'unwrap') {
      return { op: 'unwrap', dek: toBase64(await unwrapDek(await kekOf(req.password), req.wrapper, req.vaultId)) };
    }
    const old = await unwrapDek(await kekOf(req.password), req.wrapper, req.vaultId);
    const newDek = randomBytes(32);
    const wrapper = await wrapDek(await kekOf(req.newPassword), newDek, req.vaultId, newKdf());
    return { op: 'rekey', dek: toBase64(old), wrapper, newDek: toBase64(newDek) };
  } catch (e) {
    return { op: 'error', error: e instanceof VaultAuthError ? 'wrong' : 'failed' };
  }
};

const B32 = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
const PASSWORD = 'master password';
let background: Vault;
let clipboard: string[];
let changed: number;
let root: HTMLElement;
let ui: VaultUi;
/** Sees each message before the background does (counts, or holds one back). */
let onSend: ((m: Parameters<Vault['handle']>[0]) => Promise<void> | void) | undefined;

const flush = () => new Promise((r) => setTimeout(r, 0));
async function settle() {
  for (let i = 0; i < 30; i++) await flush();
}
const drawerText = () => root.querySelector('dialog')?.textContent ?? '';
const drawer = () => ({
  title: root.querySelector('.drawer__title')?.textContent ?? '',
  subtitle: root.querySelector('.drawer__subtitle')?.textContent ?? '',
});
const button = (label: string) =>
  [...root.querySelectorAll<HTMLButtonElement>('dialog button')].find((b) => b.textContent?.trim() === label);
const input = (id: string) => root.querySelector<HTMLInputElement>(`#${id}`) as HTMLInputElement;
const type = (id: string, value: string) => {
  const i = input(id);
  i.value = value;
  i.dispatchEvent(new Event('input'));
};

beforeEach(() => {
  const store = new Map<string, unknown>();
  background = new Vault({
    secrets: {
      get: async <T>(k: string) => structuredClone(store.get(k)) as T | undefined,
      set: async (k, v) => void store.set(k, structuredClone(v)),
      delete: async (k) => void store.delete(k),
    },
    hold: memoryHold(),
    now: Date.now,
  });
  clipboard = [];
  changed = 0;
  onSend = undefined;
  vi.stubGlobal('browser', {
    i18n: { getMessage: (key: string, subs?: string[]) => (subs ? `${key}:${subs.join('|')}` : key) },
    runtime: {
      sendMessage: async (m: Parameters<Vault['handle']>[0]) => {
        await onSend?.(m);
        try {
          return { data: await background.handle(structuredClone(m)) };
        } catch (e) {
          return { error: e instanceof Error ? e.message : String(e) };
        }
      },
    },
  });
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText: async (s: string) => void clipboard.push(s) },
  });
  root = document.createElement('div');
  document.body.append(root);
  ui = mountVault(root, () => changed++, fastKdf);
});

afterEach(() => {
  // Closing stops the entry's 2FA timer: left running it would ask the next test's stub for codes.
  closeDrawer();
  root.remove();
  vi.unstubAllGlobals();
});

async function createVault() {
  ui.button.click();
  await settle();
  type('vault-new', PASSWORD);
  type('vault-new-again', PASSWORD);
  button('vaultCreate')?.click();
  await settle();
}

describe('vault panel (FR-VAULT-7)', () => {
  it('create: the minimum and the repeat are checked; then the vault is open and empty', async () => {
    ui.button.click();
    await settle();
    expect(ui.button.dataset.state).toBe('none');
    expect(drawerText()).toContain('vaultNoRecovery');
    type('vault-new', 'short');
    type('vault-new-again', 'short');
    button('vaultCreate')?.click();
    await settle();
    expect(drawerText()).toContain('vaultErr_short:10');
    type('vault-new', PASSWORD);
    type('vault-new-again', 'something else');
    button('vaultCreate')?.click();
    await settle();
    expect(drawerText()).toContain('vaultErr_mismatch');
    type('vault-new-again', PASSWORD);
    button('vaultCreate')?.click();
    await settle();
    expect(ui.button.dataset.state).toBe('open');
    expect(drawerText()).toContain('vaultEmpty');
    expect(changed).toBeGreaterThan(0);
  });

  it('a login is added from its row; the panel shows the code, copies the password, never shows it', async () => {
    // No vault yet: the row's button is there all the same; it creates the vault, then goes on to the login.
    const row = ui.entryButton('cf:acc1', 'Main');
    root.append(row);
    expect(row.getAttribute('aria-label')).toBe('vaultEntry:Main');
    row.click();
    await settle();
    type('vault-new', PASSWORD);
    type('vault-new-again', PASSWORD);
    button('vaultCreate')?.click();
    await settle();
    expect(drawer().title).toBe('vaultEntryAdd:Main');
    expect(row.getAttribute('aria-label')).toBe('vaultEntryAdd:Main'); // repainted by itself
    expect(row.dataset.has).toBe('false');
    type('vault-login', 'me@x.com');
    type('vault-password', 'p4ss-word');
    type('vault-totp', `otpauth://totp/Cloudflare:me?secret=${B32}&issuer=Cloudflare`);
    button('vaultSave')?.click();
    await settle();
    expect(drawerText()).toContain('me@x.com');
    expect(root.querySelector('.vault-code')?.textContent).toMatch(/^\d{3} \d{3}$/);
    expect(root.innerHTML).not.toContain('p4ss-word');
    expect(root.innerHTML).not.toContain(B32);
    const copy = root.querySelector<HTMLButtonElement>('button[aria-label="actionCopy:vaultPasswordField"]');
    copy?.click();
    await settle();
    expect(clipboard).toEqual(['p4ss-word']);
    expect(root.innerHTML).not.toContain('p4ss-word');
    expect(row.dataset.has).toBe('true');
    expect(row.getAttribute('aria-label')).toBe('vaultEntryOpen:Main');
  });

  it('a locked vault: the row’s button unlocks, then opens that login; a known login starts a new one', async () => {
    await createVault();
    button('vaultLock')?.click();
    await settle();
    closeDrawer();
    const row = ui.entryButton('g:1234567890', 'admin', 'admin@example.com');
    root.append(row);
    expect(row.getAttribute('aria-label')).toBe('vaultEntry:admin');
    row.click();
    await settle();
    type('vault-pass', PASSWORD);
    button('vaultUnlock')?.click();
    await settle();
    expect(drawer().title).toBe('vaultEntryAdd:admin');
    expect(drawer().subtitle).toBe('Google');
    expect(input('vault-login').value).toBe('admin@example.com');
    button('vaultSave')?.click();
    await settle();
    expect((await background.status()).entries?.[0]).toMatchObject({ key: 'g:1234567890', login: 'admin@example.com' });
  });

  it('a second account takes the first one’s password and 2FA ("same login as")', async () => {
    await createVault();
    (ui.entryButton('cf:acc1', 'Main') as HTMLButtonElement).click();
    await settle();
    type('vault-login', 'me@x.com');
    type('vault-password', 'p4ss-word');
    type('vault-totp', B32);
    button('vaultSave')?.click();
    await settle();
    (ui.entryButton('cf:acc2', 'Second') as HTMLButtonElement).click();
    await settle();
    // The project's value selector, not a native <select> (StyleGuide).
    expect(root.querySelector('dialog select')).toBeNull();
    root.querySelector<HTMLButtonElement>('[aria-labelledby^="vault-same-label"]')?.click();
    root.querySelector<HTMLButtonElement>('[role="option"][data-value="cf:acc1"]')?.click();
    expect(input('vault-login').value).toBe('me@x.com');
    button('vaultSave')?.click();
    await settle();
    expect(await background.secret('cf:acc2', 'password')).toBe('p4ss-word');
    expect(root.querySelector('.vault-code')).not.toBeNull();
  });

  it('lock turns the row buttons back to "in the vault"; a wrong password is said; the right one opens', async () => {
    await createVault();
    const row = ui.entryButton('cf:acc1', 'Main');
    root.append(row);
    button('vaultLock')?.click();
    await settle();
    expect(ui.button.dataset.state).toBe('locked');
    expect(row.getAttribute('aria-label')).toBe('vaultEntry:Main');
    type('vault-pass', 'not the password');
    button('vaultUnlock')?.click();
    await settle();
    expect(drawerText()).toContain('vaultErr_wrong');
    type('vault-pass', PASSWORD);
    button('vaultUnlock')?.click();
    await settle();
    expect(ui.button.dataset.state).toBe('open');
    expect(row.getAttribute('aria-label')).toBe('vaultEntryAdd:Main');
  });

  it('change the master password: the old one no longer opens', async () => {
    await createVault();
    button('vaultChange')?.click();
    await settle();
    type('vault-current', PASSWORD);
    type('vault-next', 'a new master password');
    type('vault-next-again', 'a new master password');
    button('vaultChange')?.click();
    await settle();
    expect(drawerText()).toContain('vaultChanged');
    button('vaultLock')?.click();
    await settle();
    type('vault-pass', PASSWORD);
    button('vaultUnlock')?.click();
    await settle();
    expect(drawerText()).toContain('vaultErr_wrong');
    type('vault-pass', 'a new master password');
    button('vaultUnlock')?.click();
    await settle();
    expect(ui.button.dataset.state).toBe('open');
  });

  it('auto-lock is picked in the project’s value selector, not a native <select>', async () => {
    await createVault();
    expect(root.querySelector('dialog select')).toBeNull();
    root.querySelector<HTMLButtonElement>('[aria-labelledby^="vault-autolock-label"]')?.click();
    root.querySelector<HTMLButtonElement>('[role="option"][data-value="5"]')?.click();
    await settle();
    expect((await background.status()).autoLock).toBe(5);
  });

  it('a mismatch is said in its own words', async () => {
    ui.button.click();
    await settle();
    type('vault-new', PASSWORD);
    type('vault-new-again', 'something else');
    button('vaultCreate')?.click();
    await settle();
    expect(errorText()).toBe('vaultErr_mismatch');
  });
});

/** The error line now shown in the drawer. */
const errorText = () => root.querySelector('dialog .error:not([hidden])')?.textContent ?? '';
const closeDrawer = () => root.querySelector<HTMLButtonElement>('.drawer__header button')?.click();
function remount(kdf: KdfRunner) {
  closeDrawer();
  root.remove();
  root = document.createElement('div');
  document.body.append(root);
  ui = mountVault(root, () => changed++, kdf);
}
/** A login with a password, a 2FA secret and a note, saved from its row; the entry is then open. */
async function addLogin(note = 'backup codes 1111 2222') {
  (ui.entryButton('cf:acc1', 'Main') as HTMLButtonElement).click();
  await settle();
  type('vault-login', 'me@x.com');
  type('vault-password', 'p4ss-word');
  type('vault-totp', B32);
  root.querySelector<HTMLTextAreaElement>('#vault-note')!.value = note;
  button('vaultSave')?.click();
  await settle();
}

describe('vault panel — leaving, locking, repeating (review of FR-VAULT-7)', () => {
  it('a create left mid-derivation makes no vault: the form opened again makes it under its own password', async () => {
    // The first derivation is held back and ignores the signal: the panel itself must not use it.
    let release = () => {};
    let calls = 0;
    remount(async (req, progress) => {
      calls++;
      if (calls === 1) await new Promise<void>((r) => (release = r));
      return fastKdf(req, progress);
    });
    ui.button.click();
    await settle();
    type('vault-new', 'first password A');
    type('vault-new-again', 'first password A');
    button('vaultCreate')?.click();
    await settle();
    closeDrawer();
    ui.button.click();
    await settle();
    type('vault-new', 'second password B');
    type('vault-new-again', 'second password B');
    release(); // A's derivation ends while form B is on screen
    await settle();
    expect((await background.status()).exists).toBe(false);
    expect(input('vault-new').value).toBe('second password B');
    button('vaultCreate')?.click();
    await settle();
    expect(drawerText()).toContain('vaultEmpty'); // B's vault is open, no error over it
    expect(errorText()).toBe('');
    await background.lock();
    await ui.refresh();
    type('vault-pass', 'first password A');
    button('vaultUnlock')?.click();
    await settle();
    expect(errorText()).toBe('vaultErr_wrong');
    type('vault-pass', 'second password B');
    button('vaultUnlock')?.click();
    await settle();
    expect(ui.button.dataset.state).toBe('open');
  });

  it('Enter pressed again while unlocking starts no second unlock (one ticket, one try)', async () => {
    await createVault();
    button('vaultLock')?.click();
    await settle();
    const begins: string[] = [];
    onSend = (m) => {
      if (m.type === 'VAULT_BEGIN') begins.push(m.type);
    };
    type('vault-pass', PASSWORD);
    const enter = (repeat: boolean) =>
      input('vault-pass').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', repeat }));
    enter(false);
    enter(true);
    enter(false);
    await settle();
    expect(begins).toHaveLength(1);
    expect(ui.button.dataset.state).toBe('open');
  });

  it('the 2FA timer does not start for an entry left before its first code came', async () => {
    await createVault();
    await addLogin();
    button('vaultEdit')?.click(); // leave the entry: its timer stops
    await settle();
    let release = () => {};
    let codes = 0;
    onSend = async (m) => {
      if (m.type !== 'VAULT_CODE') return;
      codes++;
      await new Promise<void>((r) => (release = r));
    };
    const interval = vi.spyOn(globalThis, 'setInterval');
    (ui.entryButton('cf:acc1', 'Main') as HTMLButtonElement).click();
    await settle();
    expect(codes).toBe(1);
    button('vaultEdit')?.click(); // left while the code is on its way
    release();
    await settle();
    expect(interval).not.toHaveBeenCalled();
    interval.mockRestore();
  });

  it('closing the drawer leaves no shown note and no typed password in the page', async () => {
    await createVault();
    await addLogin('backup codes 1111 2222');
    button('vaultShowNote')?.click();
    await settle();
    expect(root.innerHTML).toContain('backup codes 1111 2222');
    closeDrawer();
    expect(root.innerHTML).not.toContain('backup codes 1111 2222');
    await background.lock();
    await ui.refresh();
    ui.button.click();
    await settle();
    type('vault-pass', 'typed but not sent');
    closeDrawer();
    expect(root.querySelector('#vault-pass')).toBeNull();
  });

  it('a vault locked meanwhile: an action on the open entry takes the drawer to the unlock form', async () => {
    await createVault();
    await addLogin();
    await background.lock(); // auto-lock: the panel is not told
    button('vaultShowNote')?.click();
    await settle();
    expect(root.querySelector('#vault-pass')).not.toBeNull();
    expect(ui.button.dataset.state).toBe('locked');
    expect(ui.entryButton('cf:acc1', 'Main').getAttribute('aria-label')).toBe('vaultEntry:Main');
  });

  it('a password change left mid-derivation changes nothing: the old password still opens', async () => {
    let release = () => {};
    remount(async (req, progress) => {
      if (req.op === 'rekey') await new Promise<void>((r) => (release = r));
      return fastKdf(req, progress);
    });
    await createVault();
    button('vaultChange')?.click();
    await settle();
    type('vault-current', PASSWORD);
    type('vault-next', 'a new master password');
    type('vault-next-again', 'a new master password');
    button('vaultChange')?.click();
    await settle();
    closeDrawer();
    release();
    await settle();
    await background.lock();
    await ui.refresh();
    ui.button.click();
    await settle();
    type('vault-pass', PASSWORD);
    button('vaultUnlock')?.click();
    await settle();
    expect(ui.button.dataset.state).toBe('open');
  });

  it('an entry and the whole vault are deleted only after the confirmation', async () => {
    await createVault();
    await addLogin();
    root.querySelector<HTMLButtonElement>('dialog button[aria-label="vaultRemove"]')?.click();
    await settle();
    document.querySelector<HTMLButtonElement>('[data-confirm]')?.click();
    await settle();
    expect((await background.status()).entries).toEqual([]);
    expect(drawerText()).toContain('vaultEmpty');
    button('vaultDestroy')?.click();
    await settle();
    const cancel = [...document.querySelectorAll<HTMLButtonElement>('.dialog button')].find(
      (b) => b.textContent === 'actionCancel',
    );
    cancel?.click();
    await settle();
    expect(cancel).toBeDefined();
    expect((await background.status()).exists).toBe(true); // cancelled: kept
    button('vaultDestroy')?.click();
    await settle();
    document.querySelector<HTMLButtonElement>('[data-confirm]')?.click();
    await settle();
    expect((await background.status()).exists).toBe(false);
    expect(ui.button.dataset.state).toBe('none');
    expect(root.querySelector('#vault-new')).not.toBeNull();
  });

  it('the note can be removed alone; empty fields keep the stored password and 2FA', async () => {
    await createVault();
    await addLogin('old codes');
    button('vaultEdit')?.click();
    await settle();
    root.querySelector<HTMLInputElement>('#vault-note-drop')!.checked = true;
    button('vaultSave')?.click();
    await settle();
    const [e] = (await background.status()).entries ?? [];
    expect(e).toMatchObject({ hasNote: false, hasPassword: true, hasTotp: true });
    button('vaultEdit')?.click();
    await settle();
    root.querySelector<HTMLInputElement>('#vault-password-drop')!.checked = true;
    button('vaultSave')?.click();
    await settle();
    const [after] = (await background.status()).entries ?? [];
    expect(after).toMatchObject({ hasNote: false, hasPassword: false, hasTotp: true });
  });

  it('the copy buttons say "copied" and come back', async () => {
    await createVault();
    await addLogin();
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    try {
      const copy = root.querySelector<HTMLButtonElement>('button[aria-label="actionCopy:vaultPasswordField"]');
      copy?.click();
      for (let i = 0; i < 30; i++) await vi.advanceTimersByTimeAsync(0);
      expect(copy?.getAttribute('aria-label')).toBe('copyDone');
      await vi.advanceTimersByTimeAsync(2000);
      expect(copy?.getAttribute('aria-label')).toBe('actionCopy:vaultPasswordField');
    } finally {
      vi.useRealTimers();
    }
  });
});
