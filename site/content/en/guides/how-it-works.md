---
title: How Webmaster Tools works
name: How it works
metaTitle: How Webmaster Tools works — jobs, sign-in and your data
description: What the extension does through the Google, Cloudflare and Namecheap APIs and in your Search Console tab, how jobs run, the logins vault and where data stays.
lead: Webmaster Tools is a side panel in your browser. Some work goes through the official APIs of Google, Cloudflare and Namecheap, some is clicking in your open Search Console tab, and all of it runs as jobs you can leave, pause and come back to.
---

## The side panel {#panel}

Everything happens in the side panel: open it with the extension's icon in the browser toolbar. Its tabs
follow the order of the work:

| Tab | What it is for |
|---|---|
| **Connections** | Your Google accounts, Cloudflare and Namecheap connections, each with its saved login; a backup of your connections, settings and logins vault. |
| **Domains** | Add sites to Search Console and [verify them through a DNS TXT record](/guides/search-console-domain-verification/); add the domains to Cloudflare and [switch their nameservers at Namecheap](/guides/namecheap-to-cloudflare/). |
| **Sitemap** | [Submit sitemaps](/guides/submit-sitemap-to-google/) for many sites from one address template. |
| **Indexing** | Request indexing for a list of URLs in your open Search Console tab. |
| **Jobs** | Everything you started: progress, what waits for you, reports. |
| **Find** | Every domain your Cloudflare and Namecheap connections see: which account holds it. |
| **Settings** | The sitemap template, the pauses between indexing requests and how long to wait for DNS. |

## Two kinds of work {#apis}

**Through the official APIs.** Adding sites, DNS verification and sitemaps go through Google's Search
Console and Site Verification APIs, under the Google account you signed in with on the **Connections**
tab, through the Cloudflare API with your token and through the Namecheap API with your key. No Search
Console page has to be open: the requests go from your browser straight to Google, Cloudflare and
Namecheap. Google sign-in works out of the box with the built-in client; [Connect
Google](/skills/google-setup/) is for your own OAuth client, [Connect Cloudflare](/skills/cloudflare-token/)
shows how to create the token, and [Namecheap to Cloudflare](/guides/namecheap-to-cloudflare/) how to turn
on Namecheap's API.

**By clicking in your tab.** Google has no API for *Request indexing*, so the **Indexing** tab works in
the Search Console tab you have open, in your own session — it needs no sign-in in the extension. It
inspects each URL and presses *Request indexing*, as you would, with a pause of 20–60 seconds between
URLs (the **Settings** tab changes it). A job takes up to 100 URLs and works only in its own property.
Before you start, **Check URLs** asks each page of the list from your browser and marks the ones Google
would turn down — a redirect, a 404, `noindex` — so they do not spend the day's requests ([why it
matters](/guides/crawled-currently-not-indexed/)).

Keep that tab open while the job runs: closing or reloading it stops the job. Open the property again
and press *Resume*: the job continues from where it stopped. A request whose outcome the extension did not see — the tab was closed right after the
click — is never sent again on its own: the URL is marked *Outcome unknown — check by hand*, and you
choose **Mark as requested**, **Request again** or **Skip**.

When Search Console reports the daily quota, the job pauses and keeps the rest of the list. Google does not
publish this quota or when it resets. The job does not resume by itself: the next day press *Retry
errors*, which puts the refused URL back in the queue, and *Resume*. How this works on the "not indexed"
reports: [Crawled](/guides/crawled-currently-not-indexed/) and
[Discovered – currently not indexed](/guides/discovered-currently-not-indexed/).

## Jobs run in the background {#jobs}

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

## Many accounts: Find and the logins vault {#accounts}

With many Cloudflare and Namecheap accounts, the question "where is this domain?" comes up daily. The
**Find** tab answers it from your connections, with no Google sign-in: one table of every domain they
see — the Cloudflare account that holds the zone, its state and nameservers, the Namecheap account that
registered it. Type to filter, or paste a list of domains to look them up in the order given. A
Cloudflare zone opens in the dashboard in one click; **Export CSV** saves the rows you see.

The next question is how to sign in to that account. Each Google account, Cloudflare and Namecheap
connection has a person button: it keeps that account's login, password, 2FA secret and a note in the
logins vault, and shows the current 2FA code with a copy button. The same buttons are in the **Find**
table, next to each account.

The vault is encrypted in your browser under a master password of at least 10 characters (AES-256-GCM, the
key derived with Argon2id). A forgotten master password cannot be recovered: the vault can only be deleted,
and your connections stay. The vault locks itself after the time you choose (15 minutes by default) and on
a browser restart. A password reaches the panel only when you press **Copy**, and the 2FA secret never does.

## Where your data stays {#data}

- **In your browser.** Your Google sign-ins, Cloudflare and Namecheap connections, the logins vault, jobs
  and settings are kept in the extension's storage in your browser profile. Uninstalling the extension
  removes them.
- **Requests go only to Google, Cloudflare, Namecheap, your own sites and the sign-in server.** Namecheap
  and your own sites — only after the browser asks you to allow them: Namecheap when you add a Namecheap
  connection, a site when you load its sitemap or check its URLs.
- **The sign-in server.** With the built-in Google client, sign-in passes through
  `auth.webmaster.software`: it exchanges the sign-in code for tokens and renews them, and stores
  nothing. With your own OAuth client, nothing goes through it.
- **No analytics, no telemetry.** Nothing is sent to the developer.
- **Backup.** **Export** on the **Connections** tab saves your OAuth client, Cloudflare and Namecheap
  connections, settings and the logins vault (still under its master password) to a file encrypted with a
  password you choose; **Import** brings them into another browser.

The full list of what is stored, where and for how long is in the [privacy policy](/privacy/). The code
is open on [GitHub](https://github.com/investblog/webmaster-tools).
