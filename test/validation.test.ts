import 'fake-indexeddb/auto';
import { REASON_KEYS } from '@shared/indexing';
import { jobState } from '@shared/jobs/state';
import type { Item, ItemStatus, Job, Validation } from '@shared/jobs/types';
import {
  guardPair,
  guardWith,
  readGuard,
  recentlyRequested,
  VALIDATION_GUARD_KEY,
  VALIDATION_HOLD_MS,
  validationAtEnd,
} from '@shared/jobs/validation';
import { DEFAULT_SETTINGS } from '@shared/settings';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ABANDONED_MS, handleContent, IndexingSessions } from '@/background/indexing-session';
import { handleJobs, type JobsApiDeps } from '@/background/jobs-api';
import { type JobStore, MAX_JOBS, openStore, request } from '@/background/store';
import { Validations } from '@/background/validation';

const RES = 'https://a.com/';
const KEY = REASON_KEYS.crawled;
const TAB = 7;
const OTHER = 9;

let store: JobStore;
let sessions: IndexingSessions;
let vals: Validations;
let t: number;
let full: boolean;
let changes: number;

beforeEach(async () => {
  t = 1_000_000;
  full = false;
  changes = 0;
  store = await openStore(new IDBFactory());
  sessions = new IndexingSessions(store, () => t);
  vals = new Validations(
    store,
    () => t,
    () => changes++,
    () => full,
  );
});
afterEach(() => store.close());

const send = (message: unknown, tab = TAB) =>
  handleContent(sessions, vals, message, tab, async () => ({ pauseMinSec: 1, pauseMaxSec: 2 }));

async function reasonJob(urls = ['https://a.com/1'], params: Record<string, unknown> = { resource: RES, reason: KEY }) {
  return (await store.createJob('indexing', urls, params, t)).id;
}

/** Writes the job's validation as given (the state a step left). */
async function setValidation(jobId: string, validation: Validation, control: Job['control'] = 'active') {
  await store.indexingTx(async (s) => {
    const job = (await request(s.jobs.get(jobId))) as Job;
    s.jobs.put({ ...job, control, validation });
  });
}

const validation = async (jobId: string) => (await store.getJob(jobId))?.validation;

/** Runs the job's only URL through a session to the given outcome; the IDX_RESULT answer. */
async function finish(jobId: string, outcome = 'requested', tab = TAB) {
  const { sessionId } = await sessions.start(jobId, tab, RES);
  const next = await sessions.next(sessionId, tab);
  if (!next) throw new Error('no item');
  if (outcome === 'requested') await sessions.requesting(sessionId, tab, next.offerId);
  return send({ type: 'IDX_RESULT', sessionId, offerId: next.offerId, outcome }, tab);
}

const job = (over: Partial<Job> = {}): Job => ({
  id: 'j',
  kind: 'indexing',
  control: 'active',
  createdAt: 0,
  updatedAt: 0,
  total: 1,
  params: { resource: RES, reason: KEY },
  ...over,
});

