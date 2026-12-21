---
title: How Webmaster Tools works
name: How it works
metaTitle: How Webmaster Tools works — jobs, sign-in and your data
description: What the extension does through the Google and Cloudflare APIs, what it clicks in your Search Console tab, how background jobs run, and where your data stays.
lead: Webmaster Tools is a side panel in your browser. Some work goes through Google's and Cloudflare's official APIs, some is clicking in your open Search Console tab, and all of it runs as jobs you can leave, pause and come back to.
---

## The side panel

Everything happens in the side panel: open it with the extension's icon in the browser toolbar. Its tabs
follow the order of the work:

| Tab | What it is for |
|---|---|
| **Connections** | Your Google accounts and Cloudflare connections; a backup of your OAuth client, Cloudflare connections and settings. |
| **Domains** | Add sites to Search Console and [verify them through a DNS TXT record](/guides/search-console-domain-verification/). |
| **Sitemap** | [Submit sitemaps](/guides/submit-sitemap-to-google/) for many sites from one address template. |
| **Indexing** | Request indexing for a list of URLs in your open Search Console tab. |
| **Jobs** | Everything you started: progress, what waits for you, reports. |
| **Settings** | The sitemap template, the pauses between indexing requests and how long to wait for DNS. |

## Two kinds of work

**Through the official APIs.** Adding sites, DNS verification and sitemaps go through Google's Search
Console and Site Verification APIs, under the Google account you signed in with on the **Connections**
tab, and through the Cloudflare API with your token. No Search Console page has to be open: the requests
go from your browser straight to Google and Cloudflare. Google sign-in works out of the box with the
built-in client; [Connect Google](/skills/google-setup/) is for your own OAuth client, and
[Connect Cloudflare](/skills/cloudflare-token/) shows how to create the token.

**By clicking in your tab.** Google has no API for *Request indexing*, so the **Indexing** tab works in
the Search Console tab you have open, in your own session — it needs no sign-in in the extension. It
inspects each URL and presses *Request indexing*, as you would, with a pause of 20–60 seconds between
URLs (the **Settings** tab changes it). A job takes up to 100 URLs and works only in its own property.

Keep that tab open while the job runs: closing or reloading it stops the job. Open the property again
and press *Resume*: the job continues from where it stopped. A request whose outcome the extension did not see — the tab was closed right after the
click — is never sent again on its own: the URL is marked *Outcome unknown — check by hand*, and you
choose **Mark as requested**, **Request again** or **Skip**.

When Search Console reports the daily quota, the job pauses and keeps the rest of the list. Google does not
publish this quota or when it resets. The job does not resume by itself: the next day press *Retry
errors*, which puts the refused URL back in the queue, and *Resume*. How this works on the "not indexed"
reports: [Crawled](/guides/crawled-currently-not-indexed/) and
[Discovered – currently not indexed](/guides/discovered-currently-not-indexed/).

## Jobs run in the background

Every list you start becomes a job on the **Jobs** tab. Domain and sitemap jobs go on after you close the
side panel, and a closed browser does not lose them: the extension keeps every job and every step in the
browser's storage and picks up where it stopped. A DNS check, for example, is repeated by itself for up to
72 hours by default.

A job shows its progress — how many items are planned and how many are done — and its state:

| State | What it means |
|---|---|
| Running | The job is working through its items. |
| Waiting for you | The next move is yours: add the DNS records by hand, change the nameservers at the registrar, or sign in or enter a key again. |
| Needs review | An item has an unknown outcome: check it in Search Console and choose. |
| Paused / Interrupted | You paused it, the indexing quota stopped it, or its Search Console tab was closed. |
| Done / Done with errors | Every item has a final status. |
| Cancelled | You cancelled it; a cancelled job cannot be continued. |

What waits for you also shows as a banner on the **Jobs** tab, with one button to fix it — **Sign in
again** to a Google account whose sign-in expired, **Open Connections** for a Cloudflare token that no
longer works. Once it is fixed, the waiting items go on by themselves.

You do not have to keep the panel open to know: the extension's toolbar icon shows **…** while indexing
runs and a number when something waits for you; hover over it to see what.

A job can be paused, resumed, cancelled and deleted; **Retry errors** sends the failed items again, and
**Export CSV** saves a report — the status, step, reason and the history of each item. The extension keeps
the last 50 jobs: when a new one is created, the oldest finished job goes.

## Where your data stays

- **In your browser.** Your Google sign-ins, Cloudflare connections, jobs and settings are kept in the
  extension's storage in your browser profile. Uninstalling the extension removes them.
- **Requests go only to Google, Cloudflare, your own sites and the sign-in server.** Your own sites —
  only to load a sitemap you pointed to, after the browser asks you to allow that site.
- **The sign-in server.** With the built-in Google client, sign-in passes through
  `auth.webmaster.software`: it exchanges the sign-in code for tokens and renews them, and stores
  nothing. With your own OAuth client, nothing goes through it.
- **No analytics, no telemetry.** Nothing is sent to the developer.
- **Backup.** **Export** on the **Connections** tab saves your OAuth client, Cloudflare connections and
  settings to a file encrypted with a password you choose; **Import** brings them into another browser.

The full list of what is stored, where and for how long is in the [privacy policy](/privacy/). The code
is open on [GitHub](https://github.com/investblog/webmaster-tools).
