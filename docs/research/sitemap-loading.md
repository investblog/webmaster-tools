---
type: research
status: active
tags: [sitemap, fetch, redirect, fr-idx-2]
project: webmaster-tools
---

# Loading a sitemap in the panel (FR-IDX-2): verified facts (2026-12-13)

Every statement comes with a quote from a page read on 2026-12-13.

## The sitemap protocol
- **File limits:** "no more than 50,000 URLs and must be no larger than 50MB (52,428,800 bytes)"; the
  size is of the **uncompressed** file ("once uncompressed must be no larger than 50MB").
  <https://www.sitemaps.org/protocol.html>; Google: "the 50MB limit applies to the uncompressed file"
  <https://developers.google.com/search/docs/crawling-indexing/sitemaps/build-sitemap>.
- **Index:** "Sitemap index files may not list more than 50,000 Sitemaps" (sitemaps.org); Google:
  "nested sitemap index files (a sitemap index file that references another sitemap index file) aren't
  supported" <https://developers.google.com/search/docs/crawling-indexing/sitemaps/large-sitemaps>.
- **gzip:** "you may compress your Sitemap files using gzip" (sitemaps.org). How to recognise a
  compressed file no page defines — only the names in the examples (`sitemap1.xml.gz`).
- **Where the URLs live:** "all URLs listed in the Sitemap must use the same protocol … and reside on the
  same host as the Sitemap"; an index "can only specify Sitemaps that are found on the same site"
  (sitemaps.org).
- **Markup:** namespace `http://www.sitemaps.org/schemas/sitemap/0.9`; `urlset > url > loc`,
  `sitemapindex > sitemap > loc`; `loc` is an absolute URL ("must begin with the protocol"), values are
  escaped as XML entities.

## fetch and redirects
- `redirect` modes (MDN, RequestInit): `follow` — "Automatically follow redirects"; `error` — "Reject
  the promise with a network error when a redirect status is returned"; `manual` — "Return a response
  with almost all fields filtered out". <https://developer.mozilla.org/en-US/docs/Web/API/RequestInit>
- `Response.url` — "the final URL obtained after any redirects"
  <https://developer.mozilla.org/en-US/docs/Web/API/Response/url>; checking `redirected` is too late:
  "the redirect has already happened" <https://developer.mozilla.org/en-US/docs/Web/API/Response/redirected>.
- **Consequence:** `fetch` has no "follow a redirect within the origin and never go elsewhere" mode. The
  FR-IDX-2 choice: `follow`, then the final `response.url` must be https and of the same origin,
  otherwise it is an error for that file and its content is not used. The browser will still have made
  the request to the foreign redirect address — a platform limitation, recorded in the spec. Nested
  sitemaps from an index are checked **before** the request (the address is known in advance).

## Checking listed URLs (FR-IDX-2b, 2026-12-25)
- `redirect: 'manual'` gives `type` `opaqueredirect`: "A response to a request whose redirect option was set
  to manual, and which was redirected by the server. The status property is set to 0, body is null,
  headers are empty and immutable." <https://developer.mozilla.org/en-US/docs/Web/API/Response/type> — so
  no `Location`: the target is learnt by a second request with `follow` (`Response.url`), when the target's
  host may be read.
- A network error rejects: "A fetch() promise only rejects when the request fails, for example, because of
  a badly-formed request URL or a network error"; a `TypeError` also when "The request is blocked, for
  example by a Content Security Policy or because it's mixed content"
  <https://developer.mozilla.org/en-US/docs/Web/API/Window/fetch>. **Risk:** if the extension page counts
  as a secure context that blocks `http://` as mixed content, every `http` URL would look unreachable —
  checked live first (U-32). **Chrome, 2026-12-25, the side panel** (`isSecureContext` true, before any
  host was granted, `mode: 'no-cors'`): `http://` of a live host → an `opaque` answer (sent, not blocked
  as mixed content); a host that does not resolve → `TypeError: Failed to fetch` in 72 ms (a timeout
  would take 15 s). **The feature, live in Chrome the same day** (the owner granted the hosts; a test
  property's 8 "Crawled – currently not indexed" URLs): `redirect: 'manual'` gives the opaque redirect
  (3 `http://hotelselenay.com/…` → `redirect`, no target), `www.` / `ww16.` → `unreachable`, `/vuk0ln` →
  `no_content` 204, the one live page → `ok` — each as curl with Googlebot's user agent saw it. Open: the
  Firefox sidebar; `noindex` and the canonical had no live case.
- `permissions.request` is all or nothing: "The browser makes one request for all requested permissions:
  either all are granted, or none are."
  <https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/permissions/request>; Chrome:
  "You can request subsets of optional origin permissions"
  <https://developer.chrome.com/docs/extensions/reference/api/permissions> — `http://<host>/*` is a subset
  of the optional `http://*/*`.

## Permission for the sitemap's site (Firefox MV2)
- "The key can contain host permissions and API permissions", example `"optional_permissions":
  ["*://developer.mozilla.org/*"]` — "In Manifest V2 only"; in MV3 — `optional_host_permissions`
  <https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/manifest.json/optional_permissions>.
- `permissions.request`: "The extension can only make the request inside the handler for a user action"
  <https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/permissions/request>.
  Whether an `await` before the call breaks the gesture the page does not say; the panel calls `request`
  as the first action of the click. The request from the Firefox side panel — check live (U-17; closed
  live in Firefox 161 on 2026-12-15, per the spec).
- WXT 0.21.5 drops `optional_host_permissions` from an MV2 build (checked in `dist/firefox-mv2`
  2026-12-13) — for Firefox the key is set in `wxt.config.ts` as `optional_permissions`.
