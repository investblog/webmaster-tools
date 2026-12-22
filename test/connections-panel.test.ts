// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mountConnections, signIn } from '@/panel/connections';

const conn = (id: string) => ({ id, label: `L ${id}`, addedAt: 1 });
let connections: ReturnType<typeof conn>[];
type Msg = {
  type: string;
  id?: string;
  label?: string;
  account?: string;
  token?: string;
  email?: string;
  accounts?: string[];
  signedOutOnly?: true;
  password?: string;
  file?: string;
  client?: string | null;
  user?: string;
  key?: string;
  clientIp?: string;
  grantedScope?: string;
};
let sent: Msg[];
/** AUTH_SIGN_OUT answers google_signed_in (the account was signed in again elsewhere). */
let signOutRefused: boolean;
/** `i18n.getUILanguage()`: picks the language of the wizards' guide links. */
let uiLanguage: string;
const gAccount = (sub: string) => ({ sub, email: `${sub}@x.com`, label: `${sub}@x.com`, signedIn: true, addedAt: 1 });
let google: ReturnType<typeof gAccount>[];
/** When set, AUTH_GOOGLE_LABEL waits for it — to hold a rename in flight. */
let labelGate: Promise<void> | null;
/** When set, a Global API Key save waits for it; `failX2`: account x2 fails in it. */
let cfGate: Promise<void> | null;
/** When set, AUTH_SET_CLIENT (a Google client save) waits for it. */
let clientGate: Promise<void> | null;
let failX2: boolean;
/** What AUTH_IMPORT answers (FR-SET-6). */
let importAnswer: { client: string; cfAdded: number; cfSkipped: number; settings: string };
/** x1 is offered as already connected. */
let x1Connected: boolean;
/** The Google client the background reports (FR-AUTH-6): an own one by default. */
let gClient: { clientId: string | null; publisher?: string };
const status = () => ({ ok: true, data: { ...gClient, hasClientSecret: false, accounts: google } });
/** The URL the panel opened the sign-in window at. */
let authUrl: string;
/** AUTH_COMPLETE answers this error instead of signing in. */
let completeError: string | null;
/** FR-SET-3c: the Namecheap world — saved connections, the host grant, the trace's IPv4, a save's error. */
let ncConns: { id: string; user: string; label: string; addedAt: number }[];
let ncGrant: boolean;
let ncTraceIp: string | null;
let ncSaveError: string | null;
let ncAsked: number;
/** Scope reported by Google's authorization redirect, when present. */
let returnedScope: string | undefined;
/** FR-AUTH-1a: the pages the sign-in window loads, as probed; origins here never answer. */
let probes: { url: string; init?: RequestInit }[];
let silent: Set<string>;

