/**
 * ADR-0008: the one indexing session of the browser profile (FR-IDX-9a) — the background half of the
 * loop FR-IDX-5…10. The content script on the GSC page drives the clicks. Every message is one
 * IndexedDB transaction: the session record is checked and written together with the URL and job
 * changes it makes, so a worker stopped between two events never leaves half of a change.
 */

import { REFUSALS_TO_PAUSE, type ReasonKey } from '@shared/indexing';
import { appendLog, DETAIL_LIMIT } from '@shared/jobs/state';
import {
  type IndexingOutcome,
  type InterruptCause,
  type Item,
  type Job,
  jobReason,
  jobResource,
  PAGE_CAUSES,
  type PageCause,
  type ValidationOutcome,
} from '@shared/jobs/types';
import { validationAtEnd } from '@shared/jobs/validation';
import type { ContentRequest, ContentResponses } from '@shared/messaging';
import {
  controlAt,
  type IndexingStores,
  type JobStore,
  SESSION_KEY as KEY,
  readGuardIn,
  request,
  StorageFullError,
} from './store';
import type { Validations } from './validation';

/** FR-IDX-9a: the content script's pulse. */
export const HEARTBEAT_MS = 15_000;
/**
 * ADR-0008 p. 2: a session without an accepted message this long is abandoned. A hidden tab's timers
 * fire about once a minute, so this leaves room for two late pulses.
 */
export const ABANDONED_MS = 180_000;

export interface Session {
  sessionId: string;
  jobId: string;
  tabId: number;
  heartbeatAt: number;
  /** The URL the last IDX_NEXT gave out, until its outcome is written… */
  itemId: string | null;
  /**
   * …and that hand-out's own id: the content script names it, never the URL, so a stale message about an
   * earlier hand-out of the same URL (after "retry errors") cannot settle this one.
   */
  offerId: string | null;
  /** FR-IDX-8: Google's "try again later" refusals in a row; `requested` sets it back to 0. */
  refusals?: number;
}

/** Outcomes of a URL after the click, and before it (FR-IDX-3, check time-out — no request was made). */
const AFTER_CLICK: ReadonlySet<string> = new Set(['requested', 'quota', 'error']);
const BEFORE_CLICK: ReadonlySet<string> = new Set(['not_in_property', 'invalid_url', 'error']);

/** A refusal returned from inside a transaction, so the writes made before it (a break) still commit. */
class Refused {
  constructor(readonly code: string) {}
}

interface Ctx {
  now: number;
  /** Item or job statuses changed: the panel is told. */
  changed: boolean;
}

const alive = (s: Session, now: number) => now - s.heartbeatAt < ABANDONED_MS;
const readSession = (s: IndexingStores) => request<Session | undefined>(s.session.get(KEY));
const entry = (item: Item, at: number, outcome: string, extra: { isError?: true; detail?: string } = {}) =>
  appendLog(item.log, { at, step: 'request', outcome, ...extra });

/**
 * FR-IDX-7/9/9a: the session ends; its requesting URLs become outcome_unknown, and its active job is
 * interrupted — unless nothing was left to do (the tab closed after the last outcome: the job is done).
 * `cause` goes on the job for the banner (FR-IDX-9); none — the break has no known cause.
 */
async function breakSession(
  s: IndexingStores,
  ctx: Ctx,
  session: Session,
  cause?: InterruptCause,
  detail?: string,
): Promise<void> {
  s.session.delete(KEY);
  const job: Job | undefined = await request(s.jobs.get(session.jobId));
  const items: Item[] = await request(s.items.index('jobId').getAll(session.jobId));
  const left = items.some((i) => i.status === 'queued' || i.status === 'requesting');
  if (left && job?.kind === 'indexing' && job.control === 'active') {
    const { interruptedBy: _, ...rest } = job;
    s.jobs.put({
      ...rest,
      control: 'interrupted',
      ...(cause && { interruptedBy: cause }),
      updatedAt: controlAt(job, ctx.now),
    });
  }
  for (const item of items)
    if (item.status === 'requesting')
      s.items.put({
        ...item,
        status: 'outcome_unknown',
        log: entry(item, ctx.now, 'outcome_unknown', detail ? { detail } : {}),
        updatedAt: controlAt(item, ctx.now),
      });
  ctx.changed = true;
}

