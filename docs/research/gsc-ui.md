---
type: research
status: active
tags: [gsc, url-inspection, selectors, u-8, u-9, fr-idx-3, fr-idx-4]
project: webmaster-tools
---

# Search Console UI: URL Inspection (U-8, U-9), snapshots 2026-12-13

Source: search.google.com/search-console in Chrome, on a real account. Read-only work: URL inspection
through the search field, switching the language with the `hl` parameter, opening the property list.
"Test live URL" («Проверить страницу на сайте») was not pressed. "Request indexing" («Запросить
индексирование») was pressed **once**, with the site owner's consent, for the home page of a property
(already indexed) — see [Request indexing](#request-indexing-u-10-live-run-2026-12-13). The DOM
snapshots, anonymized (domains → `example.com`, paths → `/page-N/`, inspection `id` → `SYNTHETIC_ID`,
no `script`/`style`/`img`, `data-*`, `jslog`), are in [`test/fixtures/gsc/`](../../test/fixtures/gsc/).

## U-8: the property in the page address — closed

- The `resource_id` parameter is the property's `siteUrl` from the API, encoded with
  `encodeURIComponent`:
  - URL-prefix property: `resource_id=https%3A%2F%2Fexample.com%2F`;
  - Domain property: `resource_id=sc-domain%3Aexample.com`.

  Items of the property list have the same form (`data-resourceid="sc-domain:<host>"` /
  `"https://<host>/"`). So the property of a tab is
  `new URL(location.href).searchParams.get('resource_id')`, and it compares with `siteUrl` from
  `sites.list` without any conversion.
- The inspection field's label for a Domain property is `Inspect any URL in https://<host>/`, without
  `sc-domain:`. Moreover, in one open tab the label named a **different** property than `resource_id`
  (left over from the previous property; the SPA had not updated it). Take the property from the
  address only, never from interface text.
- The property's own page: `/search-console?resource_id=<siteUrl, encodeURIComponent>` with no path
  opens its "Overview" («Обзор»), checked 2026-12-21 on a Domain property (read-only; FR-IDX-8a).
- The URL inspection page: `/search-console/inspect?resource_id=…&id=<opaque id>`. `id` is not the URL
  itself but a 22-character token `[A-Za-z0-9_-]`; an inspection address cannot be built from a URL.
  The path `/search-console/inspect?…&id=<URL>` returns 404. **An inspection starts only by typing the
  URL into the search field** (`[role=search] input[role=combobox]`) and pressing Enter — as recorded
  in FR-IDX-5. Each inspection has its own `id`: the same home page got a different one on the next
  inspection. In the snapshots it is replaced with `SYNTHETIC_ID` both in addresses and in the `jsdata`
  attributes (`aHdXIe;<id>;…`) where the page also keeps it.
  An `id` once issued opens again by a direct link (checked with `&hl=ru`).
- Navigation inside the console is an SPA: the address changes without a reload
  (`/search-console?…` → `/search-console/inspect?…`), and the previous page ("Overview") stays in the
  DOM, hidden. The content script must look for elements among the visible ones and re-read
  `location` at every step.

## U-9: selectors and language — closed for the inspection page

- The structure of the inspection panel is the same in English and Russian: 214 elements with the same
  tag, `role`, `jsname` and `jscontroller` each (comparison of the `inspect-on-google` and
  `inspect-on-google-ru` snapshots). Language differences are only in text and `aria-label`.
- Anchor points (in both languages and in both states "on Google / not on Google"):

  | What | Structural marker |
  |---|---|
  | URL inspection field | `[role=search] input[role=combobox]` |
  | Page heading | visible `[role=heading][aria-level="1"]` |
  | Result area | `[role=main]` inside the inspection panel |
  | "Page changed?" block («Страница изменена?») with the request button | `c-wiz[jscontroller="a2cK7e"]` |
  | "Request indexing" button | `c-wiz[jscontroller="a2cK7e"] [role=button]` (a `div`, not a `button`; `aria-disabled`) |
  | Inspection outcome | Material ligature icon: `check_circle` — on Google, `info` — not on Google (the icon text is not translated) |
  | Loading | modal `[role=dialog]` "Retrieving data from Google Index" with a progress bar and "Cancel" |
  | URL outside the property | `[role=alertdialog]` "URL not in property", button "Dismiss" |

  `jscontroller` values are Google Wiz module names; they are more stable than classes but not
  promised. Classes are obfuscated (`cTsG4`, `IbfkTd`) and are not used in selectors.
- **Both states of the button are in the DOM at once:** "Request indexing" and "Request again", plus
  the text "Indexing requested". Only one is visible; obfuscated classes switch them, not attributes.
  The button's `aria-label` is glued from both texts (`Request indexingRequest again`). Therefore:
  - live, visibility is checked with `offsetParent` / `getClientRects()`;
  - in tests on snapshots (no stylesheets) visibility cannot be checked — the snapshots check only that
    the elements exist (the FR-IDX-4 self-check), not their state.
- Dialogs of the loop differ from the others by `aria-modal="true"` (the loading, request and outcome
  windows, the "not in property" alert). The always-visible navigation menu is also `[role=dialog]`,
  but `aria-modal="false"` (`aria-label="navigational drawer"` is not translated; read live, `hl=ru`);
  tooltips inside the result (`jsname="fwJshd"`) are `role="dialog"` without `aria-modal`. The result
  card has its own `check_circle` ("URL is on Google") — the success marker is looked for only inside
  the open modal window.
- The `check_circle` ligature is the same in the Russian snapshot (checked by text, not only by
  structure). The "URL not in property" alert («URL не относится к ресурсу») has the same structure in
  Russian as in English (17 elements, snapshot `inspect-not-in-property-ru.html`). The alert also
  appears on the "Overview" page, with no `id` in the address.
- Texts in `en` and `en-GB` differ ("Core Web Vitals" / "Core web vitals"): if a text is ever needed
  for the quota, both variants are needed.
- The `hl` parameter (`&hl=ru`, `&hl=en`) switches the language of one page without changing the
  account settings. Not used yet: a session works in the user's already open tab (FR-IDX-9a).
- Not recorded in this sheet but used by the code (`src/providers/google/automation/selectors.ts`): a
  dialog is "busy" while it holds a visible `[role=progressbar]`, and the "Validate fix" block is tied
  to its reason by its `data-p` attribute, which holds the property and the reason's `item_key`
  (`[13,"CAMYFyAC"]` in `drilldown-ru.html`).

## Request indexing (U-10), live run 2026-12-13

One request, English UI, home page of a URL-prefix property (already indexed). Time is measured from a
mark in the page to the `MutationObserver` event; "press" includes the tool's delay (a fraction of a
second).

