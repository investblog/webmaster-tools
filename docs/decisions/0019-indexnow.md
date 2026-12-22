---
type: decision
status: proposed
tags: [indexnow, cloudflare, workers, crawler-hints, indexing]
project: webmaster-tools
---

# ADR-0019: IndexNow — bulk submission with the key file served by a Cloudflare Worker

**Status:** proposed 2026-12-23; not built. The version it ships in is the maintainer's call.

Maintainer decisions of 2026-12-22:
- IndexNow goes into the extension, automatic only: no "put this file on your site" step. What the user
  can do by hand, the extension does not need to offer.
- The key file is served from Cloudflare; adding Workers rights to the token is acceptable.
- Crawler Hints: a hint with a link to the zone's dashboard page, and a paragraph in the IndexNow guide.
  No undocumented API.
- A hostname that Cloudflare does not proxy is skipped, with the reason shown.

Facts: [research/indexnow.md](../research/indexnow.md). Extends FR-SET-3/3a, ADR-0005 and ADR-0007 p. 5
(token rights).

## Context
- IndexNow takes up to 10,000 URLs of one host per POST to `api.indexnow.org`. The engines verify the key
  file `https://<host>/<key>.txt`, often later (202). Google does not take part.
- On the Free plan only a Worker route can answer one path with a `200` text body. Routes work only on
  proxied hostnames. An exact route beats a less specific one, such as the user's own `host/*`. A route
  with no scheme matches both http and https.
- Our Cloudflare connections are tokens. A Global API Key only creates an account token and is never
  kept (ADR-0005). Today that token gets Zone Read, DNS Write and, when found, Zone Edit, all on
  zone-scoped resources.
- The user may run the extension in several browsers, or reinstall it without the backup. A key that
  lives only in one install must not break another install's key on the same Cloudflare account.

## Decision
1. **The key.** One key per install: 32 random lowercase hex characters, which fits both readings of the
   key rules. It is kept in the settings and travels in the backup file (FR-SET-6). It is not a secret:
   the protocol publishes it at the file's address.
2. **A stateless Worker.** One Worker per Cloudflare account, named `webmaster-tools-indexnow`:
   - **Code:** the path must match `^/([A-Za-z0-9-]{8,128})\.txt$`. If it does, the Worker answers the key
     from the path with `200 text/plain; charset=utf-8`. Any other path is passed through to the origin
     (`fetch(request)`).
   - **No key in the code.** The exact routes decide which keys are served, so two installs with
     different keys share one Worker without conflict. A lost key shows in the zone's routes.
   - **Settings:** created with `subdomain.enabled: false`, `observability.enabled: false`,
     `logpush: false`, and the tag `webmaster-tools-indexnow-v1`, which marks the Worker as ours and
     records its code version.
   - **Deploying:** `GET …/workers/workers/webmaster-tools-indexnow` (by name):
     - **404:** create it, then `POST …/versions?deploy=true` with the code.
     - **Found with our tag:** nothing to do. A later code version changes the tag and is deployed once.
     - **Found without our tag:** `failed: worker_name_taken`. We never overwrite someone else's Worker.
3. **The route.** For each host of the job, `GET /zones/{zone}/workers/routes`:
   - **`<host>/<key>.txt` already points to our Worker:** reuse it.
   - **The same pattern points to another script, or to none:** `failed: route_taken`.
   - **Otherwise:** `POST {pattern: "<host>/<key>.txt", script: "webmaster-tools-indexnow"}`.

   There is never a `/*` route: it would turn off Crawler Hints for the host and spend the Workers quota.
   www and the bare domain are separate hosts, so each gets its own route.
4. **Which hosts.**
   - **Zone:** the host's zone is found across the connections, as in `dns` (FR-DOM-3).
   - **Proxied:** the host needs a proxied `A`, `AAAA` or `CNAME` record. The exact name is checked
     first, then the zone's `*.` wildcard (DNS Read, which every connection already has).
   - **No zone:** `skipped: not_in_cloudflare`.
   - **A zone, but no proxied record:** `skipped: not_proxied`.

   Both reasons are shown in words in the job. A host whose zone is not `active` is skipped as
   `not_proxied`.
5. **The self-check.**
   - **What:** before the first submission for a host, the item fetches `https://<host>/<key>.txt` and
     compares the body (trimmed) with the key.
   - **Retries:** a mismatch is a transient error, since a new route takes effect within seconds. After the
     last retry it is `failed: key_file`, with what the host answered. The check catches whatever sits
     in front of the route, such as Access, a redirect or a challenge.
   - **Permission:** reading the user's site needs host access. "Start job" asks for the job's origins
     with one `permissions.request` (`https://<host>/*`), as sitemap loading does (FR-IDX-2). It also
     asks for `https://api.indexnow.org/*` (optional; NFR-PERM).
   - **Refused:** if the user refuses, the job does not start.