describe('validationAtEnd (FR-IDX-12)', () => {
  const at = (statuses: ItemStatus[], over: Partial<Job> = {}, guard = {}) =>
    validationAtEnd(job(over), statuses, guard, t);

  it("due once every URL is final and one was requested; skipped URLs (the user's) count as final", () => {
    expect(at(['requested', 'not_in_property', 'invalid_url', 'skipped'])).toEqual({ state: 'due', at: t });
  });

  it('nothing while a URL waits, or for a job without a reason, cancelled, of another kind or validated', () => {
    for (const s of ['queued', 'requesting', 'outcome_unknown', 'quota', 'error'] as ItemStatus[])
      expect(at(['requested', s])).toBeNull();
    expect(at(['requested'], { params: { resource: RES } })).toBeNull();
    expect(at(['requested'], { params: { resource: RES, reason: 'CAMYFxxx' } })).toBeNull();
    expect(at(['requested'], { params: { reason: KEY } })).toBeNull();
    expect(at(['requested'], { control: 'cancelled' })).toBeNull();
    expect(at(['requested'], { kind: 'sitemaps' })).toBeNull();
    expect(at(['requested'], { validation: { state: 'skipped', at: 1 } })).toBeNull();
  });

  it('skipped when nothing was requested (an export run on another property)', () => {
    expect(at(['not_in_property', 'not_in_property'])).toEqual({
      state: 'skipped',
      at: t,
      detail: 'nothing_requested',
    });
  });

  it('skipped while the pair was requested lately; due again after the hold', () => {
    const guard = { [guardPair(RES, KEY)]: t - VALIDATION_HOLD_MS + 1 };
    expect(at(['requested'], {}, guard)).toEqual({ state: 'skipped', at: t, detail: 'validation_recent' });
    expect(at(['requested'], {}, { [guardPair(RES, KEY)]: t - VALIDATION_HOLD_MS })).toEqual({ state: 'due', at: t });
    // Another reason or property is not held.
    expect(at(['requested'], {}, { [guardPair(RES, REASON_KEYS.discovered)]: t })).toEqual({ state: 'due', at: t });
  });
});

describe('the guard record', () => {
  it('keeps fresh pairs, drops old ones, reads only numbers', () => {
    const g = guardWith({ old: t - VALIDATION_HOLD_MS, fresh: t - 5 }, RES, KEY, t);
    expect(g).toEqual({ fresh: t - 5, [guardPair(RES, KEY)]: t });
    expect(recentlyRequested(g, RES, KEY, t + VALIDATION_HOLD_MS - 1)).toBe(true);
    expect(recentlyRequested(g, RES, KEY, t + VALIDATION_HOLD_MS)).toBe(false);
    expect(readGuard({ a: 1, b: 'x' })).toEqual({ a: 1 });
    expect(readGuard('x')).toEqual({});
    expect(readGuard(undefined)).toEqual({});
  });
});

describe('jobState with a validation (FR-JOB-1)', () => {
  it('due and requesting keep the job running; outcome_unknown needs review; the rest go by the URLs', () => {
    expect(jobState('active', ['requested'], { state: 'due' })).toBe('running');
    expect(jobState('active', ['requested'], { state: 'requesting' })).toBe('running');
    expect(jobState('active', ['requested'], { state: 'outcome_unknown' })).toBe('needs_review');
    expect(jobState('active', ['requested'], { state: 'requested' })).toBe('done');
    expect(jobState('active', ['requested', 'invalid_url'], { state: 'skipped' })).toBe('done_with_errors');
    expect(jobState('paused', ['requested'], { state: 'due' })).toBe('paused');
    expect(jobState('cancelled', ['requested'], { state: 'requesting' })).toBe('cancelled');
  });
});

