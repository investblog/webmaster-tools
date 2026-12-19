import { describe, expect, it, vi } from 'vitest';
import { commandListener, singleRunner, type TabLock, validateCommand } from '@/providers/google/automation/commands';
import type { Session } from '@/providers/google/automation/indexing-loop';

const ID = 'ext-id';
const ORIGIN = 'chrome-extension://ext-id/';
const PANEL = { id: ID, url: `${ORIGIN}sidepanel.html` };
const SESSION: Session = { sessionId: 's', resource: 'https://a.com/', pauseMinSec: 1, pauseMaxSec: 2 };

describe('ADR-0009 p. 2: the content script takes commands from its own side panel only', () => {
  const probe = vi.fn(() => ({ ok: true as const, resource: 'https://a.com/', language: 'en', reason: null }));
  const reason = vi.fn(() => ({
    ok: true as const,
    reason: 'CAMYFyAC' as const,
    resource: 'https://a.com/',
    urls: ['https://a.com/1'],
  }));
  const run = vi.fn(async () => ({ ok: true as const }));
  const validate = vi.fn(() => ({ ok: true as const }));
  const listen = commandListener(ID, ORIGIN, { probe, reason, run, validate });

  it('answers IDX_PROBE at once and IDX_RUN through sendResponse, keeping the channel open (true)', async () => {
    const answers: unknown[] = [];
    expect(listen({ type: 'IDX_PROBE' }, PANEL, (a) => answers.push(a))).toBe(false);
    expect(answers).toEqual([{ ok: true, resource: 'https://a.com/', language: 'en', reason: null }]);
    expect(listen({ type: 'IDX_RUN', jobId: 'j' }, PANEL, (a) => answers.push(a))).toBe(true);
    await new Promise((r) => setTimeout(r, 0));
    expect(answers[1]).toEqual({ ok: true });
    expect(run).toHaveBeenCalledWith('j');
  });

  it('FR-IDX-2a: answers IDX_REASON at once', () => {
    const answers: unknown[] = [];
    expect(listen({ type: 'IDX_REASON' }, PANEL, (a) => answers.push(a))).toBe(false);
    expect(answers).toEqual([{ ok: true, reason: 'CAMYFyAC', resource: 'https://a.com/', urls: ['https://a.com/1'] }]);
  });

  it('FR-IDX-12: IDX_VAL_RUN answered at once; refused from a tab or with a malformed field', () => {
    const answers: unknown[] = [];
    const cmd = { type: 'IDX_VAL_RUN', jobId: 'j', resource: 'https://a.com/', reason: 'CAMYFyAC' };
    expect(listen(cmd, PANEL, (a) => answers.push(a))).toBe(false);
    expect(answers).toEqual([{ ok: true }]);
    expect(validate).toHaveBeenCalledWith('j', 'https://a.com/', 'CAMYFyAC');
    validate.mockClear();
    const answer = vi.fn();
    for (const bad of [{ jobId: '' }, { jobId: 3 }, { resource: 7 }, { reason: 'CAMYFxxx' }, { reason: undefined }])
      expect(listen({ ...cmd, ...bad }, PANEL, answer)).toBe(false);
    expect(listen(cmd, { ...PANEL, tab: {} }, answer)).toBe(false);
    expect(validate).not.toHaveBeenCalled();
    expect(answer).not.toHaveBeenCalled();
  });

  it('no answer to another extension, a tab, a foreign origin, or a malformed command', () => {
    run.mockClear();
    const answer = vi.fn();
    expect(listen({ type: 'IDX_RUN', jobId: 'j' }, { ...PANEL, id: 'other' }, answer)).toBe(false);
    expect(listen({ type: 'IDX_RUN', jobId: 'j' }, { ...PANEL, tab: {} }, answer)).toBe(false);
    expect(listen({ type: 'IDX_RUN', jobId: 'j' }, { ...PANEL, url: 'https://search.google.com/' }, answer)).toBe(
      false,
    );
    expect(listen({ type: 'IDX_RUN', jobId: 'j' }, { id: ID }, answer)).toBe(false);
    expect(listen({ type: 'IDX_RUN' }, PANEL, answer)).toBe(false);
    expect(listen({ type: 'IDX_RUN', jobId: '' }, PANEL, answer)).toBe(false);
    expect(listen({ type: 'IDX_NEXT' }, PANEL, answer)).toBe(false);
    expect(listen(null, PANEL, answer)).toBe(false);
    expect(listen({ type: 'IDX_PROBE' }, { ...PANEL, tab: {} }, answer)).toBe(false);
    expect(listen({ type: 'IDX_REASON' }, { ...PANEL, tab: {} }, answer)).toBe(false);
    expect(run).not.toHaveBeenCalled();
    expect(answer).not.toHaveBeenCalled();
  });
});

