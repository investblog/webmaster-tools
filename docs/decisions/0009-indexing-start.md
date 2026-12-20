---
type: decision
status: active
tags: [indexing, gsc, content-script, panel]
project: webmaster-tools
---

# ADR-0009: Starting indexing and the loop on the GSC page (FR-IDX-3…9)

**Status: accepted 2026-12-13** (by the agent, without the maintainer). Closes p. 7 of
[ADR-0008](0008-indexing-session.md): what starts the session and how the content script runs the
loop. The message protocol with the background is ADR-0008; this ADR only extends it.

## Context
- Page facts: [gsc-ui.md](../research/gsc-ui.md). The property exists only in the tab's address
  (`resource_id`). A URL inspection starts by typing into the field and pressing Enter; programmatic
  input (`input` + `keydown` Enter) starts it just like manual input: verified live 2026-12-13, the
  navigation takes 1.6–2.2 s. Every inspection has a new `id` in the address. The full inspected URL is
  in the result header.
- For a second Google account, console addresses start with `/u/<N>/` (`/u/1/search-console?…`, seen
  live). The pattern `…/search-console/*` would match neither the Overview (`/search-console?…`, no
  `/`) nor `/u/1/…`.
- The panel sees the tab only through the extension: without the `tabs` permission the tab's address
  cannot be read (Chrome, MDN `tabs.Tab.url`), but `tabs.query` does return the active tab's `id`.