describe('the cycle end makes the validation due (ADR-0010 p. 3)', () => {
  it('the last outcome: due in the session tab, and the content script is told to open the reason page', async () => {
    const id = await reasonJob();
    expect(await finish(id)).toEqual({ ok: true, more: false, validate: KEY });
    expect(await validation(id)).toEqual({ state: 'due', at: t, tabId: TAB });
  });

  it('not before the last URL; a paused job gets it due without the move; no reason — no validation', async () => {
    const two = await reasonJob(['https://a.com/1', 'https://a.com/2']);
    expect(await finish(two)).toMatchObject({ more: true });
    expect(await validation(two)).toBeUndefined();

    const paused = await reasonJob();
    const { sessionId } = await sessions.start(paused, TAB, RES);
    const next = await sessions.next(sessionId, TAB);
    await sessions.requesting(sessionId, TAB, next?.offerId ?? '');
    await store.setControl(paused, 'paused', t);
    expect(await send({ type: 'IDX_RESULT', sessionId, offerId: next?.offerId, outcome: 'requested' })).toEqual({
      ok: true,
      more: false,
    });
    expect((await validation(paused))?.state).toBe('due');

    const plain = await reasonJob(['https://a.com/1'], { resource: RES });
    expect(await finish(plain)).toEqual({ ok: true, more: false });
    expect(await validation(plain)).toBeUndefined();
  });

  it('an error or quota is not the end; nothing requested is skipped without the move', async () => {
    const err = await reasonJob();
    expect(await finish(err, 'error')).toEqual({ ok: true, more: false });
    expect(await validation(err)).toBeUndefined();
    const none = await reasonJob();
    expect(await finish(none, 'not_in_property')).toEqual({ ok: true, more: false });
    expect(await validation(none)).toEqual({ state: 'skipped', at: t, detail: 'nothing_requested' });
  });

  it("the user's decision on the last outcome_unknown makes it due — no tab until Continue", async () => {
    const id = await reasonJob();
    const { sessionId } = await sessions.start(id, TAB, RES);
    const next = await sessions.next(sessionId, TAB);
    await sessions.requesting(sessionId, TAB, next?.offerId ?? '');
    await sessions.tabClosed(TAB); // → outcome_unknown
    expect(await validation(id)).toBeUndefined();
    expect(await store.resolveUnknown(id, 'retry', t)).toBe(1);
    expect(await validation(id)).toBeUndefined(); // queued again
    await store.indexingTx(async (s) => {
      const item = ((await request(s.items.index('jobId').getAll(id))) as Item[])[0];
      if (item) s.items.put({ ...item, status: 'outcome_unknown' });
    });
    await store.resolveUnknown(id, 'requested', t);
    expect(await validation(id)).toEqual({ state: 'due', at: t });
  });
});