/** The session, if the message is its own (same id, same tab) and it is alive; an abandoned one breaks here. */
async function own(s: IndexingStores, ctx: Ctx, sessionId: string, tabId: number): Promise<Session | Refused> {
  const session = await readSession(s);
  if (session?.sessionId !== sessionId || session.tabId !== tabId) return new Refused('session_lost');
  if (!alive(session, ctx.now)) {
    await breakSession(s, ctx, session, 'no_answer');
    return new Refused('session_lost');
  }
  return session;
}

/** The offered URL is waiting for the outcome of a click. */
async function clickPending(s: IndexingStores, session: Session): Promise<boolean> {
  if (!session.itemId) return false;
  const item: Item | undefined = await request(s.items.get(session.itemId));
  return item?.status === 'requesting';
}

/**
 * ADR-0009 p. 4: the content script stops on any refusal and sends nothing more — the session it held
 * ends with the refusal (a break when a click waits for its outcome), so it does not hold the profile.
 */
async function endSession(s: IndexingStores, ctx: Ctx, session: Session): Promise<void> {
  if (await clickPending(s, session)) await breakSession(s, ctx, session);
  else {
    s.session.delete(KEY);
    ctx.changed = true; // the offered URL, if any, leaves the panel's card
  }
}

export class IndexingSessions {
  constructor(
    private readonly store: JobStore,
    private readonly now: () => number,
    /** The panel's lists changed (job control, item statuses). */
    private readonly changed: () => void = () => {},
    /** FR-JOB-6: storage is full — no new session, URL or click; outcomes are still written. */
    private readonly storageFull: () => boolean = () => false,
  ) {}

  /** FR-IDX-9: tabs closed while this worker lives — a start still reading the settings is refused. */
  private readonly closedTabs = new Set<number>();

  private async run<T>(fn: (s: IndexingStores, ctx: Ctx) => Promise<T | Refused>): Promise<T> {
    const ctx: Ctx = { now: this.now(), changed: false };
    const out = await this.store.indexingTx((s) => fn(s, ctx));
    if (ctx.changed) this.changed();
    if (out instanceof Refused) throw new Error(out.code);
    return out;
  }

  /**
   * `run` for a message of a session's own loop. A write refused by the quota (FR-JOB-6) aborts the whole
   * transaction, the session record kept as it was; the loop stops on the refusal, so the session ends in
   * a transaction of its own (a break with a click pending, or when `broken`). If that write fails too,
   * the sweep ends it once abandoned (FR-IDX-9a).
   */
  private async owned<T>(
    sessionId: string,
    tabId: number,
    fn: (s: IndexingStores, ctx: Ctx) => Promise<T | Refused>,
    broken = false,
  ): Promise<T> {
    try {
      return await this.run(fn);
    } catch (e) {
      if (e instanceof StorageFullError)
        await this.run(async (s, ctx) => {
          const session = await own(s, ctx, sessionId, tabId);
          if (session instanceof Refused) return;
          if (broken) await breakSession(s, ctx, session);
          else await endSession(s, ctx, session);
        }).catch(() => {});
      throw e;
    }
  }

  private refuseWhenFull(): void {
    if (this.storageFull()) throw new Error('storage_full');
  }

  /**
   * Opens the session for a tab (ADR-0008 p. 3). Refused while another tab's session is alive, and in a
   * tab of another property than the job's (ADR-0009 p. 3). A record of the same tab (reloaded) or an
   * abandoned one breaks first; the same job then waits for Continue.
   */
  async start(jobId: string, tabId: number, resource: string): Promise<{ sessionId: string }> {
    this.refuseWhenFull();
    const sessionId = crypto.randomUUID();
    return this.run(async (s, ctx) => {
      // Checked first in the transaction: a close seen later queues its own after this one and breaks it.
      if (this.closedTabs.has(tabId)) return new Refused('session_lost');
      const job: Job | undefined = await request(s.jobs.get(jobId));
      if (job?.kind !== 'indexing' || job.control !== 'active') return new Refused('job_not_active');
      if (jobResource(job) !== resource) return new Refused('resource_mismatch');
      // ADR-0010 p. 6: the job is at its validation step — no URL session beside it (a late start).
      if (job.validation?.state === 'due' || job.validation?.state === 'requesting')
        return new Refused('job_not_active');
      const old = await readSession(s);
      if (old && old.tabId !== tabId && alive(old, ctx.now)) return new Refused('session_busy');
      if (old) {
        await breakSession(s, ctx, old, old.tabId === tabId ? 'tab_reloaded' : 'no_answer');
        if (old.jobId === jobId) return new Refused('job_not_active');
      }
      s.session.put(
        { sessionId, jobId, tabId, heartbeatAt: ctx.now, itemId: null, offerId: null } satisfies Session,
        KEY,
      );
      ctx.changed = true; // the panels' cards show the job as going (ADR-0009 p. 8)
      return { sessionId };
    });
  }

