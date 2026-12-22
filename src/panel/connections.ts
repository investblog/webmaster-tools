/**
 * "Connections" tab — FR-SET-1/2/3, FR-AUTH-1/5.
 * Google: launchWebAuthFlow runs here, in the panel, so login does not depend on the MV3 worker
 * lifetime; the panel stays open while the user signs in. Only the code and PKCE verifier go to the
 * background. The client-secret field (NFR-SEC-4): M1 (U-2) showed a Web client needs its secret.
 * The client JSON from Cloud Console (FR-SET-1a) fills client ID and secret in one go.
 * Cloudflare: several labeled connections; a token is verified and kept by the background (ADR-0004).
 * The page lists what is connected; adding goes through "Add connection" → a wizard in a drawer
 * (FR-SET-2): numbered steps, the forms inside them, a link to the agent skill's page.
 */

import {
  BACKUP_NOT_FILE,
  BACKUP_PASSWORD_SHORT,
  BACKUP_TOO_BIG,
  BACKUP_WRONG_PASSWORD,
  MAX_FILE,
  MIN_PASSWORD,
} from '@shared/backup';
import { looksLikeGlobalKey } from '@shared/cf-key';
import { parseClientJson } from '@shared/client-json';
import { el } from '@shared/dom';
import { t } from '@shared/i18n';
import { type IconName, icon, withIcon } from '@shared/icons';
import { CLOUDFLARE_DASH, GOOGLE_CONSOLE, NAMECHEAP, skillPage } from '@shared/links';
import {
  type BackupImport,
  CF_ACCOUNT_CONNECTED,
  CF_KEY_NEEDS_EMAIL,
  CF_KEY_REJECTED,
  CF_TOKEN_LEFT,
  type CfConnectionInfo,
  CLIENT_CHANGED,
  type CloudflareList,
  GOOGLE_SIGNED_IN,
  type GoogleAccountInfo,
  type GoogleStatus,
  type NamecheapList,
  NC_NEEDS_IP,
  NC_REFUSED,
  type NcConnectionInfo,
  RELAY_DOWN,
  send,
  WRONG_ACCOUNT,
} from '@shared/messaging';
import { AUTH_ENDPOINT, buildAuthUrl, createPkce, parseRedirect, RELAY_ORIGIN, randomToken } from '@shared/oauth';
import { copyable, copyButton } from './copy';
import { confirmWarning } from './dialog';
import { createDrawer } from './drawer';
import { createMenu } from './menu';
import { say } from './note';
import type { VaultUi } from './vault';

/** Chromium's refusal of a second sign-in window of the extension (`kWebAuthFlowInProgress`). */
const FLOW_BUSY = 'Only one web auth flow is allowed at a time';
/** FR-AUTH-1a: how long a page the sign-in window will load may take to answer. */
const PROBE_MS = 6000;

/** Whether the server at `url` answers at all, within PROBE_MS: any status counts. */
async function answers(url: string): Promise<boolean> {
  try {
    await fetch(url, {
      method: 'HEAD',
      mode: 'no-cors',
      cache: 'no-store',
      credentials: 'omit',
      signal: AbortSignal.timeout(PROBE_MS),
    });
    return true;
  } catch {
    return false;
  }
}

/** FR-AUTH-1a: a sign-in of this panel is running, its probe included — every sign-in button shares it. */
let signingIn = false;

/** A new account (the user picks it at Google), or `again` — the same account once more (ADR-0004). */
export async function signIn(status: GoogleStatus, again?: GoogleAccountInfo): Promise<GoogleStatus> {
  if (signingIn) throw new Error(t('googleSignInBusy'));
  signingIn = true;
  try {
    return await signInOnce(status, again);
  } finally {
    signingIn = false;
  }
}

async function signInOnce(status: GoogleStatus, again?: GoogleAccountInfo): Promise<GoogleStatus> {
  const redirectUri = browser.identity.getRedirectURL();
  // FR-AUTH-6: the own client if saved, else the publisher's through the relay (FR-AUTH-1b).
  const client = status.clientId
    ? { clientId: status.clientId, redirectUri }
    : status.publisher
      ? { relay: status.publisher }
      : null;
  if (!client) throw new Error(t('googleNoClientId'));
  const { verifier, challenge } = await createPkce();
  const state = randomToken(16);
  const url = buildAuthUrl({ client, challenge, state, account: again?.sub });
  // FR-AUTH-1a: an interactive window has no timeout and shows only once its page loads — a server
  // that never answers would leave a flow with no window until the browser restarts.
  const [relayOk, googleOk] = await Promise.all([
    'relay' in client ? answers(`${RELAY_ORIGIN}/`) : true,
    answers(`${new URL(AUTH_ENDPOINT).origin}/`),
  ]);
  if (!relayOk) throw new Error(t('googleRelayDown'));
  if (!googleOk) throw new Error(t('googleUnreachable'));
  let redirect: string | undefined;
  try {
    redirect = await browser.identity.launchWebAuthFlow({ url, interactive: true });
  } catch (e) {
    if (e instanceof Error && e.message.includes(FLOW_BUSY)) throw new Error(t('googleSignInBusy'));
    // Browsers also reject this promise when the window is closed or cannot load.
    throw new Error(t('googleSignInWindowFailed'));
  }
  if (!redirect) throw new Error(t('googleSignInCancelled'));
  let code: string;
  try {
    code = parseRedirect(redirect, state);
  } catch (e) {
    if (e instanceof Error && e.message === 'Google: access_denied') throw new Error(t('googleSignInDenied'));
    throw e;
  }
  try {
    return await send({
      type: 'AUTH_COMPLETE',
      code,
      verifier,
      redirectUri,
      account: again?.sub,
      client: status.clientId,
      grantedScope: new URL(redirect).searchParams.get('scope') ?? undefined,
    });
  } catch (e) {
    if (e instanceof Error && e.message === WRONG_ACCOUNT) {
      throw new Error(t('googleWrongAccount', again?.email ?? again?.label ?? '?'));
    }
    if (e instanceof Error && e.message === RELAY_DOWN) throw new Error(t('googleRelayDown'));
    if (e instanceof Error && e.message === CLIENT_CHANGED) throw new Error(t('googleClientChanged'));
    if (e instanceof Error && e.message.startsWith('Access not granted:')) throw new Error(t('googleSignInDenied'));
    throw e;
  }
}

