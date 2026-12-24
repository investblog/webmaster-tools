/**
 * ADR-0009: the page half of the indexing loop (FR-IDX-5…9) — typed URL → inspection → `requesting`
 * written → the click → the outcome written → a pause. The page (typing, clicking), the messages, the
 * clock and the random pause come in from outside, so the loop runs in tests on snapshots and mocks.
 * Every wait is by the clock: a hidden tab fires its timers about once a minute.
 */

import { inProperty, REFUSED_PAUSE_MS, type ReasonKey } from '@shared/indexing';
import type { IndexingOutcome } from '@shared/jobs/types';
import type { ContentRequest, ContentResponses } from '@shared/messaging';
import {
  blockOf,
  inspectedUrlOf,
  inspectionIdOf,
  type ModalState,
  openModal,
  resourceOf,
  SEL,
  type Visible,
  visibleAll,
} from './selectors';
import { checkResult, checkStart } from './self-check';

/** FR-IDX-5: the longest wait for an inspection result, and for Google's answer after the click. */
export const WAIT_MS = 180_000;
/** How often the page is looked at while waiting. */
export const POLL_MS = 500;
/** ADR-0008: the pulse; any accepted message counts as one. */
export const HEARTBEAT_MS = 15_000;
/** A dialog is acted on only when it stays the same this long (not a step caught while it renders). */
export const SETTLE_MS = 1_000;
/** How long the success dialog may take to go away after its button was pressed. */
export const CLOSE_MS = 10_000;

/** The page as the loop uses it: read the address and the DOM, type into the field, press a control. */
export interface Page {
  href(): string;
  doc: Document;
  visible: Visible;
  /** Puts the URL into the inspection field and presses Enter. */
  type(input: HTMLInputElement, url: string): void;
  /** The one way the loop clicks (ADR-0009 p. 7). */
  press(el: HTMLElement): void;
}

export type Send = <T extends ContentRequest>(message: T) => Promise<ContentResponses[T['type']]>;

export interface LoopDeps {
  page: Page;
  send: Send;
  now(): number;
  sleep(ms: number): Promise<void>;
  /** In [0, 1): picks the pause between URLs. */
  random(): number;
  /** FR-IDX-12: the last outcome made the validation of this reason due in this tab. */
  validate?(reason: ReasonKey): void;
}

export interface Session {
  sessionId: string;
  resource: string;
  pauseMinSec: number;
  pauseMaxSec: number;
}

/** Why the loop stopped. */
export type LoopEnd =
  /** No URL left (or the job was paused or cancelled: the background gave none). */
  | 'done'
  /**
   * An error before the click, quota, or the refusal that made the limit: the background paused the job
   * (FR-IDX-8). Also a refusal of the last URL — the background has nothing more to give.
   */
  | 'paused'
  /** The tab left the job's property: the session was broken (FR-IDX-9). */
  | 'left'
  /**
   * After the click Google gave no recognised answer (silence, another dialog, the page moved): the
   * session was ended, the URL is outcome_unknown.
   */
  | 'unknown'
  /** A message was refused (session lost, …): nothing more was sent. */
  | 'lost'
  /**
   * Something unexpected on the page (an exception, a dialog in the way, the success dialog that would
   * not close): the session was broken, queued URLs wait for Continue.
   */
  | 'failed';

/** Thrown when a message is refused: the loop stops without another message or click. */
class Lost extends Error {}

