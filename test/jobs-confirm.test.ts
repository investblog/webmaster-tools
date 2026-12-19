// @vitest-environment happy-dom
// FR-JOB-1: Cancel and Delete of a job act only after the confirmation dialog.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mountJobs } from '@/panel/jobs';
import type { JobSummary } from '@/shared/messaging';

const job = (id: string, state: JobSummary['state'], kind: JobSummary['kind'] = 'domains'): JobSummary => ({
  id,
  kind,
  control: state === 'cancelled' ? 'cancelled' : 'active',
  createdAt: 0,
  updatedAt: 0,
  activeAt: 0,
  total: 3,
  params: {},
  state,
  counts: state === 'running' ? { queued: 3 } : { done: 3 },
  needs: {},
});

let jobs: JobSummary[];
let sent: { type: string; jobId?: string; jobIds?: string[] }[];

beforeEach(() => {
  jobs = [job('j1', 'running')];
  sent = [];
  vi.stubGlobal('browser', {
    i18n: { getMessage: (key: string) => key },
    runtime: {
      sendMessage: vi.fn(async (m: { type: string; jobId?: string; jobIds?: string[] }) => {
        sent.push(m);
        if (m.type === 'JOBS_DELETE_FINISHED') jobs = jobs.filter((j) => !m.jobIds?.includes(j.id));
        if (m.type === 'JOBS_LIST') return { ok: true, data: { jobs } };
        if (m.type === 'ENGINE_STATUS') return { ok: true, data: { storageFull: false } };
        if (m.type === 'JOB_ITEMS') return { ok: true, data: { items: [] } };
        if (m.type === 'JOB_DELETE') jobs = jobs.filter((j) => j.id !== m.jobId);
        // The job finished while the dialog was open: the background refuses (store.cancelJob).
        if (m.type === 'JOB_CANCEL' && jobs.find((j) => j.id === m.jobId)?.state === 'done')
          return { error: 'job_finished' };
        return { ok: true, data: {} };
      }),
    },
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

const settle = () => new Promise((r) => setTimeout(r, 0));

async function mount(): Promise<HTMLElement> {
  const root = document.createElement('div');
  document.body.append(root);
  await mountJobs(root)();
  return root;
}

const cardButton = (root: HTMLElement, label: string, id = 'j1') =>
  [
    ...(root.querySelector(`[data-items="${id}"]`)?.closest('li')?.querySelectorAll<HTMLButtonElement>('button') ?? []),
  ].find((b) => b.textContent === label) as HTMLButtonElement;

const dialog = () => document.querySelector<HTMLDialogElement>('dialog[open]');

function answer(yes: boolean): void {
  const buttons = [...(dialog()?.querySelectorAll<HTMLButtonElement>('.dialog__footer button') ?? [])];
  buttons.find((b) => b.hasAttribute('data-confirm') === yes)?.click();
}

describe('Job card — confirmation (FR-JOB-1)', () => {
  it('Delete asks first: no sends nothing, yes deletes', async () => {
    const root = await mount();
    cardButton(root, 'actionDelete').click();
    await settle();
    expect(dialog()?.textContent).toContain('jobDeleteItems');
    expect(dialog()?.querySelector('[data-confirm]')?.className).toContain('btn--danger');
    answer(false);
    await settle();
    expect(dialog()).toBeNull();
    expect(sent.some((m) => m.type === 'JOB_DELETE')).toBe(false);

    cardButton(root, 'actionDelete').click();
    await settle();
    answer(true);
    await settle();
    await settle();
    expect(sent.filter((m) => m.type === 'JOB_DELETE')).toEqual([{ type: 'JOB_DELETE', jobId: 'j1' }]);
    expect(root.querySelector('[data-items="j1"]')).toBeNull();
  });

  it('Cancel asks first, with a "keep it" answer (not a second "Cancel"); indexing says its own words', async () => {
    jobs = [job('j1', 'running', 'indexing')];
    const root = await mount();
    cardButton(root, 'actionCancel').click();
    await settle();
    expect(dialog()?.textContent).toContain('jobCancelItemsIndexing');
    const labels = [...(dialog()?.querySelectorAll('.dialog__footer button') ?? [])].map((b) => b.textContent);
    expect(labels).toEqual(['jobCancelConfirm', 'jobCancelKeep']);
    answer(false);
    await settle();
    expect(sent.some((m) => m.type === 'JOB_CANCEL')).toBe(false);

    cardButton(root, 'actionCancel').click();
    await settle();
    answer(true);
    await settle();
    expect(sent.filter((m) => m.type === 'JOB_CANCEL')).toEqual([{ type: 'JOB_CANCEL', jobId: 'j1' }]);
  });

  it('Escape is a no', async () => {
    const root = await mount();
    cardButton(root, 'actionCancel').click();
    await settle();
    dialog()?.dispatchEvent(new Event('cancel'));
    await settle();
    expect(dialog()).toBeNull();
    expect(sent.some((m) => m.type === 'JOB_CANCEL')).toBe(false);
  });

  it('the job finishes while the dialog is open: the refusal is said in words, the card shows it done', async () => {
    const root = await mount();
    cardButton(root, 'actionCancel').click();
    await settle();
    jobs = [job('j1', 'done')];
    answer(true);
    await settle();
    await settle();
    const shown = [...root.querySelectorAll<HTMLElement>('.error')].find((e) => !e.hidden);
    expect(shown?.textContent).toBe('jobErrFinished');
    expect(root.querySelector('[data-items="j1"]')?.closest('li')?.getAttribute('data-state')).toBe('done');
  });
});

describe('Jobs list — Delete finished (FR-JOB-1)', () => {
  const bulk = (root: HTMLElement) =>
    [...root.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === 'actionDeleteFinished');

  it('shown only when a job is finished; sends the finished jobs the list showed, after the dialog', async () => {
    const root = await mount();
    expect(bulk(root)?.closest<HTMLElement>('.actions')?.hidden).toBe(true);

    jobs = [job('j1', 'running'), job('j2', 'done'), job('j3', 'cancelled'), job('j4', 'done_with_errors')];
    const again = document.createElement('div');
    document.body.append(again);
    await mountJobs(again)();
    const b = bulk(again) as HTMLButtonElement;
    expect(b.closest<HTMLElement>('.actions')?.hidden).toBe(false);
    b.click();
    await settle();
    expect(dialog()?.textContent).toContain('jobsDeleteFinishedTitle');
    answer(false);
    await settle();
    expect(sent.some((m) => m.type === 'JOBS_DELETE_FINISHED')).toBe(false);

    b.click();
    await settle();
    answer(true);
    await settle();
    await settle();
    expect(sent.filter((m) => m.type === 'JOBS_DELETE_FINISHED')).toEqual([
      { type: 'JOBS_DELETE_FINISHED', jobIds: ['j2', 'j3', 'j4'] },
    ]);
    expect(again.querySelectorAll('[data-items]')).toHaveLength(1);
    expect(b.closest<HTMLElement>('.actions')?.hidden).toBe(true);
  });
});