/** FR-SET-3a, FR-SET-6: the background's coded answers in the user's words. */
function errorText(message: string): string {
  if (message === BACKUP_NOT_FILE) return t('backupError_notFile');
  if (message === BACKUP_WRONG_PASSWORD) return t('backupError_wrongPassword');
  if (message === BACKUP_TOO_BIG) return t('backupError_tooBig');
  if (message === BACKUP_PASSWORD_SHORT) return t('backupError_short', String(MIN_PASSWORD));
  if (message === CF_KEY_NEEDS_EMAIL) return t('cfKeyNeedsEmail');
  if (message === CF_KEY_REJECTED) return t('cfKeyRejected');
  if (message.startsWith(`${CF_TOKEN_LEFT}:`)) return t('cfTokenLeft', message.slice(CF_TOKEN_LEFT.length + 1));
  if (message.startsWith(`${CF_ACCOUNT_CONNECTED}:`))
    return t('cfAccountConnected', message.slice(CF_ACCOUNT_CONNECTED.length + 1));
  if (message === NC_NEEDS_IP) return t('ncNeedsIp');
  // FR-SET-3c: `namecheap_refused:<kind>:<detail>`.
  if (message.startsWith(`${NC_REFUSED}:`)) {
    const rest = message.slice(NC_REFUSED.length + 1);
    const colon = rest.indexOf(':');
    const kind = colon < 0 ? rest : rest.slice(0, colon);
    const detail = colon < 0 ? '' : rest.slice(colon + 1);
    if (kind === 'ip') return detail ? t('ncRefused_ip', detail) : t('ncRefused_ipUnknown');
    if (kind === 'access') return t('ncRefused_access');
    if (kind === 'key' || kind === 'user') return t(`ncRefused_${kind}`, detail);
    return t('ncRefused_other', detail);
  }
  return message;
}

function codedError(e: unknown): unknown {
  return e instanceof Error ? new Error(errorText(e.message)) : e;
}

/**
 * The drawer, as a wizard sees it. Every opening is a new session: a task remembers the one it was
 * started in, so its answer never reaches a later opening of the same wizard (FR-SET-2).
 */
interface WizardHost {
  /** The current opening, or -1 while the drawer is closed. */
  session: () => number;
  /** That opening is still on screen. */
  live: (session: number) => boolean;
  /** Close the drawer — if that opening is still on screen. */
  done: (session: number) => void;
}

/**
 * A block with its own status, actions and error line; `button` runs a task and renders its result.
 * One block (one task queue) serves a provider's list on the page and its wizard. A task's error
 * shows in the wizard (`formError`) if the opening it was started in is still on screen, else on the
 * page — so a save that fails after the drawer was closed is still reported (FR-SET-2).
 */
export function block<S>(render: (s: S) => void, host?: WizardHost) {
  const status = el('p', { role: 'status' });
  const actions = el('div', { class: 'actions' });
  const error = el('p', { class: 'error', role: 'alert', hidden: '' });
  const formError = el('p', { class: 'error', role: 'alert', hidden: '' });
  const showError = (e: unknown, session = -1) => {
    const inWizard = host?.live(session) && formError.closest('dialog')?.open;
    const line = inWizard ? formError : error;
    line.textContent = e instanceof Error ? e.message : String(e);
    line.hidden = false;
  };
  // One task per block at a time, in order: a late Save must not undo a Remove pressed meanwhile.
  // Buttons are off while a task runs; a label edited meanwhile waits its turn instead of being lost.
  let busy = false;
  let queue: Promise<void> = Promise.resolve();
  let pending = 0;
  // Where the block's buttons sit (list, wizard) — on the page or not: a wizard not shown keeps its
  // buttons, and they must be right when it is (Codex review).
  const scopes: HTMLElement[] = [actions];
  const setBusy = (on: boolean) => {
    busy = on;
    for (const s of scopes) for (const b of s.querySelectorAll('button')) b.disabled = on;
  };
  /** `task` gets the drawer opening it was started in (-1: none). */
  const run = (task: (session: number) => Promise<S>) => {
    const session = host?.session() ?? -1; // at the click, not when the queue reaches it
    pending++;
    setBusy(true);
    queue = queue
      .then(() => {
        // When this task starts: an earlier one's error stays until then.
        error.hidden = true;
        formError.hidden = true;
        return task(session);
      })
      .then(render)
      .catch((e) => showError(e, session))
      .finally(() => {
        if (--pending === 0) setBusy(false);
      });
  };
  const button = (
    label: string,
    glyph: IconName,
    task: (session: number) => Promise<S>,
    variant: 'primary' | 'ghost' | 'danger' = 'ghost',
  ) => {
    const b = el('button', { type: 'button', class: `btn btn--${variant}` }, ...withIcon(glyph, label));
    b.disabled = busy;
    b.addEventListener('click', () => run(task));
    return b;
  };
  /** Containers whose buttons the queue turns off while it runs. */
  const scope = (...nodes: HTMLElement[]) => {
    scopes.push(...nodes);
  };
  return { status, actions, error, formError, button, run, showError, scope };
}

/** A wizard's content, shown in the connections drawer (FR-SET-2). */
interface Wizard {
  title: string;
  subtitle: string;
  glyph: IconName;
  /** The agent skill's page on the project site, if there is one. */
  skill?: string;
  content: HTMLElement;
  /** Before the drawer shows it: mark the steps from the saved state. */
  opened: () => void;
  /** The drawer closed: forget what was typed — secrets first. */
  closed: () => void;
}

interface Section {
  nodes: HTMLElement[];
  refresh: () => Promise<void>;
  wizard?: Wizard;
}

/** One numbered step: a <details> block, open until its step is done (FR-SET-2). */
function step(n: number, title: string, ...body: (Node | string)[]): HTMLDetailsElement {
  return el(
    'details',
    { class: 'step' },
    el(
      'summary',
      { class: 'step__title' },
      el('span', { class: 'step__num' }, String(n)),
      el('span', {}, title),
      icon('check', 'step__done'),
    ),
    el('div', { class: 'step__body' }, ...body),
  ) as HTMLDetailsElement;
}

/** Done steps fold and show a check; the others stay open. */
function markSteps(steps: HTMLDetailsElement[], done: boolean[], reopen: boolean): void {
  steps.forEach((s, i) => {
    s.classList.toggle('step--done', done[i] ?? false);
    if (reopen) s.open = !done[i];
  });
}

/** A console page, in a new tab. */
function outLink(href: string, text: string): HTMLElement {
  return el('a', { href, target: '_blank', rel: 'noopener' }, text, icon('open-in-new'));
}