| Step | What is seen | Time |
|---|---|---|
| Enter in the inspection field | modal `[role=dialog]` "Retrieving data from Google Index" (progress, "Cancel") | +0.3 s |
| Inspection result | visible heading "URL Inspection", path `/search-console/inspect` | +3.5 s |
| Press "Request indexing" | `[role=dialog]` "Testing if live URL can be indexed" | +2.6 s |
| | `[role=dialog]` "Submitting request" | +10.9 s |
| Outcome | `[role=dialog][aria-label="Indexing requested"]`: icon `check_circle`, "URL was added to a priority crawl queue. Submitting a page multiple times will not change its queue position or priority.", a link, button "Dismiss" | +11.4 s |

- Intermediate windows remove themselves from the DOM; only the outcome window stays. Their captions
  are text in the interface language; the success outcome is recognised without text — by the
  `check_circle` icon in the visible `[role=dialog]` (wrapper `jscontroller="dGzwdb"`). The close
  button is the dialog's only `button`. Snapshot: `request-indexing-requested.html`.
- After "Dismiss" there are no dialogs; the "Page changed?" block (`c-wiz[jscontroller="a2cK7e"]`) gets
  a state class (`Y6hxkf`, obfuscated): "✓ Indexing requested" and the "Request again" button are
  visible, "Page changed?" and "Request indexing" are hidden. Snapshot: `inspect-after-request.html`.
  Whether this state survives a new inspection of the same URL was not checked; it is not used as an
  "already requested" marker after an interruption (FR-IDX-7: the user decides).
