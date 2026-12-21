---
type: research
status: active
tags: [site, guides, sitemaps, verification, search-console]
project: webmaster-tools
---

# Search Console help: sitemaps and domain verification (2026-12-21)

Facts behind the site's guides `/guides/submit-sitemap-to-google/` and
`/guides/search-console-domain-verification/`. Quotes are from the pages as read on 2026-12-21; the API
side is in [google-api-facts.md](google-api-facts.md). What a page did not cover is said so — the guides
make no claim about it.

## Sitemaps

**Build and submit a sitemap** — <https://developers.google.com/search/docs/crawling-indexing/sitemaps/build-sitemap>
- Three ways to submit: "Submit a sitemap in Search Console using the Sitemaps report", "Use the Search
  Console API to programmatically submit a sitemap", and a `Sitemap:` line "anywhere in your robots.txt
  file".
- "submitting a sitemap is merely a hint: it doesn't guarantee that Google will download the sitemap".
- "All supported formats limit a single sitemap to 50MB (uncompressed) or 50,000 URLs." A larger site
  can "create a sitemap index file and submit that single index file to Google".
- Not covered there: the old sitemap ping endpoint (the guides do not mention it).

**Manage your sitemaps using the Sitemaps report** — <https://support.google.com/webmasters/answer/7451001>
- "You must have owner permissions on a property to submit a sitemap using the Sitemaps report. If you
  don't have owner permissions, you can list the sitemap in your robots.txt file instead." (The
  permissions table, [answer 2453966](https://support.google.com/webmasters/answer/2453966), ticks
  "Submit sitemap" for Owner and Full user — see google-api-facts.md, U-7; the guides attribute the
  owner sentence to the report only.)
- Steps: paste the sitemap URL "into the Add a new sitemap box in the Sitemaps report, then click
  Submit"; "The sitemap should be fetched immediately."
- Statuses: "Success" (loaded and processed with no errors), "Has errors" (fetched, one or more errors),
  "Couldn't fetch".
- "If you make big changes to a sitemap, you might want to resubmit"; after a failed fetch "fix the
  problem and resubmit". "Google will periodically recrawl the sitemap at a pace unrelated to the
  regular site crawl."
- "Deleting a sitemap removes the sitemap from this report, but Google won't forget the sitemap or any
  URLs listed in it."

**The report in Russian** (seen 2026-12-21 on the maintainer's own property, read-only): title «Файлы
Sitemap», the card «Добавьте файл Sitemap» with the field «URL файла Sitemap» and the button
«Отправить»; columns «Sitemap», «Тип», «Отправлено», «Дата последней обработки», «Статус»,
«Количество выявленных страниц»; the status «Успешно».

## Domain properties and DNS verification

**Add a website property** — <https://support.google.com/webmasters/answer/34592>
- URL-prefix property: "Includes only URLs with the specified prefix, including the protocol
  (http/https)."
- Domain property: "capture data from that domain and all subdomains and protocols (http/https)";
  "Domain properties automatically include both www and non-www prefixes"; verification row —
  "DNS record verification only".

**Verify your site ownership** — <https://support.google.com/webmasters/answer/9008080>
- The domain name provider method is "the only way to verify a Domain property".
- The TXT record: Host/Name — "either leave this blank, or set as '@'"; Value — the Search Console
  string (`google-site-verification=…`).
- "To stay verified, don't remove the DNS record from your provider, even after verification succeeds."
- "For manually installed records, it can take up to two or three days for your provider to start
  serving the record." On "record was not found": "It can take a few minutes or even days after posting
  the record… wait a day or two then try again."
- "Verifying ownership of a root domain automatically verifies ownership of all subdomains."

**Site Verification API** — <https://developers.google.com/site-verification/v1/getting_started>
- Scopes `siteverification` and `siteverification.verify_only` ("Ability to verify new sites, no read
  access for existing verified sites"); `getToken` with `INET_DOMAIN` + `DNS_TXT`, then
  `webResource.insert` with the same method (details: google-api-facts.md).
- "Ownership information is stored and visible to other site owners (both current and future)."
