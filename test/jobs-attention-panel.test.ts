// @vitest-environment happy-dom
// §8 «Ждёт вас» in the panel: the card's state line, the DNS banners and their filtered drawer, the
// manual_dns record (hint, name, next check), "Copy all TXT" (owner, 2026-12-19).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mountJobs } from '@/panel/jobs';
import type { Item } from '@/shared/jobs/types';
import type { JobSummary } from '@/shared/messaging';

let job: JobSummary;
let items: Item[];
let clipboard: string[];

const item = (seq: number, status: Item['status'], result: Record<string, unknown> = {}): Item => ({
  id: `i${seq}`,
  jobId: 'j1',
  seq,
  kind: 'domains',
  input: `d${seq}.com`,
  status,
  step: 'verify',
  failedStep: null,
  attempt: 0,
  nextAttemptAt: 5_000_000,
  deadlineAt: 9_000_000,
  leaseId: null,
  leaseUntil: 0,
  result,
  log: [],
  updatedAt: seq,
});

const summary = (counts: JobSummary['counts'], needs: JobSummary['needs']): JobSummary => ({
  id: 'j1',
  kind: 'domains',
  control: 'active',
  createdAt: 0,
  updatedAt: 0,
  activeAt: 0,
  total: 3,
  params: {},
  state: 'running',
  counts,
  needs,
});

