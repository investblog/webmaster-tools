/**
 * ADR-0009: the indexing loop on Search Console pages. It only listens: nothing on the page is touched
 * until the side panel sends IDX_RUN to this tab — or, ADR-0010 p. 4, the page is one this script itself
 * loaded for a job's "Validate fix" step (the mark in `sessionStorage`).
 */

import type { ReasonKey } from '@shared/indexing';
import type { ContentRequest, ContentResponses, Envelope, TabResponses } from '@shared/messaging';
import { commandListener, singleRunner, type TabLock, validateCommand } from '@/providers/google/automation/commands';
import { runLoop, type Send, startSession } from '@/providers/google/automation/indexing-loop';
import { livePage } from '@/providers/google/automation/page';
import { filteredReasonOfAddress, readReasonPage, reasonOfAddress } from '@/providers/google/automation/reason-page';
import { checkStart } from '@/providers/google/automation/self-check';
import {
  MARK_KEY,
  markedJob,
  markOf,
  type Nav,
  openReasonPage,
  runValidateStep,
} from '@/providers/google/automation/validate-step';

export default defineContentScript({
  // NFR-PERM: Overview has no slash after `search-console`; a second Google account adds `/u/<N>`.
  matches: ['https://search.google.com/search-console*', 'https://search.google.com/u/*/search-console*'],
  runAt: 'document_idle',

  main() {
    const send: Send = async <T extends ContentRequest>(message: T) => {
      const reply = (await browser.runtime.sendMessage(message)) as Envelope<ContentResponses[T['type']]> | undefined;
      if (!reply) throw new Error('No response from the background');
      if ('error' in reply) throw new Error(reply.error);
      return reply.data;
    };

    const probe = (): TabResponses['IDX_PROBE'] => {
      const check = checkStart(document, location.href);
      if (check.ok) {
        const filtered = filteredReasonOfAddress(location.href);
        return {
          ok: true,
          resource: check.resource,
          reason: reasonOfAddress(location.href),
          ...(filtered && { filtered }),
          ...(check.language === null && { otherLanguage: check.lang }),
        };
      }
      return { ok: false, error: check.reason === 'ui_changed' ? `ui_changed: ${check.element}` : check.reason };
    };
    // FR-IDX-2a: read only — the reason page's table as it is in the DOM.
    const reason = (): TabResponses['IDX_REASON'] => {
      const r = readReasonPage(document, location.href);
      if (r.ok) return r;
      return { ok: false, error: r.reason === 'ui_changed' ? `ui_changed: ${r.element}` : r.reason };
    };

    const page = livePage();
    const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
    // ADR-0010 p. 3–4: the tab moves to the reason page by a full load, marked for the job; the step runs
    // only on a load this script itself marked.
    const nav: Nav = {
      href: () => location.href,
      mark: (jobId) => sessionStorage.setItem(MARK_KEY, markOf(jobId, Date.now(), location.href)),
      unmark: () => sessionStorage.removeItem(MARK_KEY),
      assign: (url) => location.assign(url),
      later: (fn, ms) => {
        setTimeout(fn, ms);
      },
    };
    // One page action at a time in this tab: the URL loop, the validation step, the move.
    const lock: TabLock = { busy: false };
    const run = singleRunner(
      (jobId) => startSession(jobId, { page, send }),
      async (session, jobId) => {
        let due: ReasonKey | null = null;
        await runLoop(session, {
          page,
          send,
          now: Date.now,
          sleep,
          random: Math.random,
          validate: (r) => {
            due = r;
          },
        });
        if (!due) return;
        // Not moved (the tab left the property, the load failed): the tab is given back, the step stays due.
        // Moved, the load ends this script; a load stopped by the user gives the tab back after MOVE_MS.
        const reasonKey: ReasonKey = due;
        await new Promise<void>((done) => {
          if (!openReasonPage(nav, jobId, session.resource, reasonKey, done)) done();
        });
      },
      lock,
    );
    // FR-IDX-12: Continue on a due validation — the tab of the job's property moves to its reason page.
    const validate = validateCommand(
      lock,
      () => location.href,
      (jobId, resource, r) =>
        openReasonPage(nav, jobId, resource, r, () => {
          lock.busy = false; // the load was stopped: the tab is free again
        }),
    );

    browser.runtime.onMessage.addListener(
      commandListener(browser.runtime.id, browser.runtime.getURL(''), { probe, reason, run, validate }),
    );
    // FR-IDX-3: `document_idle` may come after the load the panel probed on — it is told to ask again.
    send({ type: 'IDX_READY' }).catch(() => {});

    const mark = sessionStorage.getItem(MARK_KEY);
    if (mark !== null) sessionStorage.removeItem(MARK_KEY); // once: a reload of the page does not run the step again
    // A mark older than the move it was set for (a stopped load, a later visit) runs nothing (Codex 01a27169).
    const marked = markedJob(mark, Date.now(), location.href);
    if (marked) {
      lock.busy = true;
      void runValidateStep(marked, { page, send, now: Date.now, sleep })
        .catch(() => {})
        .finally(() => {
          lock.busy = false;
        });
    }
  },
});