- The live test Google runs by itself after the press took ~8 s — much less than the 1–2 min in
  FR-IDX-5; the 3 min timeout stays as a margin.
- The success window in the Russian interface was not captured in this run (it needs one more
  request); it is recognised by the icon, not by text — an assumption from the Russian result card,
  not a check. (The spec, U-10, records a successful run in the Russian UI on 2026-12-15; no snapshot
  of that window was taken.)
- The progress windows were not captured as snapshots — they are seen only in the recording of the
  live run; the tests for them are synthetic and labelled so.
- **Not captured:** windows of other request errors. The quota window was captured later — see the
  section below. A visible window after the press with no `check_circle`, no progress and not the quota
  window is an unrecognised outcome: `outcome_unknown` with the window's text, and the window is left
  alone ([ADR-0009](../decisions/0009-indexing-start.md) p. 4.5).

## Quota, live panel run 2026-12-13

A run of the panel with the site owner's consent, to measure the quota. A URL-prefix property
(`https://example.com/` below), URLs from the "Crawled – currently not indexed" report. Extension
reloaded, GSC tab reloaded; started with the side panel's "Start" button. Times are UTC+3.

| Job | Start | URLs | Outcome |
|---|---|---|---|
| 1 | 19:30:19 | 4 | 4 × `requested`, `done` |
| 2 | 19:33:24 | 11 | 6 × `requested`; the 7th — quota window (19:38:26) → `outcome_unknown` (the window was not recognised then), 4 queued, `interrupted` |
| 3 (`hl=ru`) | ~19:40 | 1 | quota window in Russian (19:40:38) → `outcome_unknown` |

- **Verified live:** probing the tab from the panel ("Property of the active tab"), "Start", typing the
  URL and a synthetic click from the content script; the inspection `id` does not change during the
  request; the outcome is written; GSC shows "Indexing requested" for the last URL. The loop path in the
  Russian interface (`hl=ru`) — up to and including the click and the quota window.
- **Pace:** ~35–45 s per URL (inspection, request, the configured pause). Windows by step (en-GB):
  "Retrieving data from Google Index" → after 2 s "Testing if live URL can be indexed" → after 8 s
  "Submitting request" → after 1 s the outcome.
- **The quota window** is `div[role=alertdialog][aria-modal="true"]`, `aria-label` = the title; in the
  `h2` a leaf `<i aria-hidden="true">error_outline</i>` and a `<span>` with the title; body text; one
  button (`data-mdc-dialog-action="ok"`). No progress bar. Texts:
  - en-GB: "Quota exceeded" — "Sorry, we couldn't process this request because you've exceeded your
    daily quota. Please try submitting this again tomorrow.", button "Dismiss";
  - en (US, `lang=en`, captured 2026-12-20): "Quota Exceeded" — "Sorry--we couldn't process this request
    because you've exceeded your daily quota. Please try submitting this again tomorrow.", button
    "Dismiss". The title differs from en-GB only in the capital E; the match is exact, so both are listed;
  - ru: «Квота превышена» — «Мы не можем обработать этот запрос, так как вы превысили ежедневную
    квоту. Попробуйте повторно отправить его завтра.», button «Закрыть».
  Snapshots: `request-indexing-quota.html`, `request-indexing-quota-en-us.html`,
  `request-indexing-quota-ru.html`.
