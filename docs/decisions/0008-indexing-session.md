---
type: decision
status: active
tags: [indexing, gsc, content-script, background]
project: webmaster-tools
---

# ADR-0008: The indexing session — the background half of the loop (FR-IDX-5…10, 9a)

**Status: accepted 2026-12-13** (by the agent, without the maintainer; changes together with the M6
content script). The internal protocol between the content script on the GSC page and the background;
what the user sees is in the spec.

## Context
- Indexing is done by clicks on the GSC page (there is no official API). The steps on the page are the
  content script; its selectors wait for the M1.4 snapshots (FR-IDX-4, -11). The background half does
  not depend on the DOM and is fully described in the spec: one session per profile with a heartbeat,
  a `requesting` record before the click, `outcome_unknown` on a break, quota → pause.
- An MV3 worker may sleep between any two events: everything that outlives a step lives in IndexedDB,
  and every change to the session together with the change to the URL and the job is **one
  transaction**. Otherwise a worker stopping between two writes leaves a URL in `requesting` with no
  session to resolve it (Codex review 2026-12-13).
- Timers of a hidden Chrome tab fire once a minute after 5 minutes of "silence" (intensive throttling,
  [facts](../research/extension-platform.md#hidden-tab-timers-adr-0008-2026-12-13)). A heartbeat
  every 15 s becomes one every minute or so there; a 60 s threshold would break almost every run in a
  background tab, and FR-IDX-9 allows a background tab.

## Decision
1. **The session** `{sessionId, jobId, tabId, heartbeatAt, itemId, offerId, refusals?}` (`refusals` —
   "try again later" refusals in a row, FR-IDX-8, since 2026-12-16) — one record in IndexedDB (the
   `secrets` store, key `indexing-session`; in Firefox the content script can read `storage.local`).
   `itemId` is the URL handed out by the last `IDX_NEXT` and still without an outcome; `offerId` is the
   id of that offer. The content script names the offer, not the URL: a stale message about an earlier
   offer of the same URL (after "Retry errors") cannot close the new one. Every message reads the
   record, checks the `sessionId`, the tab and the age, makes the URL/job transition and writes the
   record — in one transaction over `secrets`, `jobs`, `items`.
2. **An abandoned session** — no accepted message for **3 min** (heartbeat every 15 s; any accepted
   message also refreshes `heartbeatAt`). "Abandoned" is decided from the record inside the
   transaction: a message from an abandoned session breaks it and gets `session_lost`; a fresh
   heartbeat that arrives before the engine's pulse check saves it.
3. **Start.** `IDX_START {jobId, resource}` → `{sessionId, pauseMinSec, pauseMaxSec}`, if the job is an
   indexing job and `active`, the tab's property is the job's property (otherwise `resource_mismatch`,
   ADR-0009), and there is no live session of another tab (otherwise `session_busy`). The pause
   settings are read before the session opens. A record of the same tab (it was reloaded) or an
   abandoned one — the old session breaks in the same transaction; if it was the same job, no new
   session starts: the job goes `interrupted` and waits for Resume (FR-IDX-9).
4. **Messages content script → background** (only from `https://search.google.com/search-console*` and
   `/u/<N>/search-console*`, type `IDX_*`, `sender.tab.id` required; filter `isAllowedSender`). Each one
   except `IDX_START` carries the `sessionId`; another tab or an old session → `session_lost`, and the
   content script stops.
   - `IDX_HEARTBEAT`. The job is no longer `active` (paused, cancelled during the loop's pause) and no
     click is waiting for an outcome — the session closes, answer `session_lost`: a paused loop does not
     hold the profile until the next URL.
   - `IDX_NEXT` → `{offerId, url}` — the job's first `queued` URL in order — or `null` (paused,
     cancelled or all done: the session closes; usually the end comes earlier — `more: false` on
     `IDX_RESULT`). If the URL handed out is already `requesting` (no outcome arrived), it is a break.
   - `IDX_REQUESTING {offerId}` — only for the current offer, the URL `queued`, the job active; the
     answer comes after `requesting` is written (FR-IDX-5 p. 2): the click may happen after the answer.
     The refusal `item_not_queued` (the job was paused or cancelled after the offer) closes the session:
     the content script sends nothing after a refusal; a repeat for a URL already `requesting` is a
     break.
   - `IDX_RESULT {offerId, outcome, detail?, refused?}` — only for the current offer; the answer comes
     after the write. `refused` — an `error` after the click is Google's "try again later" refusal: the
     job pauses only on the third one in a row (FR-IDX-8). From `requesting`: `requested` | `quota` |
     `error`. **Before the click** (from `queued`, FR-IDX-3, the check timeout of FR-IDX-5 p. 1):
     `not_in_property` | `invalid_url` | `error` — such a URL does not become `outcome_unknown` on a
     break. `quota` and `error` (except `refused` before the third in a row) pause an `active` job (a
     cancelled one stays cancelled) and close the session (FR-IDX-8, ADR-0009 p. 5). Answer
     `{ok, more}`: `more: false` — no `queued` left in an active job, the session closed in the same
     write.
   - `IDX_END {broken?, detail?, cause?}` — the content script finished by itself; with a URL in
     `requesting` or with `broken` (the tab left the property, a page failure) — a break; `detail` is
     the dialog text written with `outcome_unknown`; `cause` (2026-12-20, FR-IDX-9) is what the break
     writes to `Job.interruptedBy` for the panel's banner: `left_page`, `no_outcome`, `unknown_dialog`,
     `dialog_open`, `page_error` (an unknown code is dropped).
   - Storage full (FR-JOB-6): `IDX_START`, `IDX_NEXT`, `IDX_REQUESTING` → `storage_full`; the outcome of
     a click already made (`IDX_RESULT`) is written, with `more: false`.
   - **A refusal closes the session** (ADR-0009 p. 4): the content script sends nothing after any
     refusal, so the refusals of `IDX_NEXT`/`IDX_REQUESTING` (`storage_full`, `item_not_queued`) and of
     `IDX_RESULT` (`item_not_requesting` — the offered URL was skipped by a cancel) close the session in
     the same transaction; with a click waiting for its outcome — a break. Refusals about another offer
     (`item_not_offered`, `bad_outcome`) do not touch the session: they are not about its current URL
     (`item_not_offered` is checked before `storage_full`). If the message's own write exhausted the
     quota, its transaction rolls back entirely — the session ends in a separate transaction; if that
     fails too, the abandoned-session check closes it (p. 5).
   - After storage is freed, the active indexing job is left without a session: the user continues it
     from the tab — the panel shows such a job with Resume (M6.2b).
   - A tab closed while its `IDX_START` is reading the pause settings gets no session: the background
     remembers closed tabs, and `start` checks that first thing in its transaction.
5. **A break** (FR-IDX-7, -9, -9a): the session's tab closed (`tabs.onRemoved` — without the `tabs`
   permission), the session abandoned (checked on every engine pulse and every message),
   `IDX_NEXT`/`IDX_END` with a URL in `requesting`, a new `IDX_START` from the same tab → in one
   transaction: the session record is deleted, its `requesting` → `outcome_unknown`, `queued` ones stay;
   an `active` job → `interrupted` if it had `queued` or `requesting` URLs (a tab closed after the last
   outcome does not spoil the job); the job records why (`interruptedBy`: `tab_closed`, `tab_reloaded`,
   `no_answer`, or the content script's `cause`). Deleting a job also deletes its session — the profile is not left
   busy. A job with a URL in `requesting` is not deleted (`job_requesting`): the click may already have
   happened, and its outcome or `outcome_unknown` must land in the record — otherwise the same URL could
   be requested again without anyone knowing.
6. **Actions on `outcome_unknown`** from the panel — for one item or for all such items in the job:
   Mark as requested → `requested`, retry → `queued`, Skip → `skipped`. A wrong list of items is
   rejected, not widened to "all"; retry in a cancelled job is rejected. The panel always sends the list
   and `seen` — the `updatedAt` of each URL as it showed it; a URL with a different `updatedAt` (it broke
   again) is skipped: a decision is not carried over to an outcome the user has not seen. "Retry errors"
   on an indexing job queues `error`/`quota` again, but not `outcome_unknown` (FR-IDX-10). Cancel:
   `queued` → `skipped` (FR-IDX-6); `requesting` waits for its outcome — the click may already have
   happened; a job with a URL in `requesting` is not deleted by history eviction (FR-JOB-6).
7. **Out of scope:** what starts the session — choosing the GSC tab, the property of the open tab
   (FR-IDX-3), the page self-check; the pause between URLs (FR-SET-4) — decided in
   [ADR-0009](0009-indexing-start.md) (`IDX_START` carries the property and returns the pauses, `IDX_END`
   carries the break flag, `error` pauses the job — except a "try again later" refusal before the third
   in a row).

## Consequences
- The loop is tested with mocked messages before the selectors exist.
- No `tabs` permission is needed: `tabs.onRemoved` gives the tab id without it; the tab's URL is not
  read.
- A tab leaving the property is seen only as an abandoned session — after up to 3 min instead of 1.
- The `tabs.onRemoved` listener wakes the service worker whenever any browser tab closes. The check
  itself reads only the session record, but a cold worker start runs the full startup, which calls
  `tick()`: job steps that are due run right away (with their network requests) — earlier than the
  next alarms pulse, but no more than would have been done anyway.
- Panel: Resume on `paused` and `interrupted` only sets `active`; the work is started by the content
  script (`IDX_START`). Until it exists (M1.4 snapshots), an active indexing job without a session looks
  "running" — what to show instead is decided together with the content script (resolved in ADR-0009
  p. 8: the `live` flag). A cancelled job is not
  turned back on (`setControl` refuses), and `JOB_CONTROL` accepts only `active`/`paused`.
- Live run: indexing in a hidden tab longer than 5 min does not break; closing the tab → `interrupted`
  at once.
