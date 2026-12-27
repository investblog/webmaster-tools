// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mountJobs } from '@/panel/jobs';
import type { Item } from '@/shared/jobs/types';
import type { JobSummary } from '@/shared/messaging';

const JOB: JobSummary = {
  id: 'j1',
  kind: 'sitemaps',
  control: 'active',
  createdAt: 0,
  updatedAt: 0,
  activeAt: 0,
  total: 2,
  params: {},
  state: 'done_with_errors',
  counts: { done: 1, failed: 1 },
  needs: {},
};

const item = (seq: number, status: Item['status']): Item => ({
  id: `i${seq}`,
  jobId: 'j1',
  seq,
  kind: 'sitemaps',
  input: `sc-domain:example.com https://example.com/${seq}.xml`,
  status,
  step: null,
  failedStep: null,
  attempt: 0,
  nextAttemptAt: 0,
  deadlineAt: null,
  leaseId: null,
  leaseUntil: 0,
  result: {},
  log: [],
  updatedAt: 0,
});

let items: Item[];

beforeEach(() => {
  items = [item(1, 'done'), item(2, 'failed')];
  vi.stubGlobal('browser', {
    i18n: { getMessage: (key: string) => key },
    runtime: {
      sendMessage: vi.fn(async (m: { type: string }) => {
        if (m.type === 'JOBS_LIST') return { ok: true, data: { jobs: [JOB] } };
        if (m.type === 'ENGINE_STATUS') return { ok: true, data: { storageFull: false } };
        if (m.type === 'JOB_ITEMS') return { ok: true, data: { items } };
        return { ok: true, data: {} };
      }),
    },
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  document.body.replaceChildren();
});

const settle = () => new Promise((r) => setTimeout(r, 0));

/** A record's value as read: copyable values (§8) one by one, joined as the CSV joins them. */
const ddText = (dt: Element) => {
  const dd = dt.nextElementSibling;
  const values = [...(dd?.querySelectorAll('.copyable__value') ?? [])].map((v) => v.textContent);
  return values.length ? values.join(', ') : dd?.textContent;
};

it('the items filter survives a list refresh, and the reloaded items are filtered by it', async () => {
  const root = document.createElement('div');
  document.body.append(root);
  const refresh = mountJobs(root);
  await refresh();
  root.querySelector<HTMLButtonElement>('[data-items="j1"]')?.click();
  await settle();
  const records = () => root.querySelectorAll('.records .record');
  expect(records()).toHaveLength(2);

  root.querySelector<HTMLButtonElement>('.dropdown__trigger')?.click();
  root.querySelector<HTMLButtonElement>('[role="option"][data-value="failed"]')?.click();
  expect(records()).toHaveLength(1);

  // The background reports progress: one more failure. The panel refreshes the list in place.
  items = [item(1, 'done'), item(2, 'failed'), item(3, 'failed')];
  await refresh();
  await settle();
  expect(records()).toHaveLength(2); // still only failures, now both of them
  expect(root.querySelector('.dropdown__trigger')?.textContent).toContain('itemStatus_failed');
});

it('a domain record shows the TXT, why it waits even while blocked, the step and the dated history', async () => {
  const blocked: Item = {
    ...item(1, 'blocked_cf'),
    kind: 'domains',
    input: 'webmaster.tg',
    step: 'zone',
    result: {
      txt: 'google-site-verification=abc',
      cf: { connectionId: 'c1', label: 'Main', zoneId: 'z1', zone: 'webmaster.tg' },
      reason: 'ns_pending',
      nameServers: ['ada.ns.cloudflare.com', 'bob.ns.cloudflare.com'],
    },
    log: [
      { at: Date.UTC(2026, 11, 12, 10), step: 'dns', outcome: 'created' },
      { at: Date.UTC(2026, 11, 12, 11), step: 'zone', outcome: 'blocked_cf', isError: true, detail: 'HTTP 401' },
    ],
  };
  items = [blocked];
  JOB.kind = 'domains';
  try {
    const root = document.createElement('div');
    document.body.append(root);
    await mountJobs(root)();
    root.querySelector<HTMLButtonElement>('[data-items="j1"]')?.click();
    await settle();
    const pairs = [...root.querySelectorAll('.record dt')].map((dt) => [dt.textContent, ddText(dt)]);
    const shown = Object.fromEntries(pairs);
    expect(shown).toMatchObject({
      domTxt: 'google-site-verification=abc',
      domCloudflare: 'Main · webmaster.tg',
      domWait: 'domReason_ns_pending',
      domNameServers: 'ada.ns.cloudflare.com, bob.ns.cloudflare.com',
      domStep: 'zone',
    });
    // §8 «Копирование»: the TXT and each nameserver on its own line with a copy button; nothing else.
    expect(
      [...root.querySelectorAll<HTMLButtonElement>('.record .copy-btn')].map((b) => b.getAttribute('aria-label')),
    ).toEqual(['actionCopy', 'actionCopy', 'actionCopy']);
    expect([...root.querySelectorAll('.record .copyable__value')].map((v) => v.textContent)).toEqual([
      'google-site-verification=abc',
      'ada.ns.cloudflare.com',
      'bob.ns.cloudflare.com',
    ]);
    // §8: the journal is its own list, a line per entry; the status it ends with is not said twice.
    const history = [...root.querySelectorAll('.record .record__log li')];
    expect(history).toHaveLength(2);
    expect(history[0]?.textContent).toContain('dns: created');
    expect(history[1]?.textContent).toContain('zone: blocked_cf — HTTP 401'); // FR-JOB-2: the error text too
    expect(history[1]?.hasAttribute('data-error')).toBe(true);
    expect(history[0]?.querySelector('time')?.getAttribute('datetime')).toBe('2026-12-12T10:00:00.000Z');
    expect(shown).not.toHaveProperty('fieldStatus');
    expect(shown).not.toHaveProperty('domHistory');
    // Not a URL: the whole domain is the title, no link.
    expect(root.querySelector('.record legend')?.textContent).toBe('webmaster.tg');
    expect(root.querySelector('.record legend a')).toBeNull();
  } finally {
    JOB.kind = 'sitemaps';
  }
});

it.each([
  ['the zone the job added, still pinned: its nameservers, before any reason is set', 'z9', 'ada.ns, bob.ns', 'failed'],
  ['done: the zone it added keeps its pair in the record (FR-DOM-9)', 'z9', 'ada.ns, bob.ns', 'done'],
  ['another zone pinned since (its connection was removed): none of the old pair', 'z1', '', 'failed'],
] as const)('report (ADR-0007): %s', async (_name, pinned, shownNs, status) => {
  items = [
    {
      ...item(1, status),
      kind: 'domains',
      input: 'new.com',
      step: 'dns',
      result: {
        txt: 'google-site-verification=abc',
        cf: { connectionId: 'c1', label: 'Main', zoneId: pinned, zone: 'new.com' },
        zoneCreated: 'z9',
        nameServers: ['ada.ns', 'bob.ns'],
      },
      log: [{ at: Date.UTC(2026, 11, 12, 10), step: 'zone_create', outcome: 'created' }],
    },
  ];
  JOB.kind = 'domains';
  try {
    const root = document.createElement('div');
    document.body.append(root);
    await mountJobs(root)();
    root.querySelector<HTMLButtonElement>('[data-items="j1"]')?.click();
    await settle();
    const pairs = [...root.querySelectorAll('.record dt')].map((dt) => [dt.textContent, ddText(dt)]);
    // An empty field is left out of the record.
    expect(Object.fromEntries(pairs).domNameServers).toBe(shownNs || undefined);
  } finally {
    JOB.kind = 'sitemaps';
  }
});

it('§8 record: a one-line title with a link, the journal in short times and words, the status only when new', async () => {
  const words: Record<string, string> = {
    itemStatus_done: 'Done',
    logOutcome_user_retry: 'Queued again by you',
    logOutcome_retry: 'Queued again',
    logOutcome_retry_error: 'Temporary error, will retry',
  };
  const stub = (globalThis as unknown as { browser: { i18n: object } }).browser;
  stub.i18n = { getMessage: (key: string) => words[key] ?? key };
  // A fixed noon: a day back is yesterday whatever the clock or the time zone's DST.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 11, 13, 12));
  const now = Date.now();
  const yesterday = now - 86_400_000;
  items = [
    {
      ...item(1, 'done'),
      log: [
        { at: yesterday, step: 'submit', outcome: 'submitted' },
        { at: yesterday + 1000, step: 'start', outcome: 'user_retry' },
        { at: now, step: 'status', outcome: 'listed' },
      ],
    },
    { ...item(2, 'done'), log: [{ at: now, step: 'status', outcome: 'done' }] },
    {
      ...item(3, 'done'),
      log: [
        { at: now, step: 'submit', outcome: 'retry', isError: true, detail: 'HTTP 503' }, // the engine's
        { at: now, step: 'submit', outcome: 'retry' }, // the user's re-queue
      ],
    },
  ];
  const root = document.createElement('div');
  document.body.append(root);
  await mountJobs(root)();
  root.querySelector<HTMLButtonElement>('[data-items="j1"]')?.click();
  await settle();
  const [first, second] = [...root.querySelectorAll('.records .record')];
  if (!first || !second) throw new Error('no records');
  // A job without a property: the state and the time only, no dangling separator.
  expect(root.querySelector('.drawer__subtitle')?.textContent?.split(' · ')).toHaveLength(2);

  // The sitemap lies in its property (named in the record): the host is left out, the link keeps it all.
  const link = first.querySelector('legend a');
  expect(link?.getAttribute('href')).toBe('https://example.com/1.xml');
  expect(link?.getAttribute('title')).toBe('https://example.com/1.xml');
  expect(link?.getAttribute('rel')).toBe('noopener noreferrer');
  expect(link?.getAttribute('aria-label')).toBe('https://example.com/1.xml');
  expect(first.querySelector('.record__head')?.textContent).toBe('/');
  expect(first.querySelector('.record__tail')?.textContent).toBe('1.xml');

  const time = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const day = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' });
  const lines = [...first.querySelectorAll('.record__log li')].map((li) => li.textContent);
  expect(lines).toEqual([
    `${day.format(yesterday)} ${time.format(yesterday)} submit: submitted`, // no words: the code
    `${time.format(yesterday + 1000)} start: Queued again by you`, // the same day: no date
    `${day.format(now)} ${time.format(now)} status: listed`, // a new day: dated, even today
  ]);
  // Only today: no date at all.
  expect(second.querySelector('.record__log li')?.textContent).toBe(`${time.format(now)} status: Done`);

  // The status is said when the journal's last entry does not say it.
  const status = (r: Element) =>
    [...r.querySelectorAll('dt')].find((dt) => dt.textContent === 'fieldStatus')?.nextElementSibling?.textContent;
  expect(status(first)).toBe('Done');
  expect(status(second)).toBeUndefined();

  // "retry" after a temporary error is not the user's re-queue.
  const third = root.querySelectorAll('.records .record')[2];
  expect([...(third?.querySelectorAll('.record__log li') ?? [])].map((li) => li.textContent)).toEqual([
    `${time.format(now)} submit: Temporary error, will retry — HTTP 503`,
    `${time.format(now)} submit: Queued again`,
  ]);
});

it('FR-IDX-3: open(jobId) — the job just started opens in the items drawer; an unknown id opens nothing', async () => {
  const root = document.createElement('div');
  document.body.append(root);
  const jobs = mountJobs(root);
  await jobs.open('nope');
  await settle();
  expect(root.querySelectorAll('.records .record')).toHaveLength(0);
  await jobs.open('j1');
  await settle();
  expect(root.querySelectorAll('.records .record')).toHaveLength(2);
});