  /**
   * FR-IDX-9a: the pulse. A job paused or cancelled meanwhile ends the session here (no click waiting):
   * the loop is in its pause and would hold the profile until it asks for the next URL.
   */
  async heartbeat(sessionId: string, tabId: number): Promise<void> {
    return this.owned(sessionId, tabId, async (s, ctx) => {
      const session = await own(s, ctx, sessionId, tabId);
      if (session instanceof Refused) return session;
      const job: Job | undefined = await request(s.jobs.get(session.jobId));
      if (job?.control !== 'active' && !(await clickPending(s, session))) {
        await endSession(s, ctx, session);
        return new Refused('session_lost');
      }
      s.session.put({ ...session, heartbeatAt: ctx.now }, KEY);
    });
  }

  /**
   * FR-IDX-5: the next queued URL, or null — the job is done, paused or cancelled, and the session ends.
   * Asked while the offered URL still waits for its outcome: a break.
   */
  async next(sessionId: string, tabId: number): Promise<{ offerId: string; url: string } | null> {
    return this.owned(sessionId, tabId, async (s, ctx) => {
      const session = await own(s, ctx, sessionId, tabId);
      if (session instanceof Refused) return session;
      if (await clickPending(s, session)) {
        await breakSession(s, ctx, session);
        return new Refused('session_lost');
      }
      if (this.storageFull()) {
        await endSession(s, ctx, session);
        return new Refused('storage_full');
      }
      const job: Job | undefined = await request(s.jobs.get(session.jobId));
      const items: Item[] =
        job?.kind === 'indexing' && job.control === 'active'
          ? await request(s.items.index('jobId').getAll(session.jobId))
          : [];
      const item = items.sort((a, b) => a.seq - b.seq).find((i) => i.status === 'queued');
      ctx.changed = true; // FR-IDX-10: the panel's current URL changes (or the session ends)
      if (!item) {
        s.session.delete(KEY);
        return null;
      }
      const offerId = crypto.randomUUID();
      s.session.put({ ...session, heartbeatAt: ctx.now, itemId: item.id, offerId }, KEY);
      return { offerId, url: item.input };
    });
  }

  /** FR-IDX-5 p. 2: the offered URL → requesting; answered only after the write — the click comes after. */
  async requesting(sessionId: string, tabId: number, offerId: string): Promise<void> {
    return this.owned(sessionId, tabId, async (s, ctx) => {
      const session = await own(s, ctx, sessionId, tabId);
      if (session instanceof Refused) return session;
      // A message about another hand-out never touches the current one (ADR-0008 p. 4).
      if (!session.itemId || session.offerId !== offerId) return new Refused('item_not_offered');
      if (this.storageFull()) {
        await endSession(s, ctx, session);
        return new Refused('storage_full');
      }
      const item: Item | undefined = await request(s.items.get(session.itemId));
      const job: Job | undefined = item && (await request(s.jobs.get(item.jobId)));
      if (
        item?.status !== 'queued' ||
        job?.id !== session.jobId ||
        job.kind !== 'indexing' ||
        job.control !== 'active'
      ) {
        // Paused or cancelled after the hand-out; a repeated message (the click pending) breaks.
        await endSession(s, ctx, session);
        return new Refused('item_not_queued');
      }
      s.items.put({
        ...item,
        status: 'requesting',
        step: 'request',
        log: entry(item, ctx.now, 'requesting'),
        updatedAt: controlAt(item, ctx.now),
      });
      s.session.put({ ...session, heartbeatAt: ctx.now }, KEY);
      ctx.changed = true;
    });
  }

