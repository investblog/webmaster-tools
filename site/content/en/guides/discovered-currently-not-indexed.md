---
title: Discovered – currently not indexed: why Google has not crawled it yet
name: Discovered – currently not indexed
metaTitle: Discovered – currently not indexed: why and what to do
description: Google knows the URL but has not crawled it yet. Why Search Console shows this status, what speeds up the crawl, and how to request indexing in bulk.
lead: The page is in Search Console's Page indexing report under "Discovered – currently not indexed". Google has found the URL — in a sitemap or a link — but has not fetched it yet. Here is why that happens, what helps, and how to ask for a crawl without clicking every URL by hand.
---

## What Google says

In the [Page indexing report](https://support.google.com/webmasters/answer/7440203) help: "The page was
found by Google, but not crawled yet." And the usual reason: "Typically, Google wanted to crawl the URL
but this was expected to overload the site; therefore Google rescheduled the crawl." That is also why the
report shows no last crawl date for these URLs.

So Google has not judged the page yet — it has not read it. That is the difference from
["Crawled – currently not indexed"](/guides/crawled-currently-not-indexed/), where the page was read and
left out.

## Why the crawl gets put off

Google does not explain the decision for each URL, but the help points at the site's capacity. The usual
causes:

- **A slow or overloaded server.** Search Console's **Settings → Crawl stats** shows the response time
  and the share of failed requests. Slow answers and server errors make Google crawl less.
- **Too many URLs for the site's size.** A new site that publishes thousands of pages at once, or filter,
  sort and parameter combinations that multiply URLs, leave most of them waiting.
- **Weak signals that a page matters.** A URL found only in a sitemap, with no internal links to it, waits
  longer than one linked from pages Google already knows.

## What helps

- Make the server answer fast and without errors, at least for crawlers.
- Cut the URLs nobody should land on: block endless filters and parameters, drop duplicates from the
  sitemap.
- Link the important pages from pages that are already indexed.
- Keep the sitemap accurate, with a `<lastmod>` that changes only when the page does.
- For the pages that matter most, request indexing — see below.

## Request indexing and Validate fix

**URL Inspection → Request indexing** asks Google to crawl one URL. There is a daily limit per property;
Google does not publish it, and in our runs it was about ten requests a property a day. Search Console
says the URL "was added to a priority crawl queue" and that "submitting a page multiple times will not
change its queue position or priority" — so one request per URL is enough.

When you have dealt with the pages, the reason's page in the report has a **Validate fix** button. Press
it once: Google rechecks the URLs; this "typically takes up to about two weeks", and the button should
not be pressed again until the validation has finished.

## Doing it in bulk with Webmaster Tools

[Webmaster Tools](/) is a free browser extension that does the clicking for you, in your own Search
Console tab:

1. In Search Console, open the Page indexing report of your property and, in its list of reasons, the
   page of **Discovered – currently not indexed**.
2. In the extension's side panel, on the **Indexing** tab, press **URLs from the reason page**. It takes
   the URLs from the table on the page (up to 100 per job) — start with the pages that matter most.
3. Press **Check URLs**: the extension asks each page from your browser and marks the ones Google would
   turn down — a redirect, a 404, `noindex`, a host that no longer resolves. **Remove from the list**
   takes them out of the job ([why](/guides/crawled-currently-not-indexed/)).
4. Leave **Validate the fix at the end** ticked and start the job.

The extension requests indexing for each URL with a pause of 20–60 seconds between them and pauses at the
daily quota — the next day you press *Retry errors* and *Resume* to go on. At the end it presses
*Validate fix* for this reason — once.

A request moves a URL up the queue; it does not make a slow site fast. If most of your pages sit in this
report, fix the server and the URL count first, then request the important ones.