beforeEach(() => {
  clipboard = [];
  items = [
    item(1, 'manual_dns', { txt: 'google-site-verification=AAA', reason: 'no_zone' }),
    item(2, 'manual_dns', { txt: 'google-site-verification=BBB', reason: 'zone_moved' }),
    item(3, 'waiting_dns', {
      txt: 'google-site-verification=CCC',
      reason: 'ns_pending',
      nameServers: ['a.ns', 'b.ns'],
    }),
  ];
  job = summary({ manual_dns: 2, waiting_dns: 1 }, { dns_record: 2, name_servers: 1 });
  vi.stubGlobal('browser', {
    i18n: { getMessage: (key: string, subs?: string[]) => (subs ? `${key}:${subs.join('|')}` : key) },
    runtime: {
      sendMessage: vi.fn(async (m: { type: string }) => {
        if (m.type === 'JOBS_LIST') return { ok: true, data: { jobs: [job] } };
        if (m.type === 'ENGINE_STATUS') return { ok: true, data: { storageFull: false } };
        if (m.type === 'JOB_ITEMS') return { ok: true, data: { items } };
        return { ok: true, data: {} };
      }),
    },
  });
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText: async (s: string) => void clipboard.push(s) },
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

const settle = async () => {
  for (let k = 0; k < 4; k++) await new Promise((r) => setTimeout(r, 0));
};

async function mount(): Promise<HTMLElement> {
  const root = document.createElement('div');
  document.body.append(root);
  await mountJobs(root)();
  return root;
}

const when = (ms: number) => new Date(ms).toLocaleString();
const banners = (root: HTMLElement) => [...root.querySelectorAll<HTMLElement>('.banner--action')];
const records = (root: HTMLElement) => [...root.querySelectorAll<HTMLElement>('dialog .record')];
const recordFor = (root: HTMLElement, input: string) =>
  records(root).find((r) => r.querySelector('legend')?.textContent?.includes(input));

describe('the card says the job waits for the user', () => {
  const stateKey = (root: HTMLElement) => root.querySelector('.job-state')?.textContent?.match(/jobWaiting\w+/)?.[0];
  it('every unfinished item waits for the user at DNS: "Waiting for you", not "Running"', async () => {
    const root = await mount();
    // TXT records by hand and the NS switch: both named.
    expect(stateKey(root)).toBe('jobWaitingDnsNs');
  });
  it('only TXT records by hand: "add the DNS records"', async () => {
    job = summary({ manual_dns: 2 }, { dns_record: 2 });
    expect(stateKey(await mount())).toBe('jobWaitingDns');
  });
  it('only the NS switch: "change the nameservers", not "add the DNS records" (live 2026-12-20)', async () => {
    job = summary({ waiting_dns: 3 }, { name_servers: 3 });
    expect(stateKey(await mount())).toBe('jobWaitingNs');
  });
  it('something still runs by itself: "Running"', async () => {
    job = summary({ manual_dns: 2, queued: 1 }, { dns_record: 2 });
    const root = await mount();
    const state = root.querySelector('.job-state')?.textContent ?? '';
    expect(state).toContain('jobState_running');
    expect(state).not.toContain('jobWaitingDns');
  });
  it('another item waits for a decision, not DNS: not "add the DNS records" (Codex review)', async () => {
    job = summary({ manual_dns: 1, outcome_unknown: 1 }, { dns_record: 1, decide: 1 });
    const root = await mount();
    expect(root.querySelector('.job-state')?.textContent).not.toContain('jobWaitingDns');
  });
});

describe('DNS banners', () => {
  it('one for the TXT records by hand and one for the nameservers, each with its number', async () => {
    const root = await mount();
    expect(banners(root).map((b) => b.querySelector('span')?.textContent)).toEqual([
      `bannerDnsRecord:${when(0)}|2`,
      `bannerNameServers:${when(0)}|1`,
    ]);
  });
  it('"Show records" opens the job filtered to manual_dns', async () => {
    const root = await mount();
    banners(root)[0]?.querySelector('button')?.click();
    await settle();
    expect(records(root).map((r) => r.dataset.seq)).toEqual(['1', '2']);
  });
  it('"Show nameservers" opens the job filtered to waiting_dns', async () => {
    const root = await mount();
    banners(root)[1]?.querySelector('button')?.click();
    await settle();
    expect(records(root).map((r) => r.dataset.seq)).toEqual(['3']);
  });
  it('nothing waits for the user: no DNS banner', async () => {
    job = summary({ waiting_dns: 1 }, {});
    items = [item(1, 'waiting_dns', { txt: 'x' })];
    expect(banners(await mount())).toEqual([]);
  });
});

describe('the manual_dns record', () => {
  it('says what to do and until when, names the record and the next check', async () => {
    const root = await mount();
    root.querySelector<HTMLButtonElement>('[data-items="j1"]')?.click();
    await settle();
    const r = recordFor(root, 'd1.com');
    expect(r?.querySelector('.record__hint')?.textContent).toBe(`domManualHint:${when(9_000_000)}`);
    const dl = [...(r?.querySelectorAll('dt') ?? [])].map((dt) => [dt.textContent, dt.nextElementSibling?.textContent]);
    expect(dl).toContainEqual(['domName', 'd1.com']);
    expect(dl).toContainEqual(['domNextCheck', when(5_000_000)]);
    // An item waiting for the NS switch has no such hint: its own rows say it.
    expect(recordFor(root, 'd3.com')?.querySelector('.record__hint')).toBeNull();
  });
});

describe('Copy all TXT', () => {
  const copyAll = (root: HTMLElement) =>
    [...root.querySelectorAll<HTMLButtonElement>('dialog button')].find((b) => b.textContent === 'actionCopyAllTxt');

  it('copies every manual_dns record of the job as zone-file lines, whatever the filter shows', async () => {
    const root = await mount();
    banners(root)[1]?.querySelector('button')?.click(); // filter: waiting_dns
    await settle();
    const b = copyAll(root);
    expect(b?.closest('[hidden]')).toBeNull();
    b?.click();
    await settle();
    expect(clipboard).toEqual([
      'd1.com. IN TXT "google-site-verification=AAA"\nd2.com. IN TXT "google-site-verification=BBB"',
    ]);
  });
  it('a refused clipboard says so and keeps the copy icon (Codex review)', async () => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: async () => Promise.reject(new Error('denied')) },
    });
    const root = await mount();
    banners(root)[0]?.querySelector('button')?.click();
    await settle();
    const b = copyAll(root);
    b?.click();
    await settle();
    expect(b?.textContent).toBe('copyFailed');
    expect(b?.dataset.copied).toBe('error');
  });
  it('no manual_dns item: no button', async () => {
    job = summary({ waiting_dns: 1 }, {});
    items = [item(3, 'waiting_dns', { txt: 'x' })];
    const root = await mount();
    root.querySelector<HTMLButtonElement>('[data-items="j1"]')?.click();
    await settle();
    const b = copyAll(root);
    expect(!b || b.closest('[hidden]') !== null).toBe(true);
  });
});