beforeEach(() => {
  probes = [];
  silent = new Set();
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    probes.push({ url, init });
    if (silent.has(new URL(url).origin)) throw new DOMException('The operation timed out.', 'TimeoutError');
    return new Response(null, { status: 404 });
  });
  ncConns = [];
  ncGrant = true;
  ncTraceIp = '203.0.113.7';
  ncSaveError = null;
  ncAsked = 0;
  connections = [conn('a'), conn('b')];
  google = [];
  gClient = { clientId: 'c' };
  authUrl = '';
  completeError = null;
  returnedScope = undefined;
  labelGate = null;
  cfGate = null;
  clientGate = null;
  failX2 = false;
  importAnswer = { client: 'other_kept', cfAdded: 1, cfSkipped: 1, settings: 'imported' };
  x1Connected = false;
  sent = [];
  uiLanguage = 'en-US';
  signOutRefused = false;
  vi.stubGlobal('browser', {
    i18n: { getMessage: (key: string) => key, getUILanguage: () => uiLanguage },
    identity: {
      getRedirectURL: () => 'https://x.chromiumapp.org/',
      // Google answers at once with a code for the state it was sent.
      launchWebAuthFlow: async ({ url }: { url: string }) => {
        authUrl = url;
        const query = new URLSearchParams({ code: 'c', state: new URL(url).searchParams.get('state') ?? '' });
        if (returnedScope !== undefined) query.set('scope', returnedScope);
        return `https://x.chromiumapp.org/?${query}`;
      },
    },
    storage: { local: { get: async () => ({}), set: async () => {} } },
    // FR-SET-3c: the host api.namecheap.com, asked for within the click.
    permissions: {
      request: vi.fn(async (p: { origins?: string[] }) => {
        ncAsked++;
        expect(p.origins).toEqual(['https://api.namecheap.com/*']);
        return ncGrant;
      }),
    },
    runtime: {
      sendMessage: vi.fn(async (m: Msg) => {
        sent.push(m);
        if (m.type === 'AUTH_STATUS') return status();
        if (m.type === 'AUTH_NC_IP') return { data: { ip: ncTraceIp } };
        if (m.type === 'AUTH_NC_SAVE') {
          if (ncSaveError) return { error: ncSaveError };
          const user = m.user ?? '';
          ncConns = [...ncConns, { id: user.toLowerCase(), user, label: m.label || user, addedAt: 1 }];
          return { data: { connections: ncConns, domains: 98 } };
        }
        if (m.type === 'AUTH_NC_CHECK') return ncSaveError ? { error: ncSaveError } : { data: { domains: 98 } };
        if (m.type === 'AUTH_NC_REMOVE') ncConns = ncConns.filter((c) => c.id !== m.id);
        if (m.type.startsWith('AUTH_NC_')) return { data: { connections: ncConns } };
        if (m.type === 'AUTH_COMPLETE') {
          if (completeError) return { error: completeError };
          google = [...google, gAccount(`s${google.length + 1}`)];
          return status();
        }
        if (m.type === 'AUTH_RESET_CLIENT') {
          google = [];
          gClient = { clientId: null, publisher: 'chrome' };
          return status();
        }
        if (m.type === 'AUTH_SET_CLIENT') {
          await clientGate;
          return status();
        }
        if (m.type === 'AUTH_SIGN_OUT') {
          if (signOutRefused) return { error: 'google_signed_in' };
          google = google.filter((a) => a.sub !== m.account);
          return { data: { ...status().data, revoked: true } };
        }
        if (m.type === 'AUTH_GOOGLE_LABEL') {
          await labelGate;
          if (m.label === 'boom') return { error: 'label failed' };
          google = google.map((a) => (a.sub === m.account ? { ...a, label: m.label ?? '' } : a));
          return status();
        }
        // A plain token for an account 'a' already holds (ADR-0005 p. 9).
        if (m.type === 'AUTH_CF_SAVE' && m.token === 'cfat_same') {
          await cfGate;
          return { data: { connections, sameAccount: ['a'] } };
        }
        // A Global API Key whose login sees two accounts: ask, then make one per picked account.
        if (m.type === 'AUTH_CF_SAVE' && m.email !== undefined) {
          await cfGate;
          // 'x2' fails while the others are made (a partial result).
          if (m.accounts?.includes('x2') && failX2) {
            // A stale pick of x1 that is already connected comes back with it, not as a token.
            const stale = x1Connected && m.accounts.includes('x1');
            connections = [...connections, ...m.accounts.filter((a) => a !== 'x2' && !(stale && a === 'x1')).map(conn)];
            const failed = [
              ...(stale ? [{ id: 'x1', name: 'One', error: 'cf_account_connected:One' }] : []),
              { id: 'x2', name: 'Two', error: 'cf_token_left:WT' },
            ];
            return { data: { connections, failed } };
          }
          if (!m.accounts)
            return {
              data: {
                connections,
                choose: [
                  { id: 'x1', name: 'One', ...(x1Connected ? { connected: true } : {}) },
                  { id: 'x2', name: 'Two' },
                ],
              },
            };
          connections = [...connections, ...m.accounts.map(conn)];
          return { data: { connections } };
        }
        if (m.type === 'AUTH_CF_REMOVE') connections = connections.filter((c) => c.id !== m.id);
        if (m.type === 'AUTH_CF_LABEL')
          connections = connections.map((c) => (c.id === m.id ? { ...c, label: m.label ?? '' } : c));
        if (m.type.startsWith('AUTH_CF_')) return { ok: true, data: { connections } };
        if (m.type === 'AUTH_EXPORT') return { data: { file: '{"format":"webmaster-tools-backup"}' } };
        if (m.type === 'AUTH_IMPORT')
          return m.password === 'bad password' ? { error: 'backup_wrong_password' } : { data: importAnswer };
        return { ok: true };
      }),
    },
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

describe('Google sign-in errors', () => {
  const status = { clientId: null, publisher: 'chrome' as const, hasClientSecret: false, accounts: [] };

  it('reports a rejected browser window without exposing its URL', async () => {
    vi.stubGlobal('browser', {
      i18n: { getMessage: (key: string) => key },
      identity: {
        getRedirectURL: () => 'https://x.chromiumapp.org/',
        launchWebAuthFlow: async () => {
          throw new Error('Authorization page could not be loaded.');
        },
      },
    });
    await expect(signIn(status)).rejects.toThrow('googleSignInWindowFailed');
  });

  it('reports missing Google permissions after the exchange', async () => {
    completeError = 'Access not granted: https://www.googleapis.com/auth/webmasters';
    await expect(signIn(status)).rejects.toThrow('googleSignInDenied');
  });

  it('passes the verified redirect scope to the background', async () => {
    returnedScope = 'openid email';
    await signIn(status);
    expect(sent.find((m) => m.type === 'AUTH_COMPLETE')?.grantedScope).toBe('openid email');
  });

  it('reports a verified Google denial', async () => {
    vi.stubGlobal('browser', {
      i18n: { getMessage: (key: string) => key },
      identity: {
        getRedirectURL: () => 'https://x.chromiumapp.org/',
        launchWebAuthFlow: async ({ url }: { url: string }) =>
          `https://x.chromiumapp.org/?error=access_denied&state=${new URL(url).searchParams.get('state')}`,
      },
    });
    await expect(signIn(status)).rejects.toThrow('googleSignInDenied');
  });

  it('probes the relay and Google with a time limit before opening the window', async () => {
    await signIn(status);
    expect(probes.map((p) => p.url).sort()).toEqual([
      'https://accounts.google.com/',
      'https://auth.webmaster.software/',
    ]);
    for (const p of probes) expect(p.init).toMatchObject({ method: 'HEAD', mode: 'no-cors', credentials: 'omit' });
    for (const p of probes) expect(p.init?.signal).toBeInstanceOf(AbortSignal);
  });

  it('an own client loads no relay: only Google is probed', async () => {
    await signIn({ ...status, clientId: 'own' });
    expect(probes.map((p) => p.url)).toEqual(['https://accounts.google.com/']);
  });

  it.each([
    ['https://auth.webmaster.software', 'googleRelayDown'],
    ['https://accounts.google.com', 'googleUnreachable'],
  ])('%s not answering: no window, %s', async (origin, message) => {
    silent.add(origin);
    await expect(signIn(status)).rejects.toThrow(message);
    expect(authUrl).toBe('');
  });

  it('a second sign-in while one runs is refused at once; the first goes on', async () => {
    const first = signIn(status);
    await expect(signIn(status)).rejects.toThrow('googleSignInBusy');
    await expect(first).resolves.toBeTruthy();
    await expect(signIn(status)).resolves.toBeTruthy();
  });

  it("the browser's refusal of a second window says one is already open", async () => {
    vi.stubGlobal('browser', {
      i18n: { getMessage: (key: string) => key },
      identity: {
        getRedirectURL: () => 'https://x.chromiumapp.org/',
        launchWebAuthFlow: async () => {
          throw new Error('Only one web auth flow is allowed at a time');
        },
      },
    });
    await expect(signIn(status)).rejects.toThrow('googleSignInBusy');
  });
});

const settle = () => new Promise((r) => setTimeout(r, 0));

/** Mounts the tab; `wizard` opens that type's wizard through "Add connection" (FR-SET-1/2). */
async function mount(wizard?: 'google' | 'cloudflare' | 'yandex') {
  const root = document.createElement('div');
  document.body.append(root);
  await mountConnections(root)();
  if (wizard) pick(root, wizard);
  return root;
}
function pick(root: HTMLElement, id: string) {
  root.querySelector<HTMLButtonElement>('[aria-haspopup="menu"]')?.click();
  root.querySelector<HTMLButtonElement>(`[role="menuitem"][data-id="${id}"]`)?.click();
}
const addButton = (root: HTMLElement) =>
  [...root.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === 'actionAdd');
/** The page's Cloudflare block (not the wizard). */
const cfBlock = (root: HTMLElement) =>
  [...root.querySelectorAll('fieldset')].find((f) => f.querySelector('legend')?.textContent === 'Cloudflare');
const dialog = (root: HTMLElement) => root.querySelector('dialog') as HTMLDialogElement;

describe('Connections: Cloudflare list (FR-SET-3/5)', () => {
  it('after a rename and a remove the remaining Remove buttons are enabled and work', async () => {
    const root = document.createElement('div');
    document.body.append(root);
    await mountConnections(root)();
    const rows = () => [...root.querySelectorAll('.conn-list li')];
    expect(rows()).toHaveLength(2);

    const name = rows()[0]?.querySelector('input') as HTMLInputElement;
    name.value = 'Main';
    name.dispatchEvent(new Event('change'));
    await settle();
    expect(sent.at(-1)).toMatchObject({ type: 'AUTH_CF_LABEL', id: 'a', label: 'Main' });
    for (const b of root.querySelectorAll<HTMLButtonElement>('.conn-list button')) expect(b.disabled).toBe(false);

    root.querySelector<HTMLButtonElement>('.conn-list li button')?.click();
    await settle();
    confirmDialog(true);
    await settle();
    expect(sent.at(-1)).toMatchObject({ type: 'AUTH_CF_REMOVE', id: 'a' });
    const remaining = root.querySelector<HTMLButtonElement>('.conn-list button') as HTMLButtonElement;
    expect(remaining.disabled).toBe(false);
    remaining.click();
    await settle();
    confirmDialog(true);
    await settle();
    expect(sent.at(-1)).toMatchObject({ type: 'AUTH_CF_REMOVE', id: 'b' });
    expect(rows()).toHaveLength(0);
  });

  it('Remove asks first: said no, nothing is removed and the buttons come back', async () => {
    const root = document.createElement('div');
    document.body.append(root);
    await mountConnections(root)();
    root.querySelector<HTMLButtonElement>('.conn-list li button')?.click();
    await settle();
    expect(document.querySelector('dialog[open]')?.textContent).toContain('cfRemoveJobs');
    // While the dialog is open the block's other buttons wait.
    for (const b of root.querySelectorAll<HTMLButtonElement>('.conn-list button')) expect(b.disabled).toBe(true);
    confirmDialog(false);
    await settle();
    expect(sent.some((m) => m.type === 'AUTH_CF_REMOVE')).toBe(false);
    expect(root.querySelectorAll('.conn-list li')).toHaveLength(2);
    for (const b of root.querySelectorAll<HTMLButtonElement>('.conn-list button')) expect(b.disabled).toBe(false);
  });
});

/** Answers the open confirmation dialog: its confirm button, or the one that says no. */
function confirmDialog(yes: boolean): void {
  const d = document.querySelector('dialog[open]') as HTMLDialogElement;
  expect(d).not.toBeNull();
  const buttons = [...d.querySelectorAll<HTMLButtonElement>('.dialog__footer button')];
  (yes
    ? buttons.find((b) => b.hasAttribute('data-confirm'))
    : buttons.find((b) => !b.hasAttribute('data-confirm'))
  )?.click();
}

describe('Connections: Cloudflare Global API Key (FR-SET-3a, ADR-0005)', () => {
  it('a key asks for its e-mail, then for the accounts; the fields are cleared once tokens are made', async () => {
    const root = await mount('cloudflare');
    const token = root.querySelector('#cf-token') as HTMLInputElement;
    const email = root.querySelector('#cf-email') as HTMLInputElement;
    const keyRow = email.parentElement as HTMLElement;
    const add = [...root.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === 'actionAdd');
    expect(keyRow.hidden).toBe(true);
    token.value = 'a'.repeat(37);
    token.dispatchEvent(new Event('input'));
    expect(keyRow.hidden).toBe(false);
    email.value = 'owner@example.com';
    add?.click();
    await settle();
    await settle();
    const boxes = root.querySelectorAll<HTMLInputElement>('.choice-list input[type="checkbox"]');
    expect([...boxes].map((b) => b.value)).toEqual(['x1', 'x2']);
    expect(token.value).toBe('a'.repeat(37)); // kept for the second press
    boxes[1]?.click();
    add?.click();
    await settle();
    await settle();
    expect(sent.filter((m) => m.type === 'AUTH_CF_SAVE').map((m) => m.accounts)).toEqual([undefined, ['x2']]);
    expect(root.querySelectorAll('.conn-list li')).toHaveLength(3);
    expect([token.value, email.value]).toEqual(['', '']);
    expect(keyRow.hidden).toBe(true);
    expect((root.querySelector('.choice-list') as HTMLElement).hidden).toBe(true);
  });

  /** Mounts, types a key and e-mail; returns the fields and an Add click that waits for the answer. */
  async function keyForm() {
    const root = await mount('cloudflare');
    const token = root.querySelector('#cf-token') as HTMLInputElement;
    const email = root.querySelector('#cf-email') as HTMLInputElement;
    token.value = 'a'.repeat(37);
    token.dispatchEvent(new Event('input'));
    email.value = 'owner@example.com';
    email.dispatchEvent(new Event('input'));
    const add = [...root.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === 'actionAdd');
    const choice = root.querySelector('.choice-list') as HTMLElement;
    // The wizard's own error line (the page has another).
    const error = [...root.querySelectorAll<HTMLElement>('.error')].find((e) => e.closest('.wizard')?.contains(token));
    return { root, token, email, add, choice, error };
  }

  it('the account list belongs to its key: another e-mail drops it; an answer for old fields is not shown', async () => {
    const { token, email, add, choice } = await keyForm();
    add?.click();
    await settle();
    await settle();
    expect(choice.hidden).toBe(false);
    email.value = 'other@example.com';
    email.dispatchEvent(new Event('input'));
    expect(choice.hidden).toBe(true);
    // A slow answer: the key is replaced by a token meanwhile.
    let open!: () => void;
    cfGate = new Promise((r) => {
      open = r;
    });
    add?.click();
    await settle();
    token.value = `cfat_${'x'.repeat(40)}`;
    token.dispatchEvent(new Event('input'));
    open();
    await settle();
    await settle();
    expect(choice.hidden).toBe(true);
    expect(token.value).toBe(`cfat_${'x'.repeat(40)}`); // the user's new input is left alone
  });

  it('a partial result: kept accounts listed, the failed one offered again with the reason', async () => {
    failX2 = true;
    const { root, add, choice, error, token } = await keyForm();
    add?.click();
    await settle();
    await settle();
    for (const b of choice.querySelectorAll<HTMLInputElement>('input')) b.click();
    add?.click();
    await settle();
    await settle();
    expect(root.querySelectorAll('.conn-list li')).toHaveLength(3); // a, b + x1
    expect([...choice.querySelectorAll<HTMLInputElement>('input')].map((b) => b.value)).toEqual(['x2']);
    expect(error?.hidden).toBe(false);
    expect(error?.textContent).toBe('Two: cfTokenLeft');
    expect(token.value).toBe('a'.repeat(37)); // kept to try x2 again
  });

  it('failures are shown even when the fields were edited while the request ran', async () => {
    failX2 = true;
    const { root, add, choice, error } = await keyForm();
    add?.click();
    await settle();
    await settle();
    for (const b of choice.querySelectorAll<HTMLInputElement>('input')) b.click();
    let open!: () => void;
    cfGate = new Promise((r) => {
      open = r;
    });
    add?.click();
    await settle();
    const label = root.querySelector('#cf-label') as HTMLInputElement;
    label.value = 'typed meanwhile';
    open();
    await settle();
    await settle();
    expect(error?.textContent).toBe('Two: cfTokenLeft');
    expect(label.value).toBe('typed meanwhile');
    expect(root.querySelectorAll('.conn-list li')).toHaveLength(3);
  });

  it('an account already connected is listed but cannot be ticked', async () => {
    x1Connected = true;
    const { add, choice } = await keyForm();
    add?.click();
    await settle();
    await settle();
    const x1 = choice.querySelector('#cf-acc-x1') as HTMLInputElement;
    expect(x1.disabled).toBe(true);
    expect(choice.querySelector('label[for="cf-acc-x1"]')?.textContent).toBe('One — cfAccountAlready');
    expect((choice.querySelector('#cf-acc-x2') as HTMLInputElement).disabled).toBe(false);
  });

  it('a stale pick of a connected account: its reason is shown, it is not offered again', async () => {
    failX2 = true;
    const { add, choice, error } = await keyForm();
    add?.click();
    await settle();
    await settle();
    for (const b of choice.querySelectorAll<HTMLInputElement>('input')) b.click();
    x1Connected = true; // connected elsewhere meanwhile
    add?.click();
    await settle();
    await settle();
    expect([...choice.querySelectorAll<HTMLInputElement>('input')].map((b) => b.value)).toEqual(['x2']);
    expect(error?.textContent).toBe('One: cfAccountConnected\nTwo: cfTokenLeft');
  });

  it('a token (not a key) sends no e-mail field', async () => {
    const root = await mount('cloudflare');
    const token = root.querySelector('#cf-token') as HTMLInputElement;
    token.value = `cfat_${'x'.repeat(40)}`;
    token.dispatchEvent(new Event('input'));
    expect(((root.querySelector('#cf-email') as HTMLElement).parentElement as HTMLElement).hidden).toBe(true);
    addButton(root)?.click();
    await settle();
    expect(sent.find((m) => m.type === 'AUTH_CF_SAVE')).not.toHaveProperty('email');
  });

  it('a token for an account already connected: kept, the wizard closes, the page status names the other', async () => {
    const root = await mount('cloudflare');
    const token = root.querySelector('#cf-token') as HTMLInputElement;
    token.value = 'cfat_same';
    addButton(root)?.click();
    await settle();
    await settle();
    expect(cfBlock(root)?.querySelector('[role=status]')?.textContent).toBe('cfConnected cfSameAccount');
    expect(token.value).toBe(''); // saved: the form is cleared as usual
    expect(dialog(root).open).toBe(false); // done: the page shows the result
  });

  it('the same-account warning shows even when the fields were edited while it was saved', async () => {
    const root = await mount('cloudflare');
    const token = root.querySelector('#cf-token') as HTMLInputElement;
    token.value = 'cfat_same';
    let open!: () => void;
    cfGate = new Promise((r) => {
      open = r;
    });
    addButton(root)?.click();
    await settle();
    const label = root.querySelector('#cf-label') as HTMLInputElement;
    label.value = 'typed meanwhile';
    open();
    await settle();
    await settle();
    expect(cfBlock(root)?.querySelector('[role=status]')?.textContent).toBe('cfConnected cfSameAccount');
    expect(label.value).toBe('typed meanwhile');
    expect(dialog(root).open).toBe(true); // the user's new input stays in front of them
  });
});

describe('Connections: Add connection → wizard (FR-SET-1/2)', () => {
  it('each pick opens its wizard, the same type twice included; a "soon" type opens nothing', async () => {
    const root = await mount();
    pick(root, 'yandex');
    expect(dialog(root).open).toBe(false);
    pick(root, 'cloudflare');
    expect(dialog(root).open).toBe(true);
    expect(root.querySelector('dialog #cf-token')).not.toBeNull();
    expect(root.querySelector('dialog #google-client-id')).toBeNull();
    expect(root.querySelector('dialog a[href="https://webmaster.software/skills/cloudflare-token"]')).not.toBeNull();
    dialog(root).close();
    pick(root, 'cloudflare');
    expect(dialog(root).open).toBe(true);
    dialog(root).close();
    pick(root, 'google');
    expect(root.querySelector('dialog #google-client-id')).not.toBeNull();
    expect(root.querySelector('dialog #cf-token')).toBeNull();
    expect(root.querySelector('dialog a[href="https://webmaster.software/skills/google-setup"]')).not.toBeNull();
  });

  it('Bunny DNS is listed with its mark as "soon" and opens nothing (ADR-0013: after v1)', async () => {
    const root = await mount();
    const row = root.querySelector<HTMLButtonElement>('[role="menuitem"][data-id="bunny"]');
    expect(row?.getAttribute('aria-disabled')).toBe('true');
    expect(row?.textContent).toContain('Bunny DNS');
    expect(row?.querySelector('.dropdown__note')?.textContent).toBe('connectSoon');
    expect(row?.querySelector('use')?.getAttribute('href')).toBe('/icons-sprite.svg#i-brand-bunny');
    pick(root, 'bunny');
    expect(dialog(root).open).toBe(false);
  });

  it('Export and Import keep their names in aria-label and the tooltip (a narrow panel shows only the icon)', async () => {
    const root = await mount();
    const bar = [...root.querySelectorAll<HTMLButtonElement>('.conn-bar > button')];
    expect(bar.map((b) => [b.getAttribute('aria-label'), b.title, b.classList.contains('btn--compact')])).toEqual([
      ['actionExport', 'actionExport', true],
      ['actionImport', 'actionImport', true],
    ]);
  });

  it.each([
    ['yandex', 'brand-yandex-webmaster'],
    ['bing', 'brand-bing-webmaster'],
  ])('%s is listed with its mark as "soon"', async (id, glyph) => {
    const root = await mount();
    const row = root.querySelector<HTMLButtonElement>(`[role="menuitem"][data-id="${id}"]`);
    expect(row?.getAttribute('aria-disabled')).toBe('true');
    expect(row?.querySelector('use')?.getAttribute('href')).toBe(`/icons-sprite.svg#i-${glyph}`);
  });

  it('a Russian browser gets the Russian guides', async () => {
    uiLanguage = 'ru-RU';
    const root = await mount();
    pick(root, 'cloudflare');
    expect(
      root.querySelector('dialog a[href="https://ru.webmaster.software/skills/cloudflare-token/"]'),
    ).not.toBeNull();
    dialog(root).close();
    pick(root, 'google');
    expect(root.querySelector('dialog a[href="https://ru.webmaster.software/skills/google-setup/"]')).not.toBeNull();
  });

  it('Google: with a saved client the set-up steps are folded and done; sign-in is open', async () => {
    const root = await mount('google');
    const steps = [...root.querySelectorAll<HTMLDetailsElement>('dialog details.step:not([hidden])')];
    expect(steps.map((s) => s.open)).toEqual([false, false, false, false, true, true]); // no secret yet
    expect(steps.map((s) => s.classList.contains('step--done'))).toEqual([true, true, true, true, false, false]);
  });

  it('closing the wizard forgets what was typed: token, key, e-mail, label, the account list', async () => {
    const root = await mount('cloudflare');
    const token = root.querySelector('#cf-token') as HTMLInputElement;
    const email = root.querySelector('#cf-email') as HTMLInputElement;
    token.value = 'a'.repeat(37);
    token.dispatchEvent(new Event('input'));
    email.value = 'owner@example.com';
    email.dispatchEvent(new Event('input'));
    addButton(root)?.click();
    await settle();
    await settle();
    const choice = root.querySelector('.choice-list') as HTMLElement;
    expect(choice.hidden).toBe(false);
    (root.querySelector('#cf-label') as HTMLInputElement).value = 'mine';
    dialog(root).close();
    await settle();
    const fields = ['#cf-token', '#cf-email', '#cf-label', '#cf-account'];
    expect(fields.map((f) => (root.querySelector(f) as HTMLInputElement).value)).toEqual(['', '', '', '']);
    expect(choice.hidden).toBe(true);
  });

  it('a page task run before the Google wizard was ever shown leaves its buttons enabled', async () => {
    google = [gAccount('s1')];
    const root = await mount();
    const name = root.querySelector('.conn-list li input') as HTMLInputElement;
    name.value = 'Main';
    name.dispatchEvent(new Event('change'));
    for (let k = 0; k < 3; k++) await settle();
    pick(root, 'google');
    const buttons = [...root.querySelectorAll<HTMLButtonElement>('dialog .wizard button')];
    // The redirect URI's copy button (§8) is named by its label.
    expect(buttons.map((b) => b.textContent || b.getAttribute('aria-label'))).toEqual([
      'actionCopy',
      'actionLoadJson',
      'actionSave',
      'actionAddGoogle',
      'actionUseBuiltIn', // hidden: no built-in client in this build
    ]);
    for (const b of buttons) expect(b.disabled, b.textContent ?? '').toBe(false);
  });

  /** Key and e-mail typed into an open Cloudflare wizard. */
  function typeKey(root: HTMLElement) {
    const token = root.querySelector('#cf-token') as HTMLInputElement;
    const email = root.querySelector('#cf-email') as HTMLInputElement;
    token.value = 'a'.repeat(37);
    token.dispatchEvent(new Event('input'));
    email.value = 'owner@example.com';
    email.dispatchEvent(new Event('input'));
  }
  const gate = () => {
    let open!: () => void;
    cfGate = new Promise((r) => {
      open = r;
    });
    return () => open();
  };

  it('closed mid-save and opened again: the old answer neither fills nor closes the new opening', async () => {
    const root = await mount('cloudflare');
    typeKey(root);
    let release = gate();
    addButton(root)?.click(); // asks for the accounts
    await settle();
    dialog(root).close();
    pick(root, 'cloudflare');
    typeKey(root); // the same values again
    release();
    for (let k = 0; k < 3; k++) await settle();
    expect((root.querySelector('.choice-list') as HTMLElement).hidden).toBe(true);

    (root.querySelector('#cf-token') as HTMLInputElement).value = 'cfat_same';
    (root.querySelector('#cf-token') as HTMLInputElement).dispatchEvent(new Event('input'));
    release = gate();
    addButton(root)?.click(); // will succeed
    await settle();
    dialog(root).close();
    pick(root, 'cloudflare');
    release();
    for (let k = 0; k < 3; k++) await settle();
    expect(dialog(root).open).toBe(true); // the new opening is the user's
  });

  it('closed mid-save and opened again: the old failure goes to the page, not the new wizard', async () => {
    failX2 = true;
    const root = await mount('cloudflare');
    typeKey(root);
    addButton(root)?.click();
    await settle();
    await settle();
    for (const b of root.querySelectorAll<HTMLInputElement>('.choice-list input')) b.click();
    const release = gate();
    addButton(root)?.click();
    await settle();
    dialog(root).close();
    pick(root, 'cloudflare');
    release();
    for (let k = 0; k < 3; k++) await settle();
    expect(cfBlock(root)?.querySelector<HTMLElement>('.error')?.textContent).toBe('Two: cfTokenLeft');
    expect(root.querySelector<HTMLElement>('dialog .wizard > .error')?.hidden).toBe(true);
  });

  it('Google: a saved client clears the secret field; a save from a closed opening leaves the new one alone', async () => {
    const root = await mount('google');
    const secret = root.querySelector('#google-client-secret') as HTMLInputElement;
    const save = () =>
      [...root.querySelectorAll<HTMLButtonElement>('dialog button')].find((b) => b.textContent === 'actionSave');
    secret.value = 's1';
    save()?.click();
    for (let k = 0; k < 3; k++) await settle();
    expect(sent.find((m) => m.type === 'AUTH_SET_CLIENT')).toMatchObject({ clientSecret: 's1' });
    expect(secret.value).toBe(''); // saved, never shown back

    let release!: () => void;
    clientGate = new Promise((r) => {
      release = r;
    });
    secret.value = 's2';
    save()?.click();
    await settle();
    dialog(root).close();
    pick(root, 'google');
    secret.value = 'typed in the new opening';
    const first = root.querySelector('dialog details.step') as HTMLDetailsElement;
    first.open = true; // the user unfolds a done step
    release();
    for (let k = 0; k < 3; k++) await settle();
    expect(secret.value).toBe('typed in the new opening');
    expect(first.open).toBe(true);
  });

  it('Google: signing in from the wizard closes it, the account is listed, focus is back on the menu', async () => {
    const root = await mount('google');
    [...root.querySelectorAll<HTMLButtonElement>('dialog button')]
      .find((b) => b.textContent === 'actionSignIn')
      ?.click();
    for (let k = 0; k < 5; k++) await settle();
    expect(sent.some((m) => m.type === 'AUTH_COMPLETE')).toBe(true);
    expect(dialog(root).open).toBe(false);
    expect(root.querySelectorAll('.conn-list li')).toHaveLength(3); // s1 + the two Cloudflare ones
    expect(document.activeElement).toBe(root.querySelector('[aria-haspopup="menu"]'));
  });

  it('Google: a client JSON dropped on the wizard is saved; a missing redirect is warned about there', async () => {
    const root = await mount('google');
    const json = JSON.stringify({ web: { client_id: 'cid', client_secret: 'sec', redirect_uris: ['https://other/'] } });
    const drop = new Event('drop', { bubbles: true, cancelable: true });
    Object.defineProperty(drop, 'dataTransfer', {
      value: { files: [new File([json], 'client.json')], types: ['Files'] },
    });
    root.querySelector('dialog .wizard')?.dispatchEvent(drop);
    for (let k = 0; k < 5; k++) await settle();
    expect(drop.defaultPrevented).toBe(true); // the panel does not open the file
    expect(sent.find((m) => m.type === 'AUTH_SET_CLIENT')).toMatchObject({ clientId: 'cid', clientSecret: 'sec' });
    const warning = root.querySelector<HTMLElement>('dialog .warning');
    expect([warning?.hidden, warning?.textContent]).toEqual([false, 'googleJsonNoRedirect']);
  });

  it('Account ID shows only for an account token (cfat_), and is emptied when hidden', async () => {
    const root = await mount('cloudflare');
    const token = root.querySelector('#cf-token') as HTMLInputElement;
    const accountId = root.querySelector('#cf-account') as HTMLInputElement;
    const row = accountId.parentElement as HTMLElement;
    const type = (v: string) => {
      token.value = v;
      token.dispatchEvent(new Event('input'));
    };
    expect(row.hidden).toBe(true); // nothing typed yet
    type('cfut_abc');
    expect(row.hidden).toBe(true); // a user token
    type('a'.repeat(37));
    expect(row.hidden).toBe(true); // a Global API Key: its accounts are ticked in a list
    type(`cfat_${'x'.repeat(40)}`);
    expect(row.hidden).toBe(false);
    accountId.value = 'acc1';
    type('cfut_abc');
    expect([row.hidden, accountId.value]).toEqual([true, '']);
    addButton(root)?.click();
    await settle();
    expect(sent.find((m) => m.type === 'AUTH_CF_SAVE')).toMatchObject({ accountId: '' });
  });

  it('the menu: ↑ opens on the last item, Escape closes it back to the button', async () => {
    const root = await mount();
    const trigger = root.querySelector('[aria-haspopup="menu"]') as HTMLButtonElement;
    trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect((document.activeElement as HTMLElement).dataset.id).toBe('bunny');
    document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(trigger);
  });

  it('a save that fails after the wizard was closed is reported on the page', async () => {
    failX2 = true;
    const root = await mount('cloudflare');
    const token = root.querySelector('#cf-token') as HTMLInputElement;
    token.value = 'a'.repeat(37);
    token.dispatchEvent(new Event('input'));
    (root.querySelector('#cf-email') as HTMLInputElement).value = 'owner@example.com';
    addButton(root)?.click();
    await settle();
    await settle();
    for (const b of root.querySelectorAll<HTMLInputElement>('.choice-list input')) b.click();
    let open!: () => void;
    cfGate = new Promise((r) => {
      open = r;
    });
    addButton(root)?.click();
    await settle();
    dialog(root).close(); // closed while the tokens are being made
    open();
    await settle();
    await settle();
    const pageError = cfBlock(root)?.querySelector<HTMLElement>('.error');
    expect(pageError?.hidden).toBe(false);
    expect(pageError?.textContent).toBe('Two: cfTokenLeft');
    expect(root.querySelectorAll('.conn-list li')).toHaveLength(3);
  });
});

describe('Connections: Namecheap (FR-SET-3c, ADR-0016)', () => {
  const button = (root: HTMLElement, text: string) =>
    [...dialog(root).querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === text);
  const field = (root: HTMLElement, id: string) => root.querySelector<HTMLInputElement>(`#${id}`) as HTMLInputElement;
  const fill = (root: HTMLElement) => {
    field(root, 'nc-user').value = 'NcUser';
    field(root, 'nc-key').value = 'secret-key';
    field(root, 'nc-label').value = 'Reg';
  };

  it('is a pickable type with its mark; the wizard has three open steps', async () => {
    const root = await mount();
    pick(root, 'namecheap');
    expect(dialog(root).open).toBe(true);
    const steps = [...dialog(root).querySelectorAll<HTMLDetailsElement>('details.step')];
    expect(steps.map((s) => s.querySelector('summary')?.textContent)).toEqual([
      '1nStep1Title',
      '2nStep2Title',
      '3nStep3Title',
    ]);
    expect(steps.every((s) => s.open)).toBe(true);
    expect(
      dialog(root).querySelector('a[href="https://ap.www.namecheap.com/settings/tools/apiaccess/"]'),
    ).not.toBeNull();
    const legend = [...root.querySelectorAll('legend')].find((l) => l.textContent === 'Namecheap');
    expect(legend?.querySelector('use')?.getAttribute('href')).toBe('/icons-sprite.svg#i-brand-namecheap');
  });

  it('"Show my IP" asks for the host first, then shows the address with Copy; none — the IPv4 field', async () => {
    const root = await mount();
    pick(root, 'namecheap');
    button(root, 'ncShowIp')?.click();
    for (let k = 0; k < 4; k++) await settle();
    expect(ncAsked).toBe(1);
    expect(dialog(root).querySelector('.nc-ip .copyable__value')?.textContent).toBe('203.0.113.7');
    ncTraceIp = null;
    button(root, 'ncShowIp')?.click();
    for (let k = 0; k < 4; k++) await settle();
    expect(dialog(root).querySelector('.nc-ip .copyable__value')).toBeNull();
    expect(field(root, 'nc-ip').closest('div')?.hidden).toBe(false);
  });

  it('Add: the host is asked within the click; refused — nothing is sent, the reason is said', async () => {
    ncGrant = false;
    const root = await mount();
    pick(root, 'namecheap');
    fill(root);
    button(root, 'actionAdd')?.click();
    for (let k = 0; k < 4; k++) await settle();
    expect(ncAsked).toBe(1);
    expect(sent.some((m) => m.type === 'AUTH_NC_SAVE')).toBe(false);
    expect(dialog(root).querySelector<HTMLElement>('.error:not([hidden])')?.textContent).toBe('ncRefused_access');
  });

  it('Add: the key is sent once, the wizard closes and forgets it, the list shows the account', async () => {
    const root = await mount();
    pick(root, 'namecheap');
    fill(root);
    button(root, 'actionAdd')?.click();
    for (let k = 0; k < 4; k++) await settle();
    expect(sent.filter((m) => m.type === 'AUTH_NC_SAVE')).toEqual([
      { type: 'AUTH_NC_SAVE', user: 'NcUser', key: 'secret-key', label: 'Reg' },
    ]);
    expect(dialog(root).open).toBe(false);
    expect(field(root, 'nc-key').value).toBe('');
    const labels = [...root.querySelectorAll<HTMLInputElement>('.conn-list input')].map((i) => i.value);
    expect(labels).toContain('Reg');
  });

  it('"Check" asks for the host, then frames the row by the answer: green with the count, red with the reason', async () => {
    ncConns = [{ id: 'ncuser', user: 'NcUser', label: 'Reg', addedAt: 1 }];
    const root = await mount();
    const press = async () => {
      root.querySelector<HTMLButtonElement>('.conn-list button[aria-label="ncCheck"]')?.click();
      for (let k = 0; k < 4; k++) await settle();
    };
    const label = () => [...root.querySelectorAll<HTMLInputElement>('.conn-list input')].find((i) => i.value === 'Reg');
    expect(label()?.dataset.check).toBeUndefined();
    await press();
    expect(ncAsked).toBe(1);
    expect(sent.filter((m) => m.type === 'AUTH_NC_CHECK')).toEqual([{ type: 'AUTH_NC_CHECK', id: 'ncuser' }]);
    expect(label()?.dataset.check).toBe('ok');
    expect(root.querySelector('.conn-check--ok')?.textContent).toBe('ncWorks');

    ncSaveError = 'namecheap_refused:key:1011102 API Key is invalid or API access has not been enabled';
    await press();
    expect(label()?.dataset.check).toBe('bad');
    expect(root.querySelector('.conn-check--bad')?.textContent).toBe('ncRefused_key');

    // No host granted: nothing is asked of the background, the row says why.
    ncGrant = false;
    await press();
    expect(sent.filter((m) => m.type === 'AUTH_NC_CHECK')).toHaveLength(2);
    expect(root.querySelector('.conn-check--bad')?.textContent).toBe('ncRefused_access');
  });

  it('a refusal stays in the wizard in words; no IPv4 found opens its field', async () => {
    const root = await mount();
    pick(root, 'namecheap');
    fill(root);
    ncSaveError = 'namecheap_refused:ip:198.51.100.4';
    button(root, 'actionAdd')?.click();
    for (let k = 0; k < 4; k++) await settle();
    expect(dialog(root).open).toBe(true);
    expect(dialog(root).querySelector<HTMLElement>('.error:not([hidden])')?.textContent).toBe('ncRefused_ip');
    // No address, and a refusal with no detail at all: still said in words.
    for (const [answer, text] of [
      ['namecheap_refused:ip:', 'ncRefused_ipUnknown'],
      ['namecheap_refused:access', 'ncRefused_access'],
    ]) {
      ncSaveError = answer as string;
      button(root, 'actionAdd')?.click();
      for (let k = 0; k < 4; k++) await settle();
      expect(dialog(root).querySelector<HTMLElement>('.error:not([hidden])')?.textContent).toBe(text);
    }
    ncSaveError = 'namecheap_needs_ip';
    button(root, 'actionAdd')?.click();
    for (let k = 0; k < 4; k++) await settle();
    expect(field(root, 'nc-ip').closest('div')?.hidden).toBe(false);
    expect(dialog(root).querySelector<HTMLElement>('.error:not([hidden])')?.textContent).toBe('ncNeedsIp');
  });
});

describe('Connections: an account Google dropped (FR-AUTH-5)', () => {
  const rowOf = (root: HTMLElement, sub: string) =>
    [...root.querySelectorAll<HTMLElement>('.conn-list li')].find(
      (li) => li.querySelector('input')?.title === `${sub}@x.com`,
    ) as HTMLElement;
  const labels = (li: HTMLElement) => [...li.querySelectorAll('button')].map((b) => b.textContent);

  it('offers Remove next to Sign in again; Remove asks, then signs out only a signed-out account', async () => {
    google = [gAccount('s1'), { ...gAccount('s2'), signedIn: false }];
    const root = document.createElement('div');
    document.body.append(root);
    await mountConnections(root)();
    expect(labels(rowOf(root, 's1'))).toEqual(['actionSignOut']);
    expect(labels(rowOf(root, 's2'))).toEqual(['actionSignInAgain', 'actionRemove']);

    const remove = () =>
      [...rowOf(root, 's2').querySelectorAll<HTMLButtonElement>('button')].find(
        (b) => b.textContent === 'actionRemove',
      );
    remove()?.click();
    await settle();
    expect(document.querySelector('dialog[open]')?.textContent).toContain('googleRemoveJobs');
    confirmDialog(false);
    await settle();
    expect(sent.some((m) => m.type === 'AUTH_SIGN_OUT')).toBe(false);

    remove()?.click();
    await settle();
    confirmDialog(true);
    await settle();
    await settle();
    expect(sent.filter((m) => m.type === 'AUTH_SIGN_OUT')).toEqual([
      { type: 'AUTH_SIGN_OUT', account: 's2', signedOutOnly: true },
    ]);
    expect(rowOf(root, 's2')).toBeUndefined();
    expect(root.querySelector<HTMLElement>('.error')?.hidden ?? true).toBe(true);
  });

  it('signed in again meanwhile: the refusal is said in words and the list shows it signed in', async () => {
    google = [{ ...gAccount('s1'), signedIn: false }];
    signOutRefused = true;
    const root = document.createElement('div');
    document.body.append(root);
    await mountConnections(root)();
    [...rowOf(root, 's1').querySelectorAll<HTMLButtonElement>('button')]
      .find((b) => b.textContent === 'actionRemove')
      ?.click();
    await settle();
    google = [gAccount('s1')]; // the other window signed in
    confirmDialog(true);
    for (let k = 0; k < 4; k++) await settle();
    const shown = [...root.querySelectorAll<HTMLElement>('.error')].find((e) => !e.hidden);
    expect(shown?.textContent).toBe('googleSignedInAgain');
    expect(labels(rowOf(root, 's1'))).toEqual(['actionSignOut']);
  });
});

describe('Connections: Google accounts (FR-SET-5, ADR-0004)', () => {
  it('a second rename made while the first is being saved is sent after it, not lost', async () => {
    google = [gAccount('s1'), gAccount('s2')];
    const root = document.createElement('div');
    document.body.append(root);
    await mountConnections(root)();
    const field = (sub: string) =>
      [...root.querySelectorAll<HTMLInputElement>('.conn-list li input')].find((i) => i.title === `${sub}@x.com`);
    let open!: () => void;
    labelGate = new Promise((r) => {
      open = r;
    });
    const first = field('s1') as HTMLInputElement;
    first.value = 'Main';
    first.dispatchEvent(new Event('change'));
    const second = field('s2') as HTMLInputElement;
    second.value = 'Client';
    second.dispatchEvent(new Event('change'));
    await settle();
    open();
    for (let k = 0; k < 5; k++) await settle();
    const renames = sent.filter((m) => m.type === 'AUTH_GOOGLE_LABEL').map((m) => [m.account, m.label]);
    expect(renames).toEqual([
      ['s1', 'Main'],
      ['s2', 'Client'],
    ]);
    expect(field('s1')?.value).toBe('Main');
    expect(field('s2')?.value).toBe('Client');
    for (const b of root.querySelectorAll<HTMLButtonElement>('button')) expect(b.disabled).toBe(false);
  });

  it('a queued rename that succeeds clears the error of the one before it', async () => {
    google = [gAccount('s1'), gAccount('s2')];
    const root = document.createElement('div');
    document.body.append(root);
    await mountConnections(root)();
    const field = (sub: string) =>
      [...root.querySelectorAll<HTMLInputElement>('.conn-list li input')].find((i) => i.title === `${sub}@x.com`);
    const errorLine = () =>
      [...root.querySelectorAll<HTMLElement>('.error')].find((e) => e.textContent === 'label failed');
    let open!: () => void;
    labelGate = new Promise((r) => {
      open = r;
    });
    const first = field('s1') as HTMLInputElement;
    first.value = 'boom';
    first.dispatchEvent(new Event('change'));
    const second = field('s2') as HTMLInputElement;
    second.value = 'Client';
    second.dispatchEvent(new Event('change'));
    await settle();
    open();
    for (let k = 0; k < 5; k++) await settle();
    expect(sent.filter((m) => m.type === 'AUTH_GOOGLE_LABEL').map((m) => m.label)).toEqual(['boom', 'Client']);
    expect(errorLine()?.hidden ?? true).toBe(true);
    expect(field('s2')?.value).toBe('Client');
  });
});

describe('Connections: backup export and import (FR-SET-6)', () => {
  const button = (root: HTMLElement, text: string) =>
    [...root.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === text) as HTMLButtonElement;
  const type = (root: HTMLElement, id: string, value: string) => {
    (root.querySelector(`#${id}`) as HTMLInputElement).value = value;
  };
  const drawerError = (root: HTMLElement) =>
    [...dialog(root).querySelectorAll<HTMLElement>('.error')].find((e) => !e.hidden)?.textContent;
  let downloads: string[];
  beforeEach(() => {
    downloads = [];
    URL.createObjectURL = vi.fn(() => 'blob:x');
    URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      downloads.push(this.download);
    });
  });
  afterEach(() => vi.restoreAllMocks());

  it('export checks the password here, then downloads the file the background made and closes', async () => {
    const root = await mount();
    button(root, 'actionExport').click();
    expect(dialog(root).open).toBe(true);
    // No skill page for a backup: the footer is empty.
    expect(dialog(root).querySelector('.drawer__footer')?.children).toHaveLength(0);
    type(root, 'backup-pass', 'short');
    type(root, 'backup-pass-again', 'short');
    button(root, 'backupDownload').click();
    await settle();
    expect(drawerError(root)).toBe('backupError_short');
    type(root, 'backup-pass', 'correct horse');
    type(root, 'backup-pass-again', 'correct horsE');
    button(root, 'backupDownload').click();
    await settle();
    expect(drawerError(root)).toBe('backupError_mismatch');
    expect(sent.some((m) => m.type === 'AUTH_EXPORT')).toBe(false);

    type(root, 'backup-pass-again', 'correct horse');
    button(root, 'backupDownload').click();
    for (let k = 0; k < 3; k++) await settle();
    expect(sent.at(-1)).toEqual({ type: 'AUTH_EXPORT', password: 'correct horse' });
    expect(downloads).toHaveLength(1);
    expect(downloads[0]).toMatch(/^webmaster-tools-backup-\d{4}-\d{2}-\d{2}\.json$/);
    expect(dialog(root).open).toBe(false);
    expect(root.querySelector('.conn-bar + [role="status"]')?.textContent).toBe('backupExported');
    // Closing forgot the password.
    button(root, 'actionExport').click();
    expect((root.querySelector('#backup-pass') as HTMLInputElement).value).toBe('');
  });

  it('import sends the dropped file with its password; a wrong password stays in the drawer; the outcome is on the page', async () => {
    const root = await mount();
    button(root, 'actionImport').click(); // the bar's: opens the drawer
    importButton(root).click(); // the drawer's own
    await settle();
    expect(drawerError(root)).toBe('backupError_noFile');

    const drop = new Event('drop', { cancelable: true });
    const file = new File(['{"format":"webmaster-tools-backup"}'], 'wt.json', { type: 'application/json' });
    Object.defineProperty(drop, 'dataTransfer', { value: { files: [file], types: ['Files'] } });
    dialog(root).querySelector('.wizard')?.dispatchEvent(drop);
    expect(dialog(root).textContent).toContain('wt.json');

    type(root, 'backup-import-pass', 'bad password');
    importButton(root).click();
    for (let k = 0; k < 3; k++) await settle();
    expect(drawerError(root)).toBe('backupError_wrongPassword');
    expect(dialog(root).open).toBe(true);

    type(root, 'backup-import-pass', 'correct horse');
    importButton(root).click();
    for (let k = 0; k < 5; k++) await settle();
    expect(sent.filter((m) => m.type === 'AUTH_IMPORT').at(-1)).toEqual({
      type: 'AUTH_IMPORT',
      file: '{"format":"webmaster-tools-backup"}',
      password: 'correct horse',
    });
    expect(dialog(root).open).toBe(false);
    const status = root.querySelector('.conn-bar + [role="status"]') as HTMLElement;
    expect(status.textContent).toContain('backupClientOther');
    expect(status.classList.contains('panel--warning')).toBe(true);
    // The lists are read again after the import.
    expect(sent.filter((m) => m.type === 'AUTH_CF_LIST').length).toBeGreaterThan(1);
    // Closing forgot the password and the file.
    button(root, 'actionImport').click();
    expect((root.querySelector('#backup-import-pass') as HTMLInputElement).value).toBe('');
    expect(dialog(root).textContent).toContain('backupNoFile');
  });

  it('a password can be shown to check it, and is hidden again when the drawer closes', async () => {
    const root = await mount();
    button(root, 'actionExport').click();
    const field = root.querySelector('#backup-pass') as HTMLInputElement;
    const eye = field.parentElement?.querySelector('button') as HTMLButtonElement;
    expect(field.type).toBe('password');
    expect(eye.getAttribute('aria-label')).toBe('actionShowPassword');
    eye.click();
    expect(field.type).toBe('text');
    expect(eye.getAttribute('aria-pressed')).toBe('true');
    expect(eye.getAttribute('aria-label')).toBe('actionHidePassword');
    // Each field has its own: the repeat stays hidden.
    expect((root.querySelector('#backup-pass-again') as HTMLInputElement).type).toBe('password');
    dialog(root).close();
    expect(field.type).toBe('password');
    expect(eye.getAttribute('aria-pressed')).toBe('false');
    // The import password too.
    button(root, 'actionImport').click();
    const importField = root.querySelector('#backup-import-pass') as HTMLInputElement;
    importField.parentElement?.querySelector('button')?.click();
    expect(importField.type).toBe('text');
  });

  /** Drops `file` on the open import drawer. */
  const dropFile = (root: HTMLElement, file: unknown) => {
    const drop = new Event('drop', { cancelable: true });
    Object.defineProperty(drop, 'dataTransfer', { value: { files: [file], types: ['Files'] } });
    dialog(root).querySelector('.wizard')?.dispatchEvent(drop);
  };

  it('a connection skipped alone makes the outcome a warning; all added — a success', async () => {
    importAnswer = { client: 'same', cfAdded: 0, cfSkipped: 2, settings: 'imported' };
    const root = await mount();
    const status = root.querySelector('.conn-bar + [role="status"]') as HTMLElement;
    for (const [skipped, tone] of [
      [2, 'panel--warning'],
      [0, 'panel--success'],
    ] as const) {
      importAnswer = { ...importAnswer, cfAdded: 2 - skipped, cfSkipped: skipped };
      button(root, 'actionImport').click();
      dropFile(root, new File(['{}'], 'wt.json'));
      type(root, 'backup-import-pass', 'correct horse');
      importButton(root).click();
      for (let k = 0; k < 5; k++) await settle();
      expect(status.classList.contains(tone), tone).toBe(true);
    }
  });

  it('the file and password are the ones of the click: closed and opened again while reading, the new password is not taken', async () => {
    const root = await mount();
    button(root, 'actionImport').click();
    let release!: (text: string) => void;
    dropFile(root, { name: 'slow.json', size: 10, text: () => new Promise<string>((r) => (release = r)) });
    type(root, 'backup-import-pass', 'first password');
    importButton(root).click();
    await settle();
    dialog(root).close(); // closing clears the fields
    button(root, 'actionImport').click();
    type(root, 'backup-import-pass', 'second password');
    release('{"x":1}');
    for (let k = 0; k < 5; k++) await settle();
    expect(sent.filter((m) => m.type === 'AUTH_IMPORT')).toEqual([
      { type: 'AUTH_IMPORT', file: '{"x":1}', password: 'first password' },
    ]);
    // Its outcome is on the page; the new opening stays as the user left it.
    expect(dialog(root).open).toBe(true);
    expect((root.querySelector('#backup-import-pass') as HTMLInputElement).value).toBe('second password');
  });
});