  /**
   * FR-IDX-5 p. 3: the offered URL's outcome — after the click (from requesting) or before it (from
   * queued). Quota and any error pause an active job and end the session (FR-IDX-8, ADR-0009 p. 5); a
   * cancelled job stays cancelled. `refused` (an error after the click: Google's "try again later") is
   * the exception: it pauses only as the REFUSALS_TO_PAUSE-th in a row of the session. `rejected` (an
   * error after the click: the live test rejected this URL) never pauses and leaves the count. `more`: a queued
   * URL is left in an active job; when none is, the session ends here — the content script stops
   * without the pause, and the profile is free at once.
   */
  async result(
    sessionId: string,
    tabId: number,
    offerId: string,
    outcome: IndexingOutcome,
    detail?: string,
    refused = false,
    rejected = false,
  ): Promise<{ more: boolean; validate?: ReasonKey }> {
    return this.owned(sessionId, tabId, async (s, ctx) => {
      const session = await own(s, ctx, sessionId, tabId);
      if (session instanceof Refused) return session;
      if (!session.itemId || session.offerId !== offerId) return new Refused('item_not_offered');
      const item: Item | undefined = await request(s.items.get(session.itemId));
      const allowed = item?.status === 'requesting' ? AFTER_CLICK : item?.status === 'queued' ? BEFORE_CLICK : null;
      if (!item || !allowed) {
        // Skipped by a cancel before its pre-click outcome came: nothing waits, the session ends.
        await endSession(s, ctx, session);
        return new Refused('item_not_requesting');
      }
      if (!allowed.has(outcome)) return new Refused('bad_outcome');
      // Only an error after the click can be Google's refusal: before it, Google was not asked.
      const afterClick = outcome === 'error' && item.status === 'requesting';
      const refusal = refused && afterClick;
      const rejection = rejected && afterClick && !refusal;
      const refusals = refusal ? (session.refusals ?? 0) + 1 : outcome === 'requested' ? 0 : (session.refusals ?? 0);
      const extra = { ...(outcome !== 'requested' && { isError: true as const }), ...(detail && { detail }) };
      s.items.put({
        ...item,
        status: outcome,
        step: 'request',
        log: entry(item, ctx.now, outcome, extra),
        updatedAt: controlAt(item, ctx.now),
      });
      ctx.changed = true;
      const job: Job | undefined = await request(s.jobs.get(session.jobId));
      if (outcome === 'quota' || (outcome === 'error' && !rejection && (!refusal || refusals >= REFUSALS_TO_PAUSE))) {
        if (job?.control === 'active') s.jobs.put({ ...job, control: 'paused', updatedAt: controlAt(job, ctx.now) });
        s.session.delete(KEY);
        return { more: false };
      }
      const items: Item[] = await request(s.items.index('jobId').getAll(session.jobId));
      // Storage full: no further URL would be handed out (FR-JOB-6) — end now rather than after the pause.
      const more =
        job?.control === 'active' &&
        !this.storageFull() &&
        items.some((i) => i.id !== item.id && i.status === 'queued');
      if (more) {
        s.session.put({ ...session, heartbeatAt: ctx.now, itemId: null, offerId: null, refusals }, KEY);
        return { more };
      }
      s.session.delete(KEY);
      // FR-IDX-12: the last URL settled — the validation is due in this tab (ADR-0010 p. 3), or skipped.
      const validation =
        job &&
        validationAtEnd(
          job,
          items.map((i) => i.status),
          await readGuardIn(s),
          ctx.now,
        );
      if (!job || !validation) return { more };
      const v = validation.state === 'due' ? { ...validation, tabId } : validation;
      s.jobs.put({ ...job, validation: v, updatedAt: controlAt(job, ctx.now) });
      const reason = jobReason(job);
      // A paused job waits for Continue; a validation skipped has nothing to open.
      return v.state === 'due' && job.control === 'active' && reason ? { more, validate: reason } : { more };
    });
  }

  /**
   * The content script stopped by itself; with a click pending, or `broken` (the tab left the job's
   * property, ADR-0009 p. 4.2) — a break.
   */
  async end(sessionId: string, tabId: number, broken = false, detail?: string, cause?: PageCause): Promise<void> {
    return this.owned(
      sessionId,
      tabId,
      async (s, ctx) => {
        const session = await own(s, ctx, sessionId, tabId);
        if (session instanceof Refused) return session;
        if (broken || (await clickPending(s, session))) await breakSession(s, ctx, session, cause, detail);
        else {
          s.session.delete(KEY);
          ctx.changed = true; // the card's job no longer goes (ADR-0009 p. 8), its current URL leaves
        }
      },
      broken,
    );
  }

