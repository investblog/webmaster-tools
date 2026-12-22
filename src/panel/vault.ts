/**
 * The logins vault in the panel — docs/spec.md FR-VAULT-7, ADR-0017. A button in the Find tab's bar
 * opens the vault's drawer (create / unlock / list, lock, auto-lock, change or forget the password); a
 * person button on each Cloudflare account and Namecheap connection opens its login. The master password
 * goes only to a KDF worker; a password reaches the panel only for the clipboard, a note on request.
 */

import { el } from '@shared/dom';
import { t } from '@shared/i18n';
import { icon, withIcon } from '@shared/icons';
import { type AutoLock, send, type VaultStatus } from '@shared/messaging';
import type { EntryView } from '@shared/vault/entries';
import { MIN_MASTER, tooShort } from '@shared/vault/kdf-ops';
import { COPIED_MS, copyButton } from './copy';
import { confirmWarning } from './dialog';
import { createDrawer } from './drawer';
import { createSelector } from './selector';
import { type KdfRunner, workerKdf } from './vault-kdf';

const AUTO_LOCK: AutoLock[] = [1, 5, 15, 60, 0];

/** Where each kind of account signs in (FR-VAULT-7: "how to log in"), and its name. */
const SIGN_IN: Record<string, string> = {
  cf: 'https://dash.cloudflare.com/login',
  nc: 'https://www.namecheap.com/myaccount/login/',
  g: 'https://accounts.google.com/',
};
const KIND_NAME: Record<string, string> = { cf: 'Cloudflare', nc: 'Namecheap', g: 'Google' };
const kindOf = (key: string) => key.slice(0, key.indexOf(':'));

export interface VaultUi {
  /** The bar button: opens the vault's drawer. */
  button: HTMLButtonElement;
  /**
   * A connection's login button, shown whatever the vault's state: with no vault or a locked one it
   * creates or unlocks first, then goes on to this login. It follows the status by itself (green when a
   * login is saved). `login`: a known login to start a new entry with (a Google account's address).
   */
  entryButton(key: string, name: string, login?: string): HTMLButtonElement;
  /** Reads the status again (a tab visit). */
  refresh(): Promise<void>;
}

/** An error from the background or the worker, as a sentence. */
export function vaultError(e: unknown): string {
  const code = e instanceof Error ? e.message : String(e);
  const wait = /^vault_wait:(\d+)$/.exec(code);
  if (wait) return t('vaultErr_wait', String(Math.ceil(Number(wait[1]) / 1000)));
  if (code === 'vault_short') return t('vaultErr_short', String(MIN_MASTER));
  const known = [
    'vault_locked',
    'vault_wrong',
    'vault_ticket',
    'vault_bad_totp',
    'vault_bad_entry',
    'vault_exists',
    'vault_mismatch',
    'vault_none',
    'vault_no_entry',
    'vault_failed',
  ];
  return known.includes(code) ? t(`vaultErr_${code.slice('vault_'.length)}`) : t('vaultErr_other', code);
}

/** §8 "Копирование": the button says, for a moment, that the value is on the clipboard (or was refused). */
function copied(button: HTMLButtonElement, ok: boolean): void {
  button.dataset.name ??= button.getAttribute('aria-label') ?? '';
  const name = button.dataset.name;
  const label = t(ok ? 'copyDone' : 'copyFailed');
  button.setAttribute('aria-label', label);
  button.title = label;
  button.replaceChildren(icon(ok ? 'check' : 'copy'));
  button.dataset.copied = ok ? 'ok' : 'error';
  setTimeout(() => {
    button.setAttribute('aria-label', name);
    button.title = name;
    button.replaceChildren(icon('copy'));
    delete button.dataset.copied;
  }, COPIED_MS);
}

const copyIcon = (what: string) =>
  el(
    'button',
    { type: 'button', class: 'btn-icon copy-btn', 'aria-label': t('actionCopy', what), title: t('actionCopy', what) },
    icon('copy'),
  );

