---
type: research
status: active
tags: [seo, site, guides, page-indexing, fr-idx]
project: webmaster-tools
---

# Google's help on "Crawled / Discovered – currently not indexed" (2026-12-21)

The facts the site's guides (`/guides/…`) rely on. Read 2026-12-21; neither help page shows a "last
updated" date. Where a sentence is quoted, it is Google's wording.

## Page indexing report — <https://support.google.com/webmasters/answer/7440203>

- **Crawled – currently not indexed:** "The page was crawled by Google but not indexed." Google adds that
  it "doesn't index all pages across the web, so this is a common message… and doesn't necessarily
  indicate an issue that needs attention." For important pages: diagnose with the URL Inspection tool;
  only after a full diagnosis, if you suspect an indexing bug, use the report-an-indexing-issue form.
  The page does **not** recommend requesting indexing for this status and does not say whether the page
  may be indexed later.
- **Discovered – currently not indexed:** "The page was found by Google, but not crawled yet."
  "Typically, Google wanted to crawl the URL but this was expected to overload the site; therefore Google
  rescheduled the crawl." That is why the last crawl date is empty. No recommendation is given.
- **Validation (`#validation`):** "Validation typically takes up to about two weeks, but in some cases
  can take much longer." "Do not click Validate fix again until validation has succeeded or failed."
  Issue states: Not started, Started, Looking good, Passed, N/A, Failed. The page does not say whether
  validation applies to these two reasons — the button is there on their pages (seen live, `gsc-ui.md`).
- **Row limit:** the details table is "limited to 1,000 rows" and "isn't guaranteed to show all URLs in a
  given status, even when less than 1,000 items."

## URL Inspection tool — <https://support.google.com/webmasters/answer/9012289>

- "There is a daily limit of inspection requests for each property that you own." The size is not
  published (ours, observed: about 10 requests a property a day — spec U-10).
- Request indexing (read as a summary, not word for word): indexing typically takes a day or so, can take
  longer; a request does not guarantee the page will be indexed; for many pages, a sitemap is the
  recommended route.
- The "Indexing requested" dialog (captured live, `gsc-ui.md`): "URL was added to a priority crawl queue.
  Submitting a page multiple times will not change its queue position or priority."