function googleSection(host: WizardHost, vault?: VaultUi): Section {
  const clientId = el('input', { type: 'text', id: 'google-client-id', autocomplete: 'off', spellcheck: 'false' });
  // NFR-SEC-4: a Web client does not exchange the code without its secret (M1, U-2). Never shown back.
  const secret = el('input', { type: 'password', id: 'google-client-secret', autocomplete: 'off' });
  const redirect = el('input', { type: 'text', readonly: '', id: 'google-redirect' });
  redirect.value = browser.identity.getRedirectURL();
  // FR-SET-1a: the client JSON from Cloud Console fills both fields; read here, never stored.
  const picker = el('input', { type: 'file', accept: '.json,application/json', hidden: '' });
  const list = el('ul', { class: 'conn-list' });
  const warning = el('p', { class: 'warning', role: 'status', hidden: '' });

  const ui = block<GoogleStatus>(render, host);
  let last: GoogleStatus | null = null;
  // FR-SET-2: steps 1–4 are behind a saved client, step 5 behind its secret; signing in is never done.
  const steps: HTMLDetailsElement[] = [];
  const paint = (s: GoogleStatus | null, reopen: boolean) => {
    layout(s);
    const client = Boolean(s?.clientId);
    markSteps(steps, [client, client, client, client, client && Boolean(s?.hasClientSecret), false], reopen);
    if (reopen) pubStep.open = true;
  };
  const loadJson = (file: File) => {
    warning.hidden = true;
    ui.run(async (session) => {
      const parsed = parseClientJson(await file.text(), redirect.value);
      if (!parsed.ok) throw new Error(t(parsed.reason === 'desktop' ? 'googleJsonDesktop' : 'googleJsonInvalid'));
      const s = await send({ type: 'AUTH_SET_CLIENT', clientId: parsed.clientId, clientSecret: parsed.clientSecret });
      // The wizard it was loaded into is gone: the client is saved, the list behind shows it — a new
      // opening gets no old notes and keeps its own folding.
      if (!host.live(session)) return s;
      const notes = [
        ...(parsed.hasRedirect ? [] : [t('googleJsonNoRedirect')]),
        ...(parsed.clientSecret ? [] : [t('googleJsonNoSecret')]),
      ];
      warning.textContent = notes.join(' ');
      warning.hidden = notes.length === 0;
      clientId.value = s.clientId ?? ''; // the file wins over what was typed
      secret.value = '';
      paint(s, true);
      return s;
    });
  };
  // Not a block task: the choice arrives later, through `change`, which runs one.
  const jsonButton = el('button', { type: 'button', class: 'btn btn--ghost' }, ...withIcon('key', t('actionLoadJson')));
  jsonButton.addEventListener('click', () => picker.click());
  picker.addEventListener('change', () => {
    const file = picker.files?.[0];
    picker.value = ''; // the same file can be picked again
    if (file) loadJson(file);
  });

  /** FR-SET-1/5: label (editable), email, sign out — or sign in again when Google dropped the token. */
  function row(s: GoogleStatus, a: GoogleAccountInfo): HTMLElement {
    const name = el('input', { type: 'text', autocomplete: 'off', 'aria-label': t('googleAccountLabel') });
    name.value = a.label;
    name.title = a.email ?? '';
    // Renamed on leaving the field; an empty name puts the old one back.
    name.addEventListener('change', () => {
      if (!name.value.trim()) name.value = a.label;
      else ui.run(() => send({ type: 'AUTH_GOOGLE_LABEL', account: a.sub, label: name.value }));
    });
    const action = a.signedIn
      ? ui.button(t('actionSignOut'), 'log-out', async () => {
          const r = await send({ type: 'AUTH_SIGN_OUT', account: a.sub });
          render(r); // signed out locally even if Google did not confirm the revoke
          if (!r.revoked) throw new Error(t('googleRevokeFailed'));
          return r;
        })
      : ui.button(t('actionSignInAgain'), 'user', () => signIn(s, a), 'primary');
    // FR-AUTH-5: an account Google dropped is removed without signing in (nothing to revoke). Said no,
    // or signed in again meanwhile (refused by the background), the list is read again.
    const remove = a.signedIn
      ? []
      : [
          ui.button(
            t('actionRemove'),
            'trash',
            async () => {
              const go = await confirmWarning(document.body, {
                title: t('googleRemoveTitle', a.label),
                items: [t('googleRemoveJobs')],
                confirm: t('actionRemove'),
                danger: true,
              });
              if (!go) return send({ type: 'AUTH_STATUS' });
              try {
                return await send({ type: 'AUTH_SIGN_OUT', account: a.sub, signedOutOnly: true });
              } catch (e) {
                if (!(e instanceof Error && e.message === GOOGLE_SIGNED_IN)) throw e;
                render(await send({ type: 'AUTH_STATUS' }));
                throw new Error(t('googleSignedInAgain', a.label));
              }
            },
            'danger',
          ),
        ];
    const email = a.email && a.email !== a.label ? [el('span', { class: 'muted' }, a.email)] : [];
    const state = a.signedIn ? [] : [el('span', { class: 'muted' }, t('googleNeedsSignIn'))];
    return el('li', {}, name, ...login(vault, `g:${a.sub}`, a.label, a.email), ...email, ...state, action, ...remove);
  }

  const save = ui.button(t('actionSave'), 'check', async (session) => {
    // An empty field keeps the stored secret: '' would remove it (AUTH_SET_CLIENT).
    const s = await send({
      type: 'AUTH_SET_CLIENT',
      clientId: clientId.value,
      clientSecret: secret.value.trim() || undefined,
    });
    // Saved: the form shows the stored client, the secret is never shown back. A new opening of the
    // wizard keeps what is typed there and its own folding.
    if (host.live(session)) {
      clientId.value = s.clientId ?? '';
      secret.value = '';
      paint(s, true);
    }
    return s;
  });
  ui.actions.append(jsonButton);
  const signInRow = el('div', { class: 'actions' });

  // FR-SET-2, FR-AUTH-6: on the publisher's client signing in is the whole wizard; the own client's
  // steps wait folded below. On an own client — its six steps, and a way back.
  const pubStep = step(1, t('gPubTitle'), el('p', {}, t('gPubText')));
  const advanced = el(
    'details',
    { class: 'advanced' },
    el('summary', {}, t('googleOwnClient')),
    el('p', { class: 'muted' }, t('googleOwnClientText')),
  ) as HTMLDetailsElement;
  const noPublisher = el('p', { class: 'muted', hidden: '' }, t('googleNoPublisher'));
  const reset = ui.button(t('actionUseBuiltIn'), 'refresh', async () => {
    const go = await confirmWarning(document.body, {
      title: t('googleResetTitle'),
      items: [t('googleResetSignOut'), t('googleRemoveJobs')],
      confirm: t('actionUseBuiltIn'),
      danger: true,
    });
    return go ? send({ type: 'AUTH_RESET_CLIENT' }) : send({ type: 'AUTH_STATUS' });
  });
  const resetRow = el('div', { class: 'actions', hidden: '' }, reset);
  let builtIn: boolean | null = null;
  /** Moves the steps only when the client source changes: a field being typed in keeps its focus. */
  function layout(s: GoogleStatus | null): void {
    noPublisher.hidden = !s || Boolean(s.publisher);
    resetRow.hidden = !(s?.clientId && s.publisher);
    const now = Boolean(s && !s.clientId && s.publisher);
    if (now === builtIn) return;
    builtIn = now;
    pubStep.hidden = !now;
    advanced.hidden = !now;
    (steps[5] as HTMLDetailsElement).hidden = now;
    if (now) {
      pubStep.querySelector('.step__body')?.append(signInRow);
      pubStep.open = true;
      advanced.append(...steps.slice(0, 5));
    } else {
      steps[5]?.querySelector('.step__body')?.append(signInRow);
      resetRow.before(...steps);
    }
  }

  function render(s: GoogleStatus): void {
    last = s;
    // An open wizard's fields are the user's: only its own save (below) and closing reset them.
    if (!clientId.closest('dialog')?.open) {
      clientId.value = s.clientId ?? '';
      secret.value = '';
    }
    secret.placeholder = s.hasClientSecret ? t('googleClientSecretSaved') : '';
    ui.status.textContent = s.accounts.length
      ? t('googleAccountsCount', String(s.accounts.length))
      : t('googleSignedOut');
    list.replaceChildren(...s.accounts.map((a) => row(s, a)));
    signInRow.replaceChildren(
      ui.button(
        s.accounts.length ? t('actionAddGoogle') : t('actionSignIn'),
        'user',
        async (session) => {
          const r = await signIn(s);
          host.done(session); // signed in: the account is in the list behind
          return r;
        },
        'primary',
      ),
    );
    paint(s, false);
  }

  steps.push(
    step(
      1,
      t('gStep1Title'),
      el('p', {}, t('gStep1Text')),
      el('p', {}, outLink(GOOGLE_CONSOLE.newProject, t('gStep1Link'))),
    ),
    step(
      2,
      t('gStep2Title'),
      el('p', {}, t('gStep2Text')),
      el(
        'p',
        { class: 'links' },
        outLink(GOOGLE_CONSOLE.searchConsoleApi, 'Search Console API'),
        outLink(GOOGLE_CONSOLE.siteVerificationApi, 'Site Verification API'),
      ),
    ),
    step(
      3,
      t('gStep3Title'),
      el('p', {}, t('gStep3Text')),
      el(
        'p',
        { class: 'links' },
        outLink(GOOGLE_CONSOLE.consent, t('gStep3Consent')),
        outLink(GOOGLE_CONSOLE.audience, t('gStep3Audience')),
      ),
    ),
    step(
      4,
      t('gStep4Title'),
      el('p', {}, t('gStep4Text')),
      el('label', { for: 'google-redirect' }, t('googleRedirectUri')),
      el('div', { class: 'copyable' }, redirect, copyButton(redirect.value, t('googleRedirectUri'))),
      el('p', {}, outLink(GOOGLE_CONSOLE.newClient, t('gStep4Link'))),
    ),
    step(
      5,
      t('gStep5Title'),
      el('p', {}, t('gStep5Text')),
      ui.actions,
      warning,
      el('label', { for: 'google-client-id' }, t('googleClientId')),
      clientId,
      el('label', { for: 'google-client-secret' }, t('googleClientSecret')),
      secret,
      el('div', { class: 'actions' }, save),
    ),
    step(6, t('gStep6Title'), el('p', {}, t('gStep6Text')), signInRow),
  );
  pubStep.hidden = true; // until the status says which client is in use
  advanced.hidden = true;
  const content = el(
    'div',
    { class: 'wizard' },
    noPublisher,
    pubStep,
    advanced,
    ...steps,
    resetRow,
    picker,
    ui.formError,
  );
  ui.scope(list, content);
  // FR-SET-1a: the client JSON can be dropped anywhere on the wizard.
  content.addEventListener('dragover', (e) => {
    if (e.dataTransfer?.types.includes('Files')) e.preventDefault(); // allow the drop
  });
  content.addEventListener('drop', (e) => {
    const file = e.dataTransfer?.files[0];
    if (!file) return;
    e.preventDefault(); // not open the file in the panel
    loadJson(file);
  });

  return {
    nodes: [el('legend', {}, ...withIcon('brand-google', 'Google')), ui.status, list, ui.error],
    refresh: () => send({ type: 'AUTH_STATUS' }).then(render, ui.showError),
    wizard: {
      title: t('wizardGoogleTitle'),
      subtitle: t('wizardGoogleSubtitle'),
      glyph: 'brand-google',
      skill: skillPage('google', browser.i18n.getUILanguage()),
      content,
      opened: () => paint(last, true),
      closed: () => {
        secret.value = '';
        clientId.value = last?.clientId ?? '';
        warning.hidden = true;
        ui.formError.hidden = true;
      },
    },
  };
}

