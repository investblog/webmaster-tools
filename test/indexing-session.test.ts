import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ABANDONED_MS, handleContent, IndexingSessions } from '@/background/indexing-session';
import { type JobStore, openStore, StorageFullError } from '@/background/store';
import { Validations } from '@/background/validation';

const RES = 'https://a.com/';

let store: JobStore;
let sessions: IndexingSessions;
let t: number;
let changes: number;
let full: boolean;
const TAB = 7;
const OTHER = 9;

beforeEach(async () => {
  t = 1_000_000;
  changes = 0;
  full = false;
  store = await openStore(new IDBFactory());
  sessions = new IndexingSessions(
    store,
    () => t,
    () => changes++,
    () => full,
  );
});
afterEach(() => {
  vi.restoreAllMocks();
  store.close();
});

const URLS = ['https://a.com/1', 'https://a.com/2', 'https://a.com/3'];

async function job(urls = URLS) {
  const j = await store.createJob('indexing', urls, { resource: RES }, t);
  return j.id;
}

const status = async (jobId: string) => (await store.getItems(jobId)).map((i) => i.status);
const control = async (jobId: string) => (await store.getJob(jobId))?.control;
const PAUSES = { pauseMinSec: 20, pauseMaxSec: 60 };
const send = (message: unknown, tab = TAB) =>
  handleContent(sessions, new Validations(store, () => t), message, tab, async () => PAUSES);

/** Starts a session and takes the first URL. */
async function offered(id: string, tab = TAB) {
  const { sessionId } = await sessions.start(id, tab, RES);
  const next = await sessions.next(sessionId, tab);
  if (!next) throw new Error('no item');
  return { sessionId, offerId: next.offerId };
}

/** Starts a session and has the first URL requesting (the click may come now). */
async function clicking(id: string, tab = TAB) {
  const o = await offered(id, tab);
  await sessions.requesting(o.sessionId, tab, o.offerId);
  return o;
}

