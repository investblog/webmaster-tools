---
title: How to submit a sitemap to Google — for one site or hundreds
name: Submit a sitemap to Google
metaTitle: How to submit a sitemap to Google (one site or many)
description: Three ways to submit a sitemap to Google, what the Sitemaps report statuses mean, when to resubmit, and how to submit sitemaps for many sites at once.
lead: Google takes a sitemap from the Search Console Sitemaps report, from the Search Console API or from a line in robots.txt. Here is each way, what Search Console reports back, and how to submit sitemaps for a whole list of sites without opening each property.
---

## Three ways to tell Google about a sitemap

Google's [sitemap documentation](https://developers.google.com/search/docs/crawling-indexing/sitemaps/build-sitemap)
lists three:

- **The Sitemaps report** in Search Console — by hand, one property at a time.
- **The Search Console API** — the same submission from a program.
- **A line in robots.txt**, anywhere in the file:

  ```
  Sitemap: https://example.com/sitemap.xml
  ```

Whichever you use, Google calls it "merely a hint: it doesn't guarantee that Google will download the
sitemap". A sitemap tells Google which URLs exist; it does not make them indexed.

## Submit in the Sitemaps report

1. In Search Console, open your property and, in the menu, **Sitemaps**.
2. Paste the sitemap's address into **Add a new sitemap** and press **Submit**.

The [report's help](https://support.google.com/webmasters/answer/7451001) says the sitemap "should be
fetched immediately", and that submitting there needs owner permissions on the property — without them,
list the sitemap in robots.txt instead.

The table below then shows the sitemap's status:

| Status | What it means |
|---|---|
| Success | The sitemap was loaded and processed with no errors. |
| Has errors | It was fetched, but has one or more errors — open it to see which. |
| Couldn't fetch | Google could not fetch it: check the address, the server's answer and robots.txt. |

## What a sitemap can hold

One sitemap file is limited to **50,000 URLs or 50 MB** uncompressed. A bigger site splits its URLs into
several sitemaps and submits one **sitemap index** file that lists them.

## When to submit again

Google "will periodically recrawl the sitemap at a pace unrelated to the regular site crawl", so a sitemap
that changes every day does not need a submission every day. Submit again when the sitemap changed a lot,
or after a "Couldn't fetch" or "Has errors" you have fixed. Deleting a sitemap from the report does not make
Google forget it or its URLs.

## Many sites at once with Webmaster Tools

Submitting by hand means opening every property. [Webmaster Tools](/) is a free browser extension that
submits through the official Search Console API, from a side panel:

1. On the **Connections** tab, sign in with Google.
2. On the **Sitemap** tab, pick the account and tick the properties — a filter and **Select all shown** help
   with long lists. Only properties where you are an owner or a full user are listed.
3. Choose where the sitemap addresses come from:
   - **the template** — one address for every site, `https://{domain}/sitemap.xml` by default; change it
     on the **Settings** tab;
   - **a list of sitemap URLs** — each URL goes to its own property, and you see the matching before the
     start.
4. Press **Start job**.

One job takes up to 1000 property–sitemap pairs. For each, the report shows what Search Console answers:
when the sitemap was submitted, whether it is still processing, and the number of errors and warnings. A
sitemap that was already submitted is simply submitted again, not an error. The report exports to CSV.

## After the sitemap is in

Search Console's Page indexing report then shows which of the sitemap's URLs Google left out. The two most
common reasons have their own guides —
["Crawled – currently not indexed"](/guides/crawled-currently-not-indexed/) and
["Discovered – currently not indexed"](/guides/discovered-currently-not-indexed/) — and the extension can
request indexing for those URLs in bulk.