describe('the step (ADR-0010 p. 4–5)', () => {
  async function due(tabId = TAB) {
    const id = await reasonJob();
    await setValidation(id, { state: 'due', at: t - 10, tabId });
    return id;
  }

  it("ask: an offer only for the job's tab, property, reason, a due validation and an active job", async () => {
    const id = await due();
    expect(await vals.ask(id, OTHER, RES, KEY)).toBeNull();
    expect(await vals.ask(id, TAB, 'https://b.com/', KEY)).toBeNull();
    expect(await vals.ask(id, TAB, RES, REASON_KEYS.discovered)).toBeNull();
    expect(await vals.ask('nope', TAB, RES, KEY)).toBeNull();
    full = true;
    expect(await vals.ask(id, TAB, RES, KEY)).toBeNull();
    full = false;
    const offer = await vals.ask(id, TAB, RES, KEY);
    expect(offer?.offerId).toEqual(expect.any(String));
    expect((await validation(id))?.offerId).toBe(offer?.offerId);

    await setValidation(id, { state: 'due', at: t, tabId: TAB }, 'paused');
    expect(await vals.ask(id, TAB, RES, KEY)).toBeNull();
    await setValidation(id, { state: 'requested', at: t, tabId: TAB });
    expect(await vals.ask(id, TAB, RES, KEY)).toBeNull();
  });

  it('requesting: only with the current offer, from due, in its tab — written with the guard', async () => {
    const id = await due();
    const first = await vals.ask(id, TAB, RES, KEY);
    const second = await vals.ask(id, TAB, RES, KEY);
    await expect(vals.requesting(id, TAB, first?.offerId ?? '')).rejects.toThrow('validation_not_offered');
    await expect(vals.requesting(id, OTHER, second?.offerId ?? '')).rejects.toThrow('validation_not_offered');
    full = true;
    await expect(vals.requesting(id, TAB, second?.offerId ?? '')).rejects.toThrow('storage_full');
    full = false;
    await vals.requesting(id, TAB, second?.offerId ?? '');
    expect(await validation(id)).toEqual({ state: 'requesting', at: t, tabId: TAB, offerId: second?.offerId });
    const guard = await store.indexingTx(async (s) =>
      readGuard(
        await new Promise((r) => {
          const req = s.session.get(VALIDATION_GUARD_KEY);
          req.onsuccess = () => r(req.result);
        }),
      ),
    );
    expect(guard).toEqual({ [guardPair(RES, KEY)]: t });
    // A job paused after the offer: no click.
    const paused = await due();
    const p = await vals.ask(paused, TAB, RES, KEY);
    await setValidation(paused, { state: 'due', at: t, tabId: TAB, offerId: p?.offerId }, 'paused');
    await store.indexingTx(async (s) => {
      s.session.delete(VALIDATION_GUARD_KEY);
    });
    await expect(vals.requesting(paused, TAB, p?.offerId ?? '')).rejects.toThrow('validation_not_offered');
    // Never twice: requesting is not due.
    await expect(vals.requesting(id, TAB, second?.offerId ?? '')).rejects.toThrow('validation_not_offered');
  });

  it('a second job of the same property and reason is skipped, not clicked (the guard outlives the first job)', async () => {
    const a = await due();
    const offerA = await vals.ask(a, TAB, RES, KEY);
    await vals.requesting(a, TAB, offerA?.offerId ?? '');
    await vals.result(a, TAB, offerA?.offerId ?? '', 'requested');
    await vals.decide(a, 'skip', 0).catch(() => {}); // nothing to decide
    await store.indexingTx(async (s) => {
      s.jobs.delete(a);
    });
    t += 1000;
    const b = await due();
    const offerB = await vals.ask(b, TAB, RES, KEY);
    await expect(vals.requesting(b, TAB, offerB?.offerId ?? '')).rejects.toThrow('validation_recent');
    expect(await validation(b)).toEqual({ state: 'skipped', at: t, detail: 'validation_recent' });
    // …and a third, at its cycle end, without any move.
    const c = await reasonJob();
    expect(await finish(c)).toEqual({ ok: true, more: false });
    expect(await validation(c)).toEqual({ state: 'skipped', at: t, detail: 'validation_recent' });
  });

  it('result: not_ready keeps it due (the offer used up), skipped ends it; after the click requested or unknown', async () => {
    const id = await due();
    let offer = await vals.ask(id, TAB, RES, KEY);
    await expect(vals.result(id, TAB, offer?.offerId ?? '', 'requested')).rejects.toThrow('bad_outcome');
    await vals.result(id, TAB, offer?.offerId ?? '', 'not_ready', 'no block');
    // Due without its tab (Codex 01a2714d): a mark put back by the page gets no offer; only Continue gives one.
    expect(await validation(id)).toEqual({ state: 'due', at: t, detail: 'no block' });
    await expect(vals.result(id, TAB, offer?.offerId ?? '', 'skipped')).rejects.toThrow('validation_not_offered');
    expect(await vals.ask(id, TAB, RES, KEY)).toBeNull();
    await setValidation(id, { state: 'due', at: t, tabId: TAB }); // as Continue writes it
    offer = await vals.ask(id, TAB, RES, KEY);
    await vals.result(id, TAB, offer?.offerId ?? '', 'skipped', 'Started');
    expect(await validation(id)).toEqual({ state: 'skipped', at: t + 1, detail: 'Started' });

    const clicked = await due();
    offer = await vals.ask(clicked, TAB, RES, KEY);
    // A pair once requested holds: the guard is cleared for this test's second pair by another reason.
    await setValidation(clicked, { state: 'due', at: t - 10, tabId: TAB, offerId: offer?.offerId });
    await store.indexingTx(async (s) => {
      s.session.delete(VALIDATION_GUARD_KEY);
    });
    await vals.requesting(clicked, TAB, offer?.offerId ?? '');
    await expect(vals.result(clicked, TAB, offer?.offerId ?? '', 'not_ready')).rejects.toThrow('bad_outcome');
    await expect(vals.result(clicked, OTHER, offer?.offerId ?? '', 'requested')).rejects.toThrow(
      'validation_not_offered',
    );
    await vals.result(clicked, TAB, offer?.offerId ?? '', 'outcome_unknown', 'A dialog');
    expect(await validation(clicked)).toEqual({ state: 'outcome_unknown', at: t + 1, detail: 'A dialog' });
    await expect(vals.result(clicked, TAB, offer?.offerId ?? '', 'requested')).rejects.toThrow(
      'validation_not_offered',
    );
  });

  it('start (Continue): a due validation goes to the given tab and the job goes on; a changed job is refused', async () => {
    const id = await due(OTHER);
    await setValidation(id, { state: 'due', at: 5, tabId: OTHER, offerId: 'old', detail: 'no block' }, 'interrupted');
    const seen = (await store.getJob(id))?.updatedAt ?? 0;
    await expect(vals.start(id, TAB, seen + 1)).rejects.toThrow('job_changed');
    await expect(vals.start('nope', TAB, seen)).rejects.toThrow('job_gone');
    expect(await vals.start(id, TAB, seen)).toEqual({ resource: RES, reason: KEY });
    const j = await store.getJob(id);
    expect(j?.control).toBe('active');
    expect(j?.validation).toEqual({ state: 'due', at: 5, tabId: TAB, detail: 'no block' });
    await setValidation(id, { state: 'requested', at: 5 });
    await expect(vals.start(id, TAB, (await store.getJob(id))?.updatedAt ?? 0)).rejects.toThrow('job_changed');
    await setValidation(id, { state: 'due', at: 5 }, 'cancelled');
    await expect(vals.start(id, TAB, (await store.getJob(id))?.updatedAt ?? 0)).rejects.toThrow('job_changed');
  });

  it('decide: outcome_unknown as requested or skipped; a due one only skipped; a stale look refused', async () => {
    const id = await due();
    await expect(vals.decide(id, 'requested', t - 10)).rejects.toThrow('job_changed');
    await expect(vals.decide(id, 'skip', t - 11)).rejects.toThrow('job_changed');
    await vals.decide(id, 'skip', t - 10);
    expect(await validation(id)).toEqual({ state: 'skipped', at: t });

    await setValidation(id, { state: 'outcome_unknown', at: 3, detail: 'x' });
    await vals.decide(id, 'requested', 3);
    expect(await validation(id)).toEqual({ state: 'requested', at: t, detail: 'x' });
    await expect(vals.decide(id, 'skip', t)).rejects.toThrow('job_changed');
    await expect(vals.decide('nope', 'skip', t)).rejects.toThrow('job_gone');
  });

  it('a click without an outcome: the pulse after 3 min, or the tab closed → outcome_unknown, and its late result is refused', async () => {
    const a = await due();
    await setValidation(a, { state: 'requesting', at: t, tabId: TAB, offerId: 'o' });
    t += ABANDONED_MS - 1;
    await vals.sweep();
    expect((await validation(a))?.state).toBe('requesting');
    t += 1;
    await vals.sweep();
    expect(await validation(a)).toEqual({ state: 'outcome_unknown', at: t, detail: 'no_answer' });
    await expect(vals.result(a, TAB, 'o', 'requested')).rejects.toThrow('validation_not_offered');

    const b = await due();
    await setValidation(b, { state: 'requesting', at: t - 10, tabId: TAB, offerId: 'o' });
    const before = changes;
    await vals.tabClosed(OTHER);
    expect((await validation(b))?.state).toBe('requesting');
    expect(changes).toBe(before);
    await vals.tabClosed(TAB);
    expect(await validation(b)).toEqual({ state: 'outcome_unknown', at: t, detail: 'tab_closed' });
    expect(changes).toBe(before + 1);

    // A due step has no click to lose: neither old nor in the closed tab.
    const c = await due();
    await setValidation(c, { state: 'due', at: t - ABANDONED_MS, tabId: TAB });
    await vals.sweep();
    await vals.tabClosed(TAB);
    expect((await validation(c))?.state).toBe('due');
  });
});