describe('ADR-0008: the indexing loop on mocked messages (FR-IDX-5…10)', () => {
  it('goes URL by URL: requesting is written before the answer, the outcome before the next', async () => {
    const id = await job();
    const { sessionId } = (await send({ type: 'IDX_START', jobId: id, resource: RES })) as { sessionId: string };
    const items = await store.getItems(id);
    for (const [i, url] of URLS.entries()) {
      const next = (await send({ type: 'IDX_NEXT', sessionId })) as { offerId: string; url: string };
      expect(next.url).toBe(url);
      await send({ type: 'IDX_REQUESTING', sessionId, offerId: next.offerId });
      const asked = await store.getItem(items[i]?.id ?? '');
      expect(asked?.status).toBe('requesting'); // the click may come now
      expect(asked?.log.at(-1)).toMatchObject({ step: 'request', outcome: 'requesting' });
      // `more`: the last outcome says none is left — the session ends with it, no pause held (ADR-0009 p. 4.6).
      expect(await send({ type: 'IDX_RESULT', sessionId, offerId: next.offerId, outcome: 'requested' })).toEqual({
        ok: true,
        more: i < URLS.length - 1,
      });
      expect((await store.getItem(items[i]?.id ?? ''))?.status).toBe('requested');
    }
    await expect(send({ type: 'IDX_NEXT', sessionId })).rejects.toThrow('session_lost');
    await expect(send({ type: 'IDX_START', jobId: await job(), resource: RES }, OTHER)).resolves.toMatchObject(PAUSES);
    expect(await status(id)).toEqual(['requested', 'requested', 'requested']);
    expect(await control(id)).toBe('active');
  });

  it('a break between requesting and its outcome: outcome_unknown, never retried by itself; the queue stays', async () => {
    const id = await job();
    const { sessionId, offerId } = await clicking(id);
    await sessions.tabClosed(TAB);
    expect(await status(id)).toEqual(['outcome_unknown', 'queued', 'queued']);
    expect(await control(id)).toBe('interrupted');
    // The late outcome of the broken session is refused and changes nothing.
    await expect(sessions.result(sessionId, TAB, offerId, 'requested')).rejects.toThrow('session_lost');
    expect(await status(id)).toEqual(['outcome_unknown', 'queued', 'queued']);
    // Continue (in another tab: a closed tab's id never comes back): the queue goes on, the unknown URL
    // is not asked again.
    await store.setControl(id, 'active', t);
    const again = await sessions.start(id, OTHER, RES);
    expect((await sessions.next(again.sessionId, OTHER))?.url).toBe(URLS[1]);
  });

  it('a quota error on the write itself: the session ends in a transaction of its own', async () => {
    const id = await job();
    const { sessionId, offerId } = await offered(id);
    const real = store.indexingTx.bind(store);
    vi.spyOn(store, 'indexingTx').mockImplementationOnce(() => Promise.reject(new StorageFullError()));
    await expect(sessions.requesting(sessionId, TAB, offerId)).rejects.toThrow(StorageFullError);
    expect(store.indexingTx).toHaveBeenCalledTimes(2);
    vi.mocked(store.indexingTx).mockImplementation(real);
    await expect(sessions.start(await job(), OTHER, RES)).resolves.toMatchObject({ sessionId: expect.any(String) });
    expect(await status(id)).toEqual(['queued', 'queued', 'queued']);
  });

  it('a quota error on the outcome of a made click: a break, never a lost requesting', async () => {
    const id = await job();
    const { sessionId, offerId } = await clicking(id);
    vi.spyOn(store, 'indexingTx').mockImplementationOnce(() => Promise.reject(new StorageFullError()));
    await expect(sessions.result(sessionId, TAB, offerId, 'requested')).rejects.toThrow(StorageFullError);
    expect(await status(id)).toEqual(['outcome_unknown', 'queued', 'queued']);
    expect(await control(id)).toBe('interrupted');
  });

  it('a quota error on IDX_END broken (the window text too big): still a break, the job interrupted', async () => {
    const id = await job();
    const { sessionId } = await offered(id);
    vi.spyOn(store, 'indexingTx').mockImplementationOnce(() => Promise.reject(new StorageFullError()));
    await expect(sessions.end(sessionId, TAB, true, 'x'.repeat(100))).rejects.toThrow(StorageFullError);
    expect(await control(id)).toBe('interrupted');
    await expect(sessions.heartbeat(sessionId, TAB)).rejects.toThrow('session_lost');
  });

  it('storage full and a stale IDX_REQUESTING of another hand-out: the current click is untouched', async () => {
    const id = await job();
    const { sessionId, offerId } = await clicking(id);
    full = true;
    await expect(sessions.requesting(sessionId, TAB, 'stale')).rejects.toThrow('item_not_offered');
    expect(await status(id)).toEqual(['requesting', 'queued', 'queued']);
    expect(await sessions.result(sessionId, TAB, offerId, 'requested')).toEqual({ more: false });
  });

  it('a tab closed while its IDX_START still reads the settings gets no session (FR-IDX-9)', async () => {
    const id = await job();
    void sessions.tabClosed(TAB);
    await expect(sessions.start(id, TAB, RES)).rejects.toThrow('session_lost');
    await expect(sessions.start(await job(), OTHER, RES)).resolves.toMatchObject({ sessionId: expect.any(String) });
  });

  it('a job paused or cancelled during the pause: the next pulse ends the session', async () => {
    const id = await job();
    const { sessionId, offerId } = await clicking(id);
    expect(await sessions.result(sessionId, TAB, offerId, 'requested')).toEqual({ more: true });
    await store.setControl(id, 'paused', t);
    await expect(sessions.heartbeat(sessionId, TAB)).rejects.toThrow('session_lost');
    await expect(sessions.start(await job(), OTHER, RES)).resolves.toMatchObject({ sessionId: expect.any(String) });
    expect(await status(id)).toEqual(['requested', 'queued', 'queued']);
    expect(await control(id)).toBe('paused');
  });

  it('a pulse with a click waiting keeps the session even when the job was paused', async () => {
    const id = await job();
    const { sessionId, offerId } = await clicking(id);
    await store.setControl(id, 'paused', t);
    await sessions.heartbeat(sessionId, TAB);
    expect(await sessions.result(sessionId, TAB, offerId, 'requested')).toEqual({ more: false });
    expect(await status(id)).toEqual(['requested', 'queued', 'queued']);
  });

  it('cancelled before the pre-click outcome: the refusal ends the session', async () => {
    const id = await job();
    const { sessionId, offerId } = await offered(id);
    await store.cancelJob(id, t);
    await expect(sessions.result(sessionId, TAB, offerId, 'error')).rejects.toThrow('item_not_requesting');
    // Free at once, before any pulse could notice the cancelled job.
    await expect(sessions.start(await job(), OTHER, RES)).resolves.toMatchObject({ sessionId: expect.any(String) });
  });

  it.each([
    ['requested', 'requested'],
    ['retry', 'queued'],
    ['skip', 'skipped'],
  ] as const)('the user decides on outcome_unknown: %s → %s, for one URL or all', async (action, to) => {
    const id = await job();
    const items = await store.getItems(id);
    const { sessionId, offerId } = await clicking(id);
    await sessions.result(sessionId, TAB, offerId, 'requested');
    const second = await sessions.next(sessionId, TAB);
    if (!second) throw new Error('no item');
    await sessions.requesting(sessionId, TAB, second.offerId);
    await sessions.tabClosed(TAB);
    expect(await status(id)).toEqual(['requested', 'outcome_unknown', 'queued']);
    expect(await store.resolveUnknown(id, action, t, [items[2]?.id ?? ''])).toBe(0); // not unknown
    expect(await store.resolveUnknown(id, action, t, [items[1]?.id ?? ''])).toBe(1);
    expect(await status(id)).toEqual(['requested', to, 'queued']);
    expect(await store.resolveUnknown(id, action, t)).toBe(0); // none left
  });

  it('quota: that URL is quota, the job pauses, the session ends; no going on by itself', async () => {
    const id = await job();
    const { sessionId, offerId } = await clicking(id);
    await sessions.result(sessionId, TAB, offerId, 'quota', 'Quota exceeded');
    expect(await status(id)).toEqual(['quota', 'queued', 'queued']);
    expect(await control(id)).toBe('paused');
    await expect(sessions.next(sessionId, TAB)).rejects.toThrow('session_lost');
    await expect(sessions.start(id, TAB, RES)).rejects.toThrow('job_not_active');
    // "Retry errors" puts quota (and error) back in the queue.
    expect(await store.retryFailed(id, t)).toBe(1);
    expect(await status(id)).toEqual(['queued', 'queued', 'queued']);
  });

  it('a late quota of a cancelled job keeps it cancelled', async () => {
    const id = await job();
    const { sessionId, offerId } = await clicking(id);
    await store.cancelJob(id, t);
    await sessions.result(sessionId, TAB, offerId, 'quota');
    expect(await control(id)).toBe('cancelled');
    expect(await status(id)).toEqual(['quota', 'skipped', 'skipped']);
  });

  it('a second tab cannot start while the session is alive; once abandoned it can, the old job is interrupted', async () => {
    const a = await job();
    const b = await job(['https://b.com/1']);
    await clicking(a);
    await expect(sessions.start(b, OTHER, RES)).rejects.toThrow('session_busy');
    t += ABANDONED_MS - 1;
    await expect(sessions.start(b, OTHER, RES)).rejects.toThrow('session_busy');
    t += 1;
    await sessions.start(b, OTHER, RES);
    expect(await control(a)).toBe('interrupted');
    expect(await status(a)).toEqual(['outcome_unknown', 'queued', 'queued']);
  });

  it('the pulse keeps a session; without one for the limit the sweep breaks it', async () => {
    const id = await job();
    const { sessionId } = await clicking(id);
    t += ABANDONED_MS - 1;
    await sessions.heartbeat(sessionId, TAB);
    t += ABANDONED_MS - 1;
    await sessions.sweep();
    expect(await control(id)).toBe('active');
    expect(changes).toBe(3); // only the start (ADR-0009 p. 8), the hand-out and the requesting write
    t += 1;
    await sessions.sweep();
    expect(await control(id)).toBe('interrupted');
    expect(await status(id)).toEqual(['outcome_unknown', 'queued', 'queued']);
    expect(changes).toBe(4);
  });

  it('every accepted message refreshes the session, not only the pulse', async () => {
    const id = await job();
    const { sessionId, offerId } = await offered(id);
    t += ABANDONED_MS - 1;
    await sessions.requesting(sessionId, TAB, offerId);
    t += ABANDONED_MS - 1;
    await sessions.result(sessionId, TAB, offerId, 'requested');
    t += ABANDONED_MS - 1;
    await sessions.sweep();
    expect(await control(id)).toBe('active');
  });

  it('an abandoned session that speaks before the sweep is broken by its own message, not revived', async () => {
    const id = await job();
    const { sessionId } = await clicking(id);
    t += ABANDONED_MS;
    await expect(sessions.heartbeat(sessionId, TAB)).rejects.toThrow('session_lost');
    expect(await control(id)).toBe('interrupted');
    expect(await status(id)).toEqual(['outcome_unknown', 'queued', 'queued']);
    await expect(sessions.next(sessionId, TAB)).rejects.toThrow('session_lost');
  });

  it('the same tab starts again (reloaded): the old session broke, the job waits for Continue', async () => {
    const id = await job();
    const { sessionId } = await clicking(id);
    await expect(sessions.start(id, TAB, RES)).rejects.toThrow('job_not_active');
    expect(await control(id)).toBe('interrupted');
    expect(await status(id)).toEqual(['outcome_unknown', 'queued', 'queued']);
    await expect(sessions.heartbeat(sessionId, TAB)).rejects.toThrow('session_lost');
  });

  it('the same tab starts another job: the old one is interrupted, the new one runs', async () => {
    const a = await job();
    const b = await job(['https://b.com/1']);
    await clicking(a);
    const { sessionId } = await sessions.start(b, TAB, RES);
    expect(await control(a)).toBe('interrupted');
    expect((await sessions.next(sessionId, TAB))?.url).toBe('https://b.com/1');
  });

  it('a start for a job that cannot run leaves a live session alone', async () => {
    const a = await job();
    const b = await job(['https://b.com/1']);
    const { sessionId } = await clicking(a);
    await store.setControl(b, 'paused', t);
    await expect(sessions.start(b, TAB, RES)).rejects.toThrow('job_not_active');
    await sessions.heartbeat(sessionId, TAB);
    expect(await control(a)).toBe('active');
  });

  it('a pulse from another tab is refused and does not keep the session alive', async () => {
    const id = await job();
    const { sessionId } = await sessions.start(id, TAB, RES);
    t += ABANDONED_MS - 1;
    await expect(sessions.heartbeat(sessionId, OTHER)).rejects.toThrow('session_lost');
    t += 1;
    await sessions.sweep();
    expect(await control(id)).toBe('interrupted');
  });

  it('a pulse from another tab in the very millisecond of the last write is still refused', async () => {
    const id = await job();
    const { sessionId } = await sessions.start(id, TAB, RES);
    await expect(sessions.heartbeat(sessionId, OTHER)).rejects.toThrow('session_lost');
  });

  it('only the hand-out IDX_NEXT gave may be requested, once, while its job is active', async () => {
    const id = await job();
    const { sessionId } = await sessions.start(id, TAB, RES);
    const [a] = await store.getItems(id);
    await expect(sessions.requesting(sessionId, TAB, 'guess')).rejects.toThrow('item_not_offered');
    const next = await sessions.next(sessionId, TAB);
    if (!next) throw new Error('no item');
    await expect(sessions.requesting(sessionId, TAB, a?.id ?? '')).rejects.toThrow('item_not_offered'); // not an item id
    await sessions.requesting(sessionId, TAB, next.offerId);
    // A repeated message with the click pending: refused, and the session breaks (the loop sends nothing more).
    await expect(sessions.requesting(sessionId, TAB, next.offerId)).rejects.toThrow('item_not_queued');
    expect(await status(id)).toEqual(['outcome_unknown', 'queued', 'queued']);
    expect(await control(id)).toBe('interrupted');
  });

  it('a stale message about an earlier hand-out of the same URL cannot settle the new one', async () => {
    const id = await job(['https://a.com/1']);
    const { sessionId: old, offerId: first } = await clicking(id);
    // The error of the first hand-out pauses the job (ADR-0009 p. 5); Retry errors and Continue start anew.
    await sessions.result(old, TAB, first, 'error', 'dialog failed');
    expect(await store.retryFailed(id, t)).toBe(1);
    await store.setControl(id, 'active', t);
    const { sessionId } = await sessions.start(id, TAB, RES);
    // A duplicate of the old outcome, before the URL is handed out again: the hand-out is closed.
    await expect(sessions.result(sessionId, TAB, first, 'error')).rejects.toThrow('item_not_offered');
    expect(await status(id)).toEqual(['queued']);
    const again = await sessions.next(sessionId, TAB);
    if (!again) throw new Error('no item');
    expect(again.offerId).not.toBe(first);
    await sessions.requesting(sessionId, TAB, again.offerId);
    await expect(sessions.result(sessionId, TAB, first, 'error')).rejects.toThrow('item_not_offered');
    await sessions.result(sessionId, TAB, again.offerId, 'requested');
    expect(await status(id)).toEqual(['requested']);
  });

  it('the tab closes after the last outcome: the job is done, not interrupted', async () => {
    const id = await job(['https://a.com/1']);
    const { sessionId, offerId } = await clicking(id);
    await sessions.result(sessionId, TAB, offerId, 'requested');
    await sessions.tabClosed(TAB);
    expect(await control(id)).toBe('active');
    expect(await status(id)).toEqual(['requested']);
  });

  it('deleting the job ends its session: another tab may start at once', async () => {
    const a = await job();
    const b = await job(['https://b.com/1']);
    const { sessionId } = await offered(a);
    await store.deleteJob(a);
    await expect(sessions.heartbeat(sessionId, TAB)).rejects.toThrow('session_lost');
    await sessions.start(b, OTHER, RES);
  });

  it('a job whose click waits for its outcome is not deleted; after the outcome it is', async () => {
    const id = await job();
    const { sessionId, offerId } = await clicking(id);
    await expect(store.deleteJob(id)).rejects.toThrow('job_requesting');
    await sessions.heartbeat(sessionId, TAB); // nothing was touched
    expect(await status(id)).toEqual(['requesting', 'queued', 'queued']);
    await sessions.result(sessionId, TAB, offerId, 'requested');
    await store.deleteJob(id);
    expect(await store.getItems(id)).toEqual([]);
  });

  it('deleting another job leaves the session alone', async () => {
    const a = await job();
    const b = await job(['https://b.com/1']);
    const { sessionId } = await clicking(a);
    await store.deleteJob(b);
    await sessions.heartbeat(sessionId, TAB);
  });

  it('"retry" of outcome_unknown is refused for a cancelled job; mark and skip still work', async () => {
    const id = await job();
    await clicking(id);
    await sessions.tabClosed(TAB);
    await store.cancelJob(id, t);
    await expect(store.resolveUnknown(id, 'retry', t)).rejects.toThrow('job_cancelled');
    await expect(store.resolveUnknown('no-such-job', 'skip', t)).rejects.toThrow('job_gone');
    expect(await status(id)).toEqual(['outcome_unknown', 'skipped', 'skipped']);
    expect(await store.resolveUnknown(id, 'requested', t)).toBe(1);
    expect(await status(id)).toEqual(['requested', 'skipped', 'skipped']);
  });

  it('a pause between IDX_NEXT and the click: the offered URL is not requested', async () => {
    const id = await job();
    const { sessionId, offerId } = await offered(id);
    await store.setControl(id, 'paused', t);
    await expect(sessions.requesting(sessionId, TAB, offerId)).rejects.toThrow('item_not_queued');
    // The refusal ends the session (the loop stops on it and sends nothing): paused, not interrupted.
    await expect(sessions.next(sessionId, TAB)).rejects.toThrow('session_lost');
    await expect(sessions.start(await job(), OTHER, RES)).resolves.toMatchObject({ sessionId: expect.any(String) });
    expect(await control(id)).toBe('paused');
    expect(await status(id)).toEqual(['queued', 'queued', 'queued']);
  });

  it('IDX_NEXT or IDX_END while the click waits for its outcome: a break, never a second URL', async () => {
    const a = await job();
    const one = await clicking(a);
    await expect(sessions.next(one.sessionId, TAB)).rejects.toThrow('session_lost');
    expect(await control(a)).toBe('interrupted');
    expect(await status(a)).toEqual(['outcome_unknown', 'queued', 'queued']);

    const b = await job();
    const two = await clicking(b);
    await sessions.end(two.sessionId, TAB);
    expect(await control(b)).toBe('interrupted');
    expect(await status(b)).toEqual(['outcome_unknown', 'queued', 'queued']);
  });

  it('IDX_END with no click pending ends the session and leaves the job as it is', async () => {
    const id = await job();
    const { sessionId } = await offered(id);
    await sessions.end(sessionId, TAB);
    expect(await control(id)).toBe('active');
    expect(await status(id)).toEqual(['queued', 'queued', 'queued']);
    await expect(sessions.heartbeat(sessionId, TAB)).rejects.toThrow('session_lost');
  });

  it('ADR-0009 p. 8: a session opened, and one ended with no URL handed out, are told to the panels', async () => {
    const id = await job();
    const { sessionId } = await sessions.start(id, TAB, RES);
    expect(changes).toBe(1);
    await sessions.end(sessionId, TAB);
    expect(changes).toBe(2);
    expect(await store.sessionItem()).toBeUndefined();
  });

  it('an error before the click (check timed out) pauses the job like quota; nothing is outcome_unknown', async () => {
    const id = await job();
    const { sessionId, offerId } = await offered(id);
    await sessions.result(sessionId, TAB, offerId, 'error', 'timeout');
    expect(await status(id)).toEqual(['error', 'queued', 'queued']);
    expect(await control(id)).toBe('paused');
    await expect(sessions.next(sessionId, TAB)).rejects.toThrow('session_lost');
    await sessions.tabClosed(TAB);
    expect(await status(id)).toEqual(['error', 'queued', 'queued']);
  });

  it('an error after the click pauses the job and ends the session (ADR-0009 p. 5)', async () => {
    const id = await job();
    const { sessionId, offerId } = await clicking(id);
    await sessions.result(sessionId, TAB, offerId, 'error', 'google_error: Something went wrong');
    expect(await status(id)).toEqual(['error', 'queued', 'queued']);
    expect(await control(id)).toBe('paused');
    await expect(sessions.next(sessionId, TAB)).rejects.toThrow('session_lost');
  });

  describe('FR-IDX-8: Google\'s "try again later" refusals', () => {
    const FIVE = ['https://a.com/1', 'https://a.com/2', 'https://a.com/3', 'https://a.com/4', 'https://a.com/5'];
    /** The current hand-out gets `outcome` after its click (through the message router); the answer. */
    const settle = async (sessionId: string, offerId: string, outcome: 'requested' | 'error') => {
      await sessions.requesting(sessionId, TAB, offerId);
      const refused = outcome === 'error' ? { detail: 'google_refused: Oops', refused: true } : {};
      return send({ type: 'IDX_RESULT', sessionId, offerId, outcome, ...refused }) as Promise<{ more: boolean }>;
    };
    const nextOffer = async (sessionId: string) => (await sessions.next(sessionId, TAB))?.offerId ?? '';
    /**
     * The 3-min pause after a refusal in a hidden tab: a pulse about once a minute (never the 3 min of
     * an abandoned session), and the worker restarted meanwhile — the count lives in the session record.
     */
    const waitOut = async (sessionId: string) => {
      sessions = new IndexingSessions(
        store,
        () => t,
        () => changes++,
        () => full,
      );
      for (let i = 0; i < 3; i++) {
        t += 60_000;
        await sessions.heartbeat(sessionId, TAB);
      }
      await sessions.sweep();
    };

    it('two in a row: the job goes on; the third pauses it and ends the session', async () => {
      const id = await job(FIVE);
      const { sessionId, offerId } = await offered(id);
      expect((await settle(sessionId, offerId, 'error')).more).toBe(true);
      await waitOut(sessionId);
      expect((await settle(sessionId, await nextOffer(sessionId), 'error')).more).toBe(true);
      await waitOut(sessionId);
      expect(await control(id)).toBe('active');
      expect((await settle(sessionId, await nextOffer(sessionId), 'error')).more).toBe(false);
      expect(await control(id)).toBe('paused');
      expect(await status(id)).toEqual(['error', 'error', 'error', 'queued', 'queued']);
      await expect(sessions.next(sessionId, TAB)).rejects.toThrow('session_lost');
    });

    it('a request taken in between starts the count again', async () => {
      const id = await job(FIVE);
      const { sessionId, offerId } = await offered(id);
      await settle(sessionId, offerId, 'error');
      await settle(sessionId, await nextOffer(sessionId), 'error');
      await settle(sessionId, await nextOffer(sessionId), 'requested');
      expect((await settle(sessionId, await nextOffer(sessionId), 'error')).more).toBe(true);
      expect(await control(id)).toBe('active');
      expect(await status(id)).toEqual(['error', 'error', 'requested', 'error', 'queued']);
    });

    it('a new session (Continue after the pause) counts from zero', async () => {
      const id = await job(FIVE);
      const first = await offered(id);
      await settle(first.sessionId, first.offerId, 'error');
      await settle(first.sessionId, await nextOffer(first.sessionId), 'error');
      await settle(first.sessionId, await nextOffer(first.sessionId), 'error');
      await store.setControl(id, 'active', t);
      const again = await offered(id);
      expect((await settle(again.sessionId, again.offerId, 'error')).more).toBe(true);
    });

    it('marked as a refusal before the click (Google not asked): it pauses at once like any such error', async () => {
      const id = await job();
      const { sessionId, offerId } = await offered(id);
      const out = await sessions.result(sessionId, TAB, offerId, 'error', 'timeout', true);
      expect(out.more).toBe(false);
      expect(await control(id)).toBe('paused');
    });
  });

  describe('FR-IDX-8: the live test rejected the URL ("Indexing request rejected")', () => {
    const FIVE = ['https://a.com/1', 'https://a.com/2', 'https://a.com/3', 'https://a.com/4', 'https://a.com/5'];
    const reject = async (sessionId: string, offerId: string) => {
      await sessions.requesting(sessionId, TAB, offerId);
      return send({
        type: 'IDX_RESULT',
        sessionId,
        offerId,
        outcome: 'error',
        detail: 'google_rejected: Indexing request rejected',
        rejected: true,
      }) as Promise<{ more: boolean }>;
    };
    const refuse = async (sessionId: string, offerId: string) => {
      await sessions.requesting(sessionId, TAB, offerId);
      return send({
        type: 'IDX_RESULT',
        sessionId,
        offerId,
        outcome: 'error',
        detail: 'google_refused: Oops',
        refused: true,
      }) as Promise<{
        more: boolean;
      }>;
    };
    const nextOffer = async (sessionId: string) => (await sessions.next(sessionId, TAB))?.offerId ?? '';

    it('never pauses the job: four rejections in a row, the job goes on to the last URL', async () => {
      const id = await job(FIVE);
      const { sessionId, offerId } = await offered(id);
      expect((await reject(sessionId, offerId)).more).toBe(true);
      for (let i = 0; i < 3; i++) expect((await reject(sessionId, await nextOffer(sessionId))).more).toBe(true);
      expect(await control(id)).toBe('active');
      expect(await status(id)).toEqual(['error', 'error', 'error', 'error', 'queued']);
    });

    it('is not one of the refusals in a row and does not reset them: refusal, rejection, refusal, refusal pauses', async () => {
      const id = await job(FIVE);
      const { sessionId, offerId } = await offered(id);
      await refuse(sessionId, offerId);
      await reject(sessionId, await nextOffer(sessionId));
      expect((await refuse(sessionId, await nextOffer(sessionId))).more).toBe(true);
      expect(await control(id)).toBe('active');
      expect((await refuse(sessionId, await nextOffer(sessionId))).more).toBe(false);
      expect(await control(id)).toBe('paused');
    });

    it('marked as a rejection before the click (Google not asked): it pauses at once like any such error', async () => {
      const id = await job();
      const { sessionId, offerId } = await offered(id);
      const out = await sessions.result(sessionId, TAB, offerId, 'error', 'timeout', false, true);
      expect(out.more).toBe(false);
      expect(await control(id)).toBe('paused');
    });
  });

  it.each(['not_in_property', 'invalid_url'] as const)(
    'an outcome before the click (%s) is written from queued; a break then leaves no outcome_unknown',
    async (outcome) => {
      const id = await job();
      const { sessionId, offerId } = await offered(id);
      await sessions.result(sessionId, TAB, offerId, outcome, 'check timed out');
      const second = await sessions.next(sessionId, TAB);
      expect(second?.url).toBe(URLS[1]);
      await sessions.tabClosed(TAB);
      expect(await status(id)).toEqual([outcome, 'queued', 'queued']);
    },
  );

  it('outcomes are checked against the click: requested/quota only after it, not_in_property only before', async () => {
    const id = await job();
    const { sessionId, offerId } = await offered(id);
    await expect(sessions.result(sessionId, TAB, offerId, 'requested')).rejects.toThrow('bad_outcome');
    await expect(sessions.result(sessionId, TAB, offerId, 'quota')).rejects.toThrow('bad_outcome');
    await sessions.requesting(sessionId, TAB, offerId);
    await expect(sessions.result(sessionId, TAB, offerId, 'not_in_property')).rejects.toThrow('bad_outcome');
    await expect(sessions.result(sessionId, TAB, offerId, 'invalid_url')).rejects.toThrow('bad_outcome');
    expect(await status(id)).toEqual(['requesting', 'queued', 'queued']);
  });

  it('cancel: queued URLs are skipped, the requesting one keeps its outcome; the session ends', async () => {
    const id = await job();
    const { sessionId, offerId } = await clicking(id);
    await store.cancelJob(id, t);
    expect(await status(id)).toEqual(['requesting', 'skipped', 'skipped']);
    expect(await sessions.result(sessionId, TAB, offerId, 'requested')).toEqual({ more: false });
    expect(await status(id)).toEqual(['requested', 'skipped', 'skipped']);
    await expect(sessions.heartbeat(sessionId, TAB)).rejects.toThrow('session_lost');
  });

  it('history never drops a cancelled job whose click still waits for its outcome', async () => {
    const id = await job(['https://a.com/1']);
    await clicking(id);
    await store.cancelJob(id, t);
    for (let i = 0; i < 49; i++)
      await store.createJob('indexing', [`https://x.com/${i}`], { resource: RES }, t + i + 1);
    await expect(store.createJob('indexing', ['https://y.com/1'], { resource: RES }, t + 100)).rejects.toThrow();
    expect(await store.getJob(id)).toBeDefined();
  });

  it('a closed tab that is not the session’s changes nothing', async () => {
    const id = await job();
    await clicking(id);
    await sessions.tabClosed(OTHER);
    expect(await control(id)).toBe('active');
  });

  it('storage full: no new session, URL or click; the outcome of a click already made is written', async () => {
    const id = await job();
    const { sessionId, offerId } = await clicking(id);
    full = true;
    // The outcome is written; no further URL would come, so the session ends with it.
    expect(await sessions.result(sessionId, TAB, offerId, 'requested')).toEqual({ more: false });
    expect(await status(id)).toEqual(['requested', 'queued', 'queued']);
    await expect(sessions.next(sessionId, TAB)).rejects.toThrow('session_lost');
    const other = await job(['https://b.com/1']);
    await expect(sessions.start(other, OTHER, RES)).rejects.toThrow('storage_full');
    full = false;
    const s2 = await sessions.start(id, OTHER, RES);
    const next = await sessions.next(s2.sessionId, OTHER);
    if (!next) throw new Error('no item');
    full = true;
    // Refused, and the session ends with the refusal: the loop stops and the profile is free.
    await expect(sessions.requesting(s2.sessionId, OTHER, next.offerId)).rejects.toThrow('storage_full');
    await expect(sessions.heartbeat(s2.sessionId, OTHER)).rejects.toThrow('session_lost');
    expect(await status(id)).toEqual(['requested', 'queued', 'queued']);
    full = false;
    const s3 = await sessions.start(id, OTHER, RES);
    full = true;
    await expect(sessions.next(s3.sessionId, OTHER)).rejects.toThrow('storage_full');
    await expect(sessions.heartbeat(s3.sessionId, OTHER)).rejects.toThrow('session_lost');
  });

  it('only an active indexing job starts a session', async () => {
    const dom = await store.createJob('domains', ['a.com'], {}, t);
    await expect(sessions.start(dom.id, TAB, RES)).rejects.toThrow('job_not_active');
    const id = await job();
    await store.setControl(id, 'paused', t);
    await expect(sessions.start(id, TAB, RES)).rejects.toThrow('job_not_active');
  });

  it('messages of another tab, or naming an item of another job, are refused', async () => {
    const id = await job();
    const other = await job(['https://c.com/1']);
    const foreign = (await store.getItems(other))[0];
    const { sessionId } = await sessions.start(id, TAB, RES);
    await expect(send({ type: 'IDX_NEXT', sessionId }, OTHER)).rejects.toThrow('session_lost');
    const next = (await send({ type: 'IDX_NEXT', sessionId })) as { offerId: string };
    await expect(send({ type: 'IDX_REQUESTING', sessionId, offerId: next.offerId }, OTHER)).rejects.toThrow(
      'session_lost',
    );
    await expect(send({ type: 'IDX_REQUESTING', sessionId, offerId: foreign?.id })).rejects.toThrow('item_not_offered');
    await expect(send({ type: 'IDX_RESULT', sessionId, offerId: foreign?.id, outcome: 'error' })).rejects.toThrow(
      'item_not_offered',
    );
    expect(await status(other)).toEqual(['queued']);
    expect(await status(id)).toEqual(['queued', 'queued', 'queued']);
  });

  it('message fields are checked: unknown type, missing ids, an outcome not in the list; long detail is cut', async () => {
    const id = await job();
    const { sessionId } = (await send({ type: 'IDX_START', jobId: id, resource: RES })) as { sessionId: string };
    await expect(send({ type: 'IDX_DELETE_ALL' })).rejects.toThrow('Unknown message');
    await expect(send(null)).rejects.toThrow('Unknown message');
    // FR-IDX-3: the script's "started" is for the panel; the background only answers it.
    expect(await send({ type: 'IDX_READY' })).toEqual({ ok: true });
    await expect(send({ type: 'IDX_NEXT' })).rejects.toThrow('Bad sessionId');
    await expect(send({ type: 'IDX_START', jobId: 42, resource: RES })).rejects.toThrow('Bad jobId');
    const first = (await send({ type: 'IDX_NEXT', sessionId })) as { offerId: string };
    await send({ type: 'IDX_REQUESTING', sessionId, offerId: first.offerId });
    await expect(send({ type: 'IDX_RESULT', sessionId, offerId: first.offerId, outcome: 'done' })).rejects.toThrow(
      'Bad outcome',
    );
    await send({ type: 'IDX_RESULT', sessionId, offerId: first.offerId, outcome: 'error', detail: 'x'.repeat(5000) });
    const [item] = await store.getItems(id);
    expect(item?.status).toBe('error');
    expect(item?.log.at(-1)).toMatchObject({ step: 'request', outcome: 'error', isError: true });
    expect(item?.log.at(-1)?.detail).toHaveLength(2048);
  });

  it('outcome_unknown stays out of "retry errors"', async () => {
    const id = await job();
    await clicking(id);
    await sessions.tabClosed(TAB);
    await store.setControl(id, 'active', t);
    expect(await store.retryFailed(id, t)).toBe(0);
    expect(await status(id)).toEqual(['outcome_unknown', 'queued', 'queued']);
  });
});

