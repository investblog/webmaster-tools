---
type: decision
status: active
tags: [indexing, gsc, content-script, validation]
project: webmaster-tools
---

# ADR-0010: A job with a reason, and "Validate fix" at the end (FR-IDX-2a, FR-IDX-12)

**Status: accepted 2026-12-13, refined during implementation (M6.4c, by the agent: the `due`
conditions, "not ready", the guard between jobs)** (by the agent; what is needed was decided by the
maintainer: URLs from the reason's report, the validation once the loop has reached the end, only the
two reasons "… – currently not indexed"). Facts —
[gsc-ui.md](../research/gsc-ui.md#reason-page-and-validate-fix-read-only-2026-12-13).

## Context

The use case: submit the URLs of the reason "Crawled – currently not indexed" or "Discovered –
currently not indexed" for indexing, and at the end press "Validate fix" on that reason. The quota
(~10 requests a day) stretches the job over days: 114 URLs take about two weeks with pauses and
resumes. Per Google's help, the button must not be pressed again until the validation has finished (up
to ~2 weeks): a second click is a mistake that cannot be undone. GSC's response to the click has not
been captured.

## Decision

1. **The reason is identified by `item_key`, not by text.** Two keys are known: `CAMYFyAC` (Crawled) and
   `CAMYFiAC` (Discovered). A job with a reason keeps `params.reason` (the key) next to
   `params.resource`. From the tab, the key comes from the reason page's address. From an export file —
   from the `Issue` name, matched against the four known ones (English/Russian); the user confirms it in
   the preview. Otherwise the file gives only URLs, and the job runs without the validation at the end.
