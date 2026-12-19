// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mountSitemaps } from '@/panel/sitemaps';

const SITES = [{ siteUrl: 'sc-domain:example.com', permissionLevel: 'siteOwner' }];

/** SITES_LIST answers are released by hand, so tests can order overlapping refreshes. */
let pending: Array<(reply: unknown) => void>;
let storageGet: ReturnType<typeof vi.fn>;
/** Google accounts AUTH_STATUS reports (FR-AUTH-7). */
let accounts: { sub: string; label: string; signedIn: boolean; addedAt: number }[];
let sendMessage: ReturnType<typeof vi.fn>;

beforeEach(() => {
  pending = [];
  accounts = [{ sub: 's1', label: 'Main', signedIn: true, addedAt: 1 }];
  storageGet = vi.fn(async () => ({}));
  sendMessage = vi.fn(
    (m: { type: string }) =>
      new Promise((resolve) => {
        if (m.type === 'SITES_LIST') pending.push(resolve);
        else if (m.type === 'AUTH_STATUS')
          resolve({ ok: true, data: { clientId: 'c', hasClientSecret: false, accounts } });
        else resolve({ ok: true });
      }),
  );
  vi.stubGlobal('browser', {
    i18n: { getMessage: (key: string) => key },
    storage: { local: { get: storageGet } },
    runtime: { sendMessage },
  });
});

/** Answers the n-th SITES_LIST once the panel has sent it (it asks for the accounts first). */
async function answer(n: number, reply: unknown): Promise<void> {
  for (let k = 0; k < 20 && !pending[n]; k++) await new Promise((r) => setTimeout(r, 0));
  pending[n]?.(reply);
}

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

function mount() {
  const root = document.createElement('div');
  document.body.append(root);
  const refresh = mountSitemaps(root);
  const start = root.querySelector<HTMLButtonElement>('.btn--primary') as HTMLButtonElement;
  const error = root.querySelector<HTMLElement>('.error') as HTMLElement;
  const boxes = () => root.querySelectorAll('.site-list input[type="checkbox"]');
  const listMode = () => {
    const radio = root.querySelector<HTMLInputElement>('#sm-mode-list') as HTMLInputElement;
    radio.checked = true;
    radio.dispatchEvent(new Event('change'));
    const urls = root.querySelector<HTMLTextAreaElement>('#sm-urls') as HTMLTextAreaElement;
    urls.value = 'https://example.com/sitemap.xml';
    urls.dispatchEvent(new Event('input'));
  };
  return { refresh, start, error, boxes, listMode };
}

const settle = () => new Promise((r) => setTimeout(r, 0));

