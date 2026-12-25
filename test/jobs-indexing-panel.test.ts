// @vitest-environment happy-dom

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mountJobs, SHIMMER_MS, validationDetailText } from '@/panel/jobs';
import type { Item } from '@/shared/jobs/types';
import type { JobSummary } from '@/shared/messaging';

// FR-IDX-7/8/9/10 in the Jobs tab: Continue, retry of indexing errors, the current URL, the decisions on
// outcome_unknown, and the drawer drawn in portions (NFR-PERF).

let job: JobSummary;
let items: Item[];
let sent: { type: string; [k: string]: unknown }[];
/** Message types the background refuses. */
let refuse: Set<string>;
/** A second job (sitemaps) and its items. */
let others: JobSummary[];
let otherItems: Item[];
/** JOB_UNKNOWN waits for this before it answers. */
let gate: Promise<void> | null;
/** JOB_ITEMS waits for this before it answers. */
let itemsGate: Promise<void> | null;
/** What a refusal says (default: "Refused <type>"). */
let refusal: string | undefined;
/** Answers to the next JOB_UNKNOWN messages, one per message, in order (each may wait). */
let script: (() => Promise<unknown>)[];
/** The job's property; what reached the active tab and what it answers to each command. */
const RES = 'https://example.com/';
let tabSent: { tabId: number; type: string; jobId?: string }[];
let tabAnswer: Record<string, () => unknown>;

const item = (seq: number, status: Item['status']): Item => ({
  id: `i${seq}`,
  jobId: 'j1',
  seq,
  kind: 'indexing',
  input: `https://example.com/${seq}`,
  status,
  step: 'request',
  failedStep: null,
  attempt: 0,
  nextAttemptAt: 0,
  deadlineAt: null,
  leaseId: null,
  leaseUntil: 0,
  result: {},
  log: [{ at: Date.UTC(2026, 11, 13, 10), step: 'request', outcome: status }],
  updatedAt: 0,
});