describe('ADR-0009: the start in a GSC tab and the end of a session', () => {
  it('IDX_START answers with the pauses of the settings and opens the session only on the job property', async () => {
    const id = await job();
    await expect(send({ type: 'IDX_START', jobId: id, resource: 'https://b.com/' })).rejects.toThrow(
      'resource_mismatch',
    );
    await expect(send({ type: 'IDX_START', jobId: id })).rejects.toThrow('Bad resource');
    const started = (await send({ type: 'IDX_START', jobId: id, resource: RES })) as Record<string, unknown>;
    expect(started).toMatchObject(PAUSES);
    expect(typeof started.sessionId).toBe('string');
  });

  it('the settings cannot be read: no session is left behind (another tab can start)', async () => {
    const id = await job();
    const failing = () => Promise.reject(new Error('storage'));
    await expect(
      handleContent(
        sessions,
        new Validations(store, () => t),
        { type: 'IDX_START', jobId: id, resource: RES },
        TAB,
        failing,
      ),
    ).rejects.toThrow('storage');
    await expect(send({ type: 'IDX_START', jobId: id, resource: RES }, OTHER)).resolves.toMatchObject(PAUSES);
  });

  it('IDX_END with detail after the click: the URL is outcome_unknown with what the page showed', async () => {
    const id = await job();
    const { sessionId } = await clicking(id);
    await send({ type: 'IDX_END', sessionId, detail: 'Quota exceeded' });
    const [item] = await store.getItems(id);
    expect(item?.status).toBe('outcome_unknown');
    expect(item?.log.at(-1)).toMatchObject({ outcome: 'outcome_unknown', detail: 'Quota exceeded' });
    expect(await control(id)).toBe('interrupted');
  });

  it('IDX_RESULT of a job paused meanwhile: more is false and the session is over (queued URLs stay)', async () => {
    const id = await job();
    const { sessionId, offerId } = await clicking(id);
    await store.setControl(id, 'paused', t);
    expect(await sessions.result(sessionId, TAB, offerId, 'requested')).toEqual({ more: false });
    await expect(sessions.heartbeat(sessionId, TAB)).rejects.toThrow('session_lost');
    expect(await status(id)).toEqual(['requested', 'queued', 'queued']);
    expect(await control(id)).toBe('paused');
  });

  it('a job without a property never starts (a record without params.resource)', async () => {
    const legacy = (await store.createJob('indexing', URLS, {}, t)).id;
    await expect(sessions.start(legacy, TAB, RES)).rejects.toThrow('resource_mismatch');
  });

  it('IDX_END broken (the tab left the property): the job is interrupted, queued URLs stay queued', async () => {
    const id = await job();
    const { sessionId } = await offered(id);
    await send({ type: 'IDX_END', sessionId, broken: true });
    expect(await control(id)).toBe('interrupted');
    expect(await status(id)).toEqual(['queued', 'queued', 'queued']);
  });

  describe('FR-IDX-9: the break records its cause for the banner', () => {
    const cause = async (jobId: string) => (await store.getJob(jobId))?.interruptedBy;

    it('the content script names it in IDX_END; an unknown code is dropped', async () => {
      const id = await job();
      const { sessionId } = await clicking(id);
      await send({ type: 'IDX_END', sessionId, detail: 'Quota Exceeded', cause: 'unknown_dialog' });
      expect(await control(id)).toBe('interrupted');
      expect(await cause(id)).toBe('unknown_dialog');
      const other = await job();
      const s2 = await offered(other);
      await send({ type: 'IDX_END', sessionId: s2.sessionId, broken: true, cause: 'nonsense' });
      expect(await control(other)).toBe('interrupted');
      expect(await cause(other)).toBeUndefined();
    });

    it('the background names its own: tab closed, silence, a new start in the same tab', async () => {
      const closed = await job();
      await offered(closed);
      await sessions.tabClosed(TAB);
      expect(await cause(closed)).toBe('tab_closed');

      const silent = await job();
      await offered(silent, OTHER);
      t += ABANDONED_MS;
      await sessions.sweep();
      expect(await cause(silent)).toBe('no_answer');

      const reloaded = await job();
      await offered(reloaded, 11);
      await expect(sessions.start(reloaded, 11, RES)).rejects.toThrow('job_not_active');
      expect(await cause(reloaded)).toBe('tab_reloaded');
    });

    it('each break overwrites the cause; a break of no known cause leaves none', async () => {
      const id = await job();
      await offered(id);
      await sessions.tabClosed(TAB);
      expect(await cause(id)).toBe('tab_closed');
      await store.setControl(id, 'active', t);
      const { sessionId } = await clicking(id, OTHER);
      await expect(sessions.next(sessionId, OTHER)).rejects.toThrow('session_lost'); // asked with a click pending
      expect(await control(id)).toBe('interrupted');
      expect(await cause(id)).toBeUndefined();
    });
  });

  it('IDX_END without broken and no click pending: the session ends, the job stays as it is', async () => {
    const id = await job();
    const { sessionId } = await offered(id);
    await send({ type: 'IDX_END', sessionId, broken: 'yes' }); // only `true` breaks
    expect(await control(id)).toBe('active');
    await expect(sessions.next(sessionId, TAB)).rejects.toThrow('session_lost');
  });
});