2. **The validation is a step of the job, not of the URL session.** Its state lives in the job record:
   `validation: {state, at, tabId?, offerId?, detail?}`. Possible `state` values: `due`, `requesting`,
   `requested`, `outcome_unknown`, `skipped`.
   - **When `due`.** The background checks the condition in every transaction that may close the last
     URL: a URL outcome from the content script and a user decision on `outcome_unknown`. The condition:
     the job has a reason, there has been no validation yet, the job is not cancelled, every URL has a
     final outcome (`requested`, `not_in_property`, `invalid_url` or `skipped` — the user's Skip), and at
     least one is `requested`. All outcomes final but no `requested` → `skipped` at once ("nothing to
     validate"; for example, an export file run on another property — everything `not_in_property`).
   - **Job state** (FR-JOB-1): `due` and `requesting` → `running` (the job is not finished; with `due` it
     waits for Resume, with `requesting` it is going), `outcome_unknown` → `needs_review`; `requested`
     and `skipped` — the job is judged by its URLs.
   - **Deleting a job** with the validation in `requesting` is refused (`job_requesting`), as with a URL
     in `requesting`. History eviction does not touch such a job, even a cancelled one.
   - **Cancelling a job** with the validation in `due` turns it into `skipped`; in `requesting` it waits
     for the outcome.
3. **Going to the reason page — a full load.** Navigation inside the console does not reload the
   document, but the report rows carry no key, and their text is localised. So after the answer
   `IDX_RESULT {more: false, validate: <key>}` the content script puts the `jobId` into the tab's
   `sessionStorage` and calls `location.assign` on
   `[/u/<N>]/search-console/index/drilldown?resource_id=<property>&item_key=<key>`. The `/u/<N>/` prefix
   is taken from the tab's address. The URL session is already closed by then (`more: false`). `validate`
   comes only if `due` was set by this outcome and the job is active (a paused one waits for Resume).
   Before the navigation the tab's property is checked once more: the user may have moved to another
   property while the answer was on its way — then the tab stays and the validation stays `due`. A tab
   does one thing at a time (URL loop, validation step, navigation); a navigation that did not happen
   frees the tab. A load that started but did not replace the document within 60 s (the user stopped it)
   removes the mark and frees the tab as well.
4. **Starting the step.** The content script on the reason page sends **one** message on load —
   `IDX_VAL_ASK {jobId, resource, reason}` — and only if it put the `jobId` into `sessionStorage` itself
   before the navigation (the mark is removed when read; it also holds the time of the navigation and the
   `/u/<N>/` account — a mark older than 60 s, for example from a stopped load and a later visit to the
   page, or read under another Google account, does not start the step). This is the only exception to
   "the content script only listens" (ADR-0009 p. 2). The background answers `{offerId}` only if all
   hold:
   - job `jobId` with this property and key, the validation in `due`, the job active;
   - the tab is the one recorded in `validation.tabId`.

   Otherwise the answer is `null`, and the content script does nothing. The background writes `tabId`:
   on `due` from the loop — the session's tab; on Resume in the panel — the active tab, and then the panel
   sends it `IDX_VAL_RUN {jobId, resource, reason}`; the content script navigates to the reason page as
   in p. 3 (always a full load — a fresh document). A new `offerId` is issued with every answer; the
   previous one is not accepted after that. The step's messages start with `IDX_` — the sender filter
   lets only those through from console tabs.
5. **The click — as for a URL (ADR-0009 p. 4).**
   - **Page check:** the address is the job's property and key; the interface language is English or
     Russian (otherwise the button text cannot be recognised). The block is exactly one visible
     `c-wiz[jscontroller="ePAqBe"]` whose `data-p` starts with the property and names exactly one reason
     key — the job's key; no dialog is open over the page; the block holds exactly one visible button
     `[jsname="xvvmAb"]`, with the text «VALIDATE FIX» / «ПРОВЕРИТЬ ИСПРАВЛЕНИЕ» and
     `aria-disabled="false"`. The page title is not checked: its markup has not been captured (the `h1`
     is empty in the snapshot).
   - **Not ready ≠ skipped.** The block did not appear within the wait, is not tied to the address, or the
     language differs → `IDX_VAL_RESULT not_ready`: the validation stays `due` with the reason text, but
     without a tab — only Resume gives it out again (the page's scripts can also see the mark in
     `sessionStorage`). Readiness noticed after more than 30 s of waiting (the tab woke up late) is also
     "not ready". `skipped` — only when the tied block is found but the button is missing, there is more
     than one, its text differs or it is inactive: that is what "validation already running / passed"
     looks like.
   - **Write before the click:** `IDX_VAL_REQUESTING {jobId, offerId}`. The background writes
     `requesting` only from `due` (and not when storage is full). After the confirmation the page is
     checked again, then the click. A confirmation that arrives more than 60 s after the request (the tab
     was frozen) gives no click: by then the background may have considered the step abandoned.
   - **Outcome:** `IDX_VAL_RESULT {jobId, offerId, outcome, detail?}`. A recognised response →
     `requested`; anything else (a dialog, silence, the tab leaving) → `outcome_unknown` with the text.
     While GSC's response has not been captured, there are no recognised responses: every click ends in
     `outcome_unknown` with the dialog text, if there was one. *(2026-12-25: captured live in English — no
     dialog, the block turns into "Validation Started · Started: <date>" without its button; that block is
     recognised → `requested` (`VALIDATION_STARTED_TEXT`, snapshot `validation-started.html`). Russian is
     not captured: there every click still ends in `outcome_unknown`.)* The dialog is read while the tab is on the
     reason page: once it leaves, the observation ends, and a dialog text from another page is not taken.
     Closing the tab, or more than 3 min of silence in `requesting` → `outcome_unknown`: the engine's
     pulse sees it (a sweep of the job records, as for an abandoned session), and so does the tab close.
     An outcome after that is refused.
   - **No repeat:** the background does not move `requested`, `outcome_unknown` or `skipped` to
     `requesting`. Only the user closes `outcome_unknown`: "Validation requested" → `requested`, "Skip
     validation" → `skipped`. The user can also skip `due`. There is no "press again" button.
   - **Guard between jobs.** The rest of a reason's list (FR-IDX-2a) goes into the next job with the
     same reason, and its validation at the end is the normal path. What the block shows after the click
     has not been captured, so the background remembers every move to `requesting` by the (property,
     key) pair — in a separate record that history eviction does not remove — for **30 days** (Google:
     a validation usually takes up to ~2 weeks). While that record is fresh, another job's validation of
     the same pair becomes `skipped` ("a validation of this reason was requested lately") — both when
     `due` is set and in the `requesting` transaction. Pressing again earlier is possible only by hand
     in GSC.
6. **No indexing session is needed:** the step is one click on one page, and the `offerId` in the job
   record alone makes it unique. While a URL session of the same job is alive, the step does not start:
   `due` is set only when no URLs are left.

## Consequences

- GSC's response to the click has not been captured, so until the first agreed run every click ends in
  `outcome_unknown`. Plan: one validation on a test property with recording prepared, then a first
  automatic run on a second reason, then a full loop on a second property. Each with the maintainer's
  separate consent.
- *(Resolved 2026-12-13, see ADR-0009 p. 4.5: the quota dialog is captured and recognised —
  `QUOTA_TITLES` in `selectors.ts`.)* Originally: Google's quota dialog has not been captured, and a job with a reason runs for days. Until the dialog
  is recognised, every day ends in `outcome_unknown` + `interrupted`. Capturing the quota dialog is a
  precondition for a full live loop.
- The reason block in the "Started" / "Passed" state was not found: "already running" is recognised as
  "no button, or a different text" → `skipped`. We will not recognise each state separately until we
  capture it.
- Google's help limits fixes to reasons whose source is "Website", while these two reasons have the
  source "Google systems", even though they have the button. What Google does with such a validation is
  unknown.
- More than 1,000 rows in the table have not been seen. The preview shows the number of table rows;
  "Affected pages" is not read — its markup has not been captured (clarified 2026-12-13, FR-IDX-2a).
- **Clarification 2026-12-13 (maintainer):** a job with a reason does not take all rows of the table,
  but the first 100 — as an ordinary job does. With a quota of ~10 requests a day, 1,000 URLs is ~100
  days, and the validation at the end would slip by months. There is still one validation, at the end of
  the job (p. 2); for the next job on the same reason it is most likely already running → `skipped`.
