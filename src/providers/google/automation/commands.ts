/**
 * ADR-0009 p. 2: what the content script answers — the side panel's commands only, one loop per tab.
 * Kept apart from the entry point so the filter is tested.
 */

import { isReasonKey, type ReasonKey } from '@shared/indexing';
import type { TabCommand, TabResponses } from '@shared/messaging';
import type { Session } from './indexing-loop';
import { resourceOf } from './selectors';

export interface CommandSender {
  id?: string;
  url?: string;
  tab?: unknown;
}

export interface Commands {
  probe(): TabResponses['IDX_PROBE'];
  reason(): TabResponses['IDX_REASON'];
  run(jobId: string): Promise<TabResponses['IDX_RUN']>;
  /** FR-IDX-12: answered before the tab moves (the load ends this script). */
  validate(jobId: string, resource: string, reason: ReasonKey): TabResponses['IDX_VAL_RUN'];
}

/**
 * The `runtime.onMessage` listener: a command is taken only from this extension's own page outside any
 * tab (the side panel or sidebar); anything else gets no answer. The answer goes through `sendResponse`
 * with `return true`, as in the background: a returned promise is not relied on in every browser — an
 * IDX_RUN answer lost that way would tell the panel "failed" while the loop already runs.
 */
export function commandListener(runtimeId: string, extensionOrigin: string, commands: Commands) {
  return (message: unknown, sender: CommandSender, sendResponse: (answer: unknown) => void): boolean => {
    if (sender.id !== runtimeId || sender.tab || !sender.url?.startsWith(extensionOrigin)) return false;
    const m = message as Partial<TabCommand> | null;
    if (m?.type === 'IDX_PROBE') {
      sendResponse(commands.probe());
      return false;
    }
    if (m?.type === 'IDX_REASON') {
      sendResponse(commands.reason());
      return false;
    }
    if (m?.type === 'IDX_RUN' && typeof m.jobId === 'string' && m.jobId) {
      void commands.run(m.jobId).then(sendResponse);
      return true;
    }
    if (
      m?.type === 'IDX_VAL_RUN' &&
      typeof m.jobId === 'string' &&
      m.jobId &&
      typeof m.resource === 'string' &&
      isReasonKey(m.reason)
    ) {
      sendResponse(commands.validate(m.jobId, m.resource, m.reason));
      return false;
    }
    return false;
  };
}

/**
 * One page action per tab (Codex 01a2714d): the URL loop, the validation step and the move to the reason
 * page share this lock, taken before the first `await` or timer, so none starts while another runs.
 */
export interface TabLock {
  busy: boolean;
}

/** IDX_RUN: starts the session and leaves the loop running; a run while the tab is busy is refused. */
export function singleRunner(
  start: (jobId: string) => Promise<{ session: Session } | { error: string }>,
  loop: (session: Session, jobId: string) => Promise<unknown>,
  lock: TabLock = { busy: false },
): Commands['run'] {
  return async (jobId) => {
    if (lock.busy) return { ok: false, error: 'running' };
    lock.busy = true;
    let started: { session: Session } | { error: string };
    try {
      started = await start(jobId);
    } catch (e) {
      lock.busy = false;
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
    if ('error' in started) {
      lock.busy = false;
      return { ok: false, error: started.error };
    }
    void loop(started.session, jobId)
      .catch(() => {})
      .finally(() => {
        lock.busy = false;
      });
    return { ok: true };
  };
}

/**
 * FR-IDX-12, IDX_VAL_RUN: the tab of the job's property moves to the reason page (after the answer has
 * gone). Refused while the tab is busy; once the tab moves the lock is never given back — the load ends
 * this script.
 */
export function validateCommand(
  lock: TabLock,
  here: () => string,
  go: (jobId: string, resource: string, reason: ReasonKey) => boolean,
  later: (fn: () => void) => void = (fn) => setTimeout(fn, 0),
): Commands['validate'] {
  return (jobId, resource, reason) => {
    if (lock.busy) return { ok: false, error: 'running' };
    if (resourceOf(here()) !== resource) return { ok: false, error: 'resource_mismatch' };
    lock.busy = true;
    later(() => {
      // A move that did not happen (the tab left the property, the load failed) gives the tab back.
      let moved = false;
      try {
        moved = go(jobId, resource, reason);
      } catch {
        // the load was refused: the mark is already taken back
      }
      if (!moved) lock.busy = false;
    });
    return { ok: true };
  };
}