/** FR-SET-3/5, ADR-0004: saved connections with editable labels, and a form to add one. */
function cloudflareSection(host: WizardHost, vault?: VaultUi): Section {
  const list = el('ul', { class: 'conn-list' });
  const token = el('input', { type: 'password', id: 'cf-token', autocomplete: 'off' });
  const accountId = el('input', { type: 'text', id: 'cf-account', autocomplete: 'off', spellcheck: 'false' });
  const accountRow = el('div', { hidden: '' }, el('label', { for: 'cf-account' }, t('cfAccountId')), accountId);
  const label = el('input', { type: 'text', id: 'cf-label', autocomplete: 'off' });
  // FR-SET-3a: a Global API Key in the token field asks for its login's e-mail; neither is kept.
  const email = el('input', { type: 'email', id: 'cf-email', autocomplete: 'off', spellcheck: 'false' });
  const keyRow = el(
    'div',
    { hidden: '' },
    el('p', { class: 'muted' }, t('cfKeyHint')),
    el('label', { for: 'cf-email' }, t('cfEmail')),
    email,
  );
  // Several accounts behind the key: tick which get a token. The list belongs to the key and e-mail
  // it came from: another key or e-mail drops it.
  const choose = el('div', { class: 'choice-list', hidden: '' });
  const creds = () => `${token.value.trim()}\n${email.value.trim()}`;
  let chosenFor = '';
  const isKey = () => looksLikeGlobalKey(token.value.trim());
  const dropChoice = () => {
    choose.hidden = true;
    choose.replaceChildren();
  };
  const keyMode = () => {
    keyRow.hidden = !isKey();
    if (!isKey()) email.value = '';
    // Account ID only for an account token (FR-SET-3): a user token and a key need none — a key's
    // accounts are ticked in its list. Hidden, it is emptied, so nothing stale is sent.
    accountRow.hidden = !token.value.trim().startsWith('cfat_');
    if (accountRow.hidden) accountId.value = '';
    if (creds() !== chosenFor) dropChoice();
  };
  token.addEventListener('input', keyMode);
  email.addEventListener('input', keyMode);
  const clear = () => {
    for (const f of [token, accountId, label, email]) f.value = '';
    chosenFor = '';
    keyMode();
  };

  const ui = block<CloudflareList>(render, host);
  ui.actions.append(
    ui.button(
      t('actionAdd'),
      'key',
      async (session) => {
        const accounts = choose.hidden
          ? undefined
          : [...choose.querySelectorAll<HTMLInputElement>('input:checked')].map((b) => b.value);
        const sentWith = creds();
        const fields = () => [token, email, accountId, label].map((f) => f.value).join('\n');
        const sentFields = fields();
        let r: CloudflareList;
        try {
          r = await send({
            type: 'AUTH_CF_SAVE',
            token: token.value,
            accountId: accountId.value,
            label: label.value,
            ...(isKey() ? { email: email.value, accounts } : {}),
          });
        } catch (e) {
          throw codedError(e);
        }
        const failures = r.failed?.length
          ? new Error(r.failed.map((f) => `${f.name}: ${errorText(f.error)}`).join('\n'))
          : null;
        // The fields changed while it ran: they are the user's new input — leave them, offer no list,
        // but still say what failed (a token may be left at Cloudflare). So when the wizard it was
        // sent from was closed meanwhile, even if a new opening holds the same values again.
        if (fields() !== sentFields || !host.live(session)) {
          // The list and a same-account warning still show; an account list (`choose`) does not.
          if (!failures) return { connections: r.connections, sameAccount: r.sameAccount, noZoneEdit: r.noZoneEdit };
          render(r);
          throw failures;
        }
        if (r.choose) {
          showChoice(r.choose, sentWith);
          return r;
        }
        if (failures && r.failed) {
          // Some accounts are connected, these are not: offer just these again, say why.
          render(r);
          // An account found connected is not offered again.
          const again = r.failed.filter((f) => !f.error.startsWith(`${CF_ACCOUNT_CONNECTED}:`));
          if (again.length) showChoice(again, sentWith);
          else dropChoice();
          throw failures;
        }
        clear();
        host.done(session); // added: the list and any same-account warning are on the page behind
        return r;
      },
      'primary',
    ),
  );

  function showChoice(accounts: { id: string; name: string; connected?: boolean }[], forCreds: string): void {
    chosenFor = forCreds;
    choose.replaceChildren(
      el('p', { class: 'muted' }, t('cfChooseAccounts')),
      ...accounts.map((a) => {
        const box = el('input', { type: 'checkbox', id: `cf-acc-${a.id}`, value: a.id });
        const name = a.name || a.id;
        // Already connected: shown, not tickable — a second token would be a duplicate (ADR-0005 p. 8).
        if (a.connected) box.disabled = true;
        const text = a.connected ? `${name} — ${t('cfAccountAlready')}` : name;
        return el('div', { class: 'choice' }, box, el('label', { for: box.id }, text));
      }),
    );
    choose.hidden = false;
  }

  function row(c: CfConnectionInfo): HTMLElement {
    const name = el('input', { type: 'text', autocomplete: 'off', 'aria-label': t('cfLabel') });
    name.value = c.label;
    // Renamed on leaving the field; an empty name puts the old one back.
    name.addEventListener('change', () => {
      if (!name.value.trim()) name.value = c.label;
      else ui.run(() => send({ type: 'AUTH_CF_LABEL', id: c.id, label: name.value }));
    });
    // FR-SET-3: removed only after the dialog; said no, the list is read again (the task renders it).
    const remove = ui.button(
      t('actionRemove'),
      'trash',
      async () => {
        const go = await confirmWarning(document.body, {
          title: t('cfRemoveTitle', c.label),
          items: [t('cfRemoveNote'), t('cfRemoveJobs')],
          confirm: t('actionRemove'),
          danger: true,
        });
        return go ? send({ type: 'AUTH_CF_REMOVE', id: c.id }) : send({ type: 'AUTH_CF_LIST' });
      },
      'danger',
    );
    return el('li', {}, name, ...(c.account ? login(vault, `cf:${c.account}`, c.label) : []), remove);
  }

  function render(s: CloudflareList): void {
    list.replaceChildren(...s.connections.map(row));
    let text = s.connections.length ? t('cfConnected', String(s.connections.length)) : t('cfNotSet');
    // ADR-0005 p. 9: the token just saved holds an account other connections already hold.
    if (s.sameAccount?.length) text += ` ${t('cfSameAccount', s.sameAccount.join(', '))}`;
    // ADR-0007 p. 5: a key-made token without Zone Edit verifies domains but cannot add them.
    if (s.noZoneEdit?.length) text += ` ${t('cfNoZoneEdit', s.noZoneEdit.join(', '))}`;
    // §8: the count is a plain line; either caveat is a warning the user should not miss.
    say(ui.status, text, s.sameAccount?.length || s.noZoneEdit?.length ? 'warning' : undefined);
  }

  // FR-SET-2: nothing saved says a step is done — a new account needs a new token — so both stay open.
  const steps = [
    step(
      1,
      t('cStep1Title'),
      el('p', {}, t('cStep1Text')),
      el('p', {}, outLink(CLOUDFLARE_DASH.apiTokens, t('cStep1Link'))),
    ),
    step(
      2,
      t('cStep2Title'),
      el('p', {}, t('cStep2Text')),
      el('label', { for: 'cf-token' }, t('cfToken')),
      token,
      keyRow,
      choose,
      accountRow,
      el('label', { for: 'cf-label' }, t('cfLabelOptional')),
      label,
      ui.actions,
    ),
  ];
  const content = el('div', { class: 'wizard' }, ...steps, ui.formError);
  ui.scope(list, content);

  return {
    nodes: [
      el('legend', {}, ...withIcon('brand-cloudflare', 'Cloudflare')),
      ui.status,
      list,
      el('p', { class: 'muted' }, t('cfRemoveNote')),
      ui.error,
    ],
    refresh: () => send({ type: 'AUTH_CF_LIST' }).then(render, ui.showError),
    wizard: {
      title: t('wizardCfTitle'),
      subtitle: t('wizardCfSubtitle'),
      glyph: 'brand-cloudflare',
      skill: skillPage('cloudflare', browser.i18n.getUILanguage()),
      content,
      opened: () => markSteps(steps, [false, false], true),
      // A save still running sees changed fields: its answer goes to the page, not into a new form.
      closed: () => {
        clear();
        ui.formError.hidden = true;
      },
    },
  };
}

