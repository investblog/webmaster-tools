/**
 * FR-IDX-12 / ADR-0010 p. 3–5: the page half of "Validate fix" at the end of a job with a reason — the
 * move to the reason page (a full load), the page check, `requesting` written, the check again, the one
 * click, and what the page showed after it. Google's answer to the click is not captured yet: every
 * click ends `outcome_unknown` with the dialog's text, if one came. The page, the messages and the
 * clock come in from outside, so the step runs in tests on snapshots and mocks.
 */

import type { ReasonKey } from '@shared/indexing';
import type { ValidationOutcome } from '@shared/jobs/types';
import type { Page, Send } from './indexing-loop';
import { reasonOfAddress } from './reason-page';
import {
  noGlyphs,
  openModal,
  PARAM,
  resourceOf,
  SEL,
  squash,
  uiLanguage,
  VALIDATE_TEXT,
  VALIDATION_STARTED_TEXT,
  type Visible,
  visibleAll,
} from './selectors';

/** How long the block may take to render after the load (`document_idle` comes before it). */
export const READY_MS = 30_000;
/** How long the page is watched after the click for a dialog. */
export const ANSWER_MS = 20_000;
export const POLL_MS = 500;
/** The longest the `requesting` answer may take and still be clicked on — well inside the 3-min abandon. */
export const ACK_MS = 60_000;
/** ADR-0010 p. 4: the tab's own mark that this content script moved it for a job's step. */
export const MARK_KEY = 'wmt-validate';
/** The page text kept as the step's detail. */
const DETAIL_CHARS = 300;

/** The Google account of a GSC address: its `/u/<N>/`, or `/` for the default one. */
export function accountOf(href: string): string {
  try {
    return /^\/u\/\d+\//.exec(new URL(href).pathname)?.[0] ?? '/';
  } catch {
    return '/';
  }
}

/** The reason page of `resource` and `reason`, with the tab's own `/u/<N>/` (ADR-0010 p. 3). */
export function reasonPageHref(href: string, resource: string, reason: ReasonKey): string {
  const here = new URL(href);
  const out = new URL(`${accountOf(href)}search-console/index/drilldown`, here.origin);
  out.searchParams.set(PARAM.resource, resource);
  out.searchParams.set('item_key', reason);
  return out.href;
}

/** A move still on this document after this long did not happen (the user stopped the load). */
export const MOVE_MS = 60_000;

/**
 * The mark: the job, when its move began and the Google account it moved under (`href`: the address the
 * move starts from). A mark older than MOVE_MS is not this move's (a stopped load whose document went
 * before its timer, and a later load of the page); one read under another account is not either — the
 * step would click for another account (Codex 01a27169). No step for either.
 */
export const markOf = (jobId: string, now: number, href: string): string => `${now} ${accountOf(href)} ${jobId}`;
export function markedJob(raw: string | null, now: number, href: string): string | null {
  const m = raw ? /^(\d+) (\/(?:u\/\d+\/)?) (\S+)$/.exec(raw) : null;
  if (!m || m[2] !== accountOf(href)) return null;
  const at = Number(m[1]);
  return now >= at && now - at <= MOVE_MS ? (m[3] ?? null) : null;
}

/** What the content script needs to move the tab: its address, a place for the mark, a full load. */
export interface Nav {
  href(): string;
  mark(jobId: string): void;
  unmark(): void;
  assign(url: string): void;
  later(fn: () => void, ms: number): void;
}

/**
 * Marks the tab for the job and loads the reason page — the step runs when it has loaded. A move that
 * fails takes the mark back: a later load of its own must not run the step. False: the tab no longer
 * shows the job's property — nothing moves. A load that was started but never replaced this document
 * (stopped by the user) takes the mark back after MOVE_MS and calls `stuck` (Codex 01a2714d); a load
 * that did happen ends this script, its timer with it.
 */
export function openReasonPage(
  nav: Nav,
  jobId: string,
  resource: string,
  reason: ReasonKey,
  stuck: () => void = () => {},
): boolean {
  // The user may have moved to another property meanwhile (FR-IDX-9): the tab stays, the step stays due.
  if (resourceOf(nav.href()) !== resource) return false;
  nav.mark(jobId);
  try {
    nav.assign(reasonPageHref(nav.href(), resource, reason));
  } catch (e) {
    nav.unmark();
    throw e;
  }
  nav.later(() => {
    nav.unmark();
    stuck();
  }, MOVE_MS);
  return true;
}