describe('Codex 01a2713c', () => {
  async function due(params: Record<string, unknown> = { resource: RES, reason: KEY }) {
    const id = await reasonJob(['https://a.com/1'], params);
    await setValidation(id, { state: 'due', at: t - 10, tabId: TAB });
    return id;
  }
  const click = async (id: string, resource = RES) => {
    const offer = await vals.ask(id, TAB, resource, KEY);
    return vals.requesting(id, TAB, offer?.offerId ?? '');
  };

  it('one property however it is spelled: host case and the root slash share the guard; a path does not', async () => {
    expect(guardPair('sc-domain:Example.COM', KEY)).toBe(guardPair('sc-domain:example.com', KEY));
    expect(guardPair('https://A.com', KEY)).toBe(guardPair('https://a.com/', KEY));
    expect(guardPair('https://a.com/Blog/', KEY)).not.toBe(guardPair('https://a.com/blog/', KEY));
    await click(await due({ resource: 'https://A.com', reason: KEY }), 'https://A.com');
    const b = await due();
    await expect(click(b)).rejects.toThrow('validation_recent');
  });

  it('two jobs of one pair asking at once: one click, the other skipped', async () => {
    const [a, b] = [await due(), await due()];
    const offers = [await vals.ask(a, TAB, RES, KEY), await vals.ask(b, TAB, RES, KEY)];
    const out = await Promise.allSettled([
      vals.requesting(a, TAB, offers[0]?.offerId ?? ''),
      vals.requesting(b, TAB, offers[1]?.offerId ?? ''),
    ]);
    expect(out.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const states = [(await validation(a))?.state, (await validation(b))?.state].sort();
    expect(states).toEqual(['requesting', 'skipped']);
  });

  it('the guard outlives a real delete of the clicked job', async () => {
    const a = await due();
    const offer = await vals.ask(a, TAB, RES, KEY);
    await vals.requesting(a, TAB, offer?.offerId ?? '');
    await vals.result(a, TAB, offer?.offerId ?? '', 'requested');
    await store.deleteJob(a);
    await expect(click(await due())).rejects.toThrow('validation_recent');
  });

  it('a result after the abandon time, before the sweep: refused, the click unknown', async () => {
    const a = await due();
    const offer = await vals.ask(a, TAB, RES, KEY);
    await vals.requesting(a, TAB, offer?.offerId ?? '');
    t += ABANDONED_MS;
    await expect(vals.result(a, TAB, offer?.offerId ?? '', 'requested')).rejects.toThrow('validation_not_offered');
    expect(await validation(a)).toEqual({ state: 'outcome_unknown', at: t, detail: 'no_answer' });
  });

  it('storage filled while the guard was read: no click', async () => {
    const a = await due();
    const offer = await vals.ask(a, TAB, RES, KEY);
    let calls = 0;
    const filling = new Validations(
      store,
      () => t,
      () => {},
      () => ++calls > 1,
    );
    await expect(filling.requesting(a, TAB, offer?.offerId ?? '')).rejects.toThrow('storage_full');
    expect((await validation(a))?.state).toBe('due');
  });

  it('states written in one clock tick get distinct stamps: a skip decided on due never closes the click', async () => {
    const a = await due();
    await setValidation(a, { state: 'due', at: t, tabId: TAB });
    const offer = await vals.ask(a, TAB, RES, KEY);
    await vals.requesting(a, TAB, offer?.offerId ?? '');
    await vals.result(a, TAB, offer?.offerId ?? '', 'outcome_unknown');
    expect((await validation(a))?.at).toBe(t + 2);
    await expect(vals.decide(a, 'skip', t)).rejects.toThrow('job_changed');
  });

  it('round 1: a result sent after the close is queued after it — the close wins', async () => {
    const a = await due();
    const offer = await vals.ask(a, TAB, RES, KEY);
    await vals.requesting(a, TAB, offer?.offerId ?? '');
    const closed = vals.tabClosed(TAB);
    const late = vals.result(a, TAB, offer?.offerId ?? '', 'requested');
    await closed;
    await expect(late).rejects.toThrow('validation_not_offered');
    expect((await validation(a))?.state).toBe('outcome_unknown');
  });

  it('round 1: a session opened before the last decision ends when the validation becomes due', async () => {
    const a = await reasonJob();
    await store.indexingTx(async (s) => {
      const item = ((await request(s.items.index('jobId').getAll(a))) as Item[])[0];
      if (item) s.items.put({ ...item, status: 'outcome_unknown' });
    });
    await sessions.start(a, TAB, RES); // nothing queued, yet the job is active
    expect((await store.sessionItem())?.jobId).toBe(a);
    await store.resolveUnknown(a, 'requested', t);
    expect((await validation(a))?.state).toBe('due');
    expect(await store.sessionItem()).toBeUndefined();
  });

  it('round 2: the tab closed after the offer — its late requesting is refused, no guard, still due', async () => {
    const a = await due();
    const offer = await vals.ask(a, TAB, RES, KEY);
    const elsewhere = await due();
    await setValidation(elsewhere, { state: 'due', at: t - 10, tabId: OTHER, offerId: 'x' });
    await vals.tabClosed(TAB);
    await expect(vals.requesting(a, TAB, offer?.offerId ?? '')).rejects.toThrow('validation_not_offered');
    expect(await validation(a)).toEqual({ state: 'due', at: t - 10 });
    expect(await validation(elsewhere)).toEqual({ state: 'due', at: t - 10, tabId: OTHER, offerId: 'x' });
    // No guard was written: another job of the pair may still be validated.
    const b = await due();
    await setValidation(b, { state: 'due', at: t - 10, tabId: OTHER });
    const ob = await vals.ask(b, OTHER, RES, KEY);
    await vals.requesting(b, OTHER, ob?.offerId ?? '');
    expect((await validation(b))?.state).toBe('requesting');
  });

  it('a late IDX_START on a job at its validation step is refused', async () => {
    const a = await due();
    await expect(sessions.start(a, TAB, RES)).rejects.toThrow('job_not_active');
  });

  it('cancel → sweep → unknown → the job can be deleted', async () => {
    const a = await due();
    const offer = await vals.ask(a, TAB, RES, KEY);
    await vals.requesting(a, TAB, offer?.offerId ?? '');
    await store.cancelJob(a, t);
    await expect(store.deleteJob(a)).rejects.toThrow('job_requesting');
    t += ABANDONED_MS;
    await vals.sweep();
    expect((await validation(a))?.state).toBe('outcome_unknown');
    await store.deleteJob(a);
    expect(await store.getJob(a)).toBeUndefined();
  });
});

describe('the job record around the step', () => {
  it('a validation being requested keeps the job from delete and from eviction, even cancelled', async () => {
    const id = await reasonJob();
    await setValidation(id, { state: 'requesting', at: t, tabId: TAB, offerId: 'o' }, 'cancelled');
    await expect(store.deleteJob(id)).rejects.toThrow('job_requesting');
    for (let i = 1; i < MAX_JOBS; i++) {
      const j = await store.createJob('domains', [`d${i}.com`], {}, t + i);
      await store.cancelJob(j.id, t + i);
    }
    await store.createJob('domains', ['new.com'], {}, t + 1_000);
    expect(await store.getJob(id)).toBeDefined();
    await setValidation(id, { state: 'requested', at: t }, 'cancelled');
    await store.deleteJob(id);
    expect(await store.getJob(id)).toBeUndefined();
  });

  it('a job whose URLs are all done but whose validation is due is not finished — eviction keeps it', async () => {
    const id = await reasonJob();
    await finish(id);
    expect((await validation(id))?.state).toBe('due');
    for (let i = 1; i < MAX_JOBS; i++) {
      const j = await store.createJob('domains', [`d${i}.com`], {}, t + i);
      await store.cancelJob(j.id, t + i);
    }
    await store.createJob('domains', ['new.com'], {}, t + 1_000);
    expect(await store.getJob(id)).toBeDefined();
  });

  it('cancel: a due validation is skipped; one being requested waits for its outcome', async () => {
    const a = await reasonJob();
    await setValidation(a, { state: 'due', at: 1, tabId: TAB });
    await store.cancelJob(a, t);
    expect(await validation(a)).toEqual({ state: 'skipped', at: t, detail: 'cancelled' });
    const b = await reasonJob();
    await setValidation(b, { state: 'requesting', at: 1, tabId: TAB, offerId: 'o' });
    await store.cancelJob(b, t);
    expect(await validation(b)).toEqual({ state: 'requesting', at: 1, tabId: TAB, offerId: 'o' });
  });
});

describe('messages', () => {
  it('content script: IDX_VAL_* routed with the sender tab; an unknown outcome is refused', async () => {
    const id = await reasonJob();
    await setValidation(id, { state: 'due', at: t, tabId: TAB });
    expect(await send({ type: 'IDX_VAL_ASK', jobId: id, resource: RES, reason: KEY }, OTHER)).toBeNull();
    const offer = (await send({ type: 'IDX_VAL_ASK', jobId: id, resource: RES, reason: KEY })) as { offerId: string };
    await expect(send({ type: 'IDX_VAL_RESULT', jobId: id, offerId: offer.offerId, outcome: 'done' })).rejects.toThrow(
      'Bad outcome',
    );
    await expect(send({ type: 'IDX_VAL_REQUESTING', jobId: id })).rejects.toThrow('Bad offerId');
    expect(await send({ type: 'IDX_VAL_REQUESTING', jobId: id, offerId: offer.offerId })).toEqual({ ok: true });
    expect(
      await send({
        type: 'IDX_VAL_RESULT',
        jobId: id,
        offerId: offer.offerId,
        outcome: 'outcome_unknown',
        detail: 'x'.repeat(5000),
      }),
    ).toEqual({ ok: true });
    expect((await validation(id))?.detail).toHaveLength(2048);
  });

  it('panel: JOB_VALIDATE and JOB_VALIDATION check their fields', async () => {
    const deps = {
      store,
      now: () => t,
      changed: () => {},
      storageFull: () => false,
      settings: async () => DEFAULT_SETTINGS,
    } as unknown as JobsApiDeps;
    const id = await reasonJob();
    await setValidation(id, { state: 'due', at: 4 });
    const seen = (await store.getJob(id))?.updatedAt ?? 0;
    await expect(handleJobs({ type: 'JOB_VALIDATE', jobId: id, tabId: -1, seenAt: seen }, deps)).rejects.toThrow(
      'Bad tabId',
    );
    await expect(handleJobs({ type: 'JOB_VALIDATE', jobId: id, tabId: 1.5, seenAt: seen }, deps)).rejects.toThrow(
      'Bad tabId',
    );
    await expect(
      handleJobs({ type: 'JOB_VALIDATE', jobId: id, tabId: TAB, seenAt: 'x' as unknown as number }, deps),
    ).rejects.toThrow('Bad seenAt');
    await expect(handleJobs({ type: 'JOB_VALIDATE', jobId: '', tabId: TAB, seenAt: seen }, deps)).rejects.toThrow(
      'Bad jobId',
    );
    expect(await handleJobs({ type: 'JOB_VALIDATE', jobId: id, tabId: TAB, seenAt: seen }, deps)).toEqual({
      resource: RES,
      reason: KEY,
    });
    await expect(
      handleJobs({ type: 'JOB_VALIDATION', jobId: id, action: 'retry' as 'skip', seenAt: 4 }, deps),
    ).rejects.toThrow('Unknown action');
    await expect(
      handleJobs({ type: 'JOB_VALIDATION', jobId: id, action: 'skip', seenAt: undefined as unknown as number }, deps),
    ).rejects.toThrow('Bad seenAt');
    expect(await handleJobs({ type: 'JOB_VALIDATION', jobId: id, action: 'skip', seenAt: 4 }, deps)).toEqual({
      ok: true,
    });
    expect((await validation(id))?.state).toBe('skipped');
    const ended = await reasonJob();
    await finish(ended); // every URL done, the validation due: still running
    const listed = (await handleJobs({ type: 'JOBS_LIST' }, deps)) as {
      jobs: { id: string; state: string; validation?: Validation }[];
    };
    expect(listed.jobs.find((j) => j.id === id)?.validation?.state).toBe('skipped');
    expect(listed.jobs.find((j) => j.id === ended)?.state).toBe('running');
  });
});
