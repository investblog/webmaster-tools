// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { signIn } from '@/panel/connections';
import { mountJobs } from '@/panel/jobs';
import type { GoogleStatus, JobSummary } from '@/shared/messaging';

vi.mock('@/panel/connections', () => ({ signIn: vi.fn(async () => ({})) }));

const job = (id: string, counts: JobSummary['counts'], google?: { sub: string; email?: string }): JobSummary => ({
  id,
  kind: 'domains',
  control: 'active',
  createdAt: 0,
  updatedAt: 0,
  activeAt: 0,
  total: 5,
  params: google ? { google } : {},
  state: 'blocked',
  counts,
  needs: {},
});

const STATUS: GoogleStatus = {
  clientId: 'cid',
  hasClientSecret: false,
  accounts: [{ sub: 's1', email: 'a@example.com', label: 'Work', signedIn: false, addedAt: 1 }],
};

let jobs: JobSummary[];
let sent: { type: string }[];

beforeEach(() => {
  sent = [];
  vi.mocked(signIn).mockReset();
  vi.mocked(signIn).mockResolvedValue(STATUS);
  vi.stubGlobal('browser', {
    i18n: { getMessage: (key: string, subs?: string[]) => (subs ? `${key}:${subs.join('|')}` : key) },
    runtime: {
      sendMessage: vi.fn(async (m: { type: string }) => {
        sent.push(m);
        if (m.type === 'JOBS_LIST') return { ok: true, data: { jobs } };
        if (m.type === 'ENGINE_STATUS') return { ok: true, data: { storageFull: false } };
        if (m.type === 'AUTH_STATUS') return { ok: true, data: STATUS };
        return { ok: true, data: { items: [] } };
      }),
    },
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

const settle = () => new Promise((r) => setTimeout(r, 0));

async function mount(openConnections = vi.fn()) {
  const root = document.createElement('section');
  document.body.append(root);
  await mountJobs(root, openConnections)();
  const banners = () => [...root.querySelectorAll<HTMLElement>('.banner--action')];
  return { root, banners, openConnections };
}

describe('§8 banners for blocked items', () => {
  it('nothing blocked: no banners', async () => {
    jobs = [job('j1', { done: 5 }, { sub: 's1' })];
    expect((await mount()).banners()).toEqual([]);
  });

  it('blocked_google: one banner per account, counted over its jobs; blocked_cf: one banner in all', async () => {
    jobs = [
      job('j1', { blocked_google: 2, blocked_cf: 1 }, { sub: 's1', email: 'a@example.com' }),
      job('j2', { blocked_google: 3 }, { sub: 's1', email: 'a@example.com' }),
      job('j3', { blocked_google: 1 }, { sub: 's2', email: 'b@example.com' }),
      job('j4', { blocked_cf: 4 }, { sub: 's2' }),
    ];
    const texts = (await mount()).banners().map((b) => b.querySelector('span')?.textContent);
    expect(texts).toEqual(['bannerGoogle:a@example.com|5', 'bannerGoogle:b@example.com|1', 'bannerCf:5']);
  });

  it('"Sign in again" signs in to that very account, then the list is asked for again', async () => {
    jobs = [job('j1', { blocked_google: 2 }, { sub: 's1', email: 'a@example.com' })];
    const ui = await mount();
    const lists = sent.filter((m) => m.type === 'JOBS_LIST').length;
    ui.banners()[0]?.querySelector('button')?.click();
    await settle();
    await settle();
    expect(signIn).toHaveBeenCalledWith(STATUS, STATUS.accounts[0]);
    expect(sent.filter((m) => m.type === 'JOBS_LIST').length).toBeGreaterThan(lists);
  });

  it('an account no longer in the list (signed out): signed in by the id the job keeps', async () => {
    jobs = [job('j1', { blocked_google: 1 }, { sub: 's9', email: 'gone@example.com' })];
    const ui = await mount();
    ui.banners()[0]?.querySelector('button')?.click();
    await settle();
    expect(vi.mocked(signIn).mock.calls[0]?.[1]).toMatchObject({ sub: 's9', email: 'gone@example.com' });
  });

  it('a failed sign-in is shown in its banner, and the button comes back', async () => {
    vi.mocked(signIn).mockRejectedValueOnce(new Error('googleSignInCancelled'));
    jobs = [job('j1', { blocked_google: 1 }, { sub: 's1', email: 'a@example.com' })];
    const ui = await mount();
    const b = ui.banners()[0]?.querySelector('button');
    b?.click();
    await settle();
    await settle();
    const error = ui.banners()[0]?.querySelector<HTMLElement>('.error');
    expect(error?.textContent).toBe('googleSignInCancelled');
    expect(error?.hidden).toBe(false);
    expect(b?.disabled).toBe(false);
  });

  it('a refresh while signing in keeps the same banner: the button stays busy, the late error lands there', async () => {
    let fail: (e: Error) => void = () => {};
    vi.mocked(signIn).mockImplementationOnce(() => new Promise((_, reject) => (fail = reject)));
    jobs = [job('j1', { blocked_google: 1 }, { sub: 's1', email: 'a@example.com' })];
    const root = document.createElement('section');
    document.body.append(root);
    const refresh = mountJobs(root, vi.fn());
    await refresh();
    const first = root.querySelector<HTMLElement>('.banner--action');
    const b = first?.querySelector('button');
    b?.focus();
    b?.click();
    await settle();
    jobs = [job('j1', { blocked_google: 2 }, { sub: 's1', email: 'a@example.com' })];
    await refresh(); // JOBS_CHANGED while the Google window is open
    expect(root.querySelector('.banner--action')).toBe(first);
    expect(first?.querySelector('[role="status"]')?.textContent).toBe('bannerGoogle:a@example.com|2');
    expect(b?.disabled).toBe(true);
    // What Chromium does to a focused button that becomes disabled: the focus falls to the page.
    const elsewhere = document.createElement('input');
    document.body.append(elsewhere);
    elsewhere.focus();
    elsewhere.remove();
    expect(document.activeElement).not.toBe(b);
    fail(new Error('googleSignInCancelled'));
    await settle();
    await settle();
    expect(first?.querySelector('.error')?.textContent).toBe('googleSignInCancelled');
    expect(b?.disabled).toBe(false);
    expect(document.activeElement).toBe(b); // a keyboard user is where they were
  });

  it('each button is described by its own banner; signed in: that banner goes, the other stays as it was', async () => {
    jobs = [
      job('j1', { blocked_google: 1 }, { sub: 's1', email: 'a@example.com' }),
      job('j2', { blocked_google: 1 }, { sub: 's2', email: 'b@example.com' }),
    ];
    const root = document.createElement('section');
    document.body.append(root);
    const refresh = mountJobs(root, vi.fn());
    await refresh();
    const [a, b] = [...root.querySelectorAll<HTMLElement>('.banner--action')];
    for (const [banner, email] of [
      [a, 'a@example.com'],
      [b, 'b@example.com'],
    ] as const) {
      const id = banner?.querySelector('button')?.getAttribute('aria-describedby') ?? '';
      expect(document.getElementById(id)?.textContent).toContain(email);
    }
    jobs = [job('j2', { blocked_google: 1 }, { sub: 's2', email: 'b@example.com' })];
    await refresh();
    expect([...root.querySelectorAll('.banner--action')]).toEqual([b]);
  });

  it('"Open Connections" goes to the Connections tab', async () => {
    jobs = [job('j1', { blocked_cf: 2 })];
    const ui = await mount();
    ui.banners()[0]?.querySelector('button')?.click();
    await settle();
    expect(ui.openConnections).toHaveBeenCalledOnce();
  });
});