/**
 * The block's `data-p` as captured (`%.@."<property>",null,null,"",[null,null,[13,"<key>"]],…`): the
 * property is its first field and it names exactly one reason key, the job's. Anything else — another
 * layout, two keys — is not the job's block (fail-safe: the step stays due).
 */
function tied(data: string, resource: string, reason: ReasonKey): boolean {
  return data.startsWith(`%.@."${resource}",`) && data.split('[13,"').length === 2 && data.includes(`[13,"${reason}"]`);
}

export type ValidatePage =
  | { kind: 'ready'; button: HTMLElement }
  /** Not the page yet (another address, another language, the block not rendered or not tied): stays due. */
  | { kind: 'not_ready'; detail: string }
  /** The block is the job's, and its button is not one to press: validation started or passed. */
  | { kind: 'skipped'; detail: string };

/**
 * ADR-0010 p. 5: the page check — the address is the job's property and reason, the UI language known,
 * one visible block whose `data-p` names both, and in it one visible enabled button with the known text.
 */
export function checkValidatePage(
  doc: Document,
  href: string,
  visible: Visible,
  resource: string,
  reason: ReasonKey,
): ValidatePage {
  if (resourceOf(href) !== resource || reasonOfAddress(href) !== reason)
    return { kind: 'not_ready', detail: 'address' };
  const lang = doc.documentElement.lang;
  const language = uiLanguage(lang);
  if (!language) return { kind: 'not_ready', detail: `language: ${lang}` };
  // A dialog over the page: the button under it is not pressed (Codex 01a2714d).
  if (openModal(doc, visible)) return { kind: 'not_ready', detail: 'dialog' };
  const blocks = visibleAll(doc, SEL.validateBlock, visible);
  const block = blocks[0];
  if (blocks.length !== 1 || !block || !tied(block.getAttribute('data-p') ?? '', resource, reason))
    return { kind: 'not_ready', detail: 'ui_changed: validateBlock' };
  const seen = squash(block.textContent).slice(0, DETAIL_CHARS);
  const buttons = visibleAll(block, SEL.validateButton, visible);
  const button = buttons[0];
  if (buttons.length !== 1 || !(button instanceof HTMLElement))
    return { kind: 'skipped', detail: `buttons: ${buttons.length}; ${seen}` };
  if (squash(button.textContent).toLowerCase() !== VALIDATE_TEXT[language])
    return { kind: 'skipped', detail: `button: ${squash(button.textContent)}; ${seen}` };
  if (button.getAttribute('aria-disabled') !== 'false') return { kind: 'skipped', detail: `disabled; ${seen}` };
  return { kind: 'ready', button };
}

/**
 * ADR-0010 p. 5: GSC's answer to the click, recognised — the job's one visible block, without its "Validate
 * fix" button, starting with the captured text of a validation under way. Its text as read, else null.
 */
export function validationStarted(doc: Document, visible: Visible, resource: string, reason: ReasonKey): string | null {
  const language = uiLanguage(doc.documentElement.lang);
  const started = language && VALIDATION_STARTED_TEXT[language];
  if (!started) return null;
  const blocks = visibleAll(doc, SEL.validateBlock, visible);
  const block = blocks[0];
  if (blocks.length !== 1 || !block || !tied(block.getAttribute('data-p') ?? '', resource, reason)) return null;
  if (visibleAll(block, SEL.validateButton, visible).length) return null;
  // Its lines as a person reads them: the block's elements touch without spaces ("…StartedStarted: …").
  const parts: string[] = [];
  const walker = doc.createTreeWalker(block, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) parts.push(node.textContent ?? '');
  const seen = squash(noGlyphs(parts.join(' ')));
  return seen.toLowerCase().startsWith(started) ? seen.slice(0, DETAIL_CHARS) : null;
}

export interface StepDeps {
  page: Page;
  send: Send;
  now(): number;
  sleep(ms: number): Promise<void>;
}