/** The Import button inside the open drawer. */
const importButton = (root: HTMLElement) =>
  [...dialog(root).querySelectorAll<HTMLButtonElement>('button')].find(
    (b) => b.textContent === 'actionImport',
  ) as HTMLButtonElement;

describe('Connections: the publisher client (FR-SET-2, FR-AUTH-1b/6)', () => {
  const wizardButton = (root: HTMLElement, text: string) =>
    [...dialog(root).querySelectorAll<HTMLButtonElement>('button')].find(
      (b) => b.textContent === text && !b.closest('[hidden]'),
    );
  /** The confirmation opened over the drawer: the last open dialog. */
  const answer = (yes: boolean) => {
    const d = [...document.querySelectorAll<HTMLDialogElement>('dialog[open]')].at(-1);
    const buttons = [...(d?.querySelectorAll<HTMLButtonElement>('.dialog__footer button') ?? [])];
    buttons.find((b) => b.hasAttribute('data-confirm') === yes)?.click();
  };
  /** Steps shown in the drawer outside the folded "own client" block. */
  const topSteps = (root: HTMLElement) =>
    [...dialog(root).querySelectorAll<HTMLDetailsElement>('.wizard > details.step')].filter((s) => !s.hidden);

  it('built-in: one open step signs in at the relay; the own-client steps are folded away', async () => {
    gClient = { clientId: null, publisher: 'chrome' };
    const root = await mount('google');
    expect(topSteps(root).map((s) => s.querySelector('summary')?.textContent)).toEqual(['1gPubTitle']);
    expect(topSteps(root)[0]?.hasAttribute('open')).toBe(true);
    const own = dialog(root).querySelector<HTMLDetailsElement>('details.advanced');
    expect(own?.hidden).toBe(false);
    expect(own?.open).toBe(false);
    expect(own?.querySelectorAll('details.step')).toHaveLength(5);
    expect(wizardButton(root, 'actionUseBuiltIn')).toBeUndefined();

    wizardButton(root, 'actionSignIn')?.click();
    for (let k = 0; k < 5; k++) await settle();
    const url = new URL(authUrl);
    expect(url.origin + url.pathname).toBe('https://auth.webmaster.software/start/chrome');
    expect(url.searchParams.has('client_id')).toBe(false);
    expect(sent.find((m) => m.type === 'AUTH_COMPLETE')?.client).toBeNull(); // started on the built-in client
    expect(sent.some((m) => m.type === 'AUTH_COMPLETE')).toBe(true);
    expect(dialog(root).open).toBe(false);
  });

  it('own client: the six steps, and a way back to the built-in one after a warning', async () => {
    gClient = { clientId: 'c', publisher: 'chrome' };
    google = [gAccount('s1')];
    const root = await mount('google');
    expect(topSteps(root)).toHaveLength(6);
    expect(dialog(root).querySelector<HTMLElement>('details.advanced')?.hidden).toBe(true);

    wizardButton(root, 'actionUseBuiltIn')?.click();
    await settle();
    answer(false);
    await settle();
    expect(sent.some((m) => m.type === 'AUTH_RESET_CLIENT')).toBe(false);

    wizardButton(root, 'actionUseBuiltIn')?.click();
    await settle();
    answer(true);
    for (let k = 0; k < 4; k++) await settle();
    expect(sent.filter((m) => m.type === 'AUTH_RESET_CLIENT')).toHaveLength(1);
    // Now on the built-in client: the wizard shows its one step, open.
    expect(topSteps(root).map((s) => s.querySelector('summary')?.textContent)).toEqual(['1gPubTitle']);
    expect(topSteps(root)[0]?.open).toBe(true);
  });

  it('no built-in client for this build: only the own-client steps, and why', async () => {
    gClient = { clientId: null };
    const root = await mount('google');
    expect(topSteps(root)).toHaveLength(6);
    expect(dialog(root).querySelector<HTMLElement>('details.advanced')?.hidden).toBe(true);
    expect(wizardButton(root, 'actionUseBuiltIn')).toBeUndefined();
    const note = [...dialog(root).querySelectorAll<HTMLElement>('p')].find(
      (p) => p.textContent === 'googleNoPublisher',
    );
    expect(note?.hidden).toBe(false);
  });

  it('the sign-in server down is said in words', async () => {
    gClient = { clientId: null, publisher: 'chrome' };
    completeError = 'google_relay_down';
    const root = await mount('google');
    wizardButton(root, 'actionSignIn')?.click();
    for (let k = 0; k < 5; k++) await settle();
    expect(dialog(root).open).toBe(true);
    expect(dialog(root).querySelector<HTMLElement>('.error:not([hidden])')?.textContent).toBe('googleRelayDown');
  });
});