describe('Sitemap tab — Start needs a loaded property list', () => {
  it('Start stays off before the first load, even with a URL list typed in', async () => {
    const { refresh, start, listMode } = mount();
    expect(start.disabled).toBe(true);
    const loading = refresh();
    listMode();
    await settle();
    expect(start.disabled).toBe(true); // SITES_LIST still pending: no property to map to
    await answer(0, { ok: true, data: { sites: SITES } });
    await loading;
    await settle();
    expect(start.disabled).toBe(false);
  });

  it('a failed load (not signed in) clears the list and keeps Start off', async () => {
    const { refresh, start, error, boxes } = mount();
    const first = refresh();
    await answer(0, { ok: true, data: { sites: SITES } });
    await first;
    expect(boxes()).toHaveLength(1);
    const second = refresh();
    await answer(1, { error: 'blocked_google' });
    await second;
    expect(boxes()).toHaveLength(0);
    expect(start.disabled).toBe(true);
    expect(error.hidden).toBe(false);
    expect(error.textContent).toBe('smSignInFirst');
  });

  it('only the latest refresh is applied: an older failure does not wipe a newer list', async () => {
    const { refresh, error, boxes } = mount();
    const older = refresh();
    const newer = refresh();
    await answer(1, { ok: true, data: { sites: SITES } });
    await newer;
    await answer(0, { error: 'blocked_google' });
    await older;
    expect(boxes()).toHaveLength(1);
    expect(error.hidden).toBe(true);
  });

  it('a slow template preview finishing after a switch to the list does not overwrite it', async () => {
    const { refresh, start, listMode } = mount();
    const first = refresh();
    await answer(0, { ok: true, data: { sites: SITES } });
    await first;
    // Template mode, settings read held back; nothing is selected, so its preview would be empty.
    let release: (v: unknown) => void = () => {};
    storageGet.mockImplementationOnce(() => new Promise((r) => (release = r)));
    const radio = document.querySelector('#sm-mode-template') as HTMLInputElement;
    radio.dispatchEvent(new Event('change'));
    listMode();
    await settle();
    expect(start.disabled).toBe(false);
    release({});
    await settle();
    expect(start.disabled).toBe(false); // the list preview stands
    expect(document.querySelectorAll('table tr')).toHaveLength(2);
  });

  it('a failed refresh voids a preview still running: it does not redraw the cleared table', async () => {
    const { refresh, start, boxes } = mount();
    const first = refresh();
    await answer(0, { ok: true, data: { sites: SITES } });
    await first;
    (boxes()[0] as HTMLInputElement).click(); // select the property: its template preview waits on settings
    let release: (v: unknown) => void = () => {};
    storageGet.mockImplementationOnce(() => new Promise((r) => (release = r)));
    const radio = document.querySelector('#sm-mode-template') as HTMLInputElement;
    radio.dispatchEvent(new Event('change'));
    const second = refresh();
    await answer(1, { error: 'blocked_google' });
    await second;
    release({});
    await settle();
    expect(document.querySelectorAll('table tr')).toHaveLength(0);
    expect(start.disabled).toBe(true);
  });

  it('a preview that fails on user input turns Start off and shows the error', async () => {
    const { refresh, start, error, listMode } = mount();
    const first = refresh();
    await answer(0, { ok: true, data: { sites: SITES } });
    await first;
    listMode();
    await settle();
    expect(start.disabled).toBe(false);
    storageGet.mockRejectedValueOnce(new Error('storage broke'));
    const radio = document.querySelector('#sm-mode-template') as HTMLInputElement;
    radio.checked = true;
    radio.dispatchEvent(new Event('change'));
    await settle();
    expect(start.disabled).toBe(true);
    expect(error.hidden).toBe(false);
    expect(error.textContent).toBe('storage broke');
    // Back to the list: a good preview clears that error and turns Start on again.
    listMode();
    await settle();
    expect(error.hidden).toBe(true);
    expect(start.disabled).toBe(false);
  });

  it('a good preview leaves an error that is not its own (sign in first) on screen', async () => {
    const { refresh, error, listMode } = mount();
    const first = refresh();
    await answer(0, { error: 'blocked_google' });
    await first;
    listMode();
    await settle();
    expect(error.hidden).toBe(false);
    expect(error.textContent).toBe('smSignInFirst');
  });

  it('Start sends only the valid lines, each with its property', async () => {
    const { refresh, start } = mount();
    const first = refresh();
    await answer(0, { ok: true, data: { sites: SITES } });
    await first;
    (document.querySelector('#sm-mode-list') as HTMLInputElement).checked = true;
    const urls = document.querySelector('#sm-urls') as HTMLTextAreaElement;
    urls.value = 'https://example.com/a.xml\nnot-a-url\nhttps://other.test/b.xml';
    urls.dispatchEvent(new Event('input'));
    await settle();
    expect(document.querySelectorAll('table tr')).toHaveLength(4); // header + three lines shown
    start.click();
    await settle();
    await settle();
    const send = (globalThis as unknown as { browser: { runtime: { sendMessage: ReturnType<typeof vi.fn> } } }).browser
      .runtime.sendMessage;
    const create = send.mock.calls.map((c) => c[0]).find((m) => m.type === 'JOB_CREATE');
    expect(create).toEqual({
      type: 'JOB_CREATE',
      kind: 'sitemaps',
      inputs: ['sc-domain:example.com https://example.com/a.xml', '- https://other.test/b.xml'],
      account: 's1',
    });
  });

  it('a preview that fails after the list loaded turns Start off and shows the error', async () => {
    const { refresh, start, error, listMode } = mount();
    const first = refresh();
    await answer(0, { ok: true, data: { sites: SITES } });
    await first;
    listMode();
    await settle();
    expect(start.disabled).toBe(false);
    // Template mode reads the settings; make that read fail on the next refresh.
    (document.querySelector('#sm-mode-template') as HTMLInputElement).checked = true;
    storageGet.mockRejectedValueOnce(new Error('storage broke'));
    const second = refresh();
    await answer(1, { ok: true, data: { sites: SITES } });
    await expect(second).resolves.toBeUndefined();
    expect(start.disabled).toBe(true);
    expect(error.textContent).toBe('storage broke');
  });
});

