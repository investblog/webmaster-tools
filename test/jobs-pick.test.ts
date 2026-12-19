// @vitest-environment happy-dom
// FR-JOB-1: ticking items of a job — Cancel selected (after the dialog), Retry selected, the count.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mountJobs } from '@/panel/jobs';
import type { Item } from '@/shared/jobs/types';
import type { JobSummary } from '@/shared/messaging';

let job: JobSummary;
let items: Item[];
let sent: { type: string; [k: string]: unknown }[];

const item = (seq: number, status: Item['status'], updatedAt = seq * 10): Item => ({
  id: `i${seq}`,
  jobId: 'j1',
  seq,
  kind: 'domains',
  input: `d${seq}.com`,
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
  updatedAt,
});

beforeEach(() => {
  job = {
    id: 'j1',
    kind: 'domains',
    control: 'active',
    createdAt: 0,
    updatedAt: 0,
    activeAt: 0,
    total: 4,
    params: {},
    state: 'running',
    counts: { waiting_dns: 2, failed: 1, done: 1 },
    needs: {},
  };
  items = [item(1, 'waiting_dns'), item(2, 'waiting_dns'), item(3, 'failed'), item(4, 'done')];
  sent = [];
  vi.stubGlobal('browser', {
    i18n: { getMessage: (key: string) => key },
    runtime: {
      sendMessage: vi.fn(async (m: { type: string; itemIds?: string[] }) => {
        sent.push(m);
        if (m.type === 'JOBS_LIST') return { ok: true, data: { jobs: [job] } };
        if (m.type === 'ENGINE_STATUS') return { ok: true, data: { storageFull: false } };
        if (m.type === 'JOB_ITEMS') return { ok: true, data: { items } };
        if (m.type === 'JOB_ITEMS_CANCEL') {
          items = items.map((i) => (m.itemIds?.includes(i.id) ? { ...i, status: 'cancelled', updatedAt: 99 } : i));
          return { ok: true, data: { cancelled: m.itemIds?.length ?? 0 } };
        }
        if (m.type === 'JOB_RETRY') return { ok: true, data: { retried: m.itemIds?.length ?? 0 } };
        return { ok: true, data: {} };
      }),
    },
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

const settle = async () => {
  for (let k = 0; k < 4; k++) await new Promise((r) => setTimeout(r, 0));
};

async function open(): Promise<HTMLElement> {
  const root = document.createElement('div');
  document.body.append(root);
  await mountJobs(root)();
  root.querySelector<HTMLButtonElement>('[data-items="j1"]')?.click();
  await settle();
  return root;
}

const ticks = (root: HTMLElement) => [...root.querySelectorAll<HTMLInputElement>('.record__pick')];
const tick = (root: HTMLElement, id: string) =>
  root.querySelector<HTMLInputElement>(`.record__pick[data-pick="${id}"]`) as HTMLInputElement;
const barButton = (root: HTMLElement, label: string) =>
  [...root.querySelectorAll<HTMLButtonElement>('dialog .job-actions button')].find(
    (b) => b.textContent === label,
  ) as HTMLButtonElement;
const pickedText = (root: HTMLElement) => root.querySelector('dialog .job-actions [role="status"]')?.textContent;
const confirmDialog = () =>
  [...document.querySelectorAll<HTMLDialogElement>('dialog[open]')].find((d) => d.querySelector('[data-confirm]'));

describe('Job items — selection (FR-JOB-1)', () => {
  it('a tick only on items an action applies to; actions follow what is ticked', async () => {
    const root = await open();
    expect(ticks(root).map((b) => b.dataset.pick)).toEqual(['i1', 'i2', 'i3']); // i4 is done
    expect(barButton(root, 'actionCancelSelected').disabled).toBe(true);
    expect(barButton(root, 'actionRetrySelected').disabled).toBe(true);

    tick(root, 'i3').click();
    expect(pickedText(root)).toBe('itemsPicked');
    expect(barButton(root, 'actionCancelSelected').disabled).toBe(true); // failed: nothing to cancel
    expect(barButton(root, 'actionRetrySelected').disabled).toBe(false);

    tick(root, 'i1').click();
    expect(barButton(root, 'actionCancelSelected').disabled).toBe(false);
  });

  it('Cancel selected asks first, then sends the ticked items with the versions shown', async () => {
    const root = await open();
    tick(root, 'i1').click();
    tick(root, 'i3').click(); // failed: not cancellable, left out of the cancel
    barButton(root, 'actionCancelSelected').click();
    await settle();
    const dialog = confirmDialog();
    expect(dialog?.textContent).toContain('itemsCancelItems');
    // No.
    [...(dialog?.querySelectorAll<HTMLButtonElement>('.dialog__footer button') ?? [])]
      .find((b) => !b.hasAttribute('data-confirm'))
      ?.click();
    await settle();
    expect(sent.some((m) => m.type === 'JOB_ITEMS_CANCEL')).toBe(false);
    expect(tick(root, 'i1').checked).toBe(true); // the selection stays

    barButton(root, 'actionCancelSelected').click();
    await settle();
    confirmDialog()?.querySelector<HTMLButtonElement>('[data-confirm]')?.click();
    await settle();
    expect(sent.filter((m) => m.type === 'JOB_ITEMS_CANCEL')).toEqual([
      { type: 'JOB_ITEMS_CANCEL', jobId: 'j1', itemIds: ['i1'], seen: { i1: 10 } },
    ]);
    expect(root.textContent).toContain('itemsCancelled');
    expect(tick(root, 'i1')).toBeNull(); // cancelled now: no tick
    expect(tick(root, 'i3').checked).toBe(true); // still ticked: it was not part of the cancel
  });

  it('Retry selected sends only the failed ticked items; no dialog', async () => {
    const root = await open();
    tick(root, 'i2').click();
    tick(root, 'i3').click();
    barButton(root, 'actionRetrySelected').click();
    await settle();
    expect(confirmDialog()).toBeUndefined();
    expect(sent.filter((m) => m.type === 'JOB_RETRY')).toEqual([
      { type: 'JOB_RETRY', jobId: 'j1', itemIds: ['i3'], seen: { i3: 30 } },
    ]);
  });

  it('Select all shown takes the filtered ones; the count says what the filter hides; Clear unticks all', async () => {
    const root = await open();
    tick(root, 'i3').click();
    root.querySelector<HTMLButtonElement>('dialog .dropdown__trigger')?.click();
    root.querySelector<HTMLButtonElement>('[role="option"][data-value="waiting_dns"]')?.click();
    barButton(root, 'actionSelectAll').click();
    expect(ticks(root).map((b) => [b.dataset.pick, b.checked])).toEqual([
      ['i1', true],
      ['i2', true],
    ]);
    expect(pickedText(root)).toBe('itemsPickedHidden'); // i3 ticked, hidden by the filter
    barButton(root, 'actionClearSelection').click();
    expect(ticks(root).some((b) => b.checked)).toBe(false);
    expect(barButton(root, 'actionCancelSelected').disabled).toBe(true);
  });

  it('a cancelled job has no ticks and no bar', async () => {
    job = { ...job, control: 'cancelled', state: 'cancelled' };
    const root = await open();
    expect(ticks(root)).toHaveLength(0);
    expect(barButton(root, 'actionCancelSelected').closest<HTMLElement>('.job-actions')?.hidden).toBe(true);
  });
});