  /** FR-IDX-9: the session's tab was closed. */
  async tabClosed(tabId: number): Promise<void> {
    this.closedTabs.add(tabId); // before the transaction: a start that checks later is refused
    return this.run(async (s, ctx) => {
      const session = await readSession(s);
      if (session?.tabId === tabId) await breakSession(s, ctx, session, 'tab_closed');
    });
  }

  /** FR-IDX-9a: run on every engine pulse — an abandoned session breaks, judged by the record as it is now. */
  async sweep(): Promise<void> {
    return this.run(async (s, ctx) => {
      const session = await readSession(s);
      if (session && !alive(session, ctx.now)) await breakSession(s, ctx, session, 'no_answer');
    });
  }
}

const OUTCOMES: ReadonlySet<string> = new Set(['requested', 'quota', 'error', 'not_in_property', 'invalid_url']);
const VAL_OUTCOMES: ReadonlySet<string> = new Set(['skipped', 'not_ready', 'requested', 'outcome_unknown']);

const text = (m: Record<string, unknown>, key: string): string => {
  const v = m[key];
  if (typeof v !== 'string' || !v) throw new Error(`Bad ${key}`);
  return v;
};

/**
 * Routes one content-script message (ADR-0008). `tabId` is the sender's tab, given by the browser;
 * every field of the message itself is checked before use.
 */
export async function handleContent(
  sessions: IndexingSessions,
  validations: Validations,
  message: unknown,
  tabId: number,
  /** FR-SET-4: the current indexing pauses (the content script cannot read the settings). */
  pauses: () => Promise<{ pauseMinSec: number; pauseMaxSec: number }>,
): Promise<ContentResponses[ContentRequest['type']]> {
  const m = (message ?? {}) as Record<string, unknown>;
  switch (m.type) {
    // FR-IDX-3: meant for the panel; the background only answers it.
    case 'IDX_READY':
      return { ok: true };
    case 'IDX_START': {
      // The settings first: a failed read must not leave a session behind that no tab owns.
      const p = await pauses();
      const { sessionId } = await sessions.start(text(m, 'jobId'), tabId, text(m, 'resource'));
      return { sessionId, ...p };
    }
    case 'IDX_HEARTBEAT':
      await sessions.heartbeat(text(m, 'sessionId'), tabId);
      return { ok: true };
    case 'IDX_NEXT':
      return sessions.next(text(m, 'sessionId'), tabId);
    case 'IDX_REQUESTING':
      await sessions.requesting(text(m, 'sessionId'), tabId, text(m, 'offerId'));
      return { ok: true };
    case 'IDX_RESULT': {
      const outcome = text(m, 'outcome');
      if (!OUTCOMES.has(outcome)) throw new Error('Bad outcome');
      const detail = typeof m.detail === 'string' && m.detail ? m.detail.slice(0, DETAIL_LIMIT) : undefined;
      const { more, validate } = await sessions.result(
        text(m, 'sessionId'),
        tabId,
        text(m, 'offerId'),
        outcome as IndexingOutcome,
        detail,
        m.refused === true,
        m.rejected === true,
      );
      return { ok: true, more, ...(validate && { validate }) };
    }
    case 'IDX_END': {
      const detail = typeof m.detail === 'string' && m.detail ? m.detail.slice(0, DETAIL_LIMIT) : undefined;
      const cause = PAGE_CAUSES.find((c) => c === m.cause);
      await sessions.end(text(m, 'sessionId'), tabId, m.broken === true, detail, cause);
      return { ok: true };
    }
    case 'IDX_VAL_ASK':
      return validations.ask(text(m, 'jobId'), tabId, text(m, 'resource'), text(m, 'reason'));
    case 'IDX_VAL_REQUESTING':
      await validations.requesting(text(m, 'jobId'), tabId, text(m, 'offerId'));
      return { ok: true };
    case 'IDX_VAL_RESULT': {
      const outcome = text(m, 'outcome');
      if (!VAL_OUTCOMES.has(outcome)) throw new Error('Bad outcome');
      const detail = typeof m.detail === 'string' && m.detail ? m.detail.slice(0, DETAIL_LIMIT) : undefined;
      await validations.result(text(m, 'jobId'), tabId, text(m, 'offerId'), outcome as ValidationOutcome, detail);
      return { ok: true };
    }
    default:
      throw new Error('Unknown message');
  }
}