/** How the step ended: nothing asked of it, left due, skipped, clicked, or a message refused. */
export type StepEnd = 'none' | 'not_ready' | 'skipped' | 'clicked' | 'lost';

/**
 * ADR-0010 p. 4–5: run once on the reason page the content script moved to for `jobId`. Nothing is
 * pressed unless the background gave an offer, wrote `requesting`, and the page passed the check twice.
 */
export async function runValidateStep(jobId: string, deps: StepDeps): Promise<StepEnd> {
  const { page, send } = deps;
  const resource = resourceOf(page.href());
  const reason = reasonOfAddress(page.href());
  if (!resource || !reason) return 'none';
  // The wait for the page counts from before the ask: a tab frozen while it was answered does not get
  // a fresh READY_MS afterwards (Codex 01a2714d).
  const until = deps.now() + READY_MS;
  let offerId: string;
  try {
    const offer = await send({ type: 'IDX_VAL_ASK', jobId, resource, reason });
    if (typeof offer?.offerId !== 'string' || !offer.offerId) return 'none';
    offerId = offer.offerId;
  } catch {
    return 'lost';
  }
  const report = (outcome: ValidationOutcome, detail?: string) =>
    send({ type: 'IDX_VAL_RESULT', jobId, offerId, outcome, ...(detail && { detail }) }).then(
      () => true,
      () => false,
    );
  const check = () => checkValidatePage(page.doc, page.href(), page.visible, resource, reason);

  // The page renders after the load: only a check that stays short of ready for READY_MS counts — and
  // one made after the wait is over (a tab woken late) does not count as ready (Codex 01a2714d).
  let seen = check();
  while (seen.kind !== 'ready' && deps.now() < until) {
    await deps.sleep(POLL_MS);
    seen = check();
  }
  if (seen.kind === 'ready' && deps.now() > until) seen = { kind: 'not_ready', detail: 'late' };
  if (seen.kind !== 'ready') return (await report(seen.kind, seen.detail)) ? seen.kind : 'lost';

  const askedAt = deps.now();
  try {
    const ack = await send({ type: 'IDX_VAL_REQUESTING', jobId, offerId });
    if (ack?.ok !== true) return 'lost';
  } catch {
    return 'lost'; // refused (a pair validated lately, storage full, the offer gone): no click
  }
  // An answer that took long (a frozen tab) may come after the background gave the click up as lost:
  // never click on it (Codex 01a2714d).
  if (deps.now() - askedAt > ACK_MS) {
    await report('outcome_unknown', 'not_clicked: late');
    return 'lost';
  }
  // Checked again after the write (ADR-0009 p. 4): the page may have changed while it was written.
  const again = check();
  if (again.kind !== 'ready') {
    await report('outcome_unknown', `not_clicked: ${again.detail}`);
    return 'lost';
  }
  page.press(again.button);

  // Google's answer: the block turning into "Validation started" (captured in English) is `requested`;
  // anything else — a dialog, silence — is kept for the user to judge.
  const answerUntil = deps.now() + ANSWER_MS;
  let last = '';
  let once = '';
  let text = '';
  let left = false;
  while (deps.now() < answerUntil) {
    await deps.sleep(POLL_MS);
    // The user left the page after the click: a dialog elsewhere is not this one's answer (Codex 01a27169).
    left = resourceOf(page.href()) !== resource || reasonOfAddress(page.href()) !== reason;
    if (left) break;
    const started = validationStarted(page.doc, page.visible, resource, reason);
    if (started) {
      await report('requested', `started: ${started}`);
      return 'clicked';
    }
    const modal = openModal(page.doc, page.visible);
    const shown = modal && modal !== 'ambiguous' && !modal.busy ? modal : null;
    // Compared by all its text (a change anywhere is a new state); logged as a person reads it.
    const now = shown?.text ?? '';
    if (now && now === last) {
      text = shown?.said ?? now;
      break;
    }
    if (now) once = shown?.said ?? now;
    last = now;
  }
  // A dialog seen once — at the end (a hidden tab's timers are rare) or gone before a second look — is
  // still what the page showed (Codex 01a2714d).
  text ||= once;
  await report('outcome_unknown', text ? `dialog: ${text.slice(0, DETAIL_CHARS)}` : left ? 'left_page' : 'no_dialog');
  return 'clicked';
}