6. **The job.** A new job kind, `indexnow`:
   - **Input:** the inputs of the Indexing tab: a list, a file, a Search Console export, a sitemap.
     Duplicates and `#` fragments are dropped. A job takes up to 10,000 URLs, the protocol's limit for
     one POST.
   - **Items:** one per host, holding the host's URLs. The item's steps are `zone` → `worker` → `route` →
     `check` → `submit`. Items of one account share the Worker step (the first one deploys, the rest find
     it).
   - **`submit`:** a POST of `{host, key, urlList}`, with the key file at the root.
   - **Answers:**

     | IndexNow answer | Item status | What happens |
     |---|---|---|
     | 200 | `done` | Logged as "accepted". |
     | 202 | `done` | Logged as "accepted, the key is being checked", with no resubmit. |
     | 403 | transient retries, then `failed: key_rejected` | The engine may not see a fresh file yet. |
     | 400 or 422 | `failed: indexnow_rejected` | The answer's text is kept. |
     | 429 | transient | Waits for `Retry-After`. |
     | 5xx | transient | Retried. |

   - **Reports:** "Retry errors", the report and CSV follow FR-JOB. The CSV has one line per host, with
     its URL count and the answer.
7. **"Also send to IndexNow".** A checkbox when starting a Search Console indexing job creates a second,
   separate `indexnow` job with the same URLs, at once. It does not wait for the Google job, which clears
   only about 10 URLs a day.
8. **Token rights.**
   - **New token:** a token made from a key (ADR-0005) gets a second policy on the account resource
     (`com.cloudflare.api.account.<id>`) with `Workers Scripts Write`. The zone policy gets
     `Workers Routes Write`. Both group IDs are looked up by name in `permission_groups`, as Zone Edit is
     (ADR-0007 p. 5). If they are not found, the token is made without them, and the panel says IndexNow
     will not work with this connection.
   - **Token guide:** it adds both rights.
   - **Existing connections:** they are not changed. A 403, or 9109 with another 4xx, on `worker` or
     `route` gives `failed: cf_permission` with the hint "the token needs the Workers rights: replace the
     connection" (FR-SET-3a). A 401 gives `blocked_cf`, as everywhere.
   - **Many accounts:** a user token that spans several accounts deploys one Worker per zone account
     (`zone.account.id`).
9. **Crawler Hints.** It has no API, so the extension cannot see whether it is on. Two places:
   - The IndexNow tab's preview names each zone of the job with a "Crawler Hints" link to the zone's
     caching settings in the dashboard (the address is U-31). It is shown once, with one line on what it
     does: Cloudflare reports changed pages itself, and HTML only with a Cache Rule.
   - The IndexNow guide has a paragraph on it.
10. **Taking it back.** Settings → IndexNow → "Remove from Cloudflare" does two things:
    - **Routes:** it deletes, in every zone the connections see, the routes `*/<key>.txt` that point to our
      Worker.
    - **Worker:** in each account where no route points to our Worker any more (another install's key may
      still use it), it deletes the Worker.

    A confirmation names the counts before anything is deleted. Nothing is removed automatically, and
    removing a connection does not remove them.

## Consequences
- **Tokens:** the Cloudflare token gets broader rights (Workers on the account), and the store listings
  and the privacy policy name IndexNow and api.indexnow.org on the release day.
- **The user's account:** the extension leaves a Worker and one route per submitted host there. They
  answer only the key path, show in the dashboard under the extension's name, and can be removed from
  Settings.
- **Not covered:** domains outside Cloudflare, and hosts it does not proxy, get no IndexNow from the
  extension (the maintainer's choice: no manual path).
- **Live checks** (writes on a real account, with the maintainer's go-ahead): U-30 (a new-API Worker as a
  route's `script`; the default fail mode; the first Worker on a fresh account) and U-31 (the Crawler Hints
  dashboard address). After those, a real submission of a test host's URLs.

## Rejected
- **A key file the user uploads, or a DNS-only method:** manual. IndexNow has no DNS verification.
- **Turning on Crawler Hints through the undocumented `flags` endpoint:** an undocumented API can vanish
  silently.
- **The key written into the Worker's code:** a second install would overwrite the first one's key.
- **A `host/*` route:** it turns off Crawler Hints on the host, and every request of the site would count
  against the Workers Free quota.
- **Snippets, a WAF custom response, Custom Error Rules:** paid, or no `200`.
- **One item per URL:** IndexNow answers per POST, not per URL. Per-URL items would claim results the
  protocol does not give.