beforeEach(() => {
  job = {
    id: 'j1',
    kind: 'indexing',
    control: 'interrupted',
    createdAt: 0,
    updatedAt: 0,
    activeAt: 0,
    total: 4,
    params: { resource: RES },
    state: 'interrupted',
    counts: { requested: 1, outcome_unknown: 1, queued: 1, error: 1 },
    needs: { decide: 1, resume: 1 },
  };
  items = [item(1, 'requested'), item(2, 'outcome_unknown'), item(3, 'queued'), item(4, 'error')];
  tabSent = [];
  tabAnswer = {
    IDX_PROBE: () => ({ ok: true, resource: RES, language: 'en' }),
    IDX_RUN: () => ({ ok: true }),
    IDX_VAL_RUN: () => ({ ok: true }),
  };
  sent = [];
  refuse = new Set();
  others = [];
  otherItems = [];
  gate = null;
  itemsGate = null;
  refusal = undefined;
  script = [];
  vi.stubGlobal('browser', {
    i18n: { getMessage: (key: string, subs?: string[]) => (subs?.length ? `${key}(${subs.join(',')})` : key) },
    runtime: {
      sendMessage: vi.fn(async (m: { type: string; jobId?: string }) => {
        sent.push(m);
        if (m.type === 'JOBS_LIST') return { ok: true, data: { jobs: [job, ...others] } };
        if (m.type === 'ENGINE_STATUS') return { ok: true, data: { storageFull: false } };
        if (m.type === 'JOB_ITEMS' && itemsGate) await itemsGate;
        if (m.type === 'JOB_ITEMS') return { ok: true, data: { items: m.jobId === 'j1' ? items : otherItems } };
        if (m.type === 'JOB_UNKNOWN') {
          const next = script.shift();
          if (next) return next();
        }
        if (m.type === 'JOB_UNKNOWN' && gate) await gate;
        if (refuse.has(m.type)) return { ok: false, error: refusal ?? `Refused ${m.type}` };
        if (m.type === 'JOB_VALIDATE') return { ok: true, data: { resource: RES, reason: 'CAMYFyAC' } };
        return { ok: true, data: {} };
      }),
    },
    // ADR-0009 p. 8: the active tab (7) and its content script.
    tabs: {
      query: vi.fn(async () => [{ id: 7 }]),
      sendMessage: vi.fn(async (tabId: number, m: { type: string; jobId?: string }) => {
        tabSent.push({ tabId, ...m });
        const answer = tabAnswer[m.type];
        if (!answer) throw new Error('Could not establish connection. Receiving end does not exist.');
        return answer();
      }),
    },
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

const settle = () => new Promise((r) => setTimeout(r, 0));
/** The refresh of the last mounted tab: what a JOBS_CHANGED event runs. */
let refreshNow: () => Promise<void>;
const mount = async () => {
  const root = document.createElement('div');
  document.body.append(root);
  refreshNow = mountJobs(root);
  await refreshNow();
  return root;
};
const buttonsOf = (scope: Element) =>
  [...scope.querySelectorAll<HTMLButtonElement>('button')].map((b) => b.textContent?.trim());
const press = async (scope: Element, label: string) => {
  const b = [...scope.querySelectorAll<HTMLButtonElement>('button')].find((x) => x.textContent?.trim() === label);
  if (!b) throw new Error(`no button ${label}`);
  b.focus(); // a click or a key press focuses the button first, as in a browser
  b.click();
  await settle();
  await settle();
};
const openItems = async (root: HTMLElement) => {
  root.querySelector<HTMLButtonElement>('[data-items="j1"]')?.click();
  await settle();
};

it('an interrupted job offers Continue, not Pause; Continue sets it active (FR-IDX-9)', async () => {
  const root = await mount();
  const card = root.querySelector('.job');
  if (!card) throw new Error('no card');
  expect(buttonsOf(card)).toContain('actionResume');
  expect(buttonsOf(card)).not.toContain('actionPause');
  await press(card, 'actionResume');
  expect(sent).toContainEqual({ type: 'JOB_CONTROL', jobId: 'j1', control: 'active', seenAt: 0 });
  // ADR-0009 p. 8: the tab is checked first, then told to run the job.
  expect(tabSent).toEqual([
    { tabId: 7, type: 'IDX_PROBE' },
    { tabId: 7, type: 'IDX_RUN', jobId: 'j1' },
  ]);
});

describe('ADR-0009 p. 8: Continue of indexing goes through the GSC tab', () => {
  const card = (root: HTMLElement) => root.querySelector('.job') as Element;
  const error = (root: HTMLElement) => root.querySelector<HTMLElement>(':scope > .error');

  it('active with URLs left and no session: "not running" and Continue, not Pause; Continue only runs it', async () => {
    job.control = 'active';
    job.state = 'running';
    const root = await mount();
    expect(card(root).querySelector('.job-state')?.textContent).toContain('jobIdle');
    expect(buttonsOf(card(root))).toContain('actionResume');
    expect(buttonsOf(card(root))).not.toContain('actionPause');
    await press(card(root), 'actionResume');
    expect(sent.map((m) => m.type)).not.toContain('JOB_CONTROL'); // already active
    expect(tabSent.map((m) => m.type)).toEqual(['IDX_PROBE', 'IDX_RUN']);
  });

  it('active with a live session: running, and Pause', async () => {
    job.control = 'active';
    job.state = 'running';
    job.live = true;
    const root = await mount();
    expect(card(root).querySelector('.job-state')?.textContent).toContain('jobState_running');
    expect(buttonsOf(card(root))).toContain('actionPause');
    expect(buttonsOf(card(root))).not.toContain('actionResume');
  });

  it('the tab on another property: the job is left as it was, the user is told which one to open', async () => {
    tabAnswer.IDX_PROBE = () => ({ ok: true, resource: 'sc-domain:other.com', language: 'en' });
    const root = await mount();
    await press(card(root), 'actionResume');
    expect(sent.map((m) => m.type)).not.toContain('JOB_CONTROL');
    expect(tabSent.map((m) => m.type)).toEqual(['IDX_PROBE']);
    expect(error(root)?.textContent).toBe(`tabErr_other_resource(${RES})`);
  });

  it('no GSC in the active tab, or its check fails: the job is left as it was, the reason is said', async () => {
    tabAnswer = {};
    const root = await mount();
    await press(card(root), 'actionResume');
    expect(sent.map((m) => m.type)).not.toContain('JOB_CONTROL');
    expect(error(root)?.textContent).toBe('tabErr_no_gsc');
    tabAnswer.IDX_PROBE = () => ({ ok: false, error: 'no_resource' });
    await press(card(root), 'actionResume');
    expect(sent.map((m) => m.type)).not.toContain('JOB_CONTROL');
    expect(error(root)?.textContent).toBe('tabErr_no_resource');
  });

  it('the run refused after the job was made active: the reason is said (the card then offers Continue)', async () => {
    tabAnswer.IDX_RUN = () => ({ ok: false, error: 'session_busy' });
    const root = await mount();
    await press(card(root), 'actionResume');
    expect(sent).toContainEqual({ type: 'JOB_CONTROL', jobId: 'j1', control: 'active', seenAt: 0 });
    expect(error(root)?.textContent).toBe('tabErr_session_busy');
  });

  it('"running": the tab still runs this job’s loop — no error; another job’s — said', async () => {
    tabAnswer.IDX_RUN = () => {
      job.live = true; // Pause and Continue at once: the session went on
      return { ok: false, error: 'running' };
    };
    const root = await mount();
    await press(card(root), 'actionResume');
    expect(error(root)?.hidden).toBe(true);

    job.control = 'paused';
    job.state = 'paused';
    job.live = undefined;
    tabAnswer.IDX_RUN = () => ({ ok: false, error: 'running' });
    await refreshNow();
    await press(card(root), 'actionResume');
    expect(error(root)?.textContent).toBe('tabErr_running');
  });

  it('Codex 01a26fa0 P1: paused while its loop still holds the session — Continue lifts the pause, no tab', async () => {
    job.control = 'paused';
    job.state = 'paused';
    job.live = true;
    const root = await mount();
    await press(card(root), 'actionResume');
    expect(sent).toContainEqual({ type: 'JOB_CONTROL', jobId: 'j1', control: 'active' });
    expect(tabSent).toEqual([]); // IDX_RUN elsewhere would be refused while the job went on in its tab
    expect(error(root)?.hidden).toBe(true);
  });

  it('paused with nothing queued (the last URL failed): Continue lifts the pause, no tab', async () => {
    job.control = 'paused';
    job.state = 'paused';
    job.counts = { requested: 3, error: 1 };
    const root = await mount();
    await press(card(root), 'actionResume');
    expect(sent).toContainEqual({ type: 'JOB_CONTROL', jobId: 'j1', control: 'active' });
    expect(tabSent).toEqual([]);
  });

  it('Codex 01a26fa0 P2: the drawer heading says "not running" as the card does', async () => {
    job.control = 'active';
    job.state = 'running';
    const root = await mount();
    await openItems(root);
    expect(root.querySelector('.drawer')?.textContent).toContain('jobIdle');
    expect(root.querySelector('.drawer')?.textContent).not.toContain('jobState_running');
  });

  it('Codex 01a26fa0 P2: the banner’s Continue refused after its banner left still says why', async () => {
    const root = await mount();
    tabAnswer.IDX_RUN = () => {
      // JOB_CONTROL made it active: the list is redrawn (JOBS_CHANGED) and the banner goes before the answer.
      job.control = 'active';
      job.state = 'running';
      return refreshNow().then(() => ({ ok: false, error: 'session_busy' }));
    };
    await press(root.querySelector('.banners') as Element, 'actionResume');
    await settle();
    expect(root.querySelector('.banners')?.textContent).not.toContain('bannerInterrupted');
    const alert = error(root);
    expect(alert?.hidden).toBe(false);
    expect(alert?.textContent).toBe('tabErr_session_busy');
  });

  it('Codex 01a26fa0 round 1: a job changed while the tab was checked — the refusal is said in words', async () => {
    refuse.add('JOB_CONTROL');
    refusal = 'job_changed';
    const root = await mount();
    await press(card(root), 'actionResume');
    expect(sent).toContainEqual({ type: 'JOB_CONTROL', jobId: 'j1', control: 'active', seenAt: 0 });
    expect(tabSent.map((m) => m.type)).toEqual(['IDX_PROBE']); // no run after the refusal
    expect(error(root)?.textContent).toBe('jobErrChanged');
  });

  it('a paused sitemaps job goes on by its control alone: the tab is not asked', async () => {
    job.kind = 'sitemaps';
    job.control = 'paused';
    job.state = 'paused';
    const root = await mount();
    await press(card(root), 'actionResume');
    expect(sent).toContainEqual({ type: 'JOB_CONTROL', jobId: 'j1', control: 'active' });
    expect(tabSent).toEqual([]);
  });
});

it('interrupted with only an outcome_unknown left (needs_review): Cancel, but no Continue or Pause', async () => {
  job.state = 'needs_review';
  job.counts = { requested: 3, outcome_unknown: 1 };
  const card = (await mount()).querySelector('.job') as Element;
  expect(buttonsOf(card)).not.toContain('actionResume');
  expect(buttonsOf(card)).not.toContain('actionPause');
  expect(buttonsOf(card)).toContain('actionCancel');
});

it('active with only an outcome_unknown left (needs_review): no Pause — it would outlive the decision', async () => {
  job.control = 'active';
  job.state = 'needs_review';
  job.counts = { requested: 3, outcome_unknown: 1 };
  const card = (await mount()).querySelector('.job') as Element;
  expect(buttonsOf(card)).not.toContain('actionPause');
  expect(buttonsOf(card)).not.toContain('actionResume');
  expect(buttonsOf(card)).toContain('actionCancel');
});

it('active and running (its session goes): Pause is offered', async () => {
  job.control = 'active';
  job.state = 'running';
  job.live = true;
  const card = (await mount()).querySelector('.job') as Element;
  expect(buttonsOf(card)).toContain('actionPause');
});

it('FR-IDX-7: under a filter that hides outcome_unknown, no "all" bar — a new one from another panel is unseen', async () => {
  const root = await mount();
  await openItems(root);
  const drawer = root.querySelector('.drawer') as Element;
  drawer.querySelector<HTMLButtonElement>('.dropdown__trigger')?.click();
  drawer.querySelector<HTMLElement>('[role="option"][data-value="error"]')?.click();
  await settle();
  items[2] = { ...item(3, 'outcome_unknown'), updatedAt: 7 }; // broke in another panel meanwhile
  await refreshNow();
  expect(drawer.querySelector('.banner--action')).toBeNull();
  drawer.querySelector<HTMLButtonElement>('.dropdown__trigger')?.click();
  drawer.querySelector<HTMLElement>('[role="option"][data-value="outcome_unknown"]')?.click();
  await settle();
  // Listed again: the bar stands for exactly the URLs on screen.
  expect(drawer.querySelector('.banner--action')?.textContent).toContain('unknownBanner(2)');
});

it.each([
  [{ error: 1 }, true],
  [{ quota: 2 }, true],
  [{ outcome_unknown: 1, not_in_property: 1, invalid_url: 1 }, false],
] as const)('Retry errors for indexing counts error and quota only (FR-IDX-10): %o', async (counts, shown) => {
  job.counts = counts;
  const root = await mount();
  expect(buttonsOf(root).includes('actionRetryErrors')).toBe(shown);
});

it('the card shows the URL the session works on', async () => {
  job.current = 'https://example.com/3';
  const root = await mount();
  expect(root.querySelector('.job-current')?.textContent).toBe('jobCurrent(https://example.com/3)');
  job.current = undefined;
  const again = await mount();
  expect(again.querySelector('.job-current')).toBeNull();
});

it('outcome_unknown: one URL or all of them, three choices; the record carries its journal (FR-IDX-7)', async () => {
  const root = await mount();
  await openItems(root);
  const bar = () => root.querySelector('.drawer .banner--action');
  expect(bar()?.textContent).toContain('unknownBanner(1)');
  // §8: the heading names the property, so the records leave its scheme and host out.
  const subtitle = root.querySelector('.drawer__subtitle')?.textContent ?? '';
  expect(subtitle.endsWith(` · ${RES}`)).toBe(true);
  expect(subtitle.split(' · ')).toHaveLength(3);
  const second = root.querySelector('.records .record:nth-child(2) legend');
  expect([
    second?.querySelector('.record__head')?.textContent,
    second?.querySelector('.record__tail')?.textContent,
  ]).toEqual(['/', '2']);
  expect(buttonsOf(bar() as Element)).toEqual(['unknownAllRequested', 'unknownAllRetry', 'unknownAllSkip']);

  const records = [...root.querySelectorAll('.records .record')];
  const unknown = records.find((r) => r.querySelector('legend a')?.getAttribute('href') === 'https://example.com/2');
  if (!unknown) throw new Error('no record');
  expect(unknown.getAttribute('data-tone')).toBe('warn');
  expect(buttonsOf(unknown)).toEqual(['unknownRequested', 'unknownRetry', 'unknownSkip']);
  // FR-IDX-10 journal: a line per entry, one step so no step name; the status it ends with is not repeated.
  expect(unknown.querySelector('.record__log li:last-child')?.textContent).toMatch(/ outcome_unknown$/);
  expect(unknown.querySelector('.record__log')?.textContent).not.toContain('request');
  expect(unknown.querySelector('dt')).toBeNull();
  for (const r of records.filter((x) => x !== unknown)) expect(r.querySelector('button')).toBeNull();

  await press(unknown, 'unknownRequested');
  expect(sent).toContainEqual({
    type: 'JOB_UNKNOWN',
    jobId: 'j1',
    action: 'requested',
    itemIds: ['i2'],
    seen: { i2: 0 },
  });
  await press(bar() as Element, 'unknownAllSkip');
  expect(sent).toContainEqual({ type: 'JOB_UNKNOWN', jobId: 'j1', action: 'skip', itemIds: ['i2'], seen: { i2: 0 } });
  // The list (and the drawer) refresh after the decision.
  const decided = sent.findIndex((m) => m.type === 'JOB_UNKNOWN' && m.action === 'skip');
  expect(sent.slice(decided).map((m) => m.type)).toContain('JOBS_LIST');
});

it('"all" means the URLs the bar showed: one that broke since is not swept in unseen (FR-IDX-7)', async () => {
  const root = await mount();
  await openItems(root);
  items[2] = item(3, 'outcome_unknown'); // a continued session broke on URL 3; the drawer has not redrawn yet
  await press(root.querySelector('.drawer .banner--action') as Element, 'unknownAllRetry');
  expect(sent).toContainEqual({ type: 'JOB_UNKNOWN', jobId: 'j1', action: 'retry', itemIds: ['i2'], seen: { i2: 0 } });
  // Redrawn: the bar now stands for both, by their ids (not by their number).
  const bar = root.querySelector('.drawer .banner--action') as Element;
  expect(bar.textContent).toContain('unknownBanner(2)');
  await press(bar, 'unknownAllSkip');
  expect(sent).toContainEqual({
    type: 'JOB_UNKNOWN',
    jobId: 'j1',
    action: 'skip',
    itemIds: ['i2', 'i3'],
    seen: { i2: 0, i3: 0 },
  });
});

it('the bar follows which URLs are unknown, not how many: one decided and one new is a new bar', async () => {
  const root = await mount();
  await openItems(root);
  items[1] = item(2, 'requested'); // decided in another panel…
  items[2] = item(3, 'outcome_unknown'); // …and another broke: still one
  await refreshNow();
  await press(root.querySelector('.drawer .banner--action') as Element, 'unknownAllSkip');
  expect(sent).toContainEqual({ type: 'JOB_UNKNOWN', jobId: 'j1', action: 'skip', itemIds: ['i3'], seen: { i3: 0 } });
});

it('NFR-A11Y: a redraw keeps the focus on its decision; a decided URL hands it to the next one', async () => {
  items[2] = item(3, 'outcome_unknown');
  const root = await mount();
  await openItems(root);
  const key = () => (document.activeElement as HTMLElement | null)?.dataset.key;
  root.querySelector<HTMLButtonElement>('[data-key="i2@0:retry"]')?.focus();
  await refreshNow(); // progress of any job redraws the drawer
  await settle();
  expect(key()).toBe('i2@0:retry');

  items[1] = item(2, 'skipped'); // what the background will answer after the decision
  await press(root.querySelector('[data-key="i2@0:retry"]')?.closest('.record') as Element, 'unknownSkip');
  expect(key()).toBe('i3@0:requested'); // the next URL to decide

  items[2] = item(3, 'requested');
  await press(root.querySelector('[data-key="i3@0:requested"]')?.closest('.record') as Element, 'unknownRequested');
  expect(document.activeElement?.classList.contains('dropdown__trigger')).toBe(true); // none left: the filter
});

it('NFR-A11Y: a redraw keeps the focus on a title link, which is never taken for the next decision', async () => {
  items[2] = item(3, 'outcome_unknown');
  const root = await mount();
  await openItems(root);
  const link = (id: string) => root.querySelector<HTMLAnchorElement>(`.records a[data-item="${id}"]`);
  link('i1')?.focus();
  await refreshNow();
  await settle();
  expect(document.activeElement).toBe(link('i1'));
  expect(document.activeElement?.isConnected).toBe(true);
  expect(link('i1')?.getAttribute('aria-label')).toBe('https://example.com/1');
  expect(link('i1')?.hasAttribute('data-key')).toBe(false);

  // A decision taken next to a link still hands the focus to the next decision, not to a link.
  items[1] = item(2, 'skipped');
  await press(root.querySelector('[data-key="i2@0:retry"]')?.closest('.record') as Element, 'unknownSkip');
  expect((document.activeElement as HTMLElement | null)?.dataset.key).toBe('i3@0:requested');
});

it('NFR-A11Y: a focused link whose record leaves the filtered view hands the focus to the filter', async () => {
  items = [item(1, 'queued'), item(2, 'queued'), item(3, 'requested')];
  const root = await mount();
  await openItems(root);
  root.querySelector<HTMLButtonElement>('.drawer .dropdown__trigger')?.click();
  root.querySelector<HTMLButtonElement>('.drawer [role="option"][data-value="queued"]')?.click();
  root.querySelector<HTMLAnchorElement>('.records a[data-item="i1"]')?.focus();
  items = [item(1, 'requested'), item(2, 'queued'), item(3, 'requested')]; // i1 is done meanwhile
  await refreshNow();
  await settle();
  expect(root.querySelectorAll('.records .record')).toHaveLength(1);
  expect(document.activeElement?.classList.contains('dropdown__trigger')).toBe(true);
});

it('NFR-A11Y: a link drawn in a later portion does not take the focus the user moved meanwhile', async () => {
  items = Array.from({ length: 250 }, (_, n) => item(n + 1, 'requested'));
  const root = await mount();
  await openItems(root);
  for (let i = 0; i < 4; i++) await settle(); // every portion in
  const scrolls: unknown[] = [];
  const late = root.querySelector<HTMLAnchorElement>('.records a[data-item="i240"]');
  late?.focus();
  await refreshNow(); // the redraw: the first 200 at once, i240 after the browser paints
  const away = root.querySelector<HTMLElement>('.drawer .dropdown__trigger');
  away?.focus(); // the user moved on, inside the drawer, before the later portion came
  for (let i = 0; i < 4; i++) await settle();
  expect(away).not.toBeNull();
  expect(document.activeElement).toBe(away);

  // Left alone, the link gets the focus back on its record, without a scroll to it.
  const again = () => root.querySelector<HTMLAnchorElement>('.records a[data-item="i240"]');
  again()?.focus();
  const focus = HTMLElement.prototype.focus;
  HTMLElement.prototype.focus = function (this: HTMLElement, o?: FocusOptions) {
    scrolls.push(o);
    focus.call(this, o);
  };
  try {
    await refreshNow();
    for (let i = 0; i < 4; i++) await settle();
  } finally {
    HTMLElement.prototype.focus = focus;
  }
  expect(document.activeElement).toBe(again());
  expect(scrolls).toContainEqual({ preventScroll: true });

  // Two refreshes before the later portion: the second one still knows the link the first one removed.
  again()?.focus();
  await refreshNow();
  await refreshNow();
  for (let i = 0; i < 4; i++) await settle();
  expect(document.activeElement).toBe(again());
});

it('NFR-A11Y: the pressed decision is found again even though pressing dropped the focus (Chromium)', async () => {
  items[2] = item(3, 'outcome_unknown');
  const root = await mount();
  await openItems(root);
  const b = root.querySelector<HTMLButtonElement>('[data-key="i2@0:retry"]');
  b?.focus();
  b?.click();
  // A disabled button loses the focus in Chromium; happy-dom keeps it (and ignores blur): move it away.
  const away = document.body.appendChild(document.createElement('button'));
  away.focus();
  expect(document.activeElement).toBe(away);
  await settle();
  await settle();
  expect((document.activeElement as HTMLElement | null)?.dataset.key).toBe('i2@0:retry');
});

it('a cancelled job is never offered "request again"; a refused decision shows its error', async () => {
  job.control = 'cancelled';
  job.state = 'cancelled';
  const root = await mount();
  await openItems(root);
  expect(buttonsOf(root)).not.toContain('unknownAllRetry');
  expect(buttonsOf(root)).not.toContain('unknownRetry');
  refuse.add('JOB_UNKNOWN');
  await press(root.querySelector('.drawer') as Element, 'unknownAllSkip');
  const error = root.querySelector<HTMLElement>('.drawer .error');
  expect(error?.hidden).toBe(false);
  expect(error?.textContent).toContain('Refused');
});

it.each([
  ['job_cancelled', 'jobErrCancelled'],
  ['job_gone', 'jobErrGone'],
  ['job_no_google', 'jobErrNoGoogle'],
])('a refusal coded %s is shown in the user’s words (NFR-I18N)', async (code, key) => {
  const root = await mount();
  refuse.add('JOB_CONTROL');
  refusal = code;
  await press(root.querySelector('.job') as Element, 'actionResume');
  expect(root.querySelector(':scope > .error')?.textContent).toBe(key);
});

it('NFR-A11Y: deciding a URL in the middle hands the focus to the one after it, not the first', async () => {
  items = [item(1, 'outcome_unknown'), item(2, 'outcome_unknown'), item(3, 'outcome_unknown')];
  const root = await mount();
  await openItems(root);
  items[1] = item(2, 'skipped');
  await press(root.querySelector('[data-key="i2@0:skip"]')?.closest('.record') as Element, 'unknownSkip');
  expect((document.activeElement as HTMLElement | null)?.dataset.key).toBe('i3@0:requested');
});

it('NFR-A11Y: a focused "all" button whose URLs changed is not replaced by one for the new set', async () => {
  const root = await mount();
  await openItems(root);
  const all = root.querySelector<HTMLButtonElement>('.drawer .banner--action [data-key$=":retry"]');
  all?.focus();
  items[1] = item(2, 'requested'); // decided in another panel…
  items[2] = item(3, 'outcome_unknown'); // …and URL 3 broke
  await refreshNow();
  const active = document.activeElement as HTMLElement | null;
  expect(active?.closest('.banner--action')).toBeNull(); // not the new bar's "Request all again"
  expect(active?.classList.contains('dropdown__trigger')).toBe(true); // a set the user has not seen: the filter
});

it('NFR-A11Y: "all" focused, its only URL broke again: focus goes to the filter, not to that URL', async () => {
  const root = await mount();
  await openItems(root);
  root.querySelector<HTMLButtonElement>('.drawer .banner--action [data-key$=":requested"]')?.focus();
  items[1] = { ...item(2, 'outcome_unknown'), updatedAt: 5 }; // retried elsewhere, broke again
  await refreshNow();
  expect((document.activeElement as HTMLElement | null)?.dataset.key).toBeUndefined();
  expect(document.activeElement?.classList.contains('dropdown__trigger')).toBe(true);
});

it('an interrupted job with nothing left to request has no "interrupted" banner (state, not control)', async () => {
  job.state = 'needs_review'; // control interrupted, but only an outcome_unknown left
  job.counts = { requested: 3, outcome_unknown: 1 };
  const root = await mount();
  const top = root.querySelector('.banners') as Element;
  expect(top.textContent).not.toContain('bannerInterrupted');
  expect(top.textContent).toContain('bannerUnknown');
});

it('NFR-A11Y: the same URL broken again is a new outcome — focus does not jump onto its decision', async () => {
  const root = await mount();
  await openItems(root);
  root.querySelector<HTMLButtonElement>('[data-key="i2@0:retry"]')?.focus();
  items[1] = { ...item(2, 'outcome_unknown'), updatedAt: 5 }; // retried elsewhere, broke again
  await refreshNow();
  // Not onto any of its new decisions either: it is the only unknown URL, so the focus goes to the filter.
  expect((document.activeElement as HTMLElement | null)?.dataset.key?.startsWith('i2@5')).not.toBe(true);
  expect(document.activeElement?.classList.contains('dropdown__trigger')).toBe(true);
});

it('NFR-A11Y: a user who moved on while a decision ran keeps the focus where they went', async () => {
  items[2] = item(3, 'outcome_unknown');
  const root = await mount();
  await openItems(root);
  let release = () => {};
  gate = new Promise((r) => {
    release = r;
  });
  root.querySelector<HTMLButtonElement>('[data-key="i2@0:retry"]')?.click();
  const filterTrigger = root.querySelector<HTMLElement>('.drawer .dropdown__trigger');
  filterTrigger?.focus(); // the user goes to the status filter meanwhile
  release();
  for (let i = 0; i < 4; i++) await settle();
  expect(document.activeElement).toBe(filterTrigger);
});

it('a decision still running when the drawer moves to another job does not pull the focus there', async () => {
  others = [{ ...job, id: 'j2', kind: 'sitemaps', control: 'active', state: 'running', counts: { queued: 1 } }];
  otherItems = [{ ...item(9, 'queued'), id: 'k9', jobId: 'j2', kind: 'sitemaps' }];
  const root = await mount();
  await openItems(root);
  let release = () => {};
  gate = new Promise((r) => {
    release = r;
  });
  root.querySelector<HTMLButtonElement>('[data-key="i2@0:skip"]')?.click();
  root.querySelector<HTMLButtonElement>('[data-items="j2"]')?.click();
  await settle();
  document.body.appendChild(document.createElement('button')).focus(); // the focus lost, as in Chromium
  release();
  for (let i = 0; i < 4; i++) await settle();
  // j2's drawer has no decision: the pending one's "next URL" fallback (the status filter) never ran.
  expect(document.activeElement?.classList.contains('dropdown__trigger')).toBe(false);
});

it('an earlier decision refused late does not cancel where a later one puts the focus', async () => {
  items = [item(1, 'outcome_unknown'), item(2, 'requested'), item(3, 'outcome_unknown')];
  const root = await mount();
  await openItems(root);
  let first = () => {};
  let second = () => {};
  script = [
    () => new Promise((r) => (first = () => r({ ok: false, error: 'Refused' }))),
    () => new Promise((r) => (second = () => r({ ok: true, data: { changed: 0 } }))),
  ];
  root.querySelector<HTMLButtonElement>('[data-key="i1@0:skip"]')?.click();
  const later = root.querySelector<HTMLButtonElement>('[data-key="i3@0:requested"]');
  later?.focus();
  later?.click();
  // Chromium drops the focus of the disabled button; happy-dom keeps it: move it out of the drawer.
  document.body.appendChild(document.createElement('button')).focus();
  first(); // the first answer — a refusal — comes while the second is still on its way
  await settle();
  second();
  for (let i = 0; i < 4; i++) await settle();
  expect((document.activeElement as HTMLElement | null)?.dataset.key).toBe('i3@0:requested');
});

it('a refusal that comes after the drawer moved to another job is not shown there', async () => {
  others = [{ ...job, id: 'j2', kind: 'sitemaps', control: 'active', state: 'running', counts: { queued: 1 } }];
  otherItems = [{ ...item(9, 'queued'), id: 'k9', jobId: 'j2', kind: 'sitemaps' }];
  const root = await mount();
  await openItems(root);
  let release = () => {};
  gate = new Promise((r) => {
    release = r;
  });
  refuse.add('JOB_UNKNOWN');
  root.querySelector<HTMLButtonElement>('[data-key="i2@0:skip"]')?.click();
  root.querySelector<HTMLButtonElement>('[data-items="j2"]')?.click();
  await settle();
  release();
  for (let i = 0; i < 4; i++) await settle();
  expect(root.querySelector<HTMLElement>('.drawer .error')?.hidden).toBe(true);
  expect(root.querySelector('.drawer .record legend a')?.getAttribute('href')).toBe('https://example.com/9');
});

it('FR-IDX-9: the interrupted banner names the recorded cause', async () => {
  job = { ...job, interruptedBy: 'unknown_dialog' };
  const root = await mount();
  const when = new Date(0).toLocaleString();
  expect(root.querySelector('.banners')?.textContent).toContain(
    `bannerInterrupted(${when},1,interruptCause_unknown_dialog)`,
  );
});

it('§8 banners above the list: interrupted (Continue) and outcome_unknown (opens the items)', async () => {
  const root = await mount();
  const top = root.querySelector('.banners') as Element;
  const when = new Date(0).toLocaleString();
  expect(top.textContent).toContain(`bannerInterrupted(${when},1,interruptCause_other)`);
  expect(top.textContent).toContain(`bannerUnknown(${when},1)`);
  await press(top, 'actionReview');
  expect(root.querySelectorAll('.drawer .records .record')).toHaveLength(4);
  await press(top, 'actionResume');
  expect(sent).toContainEqual({ type: 'JOB_CONTROL', jobId: 'j1', control: 'active', seenAt: 0 });
  expect(tabSent.map((m) => m.type)).toEqual(['IDX_PROBE', 'IDX_RUN']); // through the tab, as the card

  job.control = 'active';
  job.state = 'done';
  job.counts = { requested: 4 };
  await refreshNow();
  expect(root.querySelector('.banners')?.textContent).toBe('');
});

it('a card action the background refuses says why, and the list is read again', async () => {
  const root = await mount();
  refuse.add('JOB_CONTROL');
  const before = sent.length;
  await press(root.querySelector('.job') as Element, 'actionResume');
  const error = root.querySelector<HTMLElement>(':scope > .error');
  expect(error?.hidden).toBe(false);
  expect(error?.textContent).toBe('Refused JOB_CONTROL');
  expect(sent.slice(before).map((m) => m.type)).toContain('JOBS_LIST');
  refuse.clear();
  await press(root.querySelector('.job') as Element, 'actionResume');
  expect(root.querySelector<HTMLElement>(':scope > .error')?.hidden).toBe(true);
});

describe('NFR-PERF: the drawer draws its records in portions', () => {
  const big = () => {
    others = [{ ...job, id: 'j2', kind: 'sitemaps', control: 'active', state: 'running', counts: { queued: 450 } }];
    otherItems = Array.from({ length: 450 }, (_, i) => ({
      ...item(i + 1, 'queued'),
      id: `k${i}`,
      jobId: 'j2',
      kind: 'sitemaps' as const,
      input: `sc-domain:a.com https://a.com/${i}.xml`,
    }));
  };
  const records = (root: Element) => root.querySelectorAll('.records .record').length;
  const openJ2 = async (root: Element) => {
    root.querySelector<HTMLButtonElement>('[data-items="j2"]')?.click();
    await settle();
  };

  it('200 at once, then the rest; closing stops it', async () => {
    big();
    const root = await mount();
    await openJ2(root);
    expect(records(root)).toBe(200);
    await settle();
    expect(records(root)).toBe(400);
    await settle();
    expect(records(root)).toBe(450);

    // A refresh redraws the same view in portions too, but the list keeps its height until the last one
    // is in — it never shrinks under the reader. A new view (another job) holds no height.
    const list = root.querySelector<HTMLElement>('.records');
    await refreshNow();
    expect(records(root)).toBe(200);
    expect(list?.style.minHeight).not.toBe('');
    await settle();
    await settle();
    expect(records(root)).toBe(450);
    expect(list?.style.minHeight).toBe('');

    // Another job, then this one again, closed while drawing: no later portion lands in the closed drawer.
    await openItems(root);
    await openJ2(root);
    expect(records(root)).toBe(200);
    root.querySelector<HTMLButtonElement>('.drawer__header [aria-label]')?.click();
    for (let i = 0; i < 5; i++) await settle();
    expect(records(root)).toBe(200);
  });

  it('a redraw while portions are pending starts over: no record twice', async () => {
    big();
    const root = await mount();
    await openJ2(root);
    expect(records(root)).toBe(200);
    await refreshNow(); // the old portions are still queued
    for (let i = 0; i < 6; i++) await settle();
    expect(records(root)).toBe(450);
  });

  it('another job opened while portions are pending: none of the first job lands in it', async () => {
    big();
    const root = await mount();
    await openJ2(root);
    expect(records(root)).toBe(200);
    await openItems(root); // job j1: 4 items
    for (let i = 0; i < 6; i++) await settle();
    expect(records(root)).toBe(4);
  });

  it('…even while the other job’s items are still loading', async () => {
    big();
    const root = await mount();
    await openJ2(root);
    expect(records(root)).toBe(200);
    let release = () => {};
    itemsGate = new Promise((r) => {
      release = r;
    });
    await openItems(root);
    for (let i = 0; i < 6; i++) await settle();
    expect(records(root)).toBe(0); // the drawer of j1, loading: none of j2's records
    release();
    for (let i = 0; i < 3; i++) await settle();
    expect(records(root)).toBe(4);
  });
});

describe('FR-JOB-1: planned and done, a bar, and a shimmer only while the job runs', () => {
  const bar = (root: HTMLElement, id = 'j1') =>
    root.querySelector(`[data-items="${id}"]`)?.closest('.job')?.querySelector<HTMLElement>('.job-bar') as HTMLElement;
  const fill = (root: HTMLElement) => bar(root).querySelector<HTMLElement>('.job-bar__fill');

  it('planned is the total; done counts final statuses (errors too), not outcome_unknown or queued', async () => {
    const root = await mount(); // requested 1, error 1, outcome_unknown 1, queued 1 of 4
    expect(root.querySelector('.job-state')?.textContent).toContain('jobProgress(2,4)');
    expect(fill(root)?.style.width).toBe('50%');
    expect(bar(root).getAttribute('aria-hidden')).toBe('true'); // the text says it
  });

  it('a running indexing job with its session: the bar shimmers', async () => {
    Object.assign(job, { control: 'active', state: 'running', live: true });
    const root = await mount();
    expect(bar(root).hasAttribute('data-moving')).toBe(true);
  });

  it.each([
    ['running but not going (no session)', () => Object.assign(job, { control: 'active', state: 'running' })],
    ['paused', () => Object.assign(job, { control: 'paused', state: 'paused', live: true })],
    ['interrupted', () => {}],
    ['done', () => Object.assign(job, { control: 'active', state: 'done', counts: { requested: 4 } })],
  ])('%s: no shimmer', async (_case, set) => {
    set();
    const root = await mount();
    expect(bar(root).hasAttribute('data-moving')).toBe(false);
  });

  it('a running sitemaps job shimmers (no session needed outside indexing)', async () => {
    others = [{ ...job, id: 'j2', kind: 'sitemaps', control: 'active', state: 'running', counts: { queued: 1 } }];
    const root = await mount();
    expect(bar(root, 'j2').hasAttribute('data-moving')).toBe(true);
  });

  it('a done job fills the bar; an empty one shows none', async () => {
    Object.assign(job, { state: 'done', counts: { requested: 4 } });
    const root = await mount();
    expect(fill(root)?.style.width).toBe('100%');
    Object.assign(job, { total: 0, counts: {} });
    await refreshNow();
    expect(fill(root)?.style.width).toBe('0%');
  });

  it.each([
    ['waiting for DNS', 'running', { done: 1, waiting_dns: 1, manual_dns: 1, failed: 1 }, '2', true],
    ['blocked on an account', 'blocked', { done: 1, blocked_google: 1, blocked_cf: 1, queued: 1 }, '1', false],
  ] as const)('a domains job %s: done counts final ones only; shimmer %s', async (_c, state, counts, done, moving) => {
    others = [{ ...job, id: 'j2', kind: 'domains', control: 'active', state, counts, total: 4 }];
    const root = await mount();
    const card = root.querySelector('[data-items="j2"]')?.closest('.job') as Element;
    expect(card.querySelector('.job-state')?.textContent).toContain(`jobProgress(${done},4)`);
    expect(bar(root, 'j2').hasAttribute('data-moving')).toBe(moving);
  });

  it('style.css runs the shimmer for SHIMMER_MS and drops it under reduced motion', () => {
    const css = readFileSync(resolve(import.meta.dirname, '../src/entrypoints/sidepanel/style.css'), 'utf8');
    expect(css).toContain(`animation: job-shimmer ${SHIMMER_MS}ms linear infinite`);
    // The media block alone (it ends at the first `}` in column 0); the rule nowhere else.
    const start = css.indexOf('@media (prefers-reduced-motion: reduce)');
    const end = css.indexOf('\n}', start);
    const hide = /\.job-bar\[data-moving\]::after\s*\{\s*display:\s*none;/g;
    expect(start).toBeGreaterThan(-1);
    expect(css.slice(start, end)).toMatch(hide);
    expect(css.slice(0, start) + css.slice(end)).not.toMatch(hide);
  });

  it('the shimmer phase comes from the clock, so a redraw does not restart it', async () => {
    Object.assign(job, { control: 'active', state: 'running', live: true });
    const now = vi.spyOn(Date, 'now').mockReturnValue(1600 * 7 + 400);
    const root = await mount();
    expect(bar(root).style.getPropertyValue('--shimmer-delay')).toBe('-400ms');
    now.mockReturnValue(1600 * 9 + 900);
    await refreshNow();
    expect(bar(root).style.getPropertyValue('--shimmer-delay')).toBe('-900ms');
    now.mockRestore();
  });
});

describe('FR-IDX-12: the validation of the fix on the card', () => {
  const card = (root: HTMLElement) => root.querySelector('.job') as Element;
  const error = (root: HTMLElement) => root.querySelector<HTMLElement>(':scope > .error');
  const line = (root: HTMLElement) => card(root).querySelector('.job-validation')?.textContent;
  /** Every URL done; the validation in `state`, written at 5. */
  const validating = (state: NonNullable<JobSummary['validation']>['state'], detail?: string) => {
    job.counts = { requested: 4 };
    job.updatedAt = 9;
    job.validation = { state, at: 5, ...(detail && { detail }) };
    job.state =
      state === 'outcome_unknown' ? 'needs_review' : state === 'due' || state === 'requesting' ? 'running' : 'done';
  };

  it('due, interrupted: what Continue does is said; Continue runs the step in the tab — no URL run, no control', async () => {
    validating('due');
    const root = await mount();
    expect(card(root).querySelector('.job-state')?.textContent).toContain('jobValidationDue');
    expect(line(root)).toBe('validation_due');
    // Codex 01a27169: it waits for Continue — the bar does not shimmer.
    expect(card(root).querySelector('.job-bar')?.hasAttribute('data-moving')).toBe(false);
    expect(buttonsOf(card(root))).toEqual(expect.arrayContaining(['actionResume', 'actionValidationSkip']));
    expect(buttonsOf(card(root))).not.toContain('actionPause');
    await press(card(root), 'actionResume');
    expect(sent).toContainEqual({ type: 'JOB_VALIDATE', jobId: 'j1', tabId: 7, seenAt: 9 });
    expect(sent.map((m) => m.type)).not.toContain('JOB_CONTROL');
    expect(tabSent).toEqual([
      { tabId: 7, type: 'IDX_PROBE' },
      { tabId: 7, type: 'IDX_VAL_RUN', jobId: 'j1', resource: RES, reason: 'CAMYFyAC' },
    ]);
    expect(error(root)?.textContent ?? '').toBe('');
  });

  it('due, active (the loop moved away) or paused: Continue too, never Pause', async () => {
    validating('due');
    job.control = 'active';
    const root = await mount();
    expect(card(root).querySelector('.job-state')?.textContent).toContain('jobValidationDue');
    expect(buttonsOf(card(root))).toContain('actionResume');
    expect(buttonsOf(card(root))).not.toContain('actionPause');
    job.control = 'paused';
    job.state = 'paused';
    await refreshNow();
    // Codex 01a27169: what Continue does is said on a paused job too.
    expect(card(root).querySelector('.job-state')?.textContent).toContain('jobValidationDue');
    await press(card(root), 'actionResume');
    expect(sent.map((m) => m.type)).toContain('JOB_VALIDATE');
    expect(sent.map((m) => m.type)).not.toContain('JOB_CONTROL');
    expect(tabSent.map((m) => m.type)).toEqual(['IDX_PROBE', 'IDX_VAL_RUN']);
  });

  it('the tab on another property, or no GSC: nothing given to a tab, the job left as it was', async () => {
    validating('due');
    job.control = 'paused';
    job.state = 'paused';
    tabAnswer.IDX_PROBE = () => ({ ok: true, resource: 'sc-domain:other.com', language: 'en' });
    const root = await mount();
    await press(card(root), 'actionResume');
    expect(sent.map((m) => m.type)).not.toContain('JOB_VALIDATE');
    expect(tabSent.map((m) => m.type)).toEqual(['IDX_PROBE']);
    expect(error(root)?.textContent).toBe(`tabErr_other_resource(${RES})`);
    tabAnswer = {};
    await press(card(root), 'actionResume');
    expect(sent.map((m) => m.type)).not.toContain('JOB_VALIDATE');
    expect(error(root)?.textContent).toBe('tabErr_no_gsc');
  });

  it('the step refused by the tab after JOB_VALIDATE: said in words, Continue still offered', async () => {
    validating('due');
    tabAnswer.IDX_VAL_RUN = () => ({ ok: false, error: 'running' });
    const root = await mount();
    await press(card(root), 'actionResume');
    expect(sent.map((m) => m.type)).toContain('JOB_VALIDATE');
    expect(error(root)?.textContent).toBe('tabErr_tab_busy');
    expect(buttonsOf(card(root))).toContain('actionResume');
    tabAnswer.IDX_VAL_RUN = () => ({ ok: false, error: 'resource_mismatch' });
    await press(card(root), 'actionResume');
    expect(error(root)?.textContent).toBe('tabErr_resource_mismatch');
    // A second Continue while a step goes on: the background takes the step back (no click), the tab says busy.
    expect(sent.filter((m) => m.type === 'JOB_VALIDATE')).toHaveLength(2);
  });

  it('JOB_VALIDATE refused (the job changed since the card was drawn): said, the tab not told', async () => {
    validating('due');
    refuse.add('JOB_VALIDATE');
    refusal = 'job_changed';
    const root = await mount();
    await press(card(root), 'actionResume');
    expect(tabSent.map((m) => m.type)).toEqual(['IDX_PROBE']);
    expect(error(root)?.textContent).toBe('jobErrChanged');
  });

  it('Codex 01a27169: requesting on a paused job (a late Pause) — no Continue either', async () => {
    validating('requesting');
    job.control = 'paused';
    job.state = 'paused';
    const root = await mount();
    expect(buttonsOf(card(root))).not.toContain('actionResume');
    expect(buttonsOf(card(root))).not.toContain('actionPause');
    expect(buttonsOf(card(root))).toContain('actionCancel');
  });

  it('Codex 01a27169: an unknown validation has its banner; Decide leads to the card’s decision; gone once decided', async () => {
    validating('outcome_unknown');
    job.control = 'active';
    const root = await mount();
    const banner = root.querySelector('.banners');
    expect(banner?.textContent).toContain('bannerValidationUnknown');
    expect(banner?.textContent).not.toContain('bannerUnknown(');
    const decideButton = [...(banner?.querySelectorAll('button') ?? [])].find(
      (b) => b.textContent?.trim() === 'actionShowValidation',
    );
    decideButton?.click();
    await settle();
    expect(document.activeElement?.textContent?.trim()).toBe('actionValidationRequested');
    expect(card(root).contains(document.activeElement)).toBe(true);
    validating('requested');
    await refreshNow();
    expect(banner?.textContent).not.toContain('bannerValidationUnknown');
  });

  it('requesting: the click goes on — neither Continue nor Pause, Cancel stays; said so', async () => {
    validating('requesting');
    job.control = 'active';
    const root = await mount();
    expect(card(root).querySelector('.job-state')?.textContent).toContain('jobValidationRequesting');
    expect(line(root)).toBe('validation_requesting');
    expect(buttonsOf(card(root))).not.toContain('actionResume');
    expect(buttonsOf(card(root))).not.toContain('actionPause');
    expect(buttonsOf(card(root))).not.toContain('actionValidationSkip');
    expect(buttonsOf(card(root))).toContain('actionCancel');
    // The click goes on with no URL session: the job moves, it is not idle.
    expect(card(root).querySelector('.job-bar')?.hasAttribute('data-moving')).toBe(true);
  });

  it('outcome_unknown: requested or skipped by the user, each naming the validation shown', async () => {
    validating('outcome_unknown', 'dialog: Validation started');
    job.control = 'active';
    const root = await mount();
    expect(line(root)).toBe('validation_outcome_unknown · valDetail_dialogText(Validation started)');
    expect(buttonsOf(card(root))).not.toContain('actionResume');
    await press(card(root), 'actionValidationRequested');
    expect(sent).toContainEqual({ type: 'JOB_VALIDATION', jobId: 'j1', action: 'requested', seenAt: 5 });
    await press(card(root), 'actionValidationSkip');
    expect(sent).toContainEqual({ type: 'JOB_VALIDATION', jobId: 'j1', action: 'skip', seenAt: 5 });
  });

  it('due: Skip validation names the validation shown; a refusal is said', async () => {
    validating('due');
    const root = await mount();
    expect(buttonsOf(card(root))).not.toContain('actionValidationRequested');
    await press(card(root), 'actionValidationSkip');
    expect(sent).toContainEqual({ type: 'JOB_VALIDATION', jobId: 'j1', action: 'skip', seenAt: 5 });
    expect(tabSent).toEqual([]);
    refuse.add('JOB_VALIDATION');
    refusal = 'job_changed';
    await press(card(root), 'actionValidationSkip');
    expect(error(root)?.textContent).toBe('jobErrChanged');
  });

  it('closed (requested, skipped) or on a cancelled job: the line only, no decision', async () => {
    validating('skipped', 'validation_recent');
    const root = await mount();
    expect(line(root)).toBe('validation_skipped · valDetail_validation_recent');
    for (const label of ['actionResume', 'actionValidationSkip', 'actionValidationRequested'])
      expect(buttonsOf(card(root))).not.toContain(label);
    validating('requested');
    await refreshNow();
    expect(line(root)).toBe('validation_requested');
    validating('due');
    job.control = 'cancelled';
    job.state = 'cancelled';
    await refreshNow();
    expect(buttonsOf(card(root))).not.toContain('actionValidationSkip');
    expect(buttonsOf(card(root))).not.toContain('actionResume');
    expect(card(root).querySelector('.job-state')?.textContent).toContain('jobState_cancelled');
  });

  it('no validation: no line', async () => {
    const root = await mount();
    expect(card(root).querySelector('.job-validation')).toBeNull();
  });
});

describe('FR-IDX-12: the validation detail in words', () => {
  it('codes in words, prefixes unwrapped, what GSC showed as it came', () => {
    expect(validationDetailText('nothing_requested')).toBe('valDetail_nothing_requested');
    expect(validationDetailText('no_dialog')).toBe('valDetail_no_dialog');
    expect(validationDetailText('left_page')).toBe('valDetail_left_page');
    expect(validationDetailText('dialog')).toBe('valDetail_dialog');
    expect(validationDetailText('dialog: Hi')).toBe('valDetail_dialogText(Hi)');
    expect(validationDetailText('started: Validation Started Started: 12/25/26')).toBe(
      'valDetail_started(Validation Started Started: 12/25/26)',
    );
    expect(validationDetailText('not_clicked: late')).toBe('valDetail_not_clicked(valDetail_late)');
    expect(validationDetailText('language: de')).toBe('valDetail_language(de)');
    expect(validationDetailText('ui_changed: validateBlock')).toBe('tabErr_ui_changed(validateBlock)');
    expect(validationDetailText('buttons: 2; Проверить исправление')).toBe(
      'valDetail_buttons(2,Проверить исправление)',
    );
    expect(validationDetailText('button: Подробнее; Блок')).toBe('valDetail_button(Подробнее,Блок)');
    expect(validationDetailText('disabled; Блок')).toBe('valDetail_disabled(Блок)');
    expect(validationDetailText('not_clicked: disabled; Блок')).toBe('valDetail_not_clicked(valDetail_disabled(Блок))');
    expect(validationDetailText('Проверка начата')).toBe('Проверка начата');
  });
});
