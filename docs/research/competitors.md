---
type: research
status: active
tags: [competitors, gsc, chrome-web-store]
project: webmaster-tools
---

# Competitors in the Chrome Web Store (as of 2026-12-10)

Source: Chrome Web Store listings and search ("search console bulk"), viewed 2026-12-10.

## Google Search Console – Bulk URL Indexing Tool (Wizweb IT Solutions)

`chromewebstore.google.com/detail/dhhdciajlbflddddbcdgjdocogecllkg` · v1.7, updated 2026-10-08 ·
~1K users · rating 2.9 (7 ratings) · English only.

Automates the "URL Inspection → Request indexing" chain in the GSC interface for a list of URLs. It uses
no official API — it clicks in an open Search Console tab.

- URL queue: paste a list or import CSV/TSV/TXT (a sample file is provided);
- pause / resume; the queue and the report are kept;
- live progress "X of Y", the current URL, counters, a timestamped action log;
- waits for Google's real answer (a live URL test takes 1–2 minutes);
- checks that the URL belongs to the open property;
- random delays between requests, stops when the daily quota is exhausted;
- "Retry errors" — put failed URLs back into the queue;
- a report with status and reason (quota, rejected, already on Google), CSV export;
- works in the background while the GSC tab is open.

### Code of v1.7 (reviewed 2026-12-16)

The public package from the Web Store (`clients2.google.com/service/update2/crx`), MV3: `content.js`
(25 KB, the whole loop), `popup.js` (queue, report), `background.js` (empty). No build step; the code
reads as is.

- **Loop:** types into the field `input[aria-label*="Inspect any URL"]`, Enter; waits for the address to
  change or the previous button to disappear, then for a button with the text "request indexing" /
  "request again", the same one on two polls in a row; clicks; waits up to 4 min for a window. Inspection
  timeout 90 s. Pause 20–30 s, not configurable.
- **Windows are recognised by a regex over `aria-label` or the first 600 characters of text**
  (`/quota/i`, `/indexing request rejected/i`, `/indexing requested/i`, `/not in property/i`,
  `/something went wrong/i`; "busy" — `/testing if live url|retrieving data from google/i`). Candidates
  include any `div[aria-label]`. English interface only.
- **Outcomes:** "Indexing requested" → done; quota → the URL goes back to the queue, the domain is blocked
  for 24 h, the queue goes on with other domains; **"Indexing request rejected"**, "Oops", "not in
  property" and 4 min of silence → error, the loop moves to the next URL. "Retry errors" puts every error
  back into the queue, including silence after a click.
- **Interruption:** the URL being processed (`currentUrl`) goes back to the queue on the next start — even
  if the click already happened.
- **Leftover windows** are closed before the next URL (button `ok` / Dismiss / the only one).

Comparison with this extension (FR-IDX-5…8):

| | Wizweb 1.7 | This extension |
|---|---|---|
| Recognising a window | substring of the text | the whole title + icon + `aria-label` |
| GSC language | English | the loop runs in any language; the quota title and "Validate fix" are recognised in English and Russian, the "Oops" refusal title in English only |
| Tie to the URL | "the page changed" | a new inspection `id` + this URL in the header + the block of this inspection |
| Retry after an interruption or silence | automatic / via Retry errors | `outcome_unknown`, a person decides (FR-IDX-7) |
| Quota | domain blocked for 24 h, other domains go on | the job pauses (a job = one property) |
| "Oops" after the click | error, goes on | error, next URL after 3 min; three in a row pause the job (FR-IDX-8) |
| "Indexing request rejected" | error, goes on | error, goes on after the usual pause; not counted among the refusals in a row (since 2026-12-24; before — `outcome_unknown`, the session ended) |
| A foreign window before a URL | closes it | leaves it alone, the session is interrupted |

What to take: the "Indexing request rejected" window (a refusal after the live test) — capture its markup,
as was done for "Oops", and recognise it as a whole (done 2026-12-24, [facts](gsc-ui.md#indexing-request-rejected-chrome-2026-12-24)). The rest is not taken: retrying a URL whose click
may already have happened can request it twice, and substring matching over any `div[aria-label]` can
match the wrong window.

## The rest of the niche

| Extension | Publisher | Rating | What it does |
|---|---|---|---|
| Google Search Console – Bulk URL Removal (and 4.0) | google-search-console-bulk-url-removal-tool.com | 3.5 / 4.1 | bulk URL removal |
| Bulk URL Remover for GSC & Bing | nikitakostin.com | 3.7 | removal in GSC and Bing, prefixes, CSV, URL inspection, IndexNow; 100 free per day |
| Google Search Console & Bing Webmaster Tools | gsctool.com | 4.3 | removal/blocking, indexing, GSC + Bing |
| GSC Bulk URL Removal Tool (FREE) | hackrepair.com | — | temporary and permanent removal |
| GSC – Bulk Index Cleaner | rxliuli.com | 3.0 | removal of outdated URLs from the index |
| Bulk Request Indexing for Search Console | — | — | indexing requests; input — a list or sitemap.xml |
| QuickRemove | — | 5.0 | removal, CSV, prefixes, retry, export |
| Bulk URL Remover for GSC | slashclean.com | 5.0 | removal, CSV/TXT, grouping by prefix, pause |

## Outside the stores: google-indexing-script (reviewed 2026-12-31)

[goenning/google-indexing-script](https://github.com/goenning/google-indexing-script) — a Node CLI and
npm module, MIT, ~7.7K stars, last push 2024-10-10. Read: README, `src/index.ts`, `src/shared/gsc.ts`.

- Takes the property's sitemaps from the Search Console API (or a URL list), asks the **URL Inspection
  API** for each URL's `coverageState`, caches it for 14 days, and sends only the not-indexed ones
  (Discovered / Crawled – currently not indexed, unknown to Google, errors) to the **Indexing API**
  (`urlNotifications:publish`, `URL_UPDATED`) with a service account. Waits a minute and retries on 429.
- The Indexing API is for pages with JobPosting or BroadcastEvent only
  ([facts](google-api-facts.md#request-indexing)); the README says so itself, yet promises "indexed in
  less than 48 hours". Not our way: we request indexing in the Search Console interface, as a person does.
- **Worth taking:** the URL Inspection API as a free pre-check — 2,000 inspections a day per property
  against ~10 interface requests: skip what Google has indexed since the report was built, and read the
  result again after the job. See ROADMAP, "Later".

## Conclusions for us

- The niche is **click automation in one console** (removal or indexing). Among the first ~10 results of
  the "search console bulk" search there is no extension for bulk **adding and verifying sites** with DNS
  in Cloudflare — a likely differentiator (the wider market was not checked).
- The must-have set for the "clicker" mode: a queue, pause/resume, retrying errors, stopping on the quota,
  random delays, checking that a URL belongs to the property, a CSV report, working in the background.
- The input "sitemap.xml → URL list" (Bulk Request Indexing) is a cheap and useful feature.
- Bing + IndexNow in two competitors — a candidate for the next version.
- The leader's low rating (2.9) leaves room for quality: reliable selectors, clear errors.