/**
 * FR-SET-3c, ADR-0016: the host api.namecheap.com, asked for as the first thing a click does — browsers
 * grant a host only within the user's gesture (no await before it).
 */
export function askNamecheapAccess(): Promise<boolean> {
  try {
    return browser.permissions.request({ origins: [NAMECHEAP.origin] });
  } catch (e) {
    return Promise.reject(e);
  }
}

function namecheapSection(host: WizardHost, vault?: VaultUi): Section {
  const list = el('ul', { class: 'conn-list' });
  const user = el('input', { type: 'text', id: 'nc-user', autocomplete: 'off', spellcheck: 'false' });
  const key = el('input', { type: 'password', id: 'nc-key', autocomplete: 'off' });
  const label = el('input', { type: 'text', id: 'nc-label', autocomplete: 'off' });
  // The IPv4 by hand: only when Namecheap's trace did not give it (ADR-0016 p. 3).
  const ip = el('input', { type: 'text', id: 'nc-ip', autocomplete: 'off', spellcheck: 'false', inputmode: 'decimal' });
  const ipRow = el('div', { hidden: '' }, el('label', { for: 'nc-ip' }, t('ncIp')), ip);
  const ipShown = el('div', { class: 'nc-ip', role: 'status' });
  const clear = () => {
    for (const f of [user, key, label, ip]) f.value = '';
    ipRow.hidden = true;
    ipShown.replaceChildren();
  };

  const ui = block<NamecheapList>(render, host);

  /** Step 2: the IPv4 Namecheap sees, with Copy; none — the field to type it. */
  const showIp = el('button', { type: 'button', class: 'btn btn--ghost' }, ...withIcon('web', t('ncShowIp')));
  showIp.addEventListener('click', () => {
    const granted = askNamecheapAccess();
    ui.run(async (session) => {
      if (!(await granted)) throw new Error(t('ncRefused_access'));
      const { ip: found } = await send({ type: 'AUTH_NC_IP' }).catch((e) => {
        throw codedError(e);
      });
      if (host.live(session)) {
        ipShown.replaceChildren(
          ...(found ? [copyable(found, t('ncIpWhat')), el('p', { class: 'muted' }, t('ncIpHint'))] : []),
          ...(found ? [] : [el('p', { class: 'warning' }, t('ncIpUnknown'))]),
        );
        if (!found) ipRow.hidden = false;
      }
      return send({ type: 'AUTH_NC_LIST' });
    });
  });

  const add = el('button', { type: 'button', class: 'btn btn--primary' }, ...withIcon('key', t('actionAdd')));
  add.addEventListener('click', () => {
    const granted = askNamecheapAccess();
    ui.run(async (session) => {
      if (!(await granted)) throw new Error(t('ncRefused_access'));
      const fields = () => [user, key, label, ip].map((f) => f.value).join('\n');
      const sent = fields();
      let r: NamecheapList;
      try {
        r = await send({
          type: 'AUTH_NC_SAVE',
          user: user.value,
          key: key.value,
          label: label.value,
          ...(ip.value.trim() ? { clientIp: ip.value } : {}),
        });
      } catch (e) {
        if (e instanceof Error && e.message === NC_NEEDS_IP && host.live(session)) ipRow.hidden = false;
        throw codedError(e);
      }
      // Typed over while it ran, or the wizard closed: the new input stays, the list shows the result.
      if (fields() === sent && host.live(session)) {
        clear();
        host.done(session);
      }
      return r;
    });
  });
  ui.actions.append(add);

  /** FR-SET-3c "Check": the last answer per connection, in the panel only (never stored). */
  const checked = new Map<string, { ok: boolean; text: string }>();

  function row(c: NcConnectionInfo): HTMLElement {
    const name = el('input', { type: 'text', autocomplete: 'off', 'aria-label': t('ncLabel') });
    name.value = c.label;
    const check = el(
      'button',
      { type: 'button', class: 'btn btn--ghost btn--compact', 'aria-label': t('ncCheck'), title: t('ncCheck') },
      ...withIcon('check-status', t('ncCheck')),
    );
    check.addEventListener('click', () => {
      // The host first, within the click: this also restores access after an import (FR-SET-6).
      const granted = askNamecheapAccess();
      ui.run(async () => {
        try {
          if (!(await granted)) throw new Error(t('ncRefused_access'));
          const { domains } = await send({ type: 'AUTH_NC_CHECK', id: c.id }).catch((e) => {
            throw codedError(e);
          });
          checked.set(c.id, { ok: true, text: t('ncWorks', String(domains)) });
        } catch (e) {
          checked.set(c.id, { ok: false, text: e instanceof Error ? e.message : String(e) });
        }
        return send({ type: 'AUTH_NC_LIST' });
      });
    });
    const result = checked.get(c.id);
    const state = result ? (result.ok ? 'ok' : 'bad') : undefined;
    const line = result ? [el('p', { class: `conn-check conn-check--${state}`, role: 'status' }, result.text)] : [];
    if (state) name.dataset.check = state;
    name.addEventListener('change', () => {
      if (!name.value.trim()) name.value = c.label;
      else ui.run(() => send({ type: 'AUTH_NC_LABEL', id: c.id, label: name.value }));
    });
    const remove = ui.button(
      t('actionRemove'),
      'trash',
      async () => {
        const go = await confirmWarning(document.body, {
          title: t('cfRemoveTitle', c.label),
          items: [t('ncRemoveNote'), t('ncRemoveJobs')],
          confirm: t('actionRemove'),
          danger: true,
        });
        return go ? send({ type: 'AUTH_NC_REMOVE', id: c.id }) : send({ type: 'AUTH_NC_LIST' });
      },
      'danger',
    );
    return el('li', {}, name, ...login(vault, `nc:${c.id}`, c.label), check, remove, ...line);
  }

  function render(s: NamecheapList): void {
    // A removed connection's answer goes with it.
    for (const id of checked.keys()) if (!s.connections.some((c) => c.id === id)) checked.delete(id);
    list.replaceChildren(...s.connections.map(row));
    const text = s.connections.length ? t('ncConnected', String(s.connections.length)) : t('ncNotSet');
    // The key just saved: how many domains its account has (FR-SET-3c).
    say(ui.status, s.domains === undefined ? text : `${text} ${t('ncDomains', String(s.domains))}`);
  }

  const steps = [
    step(1, t('nStep1Title'), el('p', {}, t('nStep1Text')), el('p', {}, outLink(NAMECHEAP.apiAccess, t('nStep1Link')))),
    step(2, t('nStep2Title'), el('p', {}, t('nStep2Text')), el('div', { class: 'actions' }, showIp), ipShown),
    step(
      3,
      t('nStep3Title'),
      el('p', {}, t('nStep3Text')),
      el('label', { for: 'nc-user' }, t('ncUser')),
      user,
      el('label', { for: 'nc-key' }, t('ncKey')),
      key,
      ipRow,
      el('label', { for: 'nc-label' }, t('ncLabelOptional')),
      label,
      ui.actions,
    ),
  ];
  const content = el('div', { class: 'wizard' }, ...steps, ui.formError);
  ui.scope(list, content);

  return {
    nodes: [
      el('legend', {}, ...withIcon('brand-namecheap', 'Namecheap')),
      ui.status,
      list,
      el('p', { class: 'muted' }, t('ncRemoveNote')),
      ui.error,
    ],
    refresh: () => send({ type: 'AUTH_NC_LIST' }).then(render, ui.showError),
    wizard: {
      title: t('wizardNcTitle'),
      subtitle: t('wizardNcSubtitle'),
      glyph: 'brand-namecheap',
      content,
      // Nothing saved says a step is done for a new account: all three stay open.
      opened: () => markSteps(steps, [false, false, false], true),
      closed: () => {
        clear();
        ui.formError.hidden = true;
      },
    },
  };
}