/** FR-IDX-4 at the start, then IDX_START: the session, or why it did not begin. */
export async function startSession(
  jobId: string,
  deps: Pick<LoopDeps, 'page' | 'send'>,
): Promise<{ session: Session } | { error: string }> {
  const { page } = deps;
  const check = checkStart(page.doc, page.href(), page.visible);
  if (!check.ok) return { error: check.reason === 'ui_changed' ? `ui_changed: ${check.element}` : check.reason };
  try {
    const started = await deps.send({ type: 'IDX_START', jobId, resource: check.resource });
    return { session: { ...started, resource: check.resource } };
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}

/** The same URL, written either way (`https://a.com` and `https://a.com/`). */
function sameUrl(a: string | null, b: string): boolean {
  if (!a) return false;
  try {
    return new URL(a).href === new URL(b).href;
  } catch {
    return false;
  }
}

function httpUrl(url: string): boolean {
  try {
    const { protocol } = new URL(url);
    return protocol === 'https:' || protocol === 'http:';
  } catch {
    return false;
  }
}

/** Runs the session until the background has no URL for it or something stops it. */
export async function runLoop(session: Session, deps: LoopDeps): Promise<LoopEnd> {
  const { page } = deps;
  const { sessionId, resource } = session;
  let sentAt = deps.now();

  const send: Send = async (message) => {
    try {
      const out = await deps.send(message);
      sentAt = deps.now();
      return out;
    } catch (e) {
      throw new Lost(e instanceof Error ? e.message : String(e));
    }
  };
  /**
   * Writes the outcome; true when a queued URL is left (else the background has ended the session). The
   * last one may make the reason's validation due (ADR-0010 p. 3): the caller is told, the loop ends.
   */
  const result = async (
    offerId: string,
    outcome: IndexingOutcome,
    detail?: string,
    refused = false,
    rejected = false,
  ) => {
    const answer = await send({
      type: 'IDX_RESULT',
      sessionId,
      offerId,
      outcome,
      ...(detail && { detail }),
      ...(refused && { refused: true as const }),
      ...(rejected && { rejected: true as const }),
    });
    if (answer?.more !== true && answer?.validate) deps.validate?.(answer.validate);
    return answer?.more === true;
  };

  /** One poll interval, with the pulse when it is due. */
  const tick = async () => {
    await deps.sleep(POLL_MS);
    if (deps.now() - sentAt >= HEARTBEAT_MS) await send({ type: 'IDX_HEARTBEAT', sessionId });
  };
  /** Polls `probe` until it gives a value or `limit` passes (undefined). */
  const waitFor = async <T>(probe: () => T | undefined, limit: number): Promise<T | undefined> => {
    const until = deps.now() + limit;
    for (;;) {
      const v = probe();
      if (v !== undefined) return v;
      if (deps.now() >= until) return undefined;
      await tick();
    }
  };
  /** The pause between URLs; false when the tab left the property meanwhile (FR-IDX-9). */
  const pause = async (ms: number): Promise<boolean> => {
    const until = deps.now() + ms;
    while (deps.now() < until) {
      if (resourceOf(page.href()) !== resource) return false;
      await tick();
    }
    return resourceOf(page.href()) === resource;
  };
  /**
   * The open dialog, once it has stayed the same (element and text, not busy, alone) for SETTLE_MS.
   * Any other state — none, busy, two at once — starts the watch again (`reset`).
   */
  let seen: { el: Element; text: string; since: number } | null = null;
  const reset = () => {
    seen = null;
  };
  const settled = (m: ModalState): ModalState | undefined => {
    if (seen?.el !== m.el || seen.text !== m.text) seen = { el: m.el, text: m.text, since: deps.now() };
    return deps.now() - seen.since >= SETTLE_MS ? m : undefined;
  };
  /** The settled dialog that is not busy, or undefined (none yet, busy, ambiguous, or settling). */
  const quietDialog = (): ModalState | null | undefined => {
    const modal = openModal(page.doc, page.visible);
    if (!modal) {
      reset();
      return null;
    }
    if (modal === 'ambiguous' || modal.busy) {
      reset();
      return undefined;
    }
    return settled(modal);
  };

  /**
   * The inspection of `url` is shown (FR-IDX-5 p. 1), or a dialog stands in its way, or the tab left.
   * `headerOnly`: its header was seen while no request block was yet — on a time-out that is ui_changed.
   */
  type Shown = { ready: string } | { dialog: ModalState } | { left: true };
  let headerOnly = false;
  const shown = (url: string, before: string | null): Shown | undefined => {
    const href = page.href();
    if (resourceOf(href) !== resource) return { left: true };
    const dialog = quietDialog();
    if (dialog) return { dialog };
    if (dialog === undefined) return undefined;
    const id = inspectionIdOf(href);
    if (!id || id === before || !sameUrl(inspectedUrlOf(page.doc, page.visible), url)) return undefined;
    // No block yet (it renders deferred), or one of another inspection: the page is still switching over.
    const blocks = visibleAll(page.doc, SEL.requestBlock, page.visible);
    headerOnly = blocks.length === 0;
    if (headerOnly || blocks.some((b) => !blockOf(b, id))) return undefined;
    return { ready: id };
  };

  /**
   * One URL; returns how the loop goes on: `next` — at once (GSC was not touched), `pause` — after the
   * pause between requests, else the loop ends.
   */
  const one = async (offerId: string, url: string): Promise<LoopEnd | 'next' | 'pause' | 'refused'> => {
    if (!httpUrl(url)) return (await result(offerId, 'invalid_url')) ? 'next' : 'done';
    if (!inProperty(resource, url)) return (await result(offerId, 'not_in_property')) ? 'next' : 'done';
    if (resourceOf(page.href()) !== resource) {
      await send({ type: 'IDX_END', sessionId, broken: true, cause: 'left_page' });
      return 'left';
    }
    if (openModal(page.doc, page.visible)) {
      // A dialog nobody closed (the user's, or one left by the loop): nothing is typed or pressed under
      // it, and this URL was not tried — it stays queued, the session breaks.
      await send({ type: 'IDX_END', sessionId, broken: true, cause: 'dialog_open' });
      return 'failed';
    }
    const start = checkStart(page.doc, page.href(), page.visible);
    if (!start.ok) {
      await result(offerId, 'error', start.reason === 'ui_changed' ? `ui_changed: ${start.element}` : start.reason);
      return 'paused';
    }
    const before = inspectionIdOf(page.href());
    reset();
    headerOnly = false;
    page.type(start.searchInput, url);
    const first = await waitFor(() => shown(url, before), WAIT_MS);
    if (!first) {
      await result(offerId, 'error', headerOnly ? 'ui_changed: requestBlock' : 'timeout');
      return 'paused';
    }
    if ('left' in first) {
      await send({ type: 'IDX_END', sessionId, broken: true, cause: 'left_page' });
      return 'left';
    }
    if ('dialog' in first) {
      // Not closed: a one-button dialog Google never showed before may do anything (ADR-0009 p. 4.3).
      await result(offerId, 'error', `google_error: ${first.dialog.said}`);
      return 'paused';
    }
    const block = checkResult(page.doc, page.visible, first.ready);
    if (!block.ok) {
      await result(offerId, 'error', `ui_changed: ${block.element}`);
      return 'paused';
    }

    // FR-IDX-5 p. 2: the write first; then everything is checked again — the page may have moved meanwhile.
    let asked = deps.now();
    const ack = await send({ type: 'IDX_REQUESTING', sessionId, offerId });
    if (ack?.ok !== true) throw new Lost('requesting not confirmed');
    // A late answer (a frozen tab): the session may have been broken meanwhile. Pulses until one comes
    // back in time — the session is then known to be alive right before the click.
    while (deps.now() - asked >= HEARTBEAT_MS) {
      asked = deps.now();
      await send({ type: 'IDX_HEARTBEAT', sessionId });
    }
    reset();
    const again = shown(url, before);
    const button = checkResult(page.doc, page.visible, first.ready);
    if (!again || !('ready' in again) || again.ready !== first.ready || !button.ok) {
      await result(offerId, 'error', button.ok ? 'ui_changed: inspection' : `ui_changed: ${button.element}`);
      return 'paused';
    }
    if (button.button.getAttribute('aria-disabled') === 'true') {
      await result(offerId, 'error', 'ui_changed: requestButton');
      return 'paused';
    }

    page.press(button.button);
    // From here the request may have reached Google: no outcome is guessed (FR-IDX-7, ADR-0009 p. 4.5).
    const answer = await waitFor((): ModalState | 'moved' | undefined => {
      const href = page.href();
      if (resourceOf(href) !== resource || inspectionIdOf(href) !== first.ready) return 'moved';
      return quietDialog() ?? undefined;
    }, WAIT_MS);
    if (answer === 'moved') {
      await send({
        type: 'IDX_END',
        sessionId,
        detail: 'the page left the inspection after the click',
        cause: 'left_page',
      });
      return 'unknown';
    }
    if (!answer) {
      await send({ type: 'IDX_END', sessionId, cause: 'no_outcome' });
      return 'unknown';
    }
    /** A dialog left open would stand in the way of the next URL: stop with the queue kept. */
    const closed = async () => {
      if (await waitFor(() => (openModal(page.doc, page.visible) ? undefined : true), CLOSE_MS)) return true;
      await send({ type: 'IDX_END', sessionId, broken: true, cause: 'dialog_open' });
      return false;
    };
    if (answer.requested) {
      if (answer.close) page.press(answer.close);
      if (!(await result(offerId, 'requested'))) return 'done';
      return (await closed()) ? 'pause' : 'failed';
    }
    if (answer.quota || answer.refused || answer.rejected) {
      // FR-IDX-8: Google did not take the request (the daily quota, "try again later", or the live test
      // rejected this URL). Written first (on quota, and on the REFUSALS_TO_PAUSE-th refusal in a row, the
      // background pauses the job and ends the session), then the alert is closed — left open it would
      // stop Continue in this tab.
      const more = answer.quota
        ? await result(offerId, 'quota')
        : answer.refused
          ? await result(offerId, 'error', `google_refused: ${answer.said}`, true)
          : await result(offerId, 'error', `google_rejected: ${answer.said}`, false, true);
      // The write took time: the single button is pressed only if the same alert element (not merely its
      // button: a button can be moved into another dialog) is still the one open and the same refusal, on
      // the same inspection — as the click itself is re-checked after IDX_REQUESTING.
      const href = page.href();
      const stayed = resourceOf(href) === resource && inspectionIdOf(href) === first.ready;
      const now = openModal(page.doc, page.visible);
      const same =
        stayed &&
        now !== null &&
        now !== 'ambiguous' &&
        now.el === answer.el &&
        now.quota === answer.quota &&
        now.refused === answer.refused &&
        now.rejected === answer.rejected;
      if (same && now.close) page.press(now.close);
      // The quota never goes on here, whatever the answer says: it is back only the next day.
      if (answer.quota || !more) return 'paused';
      // A refusal short of the limit, or a rejected URL: the job goes on once the alert is gone — after
      // the longer pause for "try again later", the usual one after a rejection.
      if (!same) {
        // FR-IDX-9: the banner's cause — the page left, another dialog stands in the way, or (the alert gone
        // by itself) none known.
        const cause = !stayed ? 'left_page' : now ? 'dialog_open' : undefined;
        await send({ type: 'IDX_END', sessionId, broken: true, ...(cause && { cause }) });
        return 'failed';
      }
      if (!(await closed())) return 'failed';
      return answer.refused ? 'refused' : 'pause';
    }
    // Neither success nor a known refusal (another error, an unknown dialog): left open, the outcome unknown.
    await send({ type: 'IDX_END', sessionId, detail: answer.said, cause: 'unknown_dialog' });
    return 'unknown';
  };

  try {
    for (;;) {
      const next = await send({ type: 'IDX_NEXT', sessionId });
      if (!next) return 'done';
      const step = await one(next.offerId, next.url);
      if (step === 'next') continue;
      if (step !== 'pause' && step !== 'refused') return step;
      const { pauseMinSec: min, pauseMaxSec: max } = session;
      // FR-IDX-8: after Google's "try again later" the next URL waits longer than the usual pause.
      if (!(await pause(step === 'refused' ? REFUSED_PAUSE_MS : (min + deps.random() * (max - min)) * 1000))) {
        await send({ type: 'IDX_END', sessionId, broken: true, cause: 'left_page' });
        return 'left';
      }
    }
  } catch (e) {
    if (e instanceof Lost) return 'lost';
    // A page error: the session breaks — queued URLs wait for Continue, a pending click is outcome_unknown.
    await deps.send({ type: 'IDX_END', sessionId, broken: true, cause: 'page_error' }).catch(() => {});
    return 'failed';
  }
}
