---
title: How the Indexing tab requests indexing in Search Console
name: Requesting indexing, step by step
metaTitle: Bulk Request indexing in Search Console, step by step
description: What the Indexing tab does with your list in your Search Console tab: the checks before the start, the request loop, the quota, unclear outcomes, Validate fix.
lead: The Indexing tab presses Search Console's "Request indexing" for a list of URLs, one by one, in the Search Console tab you have open. Here is every step it takes, what it checks before each click, and where it stops and leaves the decision to you.
video: A0bOuKL0HC4
videoStart: 64
---

## Before the job: the list {#list}

A job is a list of up to 100 URLs of one Search Console property: the one open in your active tab. The
list can come from four places:

- **Pasted or a file** — a TXT or CSV list, or the Excel / CSV export of a Search Console report.
- **A sitemap** — enter its address, or press **Find the property's sitemap**: the extension reads the
  `Sitemap:` lines of the site's `robots.txt` (or tries `/sitemap.xml`) and loads the first one it finds.
- **A reason page** — on Search Console's "Crawled – currently not indexed" or "Discovered – currently
  not indexed" page, **URLs from the reason page** takes the rows of its table.

Before anything is requested, the preview cleans the list. URLs outside the property and URLs requested
in the last 7 days get a banner with **Remove from the list**: sending a page again does not move it up
Google's queue, and a day's requests are few.

**Check URLs** asks each page from your browser, without your cookies, and marks the ones Google would
turn down: a host that does not answer, a redirect, a 404, an empty answer, a server error, `noindex`, a
canonical that points elsewhere, or a URL the site's `robots.txt` closes to Googlebot. It also reads the
site's sitemap and marks the URLs it does not list.
On reason pages this matters: on our test sites [15 of 17 URLs](/guides/crawled-currently-not-indexed/)
were leftovers of the domains' earlier owners. When the job would still take flagged URLs, **Start job**
asks first: **Start without them**, **Start all**, or cancel.

## The job, URL by URL {#loop}

```mermaid How a job requests indexing, URL by URL
flowchart TB
  S[Start job] --> C{Flagged URLs?}
  C -- yes --> D[Ask: without them or all]
  C -- no --> F
  D --> F[Inspect the URL in your tab]
  F --> G[Save: requesting]
  G --> H[Press Request indexing]
  H --> I{Google's answer}
  I -- accepted --> J[Pause 20–60 s]
  I -- rejected --> K[Error on this URL]
  K --> J
  I -- quota --> L[Paused until tomorrow]
  I -- unclear --> M[Outcome unknown]
  J --> N{More URLs?}
  N -- yes --> F
  N -- no --> P[Validate fix once, for a list from a reason page]
```

For each URL the job does what you would do by hand:

1. It enters the URL into Search Console's URL inspection and waits for the result: the inspected
   address must be exactly this URL, in the same property.
2. It saves "requesting" for this URL and waits until the save is confirmed. Only then does it press
   **Request indexing**. If the tab breaks later, the record shows that the click may have happened.
3. It reads Google's answer and saves it: requested, rejected, the quota, or unknown.
4. It waits a random 20–60 seconds before the next URL (the **Settings** tab changes the range).

Keep the Search Console tab open while the job runs. It may be in the background. When you start a
job, the panel switches to **Jobs** and shows its report as it fills.

## When it stops {#stops}

- **The daily quota.** Search Console says the quota is exceeded: the job pauses and keeps the rest.
  Google does not publish the quota or when it resets. The next day press **Retry errors** and
  **Resume**; the extension can remind you after 24 hours (**Settings**).
- **"Indexing request rejected".** Google's live test found a problem with the page itself: the URL gets
  an error and the job goes on. Fix the page, then **Retry errors**.
- **"Something went wrong, try again later".** The request was not accepted: the job waits 3 minutes
  before the next URL, and three such answers in a row pause it.
- **No clear answer.** A dialog the extension does not know, no answer for 3 minutes, or the tab closed
  right after the click: the URL is marked *Outcome unknown* and is **never sent again on its own**.
  Check it in Search Console and choose **Mark as requested**, **Request again** or **Skip**.
- **The tab closed, reloaded or moved to another property.** The job is interrupted. Open the same
  property and press **Resume**: it goes on from the next URL.
- **The page changed.** If Search Console's layout is not what the extension expects, the job pauses
  with "The Search Console page has changed" and names the missing element, instead of guessing where
  to click.

## Validate fix at the end {#validate}

A list from a reason page keeps its reason: with **Validate the fix at the end** ticked, the job presses
that reason's **Validate fix** once every URL has a final outcome and at least one was requested. Before
the click it checks that the page is this property and this reason, that there is exactly one
**Validate fix** button and that it is enabled. A disabled button means a validation is already running
or has passed: the extension does not press it and says so.

The extension never presses **Validate fix** a second time: Google asks not to while a validation runs,
and one runs up to about two weeks. Another job on the same reason within 30 days skips its validation.
What the job records is "Validation started", not "indexed": whether Google passes it shows in Search
Console later.

## What it never does {#never}

- It never uses Google's [Indexing API](https://developers.google.com/search/apis/indexing-api/v3/quickstart):
  that API is only for job postings and livestream pages.
- It never works outside the property of the job, and never in a tab other than yours.
- It never sends a request again after an unclear outcome: you decide.
- It never presses **Validate fix** twice, nor on a validation that is already running.
- It never clicks by guesswork: one visible button in the expected place, or it stops.
- It sends nothing to the developer. The jobs and their reports stay in your browser
  ([where your data stays](/guides/how-it-works/)).

Why the "not indexed" reasons are worth the effort, and what to fix first:
[Crawled – currently not indexed](/guides/crawled-currently-not-indexed/) and
[Discovered – currently not indexed](/guides/discovered-currently-not-indexed/).