describe('Sitemap tab — Google account (FR-AUTH-7, ADR-0004)', () => {
  const sitesCalls = () => sendMessage.mock.calls.map((c) => c[0]).filter((m) => m.type === 'SITES_LIST');
  const accountRow = () => document.querySelector('#sm-account-label')?.parentElement as HTMLElement;
  const accountOptions = () =>
    [...accountRow().querySelectorAll<HTMLElement>('[role="option"]')].map((o) => [o.dataset.value, o.textContent]);
  /** As the user does it: open the chip, click the account. */
  const chooseAccount = (sub: string) => {
    accountRow().querySelector<HTMLButtonElement>('.dropdown__trigger')?.click();
    accountRow().querySelector<HTMLButtonElement>(`[role="option"][data-value="${sub}"]`)?.click();
  };

  it('one account: no picker, its properties; none signed in: sign in first, no SITES_LIST', async () => {
    const { refresh, error } = mount();
    const first = refresh();
    await answer(0, { ok: true, data: { sites: SITES } });
    await first;
    expect(accountRow().hidden).toBe(true);
    expect(sitesCalls()).toEqual([{ type: 'SITES_LIST', account: 's1' }]);
    accounts = [{ sub: 's1', label: 'Main', signedIn: false, addedAt: 1 }];
    await refresh();
    expect(sitesCalls()).toHaveLength(1);
    expect(error.textContent).toBe('smSignInFirst');
  });

  it('two accounts: the picker lists signed-in ones; switching loads the other list and drops the selection', async () => {
    accounts = [
      { sub: 's1', label: 'Main', signedIn: true, addedAt: 1 },
      { sub: 's2', label: 'Client', signedIn: true, addedAt: 2 },
      { sub: 's3', label: 'Dead', signedIn: false, addedAt: 3 },
    ];
    const { refresh, boxes, start } = mount();
    const first = refresh();
    await answer(0, { ok: true, data: { sites: SITES } });
    await first;
    expect(accountRow().hidden).toBe(false);
    expect(accountRow().querySelector('select')).toBeNull(); // the design system's selector, not a native one
    expect(accountOptions()).toEqual([
      ['s1', 'Main'],
      ['s2', 'Client'],
    ]);
    expect(accountRow().querySelector('.btn-chip__label')?.textContent).toBe('Main');
    (boxes()[0] as HTMLInputElement).click();
    chooseAccount('s2');
    expect(accountRow().querySelector('.btn-chip__label')?.textContent).toBe('Client');
    await answer(1, { ok: true, data: { sites: SITES } });
    await settle();
    await settle();
    expect(sitesCalls().at(-1)).toEqual({ type: 'SITES_LIST', account: 's2' });
    expect((boxes()[0] as HTMLInputElement).checked).toBe(false);
    (boxes()[0] as HTMLInputElement).click();
    await settle();
    start.click();
    await settle();
    await settle();
    const create = sendMessage.mock.calls.map((c) => c[0]).find((m) => m.type === 'JOB_CREATE');
    expect(create).toMatchObject({ kind: 'sitemaps', account: 's2' });
  });

  it('Start pressed while the other account is loading sends nothing under the previous one', async () => {
    accounts = [
      { sub: 's1', label: 'Main', signedIn: true, addedAt: 1 },
      { sub: 's2', label: 'Client', signedIn: true, addedAt: 2 },
    ];
    const { refresh, start, listMode } = mount();
    const first = refresh();
    await answer(0, { ok: true, data: { sites: SITES } });
    await first;
    listMode();
    await settle();
    expect(start.disabled).toBe(false);
    chooseAccount('s2');
    expect(start.disabled).toBe(true);
    start.click(); // a disabled button ignores clicks; the handler must not trust that either
    start.dispatchEvent(new Event('click'));
    await settle();
    await settle();
    expect(sendMessage.mock.calls.map((c) => c[0]).filter((m) => m.type === 'JOB_CREATE')).toEqual([]);
    await answer(1, { ok: true, data: { sites: SITES } });
    await settle();
    await settle();
    expect(start.disabled).toBe(false);
  });
});

describe('Sitemap tab — selection (FR-MAP-1)', () => {
  const THREE = ['sc-domain:alpha.com', 'sc-domain:beta.com', 'sc-domain:gamma.com'].map((siteUrl) => ({
    siteUrl,
    permissionLevel: 'siteOwner',
  }));
  const byText = (root: Element, key: string) =>
    [...root.querySelectorAll<HTMLButtonElement>('button')].find((b) =>
      b.textContent?.includes(key),
    ) as HTMLButtonElement;

  it('Clear selection unticks every property, those the filter hides too; the count says what it hides', async () => {
    const { refresh, start, boxes } = mount();
    const root = document.body.firstElementChild as Element;
    const loading = refresh();
    await answer(0, { ok: true, data: { sites: THREE } });
    await loading;
    await settle();
    const clear = byText(root, 'actionClearSelection');
    const picked = () => root.querySelector('.site-list + p + p')?.textContent ?? '';
    expect(clear.disabled).toBe(true);

    byText(root, 'actionSelectAll').click();
    await settle();
    expect([...boxes()].every((b) => (b as HTMLInputElement).checked)).toBe(true);
    expect(picked()).toBe('smSelected');
    expect(clear.disabled).toBe(false);

    const filter = root.querySelector<HTMLInputElement>('#sm-filter') as HTMLInputElement;
    filter.value = 'alpha';
    filter.dispatchEvent(new Event('input'));
    expect(boxes().length).toBe(1);
    expect(picked()).toBe('smSelectedHidden'); // two selected, out of sight

    clear.click();
    await settle();
    expect(picked()).toBe('');
    expect(clear.disabled).toBe(true);
    expect(start.disabled).toBe(true); // nothing selected: no sitemap to send
    filter.value = '';
    filter.dispatchEvent(new Event('input'));
    expect(boxes().length).toBe(3);
    expect([...boxes()].some((b) => (b as HTMLInputElement).checked)).toBe(false);
  });
});