describe('login buttons on the connections (FR-VAULT-7)', () => {
  it('each Google account, Cloudflare account and Namecheap connection gets one; a token of unknown account none', async () => {
    google = [gAccount('111')];
    connections = [{ ...conn('a'), account: 'acc-a' } as ReturnType<typeof conn>, conn('b')];
    ncConns = [{ id: 'ib', user: 'IB', label: 'IB', addedAt: 1 }];
    const asked: string[][] = [];
    const vault = {
      button: document.createElement('button'),
      entryButton: (key: string, name: string, login?: string) => {
        asked.push([key, name, login ?? '']);
        const b = document.createElement('button');
        b.className = 'btn-icon btn-icon--xs vault-entry';
        b.dataset.key = key;
        return b;
      },
      refresh: vi.fn(async () => {}),
    };
    const root = document.createElement('div');
    document.body.append(root);
    await mountConnections(root, vault)();
    const keys = [...root.querySelectorAll<HTMLElement>('.vault-entry')].map((b) => b.dataset.key);
    expect(keys).toEqual(['g:111', 'cf:acc-a', 'nc:ib']);
    expect(asked[0]).toEqual(['g:111', '111@x.com', '111@x.com']); // the address starts a new entry
    // Full size next to the rows' other buttons.
    expect(root.querySelector('.vault-entry')?.classList.contains('btn-icon--xs')).toBe(false);
    expect(vault.refresh).toHaveBeenCalled();
  });
});