/** FR-SET-6: what an import did, in one message; `warning` when something was left out. */
function importSummary(r: BackupImport): { text: string; warning: boolean } {
  const parts: string[] = [];
  if (r.client === 'imported') parts.push(t('backupClientImported'));
  if (r.client === 'secret_added') parts.push(t('backupClientSecretAdded'));
  if (r.client === 'other_kept') parts.push(t('backupClientOther'));
  parts.push(t('backupCfResult', String(r.cfAdded), String(r.cfSkipped)));
  // FR-SET-3c: said only when the file had Namecheap connections; the host may need allowing again.
  if (r.ncAdded || r.ncSkipped) parts.push(t('backupNcResult', String(r.ncAdded), String(r.ncSkipped)));
  parts.push(t(r.settings === 'imported' ? 'backupSettingsImported' : 'backupSettingsInvalid'));
  // FR-VAULT-8: said only when the file had a vault.
  if (r.vault) parts.push(t(`backupVault_${r.vault}`));
  if (r.client !== 'none') parts.push(t('backupSignInGoogle'));
  return {
    text: parts.join(' '),
    warning:
      r.client === 'other_kept' ||
      r.cfSkipped > 0 ||
      r.ncSkipped > 0 ||
      r.settings === 'invalid' ||
      (r.vault !== undefined && r.vault !== 'imported'),
  };
}

