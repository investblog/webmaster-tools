---
type: decision
status: active
tags: [cloudflare, dns, domains, zones]
project: webmaster-tools
---

# ADR-0007: The domains job adds the domain to Cloudflare itself (and the site records)

**Status: accepted 2026-12-12** (maintainer decision: take the broader token rights; warn about live
sites and DNSSEC; site records — "if we can manage the zone, we may as well help"; registrars — to the
backlog). Extends FR-DOM-2/3, FR-SET-3/3a, [ADR-0005](0005-cloudflare-global-key.md),
[ADR-0006](0006-inactive-cloudflare-zones.md).

## Context
- The path of a new domain's owner: buy it at a registrar → add the zone to Cloudflare → set the
  nameservers at the registrar → wait for activation → TXT, verification, property in GSC. The
  extension already does the steps after "add the zone" (waiting for the nameservers — ADR-0006).
  Today a domain outside Cloudflare goes to `manual_dns`, and the user goes to the dashboard or the
  sibling Cloudflare Tools extension for the zone.
- Facts ([research](../research/cloudflare-dns-api.md#creating-a-zone-adr-0007-2026-12-12)):
  `POST /zones` `{name, account:{id}, type}` → a `pending` zone with `name_servers`; rights "Zone Zone
  Edit" or "Zone DNS Edit". Limits: no more than 25 domains per 10 minutes; with 50+ domains, adding is
  blocked while more are pending than active. The error codes for these are not documented.
  `activation_check` needs `Zone Write`, once an hour on Free. Importing records: `scan/trigger` adds
  nothing without a separate `scan/review`; `jump_start` is no longer in the zone-creation docs.
- Maintainer observation (not from the docs): bulk adding worked only with a Global API Key; with a
  token — one at a time, or roughly as many as the account already has domains. It partly agrees with
  the docs (25 per 10 min, the "more pending than active" rule) — a live run checks it (U-25).
- The permission group ID for "Zone Write"/"Zone Edit" is not printed in the docs; the group list
  (`…/tokens/permission_groups?name=…`) is documented only with Bearer (U-24).
- The sibling Cloudflare Tools extension creates zones with a token and asks for "Zone: Edit" on the
  account's resources for that; it treats code 9109 and other 403s as missing rights.

## Decision
1. **Only when chosen for the job.** On the Domains tab, for domains "not in Cloudflare" the preview
   offers "Add to Cloudflare: [connection · account]". The choice is saved in the job parameters when
   the job is created (`params.createZone = {connectionId, accountId}`). Without it, "no zone" stays
   `manual_dns` as before; "Retry errors" on an older job does not create zones.
   The account: an account token (`cfat_`) — its own; a user token — `GET /accounts` (one — that one,
   several — a choice in the list).
2. **Which name.** The zone is created for exactly the name entered, and only if it looks like a root
   domain (two labels, or three with `co`/`com`/`net`/`org`/`edu`/`gov`/`ac`/`me` as the second — the
   Cloudflare Tools rule). A subdomain outside Cloudflare stays `manual_dns`, as before.
3. **The `zone_create` step** (between `dns` and a second `dns`). `dns` found no zone and the job allows
   creation → `zone_create`:
   - the connection is the one chosen in the job; if it was removed but another connection to the same
     account exists (an account token — by `accountId`, a user token — by `GET /accounts`; token
     replacement as in p. 5), that one is used;
   - first `GET /zones?name=<domain>` through this connection: the zone already exists (the step was
     interrupted) → it is used;
   - then one more search across all connections (the resolver cache): another job may have added the
     domain through another connection — then `dns` uses that zone and no `POST` is sent. Every
     `POST /zones` sent (successful or with a lost response) resets the cache, and a list requested
     before the reset does not enter the cache, so a race between two of the extension's jobs is seen; a
     zone added outside the extension within the last 10 minutes (the cache lifetime) is not seen by
     this search — a residual risk: Cloudflare then holds two pending zones in different accounts;
   - otherwise `POST /zones {name, account:{id}, type:"full"}`;
   - the created (or found) zone is **pinned at once** in `result.cf` with `name_servers`, and its id
     in `result.zoneCreated`; the zone cache is reset, then `dns` runs on the pinned zone (TXT created,
     `waiting_dns` with reason `ns_pending`, ADR-0006). A resolver with a stale list does not lose the
     zone. If another zone is pinned later (the connection was removed), the report does not show the
     earlier zone's nameservers;
   - the answer "zone already exists" (code 1061 in Cloudflare Tools, unconfirmed) while this connection
     cannot see the zone → `failed: zone_elsewhere` (the domain is in another Cloudflare account);
   - 403, or code 9109 with another 4xx (except 401; 408 and 429 are transient, like 5xx, per the common
     table) → `failed: cf_permission` with the hint "the token needs the Zone Edit right — update the
     connection"; 401 (even with 9109) → `blocked_cf`: the token itself was refused;
   - any other Cloudflare refusal (including limits, codes unknown — U-23) → `failed: zone_create` with
     the raw response; "Retry errors" tries again.
4. **Pace.** Zone creation has its own slow bucket: no more than 25 per 10 minutes per connection (plus
   Cloudflare's overall limit, NFR-LIM). No free slot → the item waits its turn (`working`, later),
   with no error and without spending any of the 10 transient-error retries. The timestamps are in
   IndexedDB (they survive a worker restart); the slot is taken before the request with a margin for
   the response time (up to a minute of waiting in the limiter — a longer wait is refused before
   sending — plus a 25 s timeout: if the worker stops before the response, the window does not get
   shorter) and after the response is moved to its actual time; a request that never went out (our
   shared limiter refused it) gives the slot back.
5. **Token rights.** The token guide: `Zone Read` + `DNS Write` + `Zone Edit` (the last one only to add
   domains). A token created with a key (ADR-0005) also gets `Zone Edit`: the group ID is looked up by
   name in the same account's `permission_groups` at creation time (U-24); if it is not found, the token
   is created without it and the panel says it cannot add domains. Existing connections do not change:
   for them zone creation gives `cf_permission`, and the way to replace them is FR-SET-3a (remove the
   connection, add the key or a new token again).
6. **Activation.** While an item waits for the nameservers (the `zone` step), `activation_check` is
   called no more than once an hour per zone (no right — silently skipped); Check now does the same.
   There is one timestamp per zone (in IndexedDB, shared by all items of that zone), taken before the
   call (a call that did not go out because of our limiter gives it back) — retries, restarts and
   several domains of one zone do not make the check more frequent; the call comes after a successful
   read of the zone and the wait-limit check.
7. **No record import** (amended by [ADR-0018](0018-dns-records-import.md): records on Namecheap's DNS
   are copied before the job switches the nameservers). Before starting a job that may create zones — a warning dialog (the
   `.dialog--warning` style on our `<dialog>`): for a working site, first move all its records into
   Cloudflare (the scan misses some) — otherwise the site disappears after the nameserver switch; turn
   off DNSSEC at the registrar before the switch; Cloudflare limits (25 per 10 minutes, "more pending
   than active"); an inactive zone on Free is deleted after 28 days; the extension does not delete
   zones. The job starts only after "Got it, start".
8. **Site records** (second slice, FR-DOM-10). An optional "Site address" field: IPv4 → `A`, host name →
   `CNAME` (Cloudflare flattens a CNAME at the apex on all plans), for `@` and `www`; a "Through
   Cloudflare (proxied)" toggle, off by default, as in the API. A record is created only if the name has
   no `A`/`AAAA`/`CNAME`; existing ones are never changed. Records are written only to a zone created by
   this job's `POST`: `zoneCreated` (the pinned zone, its nameservers in the report) is also set on a
   zone found instead of created, but such a zone gets no site records — another job with a different
   address may have added it.
9. **Registrars — after v1.** The user changes the nameservers at the registrar by hand (the pair is
   copied and exported in CSV). The Namecheap API is enabled only with 20+ domains, $50 on balance or
   spent, and needs an IPv4 allowlist — awkward from a browser on a home IP. In the ROADMAP.

## Consequences
- A new step and outcomes (`zone_create`; `zone_elsewhere`, `zone_create`) — in the spec, report and
  locales.
- The new token has broader rights: it can create and change the account's zones. The guide explains
  why.
- The extension does not delete zones (nor our TXT records): a zone created by mistake is removed by
  the user in the dashboard or in Cloudflare Tools.
- U-23…U-25 are closed by the first live run (on a test domain at Namecheap).