- **The refusal comes at submission, after the live test:** in the ru run «Проверяется возможность
  индексации URL» ("Testing if live URL can be indexed") took 31 s, then «Отправка запроса»
  ("Submitting request") and right away the quota window. The request was not taken ("couldn't
  process") — the URL can go back to the queue.
- **Size:** successful requests on the property within one day — 11 (one manual at 12:10 and 10 from the
  panel); the 12th was refused. This is a lower bound, assuming no other requests were made on that
  property that day. The manual request and the run fall into the same day both in Pacific time and in a
  rolling 24 h — the reset window cannot be determined.
- The `error_outline` icon is not used in "URL not in property" (that alert has no icon) — but it is
  Material's general error icon, so the quota is recognised only by the title together with the alert
  role and the icon.
- **The quota window has no marker other than its title** (checked 2026-12-19 against the original,
  uncleaned snapshot of the window from 2026-12-13): the `alertdialog` itself has no `jslog`, `data-*`
  or `jscontroller`; the markup of the quota window and of "Oops! Something went wrong" is identical
  character for character (classes `uW2Fw-P5QLlc`, `jsname="rZHESd"`, button
  `data-mdc-dialog-action="ok"`); only the texts differ. Google's help on the quota does not describe
  the markup. So in a language whose title was not captured, the quota window is an unrecognised
  outcome (FR-IDX-8).
- **Not checked:** whether the quota counts per property or per account — a second property could not be
  opened in this Google account ("no access" both as a Domain and as a URL-prefix property; read-only);
  when the quota resets; the title in `en-US`; the success window in ru.

## The "Oops! Something went wrong" window (Firefox, 2026-12-16)
- **Where:** a panel run in Firefox 161 (Portable), a URL-prefix property, en-GB interface, a URL from
  "Crawled – currently not indexed". After clicking "Request indexing" — a window with a red header and
  a `!` in a circle: title "Oops! Something went wrong", text "We had a problem submitting your indexing
  request. Please try again later.", one button "Dismiss". In meaning — the request was not taken.
  **Markup** (the alert's outer HTML, copied from the page) — the same as the quota window's:
  `div[role=alertdialog][aria-modal="true"]`, `aria-label` = the title, in the `h2` a leaf
  `<i aria-hidden="true">error_outline</i>` and a `<span>` with the title, body text in a `div`, one
  button (`data-mdc-dialog-action="ok"`). Snapshot: `request-indexing-refused.html`.
- **Extension:** until 2026-12-16 the window was not recognised → the URL became `outcome_unknown`, the
  session ended, the window stayed open (as happened in this run; no extension errors in the page
  console). Now it is recognised like the quota, by `REFUSED_TITLES` (FR-IDX-8) → the URL becomes
  `error` (`google_refused: …`), the window is closed, the next URL comes after 3 min; the job pauses
  after three refusals in a row. The Russian title has not been captured.
- **Lead:** on the request the page loads reCAPTCHA (`recaptcha__en_gb.js`), and Firefox logs from it
  "Fingerprinting Protection is altering screen.availWidth and screen.availHeight". Hypothesis: the
  request is checked by an invisible reCAPTCHA, Firefox's fingerprinting protection spoils the score,
  and Google refuses. **Not proven:** on forums the same window also comes from a temporary Google
  failure ([thread in Google's help](https://support.google.com/webmasters/thread/67576427)). In Chrome,
  11 requests (2026-12-13, 2026-12-15) never showed this window.
- **Temporary (same run, continued):** refusal on the 1st URL (01:42:51 → 01:43:04) and on the 2nd
  (01:48:33 → 01:48:47), then in **the same Firefox** "Indexing requested" on the 3rd (01:50:24), 4th
  (01:51:43) and 5th (01:52) URL. This weakens the fingerprinting hypothesis: it did not block the
  following requests. More likely a temporary refusal by Google — as the help thread says.

## GSC's answer to "Validate fix" (Chrome, 2026-12-25)
- **Where:** a panel run, a domain property, `lang=en`, "Crawled – currently not indexed"; one URL of the
  reason requested (accepted), then the step pressed "Validate fix" (the maintainer's go-ahead for that run).
- **What GSC showed:** no dialog. Within seconds the reason's block (`c-wiz[jscontroller="ePAqBe"]`, the same
  `data-p` with the property and `[13,"<key>"]`, its last field `1` instead of `true`) holds no "Validate fix"
  button (`[jsname="xvvmAb"]`) but "Validation Started", "Started: 12/25/26" and a "see details" button
  (`jsname="ihNx6"`); the block's icon is an icon-font glyph in the text. Snapshot `validation-started.html`.
- **Not seen:** the Russian text of the same block; a refusal (a reason with nothing to validate).

## "Indexing request rejected" (Chrome, 2026-12-24)
- **Where:** a panel run in Chrome (extension 1.0.0), a domain property, `lang=en`, the job made from the
  "Crawled – currently not indexed" reason page ("URLs from the reason page", 8 URLs). The first URL, a
  real page of the site: the inspection showed "URL is not on Google", page fetch successful, indexing
  allowed. After "Request indexing" — "Testing if live URL can be indexed", then an alert: title
  "Indexing request rejected", text "During live testing, indexing issues were detected with the URL",
  two buttons "Dismiss" and "View live test". In meaning — Google tested this URL and did not take the
  request.
  **Markup** (the alert's outer HTML, read from the page): the same shape as the quota and "Oops" windows —
  `div[role=alertdialog][aria-modal="true"]`, `aria-label` = the title, in the `h2` a leaf
  `<i aria-hidden="true">error_outline</i>` and a `<span>` with the title, body text in a `div` — but two
  buttons: "Dismiss" with `data-mdc-dialog-action="ok"`, "View live test" with another action
  (`BLycXd`). Snapshot: `request-indexing-rejected.html`.
- **Extension:** 1.0.0 did not recognise it → the URL became `outcome_unknown`, the job `interrupted` with
  7 URLs waiting, the window left open. Now it is recognised by `REJECTED_TITLES` (FR-IDX-8) → `error`
  (`google_rejected: …`), closed with the `ok` button, the job goes on; not one of the refusals in a row.
  Competitor Wizweb treats it as an error and goes on ([comparison](competitors.md#code-of-v17-reviewed-2026-12-16)).
  The Russian title has not been captured. Open: whether a rejected request counts against the quota.

## For the loop: input, the inspected URL, account addresses (read-only, 2026-12-13)

- **Programmatic input starts an inspection:** the field's value set through the
  `HTMLInputElement.value` setter, an `input` event, then `keydown`/`keypress`/`keyup` Enter (untrusted)
  → navigation to `/search-console/inspect?…&id=<new>` in 1.6 s (home page) and 2.2 s (a long URL with a
  query that does not exist on the site). Tested from the page's main world (DevTools), not from the
  content script's isolated world.
- **The inspected URL is in the result header:** the visible `[jscontroller="S73FSb"]` (one on the
  visible inspection page), and in it `[jsname="us8Fnf"]` — the full URL as text (the element itself is
  hidden; a button next to it toggles "full or shortened"). For a ~150-character URL with a path and a
  query string the text matched the typed one character for character. Snapshot:
  `inspect-url-header.html`.
- **The request block is tied to the inspection:** inside `c-wiz[jscontroller="a2cK7e"]` there is a
  `jsdata` with `aHdXIe;<inspection id from the address>;`. After a second inspection the DOM holds two
  blocks: a hidden one with the earlier `id` and a visible one with the new one (two inspections in a
  row, 2.2 and 2.5 s). The `S73FSb` header has no such `jsdata`.
- **A second Google account:** console addresses start with `/u/<N>/` — `/u/1/search-console?…`, links
  inside are `/u/1/search-console/…`. The property is the same `resource_id` parameter (after navigation
  it was unencoded in the address; `URLSearchParams` reads both forms).

## Reason page and "Validate fix" (read-only, 2026-12-13)

Two reasons captured on two properties (property A, English; property B in a second account, Russian).
The button was not pressed: what happens after pressing it was not captured.

- **Address:** `[/u/<N>]/search-console/index/drilldown?resource_id=<property>&item_key=<key>`. The key
  belongs to the reason and is the same across properties and languages:
  | Reason | `item_key` | English | Russian |
  |---|---|---|---|
  | crawled, not indexed | `CAMYFyAC` | Crawled - currently not indexed | Страница просканирована, но пока не проиндексирована |
  | discovered, not indexed | `CAMYFiAC` | Discovered – currently not indexed | Обнаружена, не проиндексирована |

  Rows of the "Page indexing" report («Индексирование страниц») are `tr[data-rowid]` with
  `jsaction="click:…"`, with no key in the markup: the key is seen only in the address after navigation.
- **Button:** `[jsname="xvvmAb"]` with the text "VALIDATE FIX" / «ПРОВЕРИТЬ ИСПРАВЛЕНИЕ»,
  `aria-disabled="false"`, inside `c-wiz[jscontroller="ePAqBe"]` next to "Finished fixing?" /
  «Устранена ли проблема?» and "First detected" / «Дата выявления». Both reasons have the source "Google
  systems" / «Системы Google», yet the button is active. Google's help says: "you can fix only issues
  where the source is listed as 'Website'"
  ([Page indexing report](https://support.google.com/webmasters/answer/7440203?hl=en)). The validation
  state of every reason on both properties is "Not started"; no block in another state was found.
- **Help on validation** (same page): "Do not click Validate fix again until validation has succeeded or
  failed"; "Validation typically takes up to about two weeks"; "You will receive a notification when
  validation succeeds or fails"; states "Not started", "Started", "Looking good", "Passed", "N/A",
  "Failed"; the examples table "is limited to 1,000 rows" and "does not necessarily show all URLs with
  that issue".
- **URL table:** all rows are in the DOM at once; only the rows of the current page are visible (114 rows
  in the DOM at «1–10 из 114»; 35 at "1-10 of 35"). The URL cell is `tr[data-rowid] td[data-string-value]`;
  **the attribute is lower-cased** (a sort key: `…/?wmc-currency=eur` while the cell shows `…=EUR`, live
  2026-12-25, an English console) — the URL as it is, is the cell's text (and its first `[title]`), next to
  the icon-font glyphs of the row's buttons (private-use code points in the text). Rows per page: 5, 10, 25, 50, 100, 250, 500. More
  than 1000 rows were never seen — not checked.
- **Navigation inside the console does not reload the document:** a mark set on `window` survived a
  click on a reason row and on an `<a>` link in the navigation (single-page app). A full load of an
  address (`location.assign`) is a reload: the content script starts over.
- **Export** ("Export" («Экспортировать») → "Download CSV" / "Download Excel"; "Google Sheets" not
  looked at):
  - CSV is a **ZIP** (`PK`): `Chart.csv` (`Date,Affected pages`), `Table.csv` (`URL,Last crawled`; "N/A"
    → `1970-01-01`), `Metadata.csv` (`Property,Value` / `Sitemap,All known pages` /
    `Issue,<reason name>`);
  - Excel is **XLSX** (Apache POI): sheets `Chart`, `Table`, `Metadata` with the same columns, strings in
    `xl/sharedStrings.xml`;
  - the reason name in `Issue` is in the interface language; the property is not in the file;
  - **file names and keys are in the interface language too** ("Download CSV" export, German interface,
    2026-12-19): `Diagramm.csv` (`Datum,Betroffene Seiten`), `Tabelle.csv` (`URL,Zuletzt gecrawlt`),
    `Metadaten.csv` (`Property,Wert` / `Sitemap,Alle bekannten Seiten` / `Problem,<reason>`); the `URL`
    header stayed English. A Russian export was not checked for names.
- **Unpacking without a library:** `DecompressionStream` accepts `"deflate-raw"` and is marked by MDN
  "Baseline: Widely available … since May 2023"
  ([MDN](https://developer.mozilla.org/en-US/docs/Web/API/DecompressionStream/DecompressionStream));
  browser versions from the compatibility table were not taken.

## The report's filter in item_key (read only, 2026-12-29)

One property, English interface, the filter above the chart of the "Page indexing" report switched by
hand; nothing else was pressed.

- **On the report** the filter is in the address: `&pages=ALL_URLS`, `ALL_SUBMITTED_URLS`,
  `ALL_NON_SUBMITTED_URLS`, or `&pages=SITEMAP&sitemap=<sitemap URL>`. The options are "All known
  pages", "All submitted pages", "Unsubmitted pages only" and each submitted sitemap's URL
  (`[role=option]` with `data-value` = the value above or the sitemap URL).
- **On a reason page** there is no filter parameter: the filter is inside `item_key`. Decoded
  (base64url), the key is a protobuf message: field 1 — the filter (3 all known, 2 all submitted,
  4 unsubmitted only, 1 one sitemap), field 2 — the sitemap URL (only with 1), field 3 — the reason
  (`0x17` crawled, `0x16` discovered), field 4 — `2`. "Crawled - currently not indexed":

  | Filter | `item_key` | bytes |
  |---|---|---|
  | All known pages | `CAMYFyAC` | `08 03 18 17 20 02` |
  | All submitted pages | `CAIYFyAC` | `08 02 18 17 20 02` |
  | Unsubmitted pages only | `CAQYFyAC` | `08 04 18 17 20 02` |
  | one sitemap | `CAESJGh0dHBz…bWwYFyAC` | `08 01 12 <len> <sitemap URL> 18 17 20 02` |

  The bytes of the other keys were read from the addresses GSC itself navigated to; the field meanings
  are inferred from them, not documented by Google.
- A reload of a filtered reason page keeps the filter (it is the address), and the visible "Validate
  fix" block carries the filtered key in its `data-p` (`[13,"<filtered key>"]`): what a validation
  started there covers was not checked.
- With the sitemap filter the property had 1 "Crawled" URL instead of 9: the other 8 were not in the
  sitemap.

## Snapshots

| File | State |
|---|---|
| `inspect-on-google.html` | URL is on Google, English (`en-GB`) |
| `inspect-on-google-ru.html` | the same, Russian |
| `inspect-not-on-google.html` | URL is not on Google ("URL is unknown to Google"), English |
| `inspect-not-in-property.html` | alert "URL not in property", English |
| `inspect-not-in-property-ru.html` | alert «URL не относится к ресурсу», Russian |
| `request-indexing-requested.html` | outcome dialog "Indexing requested", English |
| `request-indexing-quota.html` | quota alert "Quota exceeded", English (`en-GB`) |
| `request-indexing-quota-en-us.html` | quota alert "Quota Exceeded", English (`en`, US) |
| `request-indexing-quota-ru.html` | quota alert «Квота превышена», Russian |
| `request-indexing-refused.html` | refusal alert "Oops! Something went wrong", English (`en-GB`, Firefox) |
| `request-indexing-rejected.html` | alert "Indexing request rejected" after the live test, English (`en`, Chrome), two buttons |
| `validation-started.html` | the reason's "Validate fix" block seconds after the click, "Validation Started", English (`en`, Chrome); the property replaced by example.com |
| `inspect-after-request.html` | the panel after "Dismiss": "✓ Indexing requested", "Request again" |
| `inspect-url-header.html` | inspection result header: the inspected URL (`[jsname="us8Fnf"]`) |
| `drilldown-ru.html` | reason page, Russian: heading, the "Validate fix" block, 3 table rows |
| `export-drilldown-csv.zip` | "Download CSV" of the Discovered reason: ZIP with `Chart.csv` (numbers zeroed), `Table.csv`, `Metadata.csv` |
| `export-drilldown.xlsx` | "Download Excel" of the same reason (chart numbers zeroed) |