/** A password field with its show/hide button (FR-SET-6's pattern). */
function secretInput(id: string, autocomplete: string): { input: HTMLInputElement; node: HTMLElement } {
  const input = el('input', { type: 'password', id, autocomplete, spellcheck: 'false' });
  const button = el('button', { type: 'button', class: 'btn-icon reveal-btn' });
  const paint = (shown: boolean) => {
    input.type = shown ? 'text' : 'password';
    const label = t(shown ? 'actionHidePassword' : 'actionShowPassword');
    button.setAttribute('aria-label', label);
    button.setAttribute('aria-pressed', String(shown));
    button.title = label;
    button.replaceChildren(icon(shown ? 'eye-off' : 'eye'));
  };
  paint(false);
  button.addEventListener('click', () => paint(input.type === 'password'));
  return { input, node: el('div', { class: 'copyable' }, input, button) };
}

/** A labelled control; a value selector (no native <select>, StyleGuide) is named by `<id>-label`. */
const field = (id: string, label: string, control: HTMLElement, help?: string) =>
  el(
    'div',
    { class: 'vault-field' },
    el('label', control.matches('input, textarea') ? { for: id } : { id: `${id}-label` }, label),
    control,
    ...(help ? [el('p', { class: 'muted vault-help' }, help)] : []),
  );

