---
title: Crawled – currently not indexed: what it means and what to do
name: Crawled – currently not indexed
metaTitle: Crawled – currently not indexed: what it means, what to do
description: Google crawled the page and left it out of the index. What the Search Console status means, what to check first, and how to request indexing in bulk.
lead: The page is in Search Console's Page indexing report under "Crawled – currently not indexed". Google has read it and, for now, decided not to index it. Here is what that means, what you can change, and how to ask Google to look again without clicking every URL by hand.
---

## What Google says

In the [Page indexing report](https://support.google.com/webmasters/answer/7440203) help, Google defines
the status in one line: "The page was crawled by Google but not indexed." It adds that Google "doesn't
index all pages across the web", so this is a common message and does not necessarily mean something is
broken.

The important part: the crawl happened. Unlike "Discovered – currently not indexed"
([the other status](/guides/discovered-currently-not-indexed/)), Google did fetch the page and made a
decision about it. Google does not say why for a given URL, and it does not promise the page will or
will not be indexed later.

## What to check first

A request to index the same page again rarely changes the outcome if the reason is in the page itself.
Before you request anything, open a few of the URLs in **URL Inspection** and look at:

- **The page Google sees.** Run *Test live URL* and look at the rendered HTML: is the main content there,
  or only a shell that scripts fill in later?
- **Canonical.** If Google picked another URL as canonical, this one is treated as a duplicate.
- **Near-duplicates and thin pages.** Tag, filter and pagination pages, or pages that differ only in a
  word or two, are the usual residents of this report.
- **Internal links.** A page no other page links to looks unimportant. Link to it from pages that are
  indexed.
- **The sitemap.** Keep the URL in your sitemap with an accurate `<lastmod>` when you change it.

If the pages are thin or duplicate, improving or merging them does more than any request.

## Not every URL in the report is worth requesting

The report's table holds what Google remembers, not what the site serves today. On a domain with a past
it is often full of leftovers: the `www.` or `http://` address of a page that now redirects, a page that
answers 404, a subdomain of the previous owner whose host no longer resolves, a page with `noindex` or with
a canonical that points elsewhere. On three of our test properties, 15 of the 17 URLs under this status
were such leftovers, and Google turned down every request for them after its live test.

A request for such a URL spends one of the day's few requests and gives nothing. Leave these URLs out of
the requests. To let Google drop them from this reason, press **Validate fix** on the reason page once you
have dealt with the rest.

## Request indexing — one URL at a time

When a page is worth indexing and you have changed it, **URL Inspection → Request indexing** asks Google
to crawl it again. Things to know:

- There is a daily limit per property. Google does not publish the number; in our runs it was about ten
  requests a property a day.
- A request is not a promise. After a request Search Console says the URL "was added to a priority crawl
  queue" and that "submitting a page multiple times will not change its queue position or priority".
- Each URL is several clicks and a live test that takes a while. For more than a handful of pages this
  is the slow part.

## Validate fix

On the report's page for this reason there is a **Validate fix** button. Press it once after you have
dealt with the pages: Google rechecks the URLs and shows the progress (Started, Looking good, Passed or
Failed). Validation "typically takes up to about two weeks", and Google asks you not to press the button
again until it has finished.

## Doing it in bulk with Webmaster Tools

[Webmaster Tools](/) is a free browser extension that does the clicking for you, in your own Search
Console tab:

1. In Search Console, open the Page indexing report of your property and, in its list of reasons, the
   page of **Crawled – currently not indexed**.
2. In the extension's side panel, on the **Indexing** tab, press **URLs from the reason page**. It takes
   the URLs from the table on the page (up to 100 per job).
3. Press **Check URLs**. The extension asks each page from your browser — without your cookies and
   without following redirects — and marks the ones Google would turn down in the **Note** column:
   unreachable, redirect, not found, empty answer, server error, `noindex`, canonical elsewhere, closed in
   `robots.txt`. Your
   browser first asks you to allow the extension to reach those sites. **Remove from the list** takes the
   marked URLs out of the job. The same check compares the list with the site's sitemap (from robots.txt
   or `/sitemap.xml`): a URL the sitemap does not list gets a banner of its own — a site that answers
   every address with a page still keeps its real pages in the sitemap. If any marked URL is still in the
   list at **Start job**, the extension asks first.
4. Leave **Validate the fix at the end** ticked and start the job.

The extension inspects each URL and presses *Request indexing*, with a pause of 20–60 seconds between
URLs. When Search Console reports the daily quota, the job pauses. It does not resume by itself: the next
day you press *Retry errors*, which puts the refused URL back in the queue, and *Resume*. Once every
URL has an outcome, it presses *Validate fix* for this reason — once, never a second time.

Google still decides what to index. The extension only takes the clicking off your hands — so fix the
pages first, then let it send them.