/**
 * FR-SET-6: a password field with a show/hide button beside it — the user can check what was typed.
 * `hide` puts it back to hidden (the drawer closed).
 */
function revealable(input: HTMLInputElement): { node: HTMLElement; hide: () => void } {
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
  return { node: el('div', { class: 'copyable' }, input, button), hide: () => paint(false) };
}

/**
 * FR-SET-6, ADR-0011: export and import of the backup file, each a wizard without steps. The
 * background encrypts and decrypts: the panel sends the password and the file, never sees a secret.
 * `status`: the line on the page that reports the outcome; `after`: the lists read again.
 */
function backupWizards(host: WizardHost, status: HTMLElement, after: () => Promise<void>) {
  const password = (id: string) => el('input', { type: 'password', id, autocomplete: 'new-password' });
  const pass = password('backup-pass');
  const again = password('backup-pass-again');
  const passShown = revealable(pass);
  const againShown = revealable(again);
  const out = block<void>(() => {}, host);
  out.actions.append(
    out.button(
      t('backupDownload'),
      'download',
      async (session) => {
        if (pass.value.length < MIN_PASSWORD) throw new Error(t('backupError_short', String(MIN_PASSWORD)));
        if (pass.value !== again.value) throw new Error(t('backupError_mismatch'));
        const { file } = await send({ type: 'AUTH_EXPORT', password: pass.value }).catch((e) => {
          throw codedError(e);
        });
        const url = URL.createObjectURL(new Blob([file], { type: 'application/json' }));
        const day = new Date().toLocaleDateString('sv'); // YYYY-MM-DD, the user's own day
        el('a', { href: url, download: `webmaster-tools-backup-${day}.json` }).click();
        setTimeout(() => URL.revokeObjectURL(url), 10_000);
        say(status, t('backupExported'), 'success');
        host.done(session);
      },
      'primary',
    ),
  );
  const exportContent = el(
    'div',
    { class: 'wizard' },
    el('p', {}, t('backupExportWhat')),
    el('p', {}, t('backupExportNot')),
    el('p', { class: 'warning' }, t('backupExportKeep')),
    el('label', { for: 'backup-pass' }, t('backupPassword', String(MIN_PASSWORD))),
    passShown.node,
    el('label', { for: 'backup-pass-again' }, t('backupPasswordAgain')),
    againShown.node,
    out.actions,
    out.formError,
  );
  out.scope(exportContent);

  // Import: the file is read here, its text goes to the background with the password.
  let picked: File | null = null;
  const fileName = el('p', { class: 'muted' }, t('backupNoFile'));
  const picker = el('input', { type: 'file', accept: '.json,application/json', hidden: '' });
  const pick = (file: File | null) => {
    picked = file;
    fileName.textContent = file ? file.name : t('backupNoFile');
  };
  const pickButton = el('button', { type: 'button', class: 'btn btn--ghost' }, ...withIcon('upload', t('backupPick')));
  pickButton.addEventListener('click', () => picker.click());
  picker.addEventListener('change', () => {
    pick(picker.files?.[0] ?? null);
    picker.value = ''; // the same file can be picked again
  });
  const importPass = el('input', { type: 'password', id: 'backup-import-pass', autocomplete: 'off' });
  const importShown = revealable(importPass);
  const inn = block<void>(() => {}, host);
  inn.actions.append(
    inn.button(
      t('actionImport'),
      'upload',
      async (session) => {
        // Taken at the click: the drawer may be closed and opened again while the file is read.
        const file = picked;
        const password = importPass.value;
        if (!file) throw new Error(t('backupError_noFile'));
        // A backup is a few kilobytes: a big file is not one, and is not read.
        if (file.size > MAX_FILE) throw new Error(t('backupError_notFile'));
        const r = await send({ type: 'AUTH_IMPORT', file: await file.text(), password }).catch((e) => {
          throw codedError(e);
        });
        const { text, warning } = importSummary(r);
        say(status, text, warning ? 'warning' : 'success');
        host.done(session);
        await after();
      },
      'primary',
    ),
  );
  const importContent = el(
    'div',
    { class: 'wizard' },
    el('p', {}, t('backupImportText')),
    el('div', { class: 'actions' }, pickButton),
    fileName,
    picker,
    el('label', { for: 'backup-import-pass' }, t('backupImportPassword')),
    importShown.node,
    inn.actions,
    inn.formError,
  );
  inn.scope(importContent);
  importContent.addEventListener('dragover', (e) => {
    if (e.dataTransfer?.types.includes('Files')) e.preventDefault(); // allow the drop
  });
  importContent.addEventListener('drop', (e) => {
    const file = e.dataTransfer?.files[0];
    if (!file) return;
    e.preventDefault(); // not open the file in the panel
    pick(file);
  });

  const exportWizard: Wizard = {
    title: t('wizardExportTitle'),
    subtitle: t('wizardExportSubtitle'),
    glyph: 'download',
    content: exportContent,
    opened: () => {},
    closed: () => {
      pass.value = '';
      again.value = '';
      passShown.hide();
      againShown.hide();
      out.formError.hidden = true;
    },
  };
  const importWizard: Wizard = {
    title: t('wizardImportTitle'),
    subtitle: t('wizardImportSubtitle'),
    glyph: 'upload',
    content: importContent,
    opened: () => {},
    closed: () => {
      importPass.value = '';
      importShown.hide();
      pick(null);
      inn.formError.hidden = true;
    },
  };
  // An error of a task whose drawer was closed meanwhile shows on the page (block()).
  return { exportWizard, importWizard, errors: [out.error, inn.error] };
}