export function mountVault(host: HTMLElement, onChange: () => void = () => {}, kdf: KdfRunner = workerKdf): VaultUi {
  let status: VaultStatus | null = null;
  /** The view's timer (the TOTP countdown); stopped whenever the view changes or the drawer closes. */
  let timer: ReturnType<typeof setInterval> | undefined;
  const stop = () => {
    clearInterval(timer);
    timer = undefined;
  };
  /**
   * The current view's life. A new view or a closed drawer ends it: its runs stop where they are (a
   * create finished after the user left is not shown over another form), its worker ends, its timer too.
   */
  let life = new AbortController();
  const endView = () => {
    life.abort();
    life = new AbortController();
    stop();
  };

  const button = el('button', { type: 'button', class: 'btn-icon vault-btn' }, icon('key'));
  // Closed: nothing of the view stays in the page — no typed password, no shown note.
  const drawer = createDrawer(
    () => {
      endView();
      drawer.body.replaceChildren();
      drawer.footer.replaceChildren();
    },
    () => button,
  );
  host.append(drawer.root);

  const paintButton = () => {
    const label = t(
      !status?.exists ? 'vaultButtonNone' : status.unlocked ? 'vaultButtonUnlocked' : 'vaultButtonLocked',
    );
    button.setAttribute('aria-label', label);
    button.title = label;
    button.dataset.state = !status?.exists ? 'none' : status.unlocked ? 'open' : 'locked';
  };
  paintButton();

  /** A new status: the bar button, the rows' login buttons and an open list follow it. */
  const take = (s: VaultStatus) => {
    const was = status?.unlocked;
    status = s;
    paintButton();
    paintEntries();
    onChange();
    // Locked meanwhile (auto-lock, another panel): an open entry or list shows the unlock form.
    if (drawer.isOpen && was && !s.unlocked) showMain();
  };

  const errorLine = () => el('p', { class: 'error', role: 'alert', hidden: '' });
  const fail = (line: HTMLElement, e: unknown) => {
    line.textContent = vaultError(e);
    line.hidden = false;
  };

  /**
   * Runs `fn` with the form's buttons off; errors go to `line`. A vault found locked meanwhile (auto-lock)
   * is read again, which takes the open drawer to the unlock form and the rows' buttons away.
   */
  async function busy(buttons: HTMLButtonElement[], line: HTMLElement, fn: () => Promise<void>) {
    line.hidden = true;
    for (const b of buttons) b.disabled = true;
    try {
      await fn();
    } catch (e) {
      if (e instanceof Error && e.message === 'vault_left') return;
      fail(line, e);
      if (e instanceof Error && e.message === 'vault_locked') void refresh();
    } finally {
      for (const b of buttons) b.disabled = false;
    }
  }

  const progressLine = () => el('p', { class: 'muted', role: 'status' });
  const progress = (line: HTMLElement) => (done: number) => {
    line.textContent = t('vaultWorking', String(Math.round(done * 100)));
  };

  /** Builds a view; returns its life's signal, for the runs and timers that belong to it. */
  function view(title: string, subtitle: string, body: HTMLElement[], footer: HTMLElement[] = []): AbortSignal {
    endView();
    drawer.title.textContent = title;
    drawer.subtitle.textContent = subtitle;
    drawer.body.replaceChildren(...body);
    drawer.footer.replaceChildren(...footer);
    return life.signal;
  }

  /** Ends a run whose view is gone: nothing it would show or save after that point happens. */
  const still = (signal: AbortSignal) => {
    if (signal.aborted) throw new Error('vault_left');
  };

  /** `after`: where to go once made (the login a row's button was opened for); else the list. */
  function showCreate(after?: () => void): void {
    const pass = secretInput('vault-new', 'new-password');
    const again = secretInput('vault-new-again', 'new-password');
    const line = errorLine();
    const working = progressLine();
    const create = el('button', { type: 'button', class: 'btn btn--primary' }, t('vaultCreate'));
    create.addEventListener('click', () =>
      busy([create], line, async () => {
        if (tooShort(pass.input.value)) throw new Error('vault_short');
        if (pass.input.value !== again.input.value) throw new Error('vault_mismatch');
        const made = await kdf({ op: 'create', password: pass.input.value }, progress(working), signal);
        // Left meanwhile (Escape, another view): no vault is made from this form.
        still(signal);
        working.textContent = '';
        if (made.op !== 'create') throw new Error(made.op === 'error' ? `vault_${made.error}` : 'vault_failed');
        take(await send({ type: 'VAULT_CREATE', vaultId: made.vaultId, wrapper: made.wrapper, dek: made.dek }));
        still(signal);
        (after ?? showMain)();
      }),
    );
    const signal = view(
      t('vaultTitle'),
      '',
      [
        el('p', {}, t('vaultCreateIntro')),
        el('p', { class: 'warning' }, t('vaultNoRecovery')),
        field('vault-new', t('vaultPassword', String(MIN_MASTER)), pass.node),
        field('vault-new-again', t('vaultPasswordAgain'), again.node),
        working,
        line,
      ],
      [create],
    );
    pass.input.focus();
  }

  /** The two-step unlock (FR-VAULT-4): the ticket, the worker, the key — or the wait (FR-VAULT-5). */
  async function unlockWith(password: string, report: (done: number) => void, signal: AbortSignal): Promise<void> {
    const start = await send({ type: 'VAULT_BEGIN' });
    const r = await kdf({ op: 'unwrap', password, vaultId: start.vaultId, wrapper: start.wrapper }, report, signal);
    still(signal);
    if (r.op !== 'unwrap') throw new Error(r.op === 'error' ? `vault_${r.error}` : 'vault_failed');
    take(await send({ type: 'VAULT_UNLOCK', ticket: start.ticket, dek: r.dek }));
  }

  function showUnlock(after?: () => void): void {
    const pass = secretInput('vault-pass', 'current-password');
    const line = errorLine();
    const working = progressLine();
    const open = el('button', { type: 'button', class: 'btn btn--primary' }, t('vaultUnlock'));
    const go = () =>
      busy([open], line, async () => {
        await unlockWith(pass.input.value, progress(working), signal);
        still(signal);
        working.textContent = '';
        (after ?? showMain)();
      }).then(() => {
        working.textContent = '';
      });
    open.addEventListener('click', () => void go());
    // One run at a time: a second start would replace the first one's ticket and fail both (FR-VAULT-4).
    pass.input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.repeat && !open.disabled) void go();
    });
    const forgot = el('button', { type: 'button', class: 'btn btn--ghost btn--sm' }, t('vaultForgot'));
    forgot.addEventListener('click', () => void destroy(line));
    if (status?.waitMs) fail(line, new Error(`vault_wait:${status.waitMs}`));
    const signal = view(
      t('vaultTitle'),
      '',
      [field('vault-pass', t('vaultMaster'), pass.node), working, line],
      [open, forgot],
    );
    pass.input.focus();
  }

  async function destroy(line: HTMLElement): Promise<void> {
    const ok = await confirmWarning(host, {
      title: t('vaultDestroyTitle'),
      items: [t('vaultDestroyItems'), t('vaultNoRecovery')],
      confirm: t('vaultDestroy'),
      danger: true,
    });
    if (!ok) return;
    try {
      take(await send({ type: 'VAULT_DESTROY' }));
      showMain();
    } catch (e) {
      fail(line, e);
    }
  }

  function showList(): void {
    const s = status as VaultStatus;
    const line = errorLine();
    const entries = s.entries ?? [];
    const list = entries.length
      ? el(
          'ul',
          { class: 'vault-list' },
          ...entries.map((e) => {
            const open = el(
              'button',
              { type: 'button', class: 'vault-list__item' },
              el('span', { class: 'vault-list__name' }, e.name || e.key),
              el('span', { class: 'muted vault-list__login' }, e.login),
            );
            open.addEventListener('click', () => showEntry(e.key, e.name));
            return el('li', {}, open);
          }),
        )
      : el('p', { class: 'muted' }, t('vaultEmpty'));

    const autoLock = createSelector('vault-autolock-label', (v) =>
      busy([], line, async () => take(await send({ type: 'VAULT_AUTOLOCK', minutes: Number(v) as AutoLock }))),
    );
    autoLock.setOptions(
      AUTO_LOCK.map((m) => ({
        value: String(m),
        label: m === 0 ? t('vaultAutoLock_0') : t('vaultMinutes', String(m)),
      })),
    );
    autoLock.value = String(s.autoLock);

    const lock = el('button', { type: 'button', class: 'btn btn--primary' }, ...withIcon('key', t('vaultLock')));
    lock.addEventListener('click', () =>
      busy([lock], line, async () => {
        take(await send({ type: 'VAULT_LOCK' }));
        showMain();
      }),
    );
    const change = el('button', { type: 'button', class: 'btn btn--ghost btn--sm' }, t('vaultChange'));
    change.addEventListener('click', () => showRekey());
    const forget = el('button', { type: 'button', class: 'btn btn--ghost btn--sm' }, t('vaultDestroy'));
    forget.addEventListener('click', () => void destroy(line));
    view(
      t('vaultTitle'),
      '',
      [list, field('vault-autolock', t('vaultAutoLock'), autoLock.root), line],
      [lock, change, forget],
    );
  }

  function showRekey(): void {
    const current = secretInput('vault-current', 'current-password');
    const next = secretInput('vault-next', 'new-password');
    const again = secretInput('vault-next-again', 'new-password');
    const line = errorLine();
    const working = progressLine();
    const save = el('button', { type: 'button', class: 'btn btn--primary' }, t('vaultChange'));
    save.addEventListener('click', () =>
      busy([save], line, async () => {
        if (tooShort(next.input.value)) throw new Error('vault_short');
        if (next.input.value !== again.input.value) throw new Error('vault_mismatch');
        const start = await send({ type: 'VAULT_BEGIN' });
        const r = await kdf(
          {
            op: 'rekey',
            password: current.input.value,
            newPassword: next.input.value,
            vaultId: start.vaultId,
            wrapper: start.wrapper,
          },
          progress(working),
          signal,
        );
        still(signal);
        working.textContent = '';
        if (r.op !== 'rekey') throw new Error(r.op === 'error' ? `vault_${r.error}` : 'vault_failed');
        take(
          await send({ type: 'VAULT_REKEY', ticket: start.ticket, dek: r.dek, wrapper: r.wrapper, newDek: r.newDek }),
        );
        still(signal);
        showList();
        drawer.subtitle.textContent = t('vaultChanged');
      }),
    );
    const back = el('button', { type: 'button', class: 'btn btn--ghost' }, t('actionCancel'));
    back.addEventListener('click', () => showMain());
    const signal = view(
      t('vaultChange'),
      '',
      [
        field('vault-current', t('vaultCurrent'), current.node),
        field('vault-next', t('vaultNew', String(MIN_MASTER)), next.node),
        field('vault-next-again', t('vaultNewAgain'), again.node),
        el('p', { class: 'warning' }, t('vaultNoRecovery')),
        working,
        line,
      ],
      [save, back],
    );
    current.input.focus();
  }

  /** The vault's own view; `after` (a row's login) once it is open. */
  function showMain(after?: () => void): void {
    if (!status?.exists) showCreate(after);
    else if (!status.unlocked) showUnlock(after);
    else (after ?? showList)();
  }

  const entryOf = (key: string): EntryView | undefined => status?.entries?.find((e) => e.key === key);

  /** A row of the entry: label, value, and its action. */
  const entryRow = (label: string, ...value: (HTMLElement | string)[]) =>
    el('div', { class: 'vault-row' }, el('span', { class: 'muted vault-row__label' }, label), ...value);

  function showEntry(key: string, name: string, login?: string): void {
    const e = entryOf(key);
    if (!e) {
      showEdit(key, name, login);
      return;
    }
    const line = errorLine();
    const rows: HTMLElement[] = [];
    if (e.login)
      rows.push(
        entryRow(
          t('vaultLogin'),
          el('span', { class: 'vault-row__value' }, e.login),
          copyButton(e.login, t('vaultLogin')),
        ),
      );
    if (e.hasPassword) {
      // FR-VAULT-4: fetched for the clipboard on this click, not kept.
      const copy = copyIcon(t('vaultPasswordField'));
      copy.addEventListener('click', () =>
        busy([copy], line, async () => {
          const { value } = await send({ type: 'VAULT_SECRET', key, field: 'password' });
          copied(
            copy,
            await navigator.clipboard.writeText(value).then(
              () => true,
              () => false,
            ),
          );
        }),
      );
      rows.push(entryRow(t('vaultPasswordField'), el('span', { class: 'vault-row__value' }, '••••••••'), copy));
    }
    if (e.hasTotp) {
      const code = el('span', { class: 'vault-row__value vault-code' }, '…');
      const left = el('span', { class: 'muted vault-left' });
      const copy = copyIcon(t('vaultCode'));
      let current = '';
      let seconds = 0;
      const fetchCode = async () => {
        try {
          const r = await send({ type: 'VAULT_CODE', key });
          current = r.code;
          seconds = r.left;
          code.textContent = r.code.length === 6 ? `${r.code.slice(0, 3)} ${r.code.slice(3)}` : r.code;
          left.textContent = t('vaultCodeLeft', String(seconds));
        } catch (err) {
          stop();
          if (signal.aborted) return;
          fail(line, err);
          if (err instanceof Error && err.message === 'vault_locked') void refresh();
        }
      };
      copy.addEventListener('click', () => {
        if (current)
          void navigator.clipboard.writeText(current).then(
            () => copied(copy, true),
            () => copied(copy, false),
          );
      });
      rows.push(entryRow(t('vaultCode'), code, left, copy));
      void fetchCode().then(() => {
        // The countdown runs here; the background is asked only for the next code. Not for a view left
        // before the first code came, nor after a failed one.
        if (signal.aborted || !current) return;
        timer = setInterval(() => {
          seconds -= 1;
          if (seconds <= 0) void fetchCode();
          else left.textContent = t('vaultCodeLeft', String(seconds));
        }, 1000);
      });
    }
    if (e.hasNote) {
      const note = el('p', { class: 'vault-note', hidden: '' });
      const show = el('button', { type: 'button', class: 'btn btn--ghost btn--sm' }, t('vaultShowNote'));
      show.addEventListener('click', () =>
        busy([show], line, async () => {
          note.textContent = (await send({ type: 'VAULT_SECRET', key, field: 'note' })).value;
          note.hidden = false;
          show.hidden = true;
        }),
      );
      rows.push(entryRow(t('vaultNote'), show), note);
    }
    const kind = kindOf(key);
    const signIn = el(
      'a',
      { class: 'btn btn--primary', href: SIGN_IN[kind] ?? '#', target: '_blank', rel: 'noopener noreferrer' },
      ...withIcon('open-in-new', t('vaultSignIn')),
    );
    const edit = el('button', { type: 'button', class: 'btn btn--ghost' }, t('vaultEdit'));
    edit.addEventListener('click', () => showEdit(key, e.name));
    const remove = el(
      'button',
      { type: 'button', class: 'btn-icon', 'aria-label': t('vaultRemove'), title: t('vaultRemove') },
      icon('trash'),
    );
    remove.addEventListener('click', async () => {
      const ok = await confirmWarning(host, {
        title: t('vaultRemoveTitle', e.name),
        items: [t('vaultRemoveItems')],
        confirm: t('vaultRemove'),
        danger: true,
      });
      if (!ok) return;
      await busy([remove], line, async () => {
        take(await send({ type: 'VAULT_REMOVE', key }));
        showList();
      });
    });
    const signal = view(e.name || name, KIND_NAME[kindOf(key)] ?? '', [...rows, line], [signIn, edit, remove]);
  }

  function showEdit(key: string, name: string, known?: string): void {
    const e = entryOf(key);
    const line = errorLine();
    const nameInput = el('input', { type: 'text', id: 'vault-name', value: e?.name ?? name, autocomplete: 'off' });
    const login = el('input', {
      type: 'text',
      id: 'vault-login',
      value: e?.login ?? known ?? '',
      autocomplete: 'off',
      spellcheck: 'false',
    });
    const pass = secretInput('vault-password', 'off');
    if (e?.hasPassword) pass.input.placeholder = t('vaultKeep');
    const totp = el('input', { type: 'text', id: 'vault-totp', autocomplete: 'off', spellcheck: 'false' });
    if (e?.hasTotp) totp.placeholder = t('vaultKeep');
    const dropTotp = el('input', { type: 'checkbox', id: 'vault-totp-drop' });
    const dropNote = el('input', { type: 'checkbox', id: 'vault-note-drop' });
    const dropPass = el('input', { type: 'checkbox', id: 'vault-password-drop' });
    const note = el('textarea', { id: 'vault-note', rows: '2' });
    if (e?.hasNote) note.placeholder = t('vaultKeep');
    const body: HTMLElement[] = [];
    // FR-VAULT-1: one login, several accounts — a new entry may take another's password and 2FA.
    const others = (status?.entries ?? []).filter((x) => x.key !== key && kindOf(x.key) === kindOf(key));
    const sameAs = createSelector('vault-same-label', (v) => {
      const from = others.find((o) => o.key === v);
      if (from && !login.value) login.value = from.login;
      pass.input.placeholder = from ? t('vaultKeep') : '';
      totp.placeholder = from ? t('vaultKeep') : '';
    });
    sameAs.setOptions([
      { value: '', label: t('vaultSameAsNone') },
      ...others.map((o) => ({ value: o.key, label: `${o.name} — ${o.login}` })),
    ]);
    if (!e && others.length) body.push(field('vault-same', t('vaultSameAs'), sameAs.root, t('vaultSameAsHelp')));
    body.push(
      field('vault-name', t('vaultName'), nameInput),
      field('vault-login', t('vaultLogin'), login),
      field('vault-password', t('vaultPasswordField'), pass.node),
      ...(e?.hasPassword ? [el('label', { class: 'vault-check' }, dropPass, ` ${t('vaultRemovePassword')}`)] : []),
      field('vault-totp', t('vaultTotp'), totp, t('vaultTotpHelp')),
    );
    if (e?.hasTotp) body.push(el('label', { class: 'vault-check' }, dropTotp, ` ${t('vaultRemoveTotp')}`));
    body.push(field('vault-note', t('vaultNote'), note, t('vaultNoteHelp')));
    if (e?.hasNote) body.push(el('label', { class: 'vault-check' }, dropNote, ` ${t('vaultRemoveNote')}`));
    body.push(line);

    const save = el('button', { type: 'button', class: 'btn btn--primary' }, t('vaultSave'));
    save.addEventListener('click', () =>
      busy([save], line, async () => {
        const copyFrom = !e && sameAs.value ? sameAs.value : undefined;
        const entry = {
          key,
          name: nameInput.value,
          login: login.value,
          // Empty keeps what is stored (the panel never had it); the checkboxes remove a stored value.
          ...(dropPass.checked ? { password: '' } : pass.input.value ? { password: pass.input.value } : {}),
          ...(dropTotp.checked ? { totp: '' } : totp.value.trim() ? { totp: totp.value } : {}),
          ...(dropNote.checked ? { note: '' } : note.value || !e?.hasNote ? { note: note.value } : {}),
        };
        take(await send({ type: 'VAULT_SAVE', entry, ...(copyFrom ? { copyFrom } : {}) }));
        showEntry(key, name);
      }),
    );
    const back = el('button', { type: 'button', class: 'btn btn--ghost' }, t('actionCancel'));
    back.addEventListener('click', () => (e ? showEntry(key, name) : drawer.close()));
    view(e ? e.name : t('vaultEntryAdd', name), KIND_NAME[kindOf(key)] ?? '', body, [save, back]);
    (e ? login : nameInput).focus();
  }

  async function refresh(): Promise<void> {
    try {
      take(await send({ type: 'VAULT_STATUS' }));
    } catch {
      // The Find table works without the vault; the button stays as it was.
    }
  }

  button.addEventListener('click', async () => {
    await refresh();
    showMain();
    drawer.open(() => button);
  });

  /** The live login buttons; each one is repainted on every status, the gone ones are dropped. */
  const entries = new Set<HTMLButtonElement>();
  function paintEntry(b: HTMLButtonElement): void {
    const { key = '', name = '' } = b.dataset;
    const has = Boolean(status?.unlocked && entryOf(key));
    const label = t(!status?.unlocked ? 'vaultEntry' : has ? 'vaultEntryOpen' : 'vaultEntryAdd', name);
    b.setAttribute('aria-label', label);
    b.title = label;
    b.dataset.has = String(has);
  }
  function paintEntries(): void {
    for (const b of entries) {
      // One seen in the page and gone from it is dropped; one built and not placed yet is kept.
      if (b.isConnected) b.dataset.placed = '1';
      else if (b.dataset.placed) {
        entries.delete(b);
        continue;
      }
      paintEntry(b);
    }
  }

  return {
    button,
    entryButton(key, name, login) {
      const b = el(
        'button',
        { type: 'button', class: 'btn-icon btn-icon--xs vault-entry', 'data-key': key, 'data-name': name },
        icon('user'),
      );
      paintEntry(b);
      entries.add(b);
      queueMicrotask(() => {
        if (b.isConnected) b.dataset.placed = '1';
      });
      b.addEventListener('click', async () => {
        await refresh();
        showMain(() => showEntry(key, name, login));
        // Focus goes back to this button, or to the bar's if the list behind was drawn again.
        drawer.open(() => (b.isConnected ? b : button));
      });
      return b;
    },
    refresh,
  };
}