- The quota dialog and the request error dialogs have not been captured (U-10). The button press seen
  live was a trusted DevTools click; a synthetic click from the content script is not yet verified.
  *Addendum 2026-12-13:* a panel run (with the maintainer's consent) — the synthetic click and input from
  the content script work, the inspection `id` does not change during a request (10 requests in a row);
  the quota dialog was captured in en-GB and ru (p. 4.5,
  [facts](../research/gsc-ui.md#quota-live-panel-run-2026-12-13)).

## Decision
1. **The content script** is declared in the manifest on `https://search.google.com/search-console*`
   and `https://search.google.com/u/*/search-console*` (a pattern's path also matches the query string —
   MDN, Match patterns). It only listens: without a command from the panel it does nothing on the page.
   The background accepts `IDX_*` from the same addresses (sender filter), the inspection page from
   `/u/<N>/` too.
2. **Panel → tab:** the active tab of the current window (`tabs.query`), commands through
   `tabs.sendMessage`; no `tabs` permission needed. No answer — this tab is not GSC (ask to open the
   property in GSC). The content script accepts commands only from its own extension and not from a tab
   (`sender.id`, no `sender.tab`).
   - `IDX_PROBE` → the start check (FR-IDX-4) and the tab's property. The panel shows the property and
     enables Start only when the check passed.
   - `IDX_RUN {jobId}` → the content script repeats the check and opens a session; the answer is
     "started" or a refusal code; after that the loop runs by itself.
3. **The property belongs to the job:** an indexing `JOB_CREATE` carries `resource` (from the
   `IDX_PROBE` answer); the background checks its form and keeps it in `params.resource`.
   `IDX_START {jobId, resource}`: a different tab property → refusal `resource_mismatch` (FR-IDX-9:
   continuing happens on the same property). The `IDX_START` answer carries the pauses from the settings
   at start time (`pauseMinSec`, `pauseMaxSec`, FR-SET-4): the content script does not read
   `storage.local`.
4. **The per-URL loop** (FR-IDX-5); every wait is measured by the clock, not by the number of ticks (in
   a hidden tab the timer fires once a minute):
   1. URL outside the property → `not_in_property`, address not `http(s)` → `invalid_url`, without
      input.
   2. The tab's property has changed → the session breaks (`IDX_END` with `broken`) → `interrupted`.
   3. A modal dialog open before the input → nothing is typed or clicked, the URL stays queued, the
      session breaks (`IDX_END` with `broken`). Input the URL and Enter. The result is ready when: the
      path is the inspection page, the `id` is new (not the one before the input), the property is the
      same, the header holds exactly this URL (compared as `new URL(x).href`), there is no modal dialog,
      and the visible request block belongs to **this** inspection: its `jsdata` holds the same `id`
      (`aHdXIe;<id>;`; the previous inspection's block keeps its own — seen live 2026-12-13). A modal
      dialog with progress — wait. Another modal dialog → `error: google_error` + its text; the dialog
      is not closed — a one-button dialog Google has never shown before could do anything. 3 min without
      a result → `error: timeout`. No block of this inspection, or no button → `error: ui_changed`
      (FR-IDX-4).
   4. `IDX_REQUESTING`; a refusal or an answer without `ok` — stop without a click. An answer that came
      after more than 15 s (the tab was frozen) — `IDX_HEARTBEAT` until an answer comes faster than
      15 s: the background may have broken the session meanwhile. After the confirmation **everything
      in p. 3 is checked again**; a mismatch → `error: ui_changed` (no click happened). A disabled
      button (`aria-disabled="true"`) — also `ui_changed`.
   5. Click. From here the outcome must not be guessed — the request may have reached Google: a success
      dialog (`check_circle` in the title, no progress, not an alert) → close it with its only button,
      `requested`; the dialog did not go away within 10 s → a break (`broken`), the queue intact —
      otherwise it would get in the way of the next URL. A dialog with progress — wait. Any other
      dialog, 3 min of silence, the tab leaving this inspection (another `id` or property) → `IDX_END`
      with the dialog text → `outcome_unknown`, the job `interrupted`; the dialog is not touched. Not
      `error`: "Retry errors" would request the URL a second time. **The quota dialog** (captured
      2026-12-13) is recognised only as a whole: an alert without progress, one visible `h2`, its only
      icon the leaf `error_outline`, the rest visible text leaves word for word from `selectors.ts`
      («Quota exceeded», «Quota Exceeded», «Квота превышена»), and the same text in the alert's `aria-label` → `quota` is
      written; after the write is confirmed, the dialog is closed with its only button if the same quota
      dialog is open on the same inspection (otherwise Resume in the same tab would run into the open
      dialog and break the session, the queue intact), and the job is `paused`. The same icon with
      another title, a quota title outside an alert, a language whose text was not captured — an
      unrecognised outcome as above: "Retry errors" puts `quota` back in the queue, and a
      misrecognition would cost a second request.
   6. Pause — random within the setting; on every wake-up the tab's property is checked: it changed — a
      break (`broken`), as in p. 4.2. The `IDX_RESULT` answer says whether URLs remain (`more`); none
      left (or the job no longer active) — the background closes the session in the same write, and the
      loop ends without a pause: the session does not hold the profile for up to an hour. An
      `IDX_REQUESTING` refusal (the job was paused after the URL was handed out) also closes the session
      on the background side: the loop sends nothing after a refusal.
5. **`error` pauses the job** (except a "try again later" refusal before the third in a row — below) and
   closes the session — like quota (FR-IDX-8). Page errors (`ui_changed`, `timeout`, an unknown dialog
   before the click) almost always repeat on every following URL: without a pause the loop would run
   through all 100 URLs against the user's account. After the click there is only one error — Google's
   recognised "try again later" refusal (since 2026-12-16): it can be temporary, so the next URL goes
   after 3 min, and the job pauses on the third refusal in a row (FR-IDX-8). Anything else after the
   click is an unrecognised `outcome_unknown` and a break (p. 4.5). A failure of the page itself (an
   exception) — `IDX_END` with `broken`: the job is `interrupted`. To go on — Resume; errors — "Retry
   errors".
6. **Heartbeat** — from every wait in the loop (polling the page every 0.5 s, the pause between URLs):
   15 s without an accepted message — `IDX_HEARTBEAT`. There is no separate timer: the loop waits only in
   these places. A refusal of any message (`session_lost` and others) — the loop stops at once, sends
   nothing more and clicks nothing. A dialog that is still changing is not read: the decision is taken
   once it has stayed the same for 1 s, and any intermediate state (progress, two dialogs, none) restarts
   the count. The background reads the pause settings before opening the session: a failed read does not
   leave the session without an owner. An indexing `JOB_CREATE` accepts only `http(s)` URLs, each once.
7. **Code:** the loop is `src/providers/google/automation/indexing-loop.ts` with the page (input, click),
   message sending, clock and randomness injected; input and click are in `page.ts`; the command filter
   and "one loop per tab" are in `commands.ts`; the content script entry point is thin. The click is one
   function: if Google does not accept a synthetic click, only that function changes.
8. **Panel** (added 2026-12-13, M6.2b). Commands go to one and the same tab: the active tab's `id` is
   taken once, and `IDX_PROBE` and `IDX_RUN` both go to it. No answer (`sendMessage` rejected or an empty
   answer) — no content script in this tab: open the property in GSC or reload the tab.
   - *Start:* the property shown in advance is for the eyes only; the probe at the moment of the click
     decides, and its property is compared with the one shown **at the moment of the click** (a probe
     answering in between may already have shown another): `IDX_PROBE` → `JOB_CREATE {resource}` →
     `IDX_RUN`. While the start is in progress the list is locked (field read-only, the file and Add
     buttons disabled), and while a file is being read, Start and picking another file are disabled
     (files are read one at a time). The job's URLs leave the list as soon as the job is created,
     whatever `IDX_RUN` answers: a second click would create a second job with the same URLs and a second
     request for each; URLs beyond 100 stay. An `IDX_RUN` refusal — "created, not started: reason", then
     Resume.
   - *Resume* (job card and the "interrupted" banner): probe → the tab's property = the job's
     `params.resource` → `JOB_CONTROL active`, only if the job is not active → `IDX_RUN`. The probe comes
     first: the wrong tab does not make a paused job active without a session. Without a tab — only
     `JOB_CONTROL`: (a) the job has a live session (`live`; a pause while Google answers a click) — its
     loop goes on in its own tab; `IDX_RUN` in another tab would get `session_busy`, while the job would
     still run there (Codex review); (b) no URLs in the queue (a pause after the last URL's error) — only
     the pause is lifted. `JOB_CONTROL` after the probe carries `seenAt` — the job's `updatedAt` the
     decision was based on: a job changed during the probe (paused again, continued elsewhere) is refused
     by the background with `job_changed` in the same transaction — a late Resume does not lift a new
     pause (Codex review, round 1). Every `control` change (panel, cancel, session pause, break) writes an
     `updatedAt` strictly greater than the previous one, even within the same millisecond — otherwise a
     pause and a resume in the same millisecond would share a version. A job deleted during the probe —
     `job_gone`, no start (round 2). The answer `running` (a loop is still going in this tab) is not an
     error if the job is `live` afterwards; otherwise it is reported. A Resume error from the banner is
     written above the list, as for the card: the banner disappears as soon as the job is active, and a
     late refusal from the tab would not land in it. Other job kinds resume as before, with one
     `JOB_CONTROL`.
   - *Session flag:* `JobSummary.live` — the session record names this job. Liveness is not recomputed
     here: an abandoned record is closed by the background sweep (`sweep`), and Resume on it would break
     it in `IDX_START` and get a refusal. A missing `current` also happens during the normal pause between
     URLs, so a separate flag is needed. Opening a session notifies the panels of the change. An `active`
     indexing job in the `running` state without `live` — "not running" and Resume instead of Pause (the
     same in the job details header); the FR-JOB-1 states do not change (it is a panel view, not a new
     state: eviction and `isFinished` are not affected).

## Consequences
- The loop and its invariants are tested on snapshots and mocked messages; a live run (3–5 URLs, with
  the maintainer's consent) checks the synthetic click and the dialogs missing from the snapshots.
- An indexing job is created only from a GSC tab that passed the check.
- An error on one URL stops the job: with page failures the user presses Resume more often, but the
  quota and the account are not spent for nothing.
- Quota in a language whose title was not captured looks like `outcome_unknown` with the dialog text in
  the log: the user sees the text and decides. The inspection `id` does not change during a request
  (verified live 2026-12-13).
- Panel — p. 2 and p. 8. Pressing Start or Resume sends indexing requests on behalf of the account
  owner: a live run only with the maintainer's consent for that run.