/** FR-VAULT-7: a connection's login button (the vault's, full size here), when the vault is mounted. */
function login(vault: VaultUi | undefined, key: string, name: string, known?: string): HTMLElement[] {
  if (!vault) return [];
  const b = vault.entryButton(key, name, known);
  b.classList.remove('btn-icon--xs');
  return [b];
}

export function mountConnections(root: HTMLElement, vault?: VaultUi): () => Promise<void> {
  // One drawer, refilled with the wizard picked (drawer.ts); focus returns to "Add connection".
  let shown: Wizard | null = null;
  let opening = 0; // counts openings: a session is one of them
  const drawer = createDrawer(
    () => {
      shown?.closed();
      shown = null;
    },
    () => menu.trigger,
  );
  const session = () => (drawer.isOpen ? opening : -1);
  const host: WizardHost = {
    session,
    live: (n) => n >= 0 && n === session(),
    done: (n) => {
      if (host.live(n)) drawer.close();
    },
  };
  const google = googleSection(host, vault);
  const cloudflare = cloudflareSection(host, vault);
  const namecheap = namecheapSection(host, vault);
  const sections = [google, cloudflare, namecheap];
  const refreshAll = async () => {
    await Promise.all(sections.map((s) => s.refresh()));
  };
  // FR-SET-6: the outcome of an export or import, on the page under the bar.
  const backupStatus = el('p', { role: 'status' });
  const backup = backupWizards(host, backupStatus, refreshAll);
  const wizards: Record<string, Wizard | undefined> = {
    google: google.wizard,
    cloudflare: cloudflare.wizard,
    namecheap: namecheap.wizard,
    export: backup.exportWizard,
    import: backup.importWizard,
  };

  /** `opener`: where focus returns when the drawer closes. */
  const show = (id: string, opener: () => HTMLElement | null = () => menu.trigger) => {
    const w = wizards[id];
    if (!w) return;
    shown = w;
    drawer.title.replaceChildren(...withIcon(w.glyph, w.title));
    drawer.subtitle.textContent = w.subtitle;
    drawer.body.replaceChildren(w.content);
    drawer.footer.replaceChildren(
      ...(w.skill
        ? [
            el(
              'a',
              { class: 'btn btn--ghost', href: w.skill, target: '_blank', rel: 'noopener', title: t('skillNote') },
              ...withIcon('open-in-new', t('skillLink')),
            ),
          ]
        : []),
    );
    w.opened();
    opening++;
    drawer.open(opener);
  };
  const barButton = (id: 'export' | 'import', label: string, glyph: IconName) => {
    // Like the tabs: a narrow panel shows only the icon (style.css), so the name stays in aria-label.
    const b = el(
      'button',
      { type: 'button', class: 'btn btn--ghost btn--compact', 'aria-label': label, title: label },
      ...withIcon(glyph, label),
    );
    b.addEventListener('click', () => {
      say(backupStatus, '');
      show(id, () => b);
    });
    return b;
  };
  // FR-SET-1: one button, a menu of connection types; Yandex, Bing and Bunny DNS (ADR-0013, after v1)
  // are shown, not yet pickable.
  const soon = t('connectSoon');
  const menu = createMenu(
    t('actionAddConnection'),
    'plus',
    [
      { id: 'google', label: 'Google', glyph: 'brand-google' },
      { id: 'cloudflare', label: 'Cloudflare', glyph: 'brand-cloudflare' },
      // FR-SET-3c: a registrar — the domains job switches nameservers with it (ADR-0016).
      { id: 'namecheap', label: 'Namecheap', glyph: 'brand-namecheap' },
      { id: 'yandex', label: t('connectYandex'), glyph: 'brand-yandex-webmaster', disabled: true, note: soon },
      { id: 'bing', label: t('connectBing'), glyph: 'brand-bing-webmaster', disabled: true, note: soon },
      { id: 'bunny', label: 'Bunny DNS', glyph: 'brand-bunny', disabled: true, note: soon },
    ],
    (id) => show(id),
  );

  // 301-ui fieldset-group: the section name sits on the border (legend).
  const fieldset = (s: Section) => el('fieldset', { class: 'fieldset-group' }, ...s.nodes);
  root.append(
    el(
      'div',
      { class: 'conn-bar' },
      menu.root,
      barButton('export', t('actionExport'), 'download'),
      barButton('import', t('actionImport'), 'upload'),
    ),
    backupStatus,
    ...backup.errors,
    ...sections.map(fieldset),
    drawer.root,
  );
  // The login buttons follow the vault: read its status on each visit too (FR-VAULT-7).
  return async () => {
    await Promise.all([refreshAll(), vault?.refresh()]);
  };
}
