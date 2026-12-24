---
type: research
status: active
tags: [indexnow, cloudflare, crawler-hints, workers, backlog]
project: webmaster-tools
---

# IndexNow: the protocol and the Cloudflare side (2026-12-22)

Why: IndexNow is the first item after 1.1 (ROADMAP, owner 2026-12-22): bulk submission of new and changed
URLs, automatic only — no "put this file on your site" step. Read from the official pages on 2026-12-22;
nothing was submitted to any engine (only empty `OPTIONS` preflights) and no Cloudflare API was called.

## The protocol

**Endpoints and sharing.** [FAQ](https://www.indexnow.org/faq): "IndexNow global endpoint:
https://api.indexnow.org/indexnow", plus Amazon `https://indexnow.amazonbot.amazon/indexnow`, Bing
`https://www.bing.com/indexnow`, Naver `https://searchadvisor.naver.com/indexnow`, Seznam
`https://search.seznam.cz/indexnow`, Yandex `https://yandex.com/indexnow`, Yep `https://indexnow.yep.com/indexnow`;
"You may submit your request to only one of the following participating endpoints… your submission will be
shared across all IndexNow-enabled search engines." [Documentation](https://www.indexnow.org/documentation):
"submitted URLs will be automatically shared with all other participating search engines."
Participants ([searchengines.json](https://www.indexnow.org/searchengines.json)): bing, yandex, seznam, naver,
yep, internetarchive, amazonbot. **Google is not a participant** — absent from the list; no Google statement
found.

**Request.** POST with `Content-Type: application/json; charset=utf-8`, body `host`, `key`, `keyLocation`
(optional), `urlList` ([documentation](https://www.indexnow.org/documentation); Yandex marks `host`, `key`,
`urlList` required — [reference](https://yandex.com/support/webmaster/en/indexnow/reference.md)). "You can
submit up to 10,000 URLs per post, mixing http and https URLs if needed." URLs must belong to `host` (422
otherwise); "Each subdomain is treated as a separate host" (FAQ) — www vs the bare domain is not stated
explicitly; take them as two hosts. GET form: `/indexnow?url=…&key=…`.

**Key.** 8–128 characters; the documentation says "hexadecimal" and then lists "a-z, A-Z, 0-9, and dashes";
Yandex: "Key must consist of a-Z0-9 or '-'". The file: "a UTF-8 encoded text key file {your-key}.txt listing
the key in the file at the root directory"; Seznam: no HTML, no BOM. A `keyLocation` file in a folder limits
the URLs to that folder ("…/catalog/key12457EDd.txt can include any URLs starting with
http://example.com/catalog/"), same host only; "It is strongly recommended that you use Option 1" (the root).
One key on many hosts: "Yes, you can reuse the same key on two or more domains"
([Yandex](https://yandex.com/support/webmaster/en/indexnow/key.md)); every host still serves its own file
(FAQ). Redirects to the key file: not documented. Seznam re-checks the key "at most every 24 hours".

**Answers** (documentation): 200 "URL submitted successfully"; 202 "URL received. IndexNow key validation
pending."; 400 "Invalid format"; 403 "key not valid (e.g. key not found, file found but key not in the
file)"; 422 "URLs which don't belong to the host or the key is not matching the schema"; 429 "Too Many
Requests (potential Spam)". The key is checked later: "For your first request, you may receive an HTTP 202…
the search engine will verify your key before indexing" (FAQ). Yandex adds 405 and 422 texts ("No more than
10000 urls allowed", "Url list cannot be empty").

**Limits and use.** indexnow.org "does not publicly disclose exact rate limits… each participating search
engine sets its own daily submission thresholds per site"; on 429 "retry after the time specified in the
Retry-After header". Yandex: "There is no limit on the number of requests"; 429 = per-IP; the same URL
"at 10-minute intervals". Seznam: not limited by URL count. Submit pages "added, updated, or removed"
(incl. redirects, 404, 410); "not designed for submitting every URL on your site at once" except "after a
migration or redesign"; submissions count against crawl quota (FAQ).

**CORS.** Not documented. Preflights with an extension `Origin` got no `Access-Control-Allow-Origin` from any
endpoint (api.indexnow.org and bing.com: 405 `Allow: GET, POST`). → Send from the background with a host
permission, not from a page.

**Bing and AI answers.** [Bing guidelines](https://www.bing.com/webmasters/help/webmaster-guidelines-30fba23a):
"Timely notifications help Bing refresh the index and reduce outdated or incorrect URL references in Copilot
responses and grounding results." Nothing official found about ChatGPT.

## Cloudflare Crawler Hints

[Docs](https://developers.cloudflare.com/cache/advanced-configuration/crawler-hints/) (page dated
2026-12-19): a hint is "a visitor request that is a cache `MISS`, with a `200` response from your origin…
Cloudflare then sends the URL to IndexNow"; "Cloudflare submits the URLs with its own IndexNow key. You do
not need to add an IndexNow key file"; every plan, Free included; free of charge
([blog](https://blog.cloudflare.com/cloudflare-now-supports-indexnow/)).

- **No documented API.** The API reference has no "crawler hint", "crawlhint" or "IndexNow"; the only
  documented way is the dashboard: "go to the **Configuration** page… Enable **Crawler Hints**". An
  undocumented endpoint (`/zones/{id}/flags/products/cache/changes`, `crawlhints_enabled`) circulates but is
  in no official source.
- **HTML pages are not hinted by default:** "HTML pages do not send hints with the default cache
  configuration" — that needs a Cache Rule. "Only `MISS` sends a hint"; an expired copy does not; any query
  string skips; "Hints depend on visitor traffic"; deleted or moved pages are not reported; no log of what
  was sent.
- "If a Worker route matches the URL, Cloudflare does not send a hint" — a key-file route must be the exact
  path, never `host/*`.

## Serving the key file from Cloudflare

Only a **Worker route** can answer one path with a `200` text body on the Free plan:
- Snippets: not on Free. WAF custom response: Pro+, status 400–499 only. Custom Error Rules: not on Free,
  status ≥ 400. Redirect and Transform Rules: no body
  ([snippets](https://developers.cloudflare.com/rules/snippets/),
  [WAF](https://developers.cloudflare.com/waf/custom-rules/create-dashboard/),
  [custom errors](https://developers.cloudflare.com/rules/custom-errors/),
  [transform](https://developers.cloudflare.com/rules/transform/)).
- **Worker** (API reference, section workers, `…/api/workers/llms-full.txt`): `POST
  /accounts/{id}/workers/workers` creates one; the schema marks `name`, `logpush`, `observability`,
  `subdomain` (`enabled` — "Whether the *.workers.dev subdomain is enabled"), `tags`, `tail_consumers` as
  required. `GET`/`PUT`/`DELETE /accounts/{id}/workers/workers/{worker_id}`: `worker_id` is "Identifier for
  the Worker, which can be ID or name"; `PUT` is "a complete replacement of a Worker… on an existing Worker".
  Code: `POST /accounts/{id}/workers/workers/{worker_id}/versions?deploy=true` ("a deployment will be
  created that sends 100% of traffic to the new version"; `modules[]` of `name`, `content_base64`,
  `content_type`, plus `main_module`, `compatibility_date`). The older `PUT
  /accounts/{id}/workers/scripts/{name}` (multipart, `metadata.main_module`) is marked "Deprecated".
  Permission: "`Workers Scripts Write`, `Workers Admin`, `Workers Editor`…" (account).
- **Route:** `POST /zones/{zone_id}/workers/routes` `{"pattern","script"}`, permission "`Workers Routes Write`"
  (zone). Routes need a proxied hostname ("Routes add Workers functionality to your existing proxied
  hostnames"); the pattern matches the whole URL with the query string, the path is case-sensitive; one route
  per hostname (`example.com` and `www.example.com`); "If you omit a scheme in your route pattern, it will
  match both `http://` and `https://` URLs"; "When more than one route pattern could match a request URL,
  the most specific route pattern wins" — an exact `host/<key>.txt` beats the user's own `host/*`
  ([routes](https://developers.cloudflare.com/workers/configuration/routing/routes/)). `GET
  /zones/{zone_id}/workers/routes` lists a zone's routes (`pattern`, `script`), `DELETE …/routes/{route_id}`
  removes one.
- **Limits on Free** ([limits](https://developers.cloudflare.com/workers/platform/limits/)): 100 Workers per
  account; 1,000 routed zones per Worker; 1,000 routes per zone; "daily request limit of 100,000 requests…
  Cloudflare returns **Error 1027**" (per account). Fail open "Bypasses the Worker", fail closed "Returns a
  Cloudflare `1027` error page" — set per route in the dashboard; the route API has no field for it and the
  default is not documented.
- **Global API Key** works for all of these: "Global API key has the exact same permissions as the user"
  ([keys](https://developers.cloudflare.com/fundamentals/api/get-started/keys/)). An API token needs the two
  Workers permissions added.

## Live check 2026-12-24 (U-30, a test account, the owner's go-ahead)

A Free account with three active Free zones, no Worker and **no workers.dev subdomain** (`GET
/accounts/{id}/workers/subdomain` → 404 code 10007, "Opening the Workers & Pages landing page for the first
time will create a workers.dev subdomain automatically"). Nothing was sent to IndexNow.

- **The token, as ADR-0019 p. 9 plans it:** made with the owner's Global API Key by `POST
  /accounts/{id}/tokens` (an account token, `cfat_…`, 53 characters; `expires_on` 24 h, no milliseconds).
  The groups were found by name in `GET /accounts/{id}/tokens/permission_groups`, each exactly once:
  `Workers Scripts Write` `e086da7e2179491d91ee5f35b3ca210a` (scope `com.cloudflare.api.account`),
  `Workers Routes Write` `28f4b596e7d643029c524985477ae49a`, `Zone Read` `c8fed203ed3043cba015a93ad1616f1f`,
  `DNS Read` `82e64a83756745bbbb1c9c2701bf816b` (scope `com.cloudflare.api.account.zone`). Two policies were
  accepted at once: the account resource `com.cloudflare.api.account.<id>: "*"` with Workers Scripts Write,
  and the named zones as flat `com.cloudflare.api.account.zone.<zone_id>: "*"` with the three zone groups.
  `GET /accounts/{id}/tokens/verify` → `active`. With this token `GET /zones` shows only the named zones.
- The Global API Key of this account is in the newer format: `cfk_` + 48 characters (52 in all). The
  extension's key check (`src/shared/cf-key.ts`) already takes it.
- **The Worker:** `POST /accounts/{id}/workers/workers` with `logpush: false`, `observability: {enabled:
  false}`, `subdomain: {enabled: false, previews_enabled: false}`, `tags: ["webmaster-tools-indexnow-v1"]`,
  `tail_consumers: []` → 200; the answer echoes the tags and the subdomain. `POST …/workers/{name}/versions
  ?deploy=true` with one ES module (`application/javascript+module`, `compatibility_date` `2026-12-01`) →
  200. **The first upload on an account with no workers.dev subdomain works**, and none is created for it.
  `GET …/workers/workers/{name}` by name → 200 with the tags; after `DELETE` by name → 404 code 10007 ("This
  Worker does not exist on your account").
- **The route:** `POST /zones/{id}/workers/routes {pattern: "host/<key>.txt", script: "<worker name>"}` →
  200: **a route's `script` takes a Worker of the new API by its name**. `GET …/routes/{id}` gives `id`,
  `pattern`, `script` and **`request_limit_fail_open: false`** — the default of a route made by the API is
  fail closed (past the Free daily limit the key file answers error 1027; only that path is routed, the
  site is not affected). `DELETE …/routes/{id}` → 200; no route of ours was left.
- **A DNS-only hostname is not served.** All three test hostnames have DNS-only records (`CNAME
  proxied=false`): requests go straight to the origin, which answered `404 text/html` for the key file with
  the route in place, as expected (cf. "Routes add Workers functionality to your existing proxied
  hostnames" above). This is the `not_proxied` skip of ADR-0019.
- **A proxied hostname is served at once.** A temporary proxied record `wmt-probe.<zone>` (`AAAA 100::`,
  no origin; token with DNS Write on that zone only), the same Worker and an exact route: the key file
  answered **`200`, `text/plain; charset=utf-8`, the body equal to the key, 2 s after the route was made**
  (the first try). The hostname's home page, not routed, answered `523` (no origin), so only the exact path
  reaches the Worker. Route, Worker and record were then deleted; none was left.

## Open
- An API for Crawler Hints: none documented. A dashboard network trace would show the internal call, but
  relying on it means an undocumented API.
- www and the bare domain as one host or two; redirects to the key file; whether a 202 key check is per
  engine; the answers' bodies.
- Not checked: Pages, Workers static assets, Page Rules as a way to serve the file.