describe('ADR-0009: one loop per tab', () => {
  it('a second run while the loop goes on is refused; after it ends, a run is taken again', async () => {
    let finish = () => {};
    const loop = vi.fn(() => new Promise<void>((r) => (finish = r)));
    const start = vi.fn(async () => ({ session: SESSION }));
    const runOne = singleRunner(start, loop);
    await expect(runOne('j')).resolves.toEqual({ ok: true });
    await expect(runOne('j')).resolves.toEqual({ ok: false, error: 'running' });
    expect(start).toHaveBeenCalledOnce();
    finish();
    await new Promise((r) => setTimeout(r, 0));
    await expect(runOne('j')).resolves.toEqual({ ok: true });
  });

  it('a start that fails or throws releases the tab and says why', async () => {
    const loop = vi.fn(async () => {});
    const refused = singleRunner(async () => ({ error: 'resource_mismatch' }), loop);
    await expect(refused('j')).resolves.toEqual({ ok: false, error: 'resource_mismatch' });
    await expect(refused('j')).resolves.toEqual({ ok: false, error: 'resource_mismatch' });
    const thrown = singleRunner(async () => Promise.reject(new Error('boom')), loop);
    await expect(thrown('j')).resolves.toEqual({ ok: false, error: 'boom' });
    await expect(thrown('j')).resolves.toEqual({ ok: false, error: 'boom' });
    expect(loop).not.toHaveBeenCalled();
  });
});

describe('Codex 01a2714d: one page action per tab — the loop, the step, the move share a lock', () => {
  const HERE = 'https://search.google.com/search-console/inspect?resource_id=https%3A%2F%2Fa.com%2F';
  const setup = () => {
    const lock: TabLock = { busy: false };
    const later: (() => void)[] = [];
    const go = vi.fn(() => true);
    const validate = validateCommand(
      lock,
      () => HERE,
      go,
      (fn) => later.push(fn),
    );
    return { lock, later, go, validate };
  };

  it('IDX_VAL_RUN: the tab moves after the answer; a second one before the move is refused', () => {
    const { lock, later, go, validate } = setup();
    expect(validate('j', 'https://a.com/', 'CAMYFyAC')).toEqual({ ok: true });
    expect(lock.busy).toBe(true);
    expect(go).not.toHaveBeenCalled();
    expect(validate('j', 'https://a.com/', 'CAMYFyAC')).toEqual({ ok: false, error: 'running' });
    for (const fn of later) fn();
    expect(go).toHaveBeenCalledOnce();
    expect(go).toHaveBeenCalledWith('j', 'https://a.com/', 'CAMYFyAC');
  });

  it('Codex 01a2714d: a move that did not happen (left the property, load refused) gives the tab back', () => {
    for (const go of [
      () => false,
      () => {
        throw new Error('blocked');
      },
    ]) {
      const lock: TabLock = { busy: false };
      const later: (() => void)[] = [];
      const validate = validateCommand(
        lock,
        () => HERE,
        go,
        (fn) => later.push(fn),
      );
      expect(validate('j', 'https://a.com/', 'CAMYFyAC')).toEqual({ ok: true });
      for (const fn of later) fn();
      expect(lock.busy).toBe(false);
      expect(validate('j', 'https://a.com/', 'CAMYFyAC')).toEqual({ ok: true });
    }
  });

  it('IDX_VAL_RUN on a tab of another property is refused and leaves the tab free', () => {
    const { lock, later, validate } = setup();
    expect(validate('j', 'https://b.com/', 'CAMYFyAC')).toEqual({ ok: false, error: 'resource_mismatch' });
    expect(lock.busy).toBe(false);
    expect(later).toHaveLength(0);
  });

  it('the URL loop and IDX_VAL_RUN exclude each other, both ways', async () => {
    const { lock, validate } = setup();
    let finish = () => {};
    const runOne = singleRunner(
      async () => ({ session: SESSION }),
      () => new Promise<void>((r) => (finish = r)),
      lock,
    );
    await expect(runOne('j')).resolves.toEqual({ ok: true });
    expect(validate('j', 'https://a.com/', 'CAMYFyAC')).toEqual({ ok: false, error: 'running' });
    finish();
    await new Promise((r) => setTimeout(r, 0));
    expect(validate('j', 'https://a.com/', 'CAMYFyAC')).toEqual({ ok: true });
    await expect(runOne('j')).resolves.toEqual({ ok: false, error: 'running' });
  });

  it('a step that holds the tab refuses a run', async () => {
    const lock: TabLock = { busy: true }; // the step on a marked load
    const start = vi.fn(async () => ({ session: SESSION }));
    await expect(singleRunner(start, async () => {}, lock)('j')).resolves.toEqual({ ok: false, error: 'running' });
    expect(start).not.toHaveBeenCalled();
  });
});
