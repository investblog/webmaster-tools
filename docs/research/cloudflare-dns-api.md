---
type: research
status: active
tags: [cloudflare, dns, txt, api, rate-limit]
project: webmaster-tools
---

# Cloudflare API for TXT records: verified facts (2026-12-10)

Every statement comes with a page of the official documentation read on 2026-12-10 (additions carry
their own date). **UNCONFIRMED** — not found in the documentation; to be checked by the first real
request.

The sibling extension `cloudflare-tools` (`src/background/cf-client.ts`) has zones (`listZones`,
`checkZoneExists`) but **no DNS records** — creating and finding TXT records is written from scratch.

## Zone by domain
- `GET https://api.cloudflare.com/client/v4/zones?name=<domain>`, token permission `Zone Zone Read`.
  `per_page` 5–50, default 20.
  <https://developers.cloudflare.com/api/resources/zones/methods/list/>
- A subdomain (`blog.example.com`) is not a zone: we look for the zone by dropping labels from the left
  until one is found (`blog.example.com` → `example.com`). This is our algorithm, not from the
  documentation.

## Finding a record
- `GET /zones/{zone_id}/dns_records?type=TXT&name.exact=<fqdn>`; name filters are case-insensitive.
  Permission `DNS Read` or `DNS Write`.
  <https://developers.cloudflare.com/api/resources/dns/subresources/records/methods/list/>
- Parameters checked word for word on 2026-12-11 (U-15 closed): "name optional string Exact value of
  the DNS record name. This is a convenience alias for name.exact"; likewise `content` →
  `content.exact`; "Name filters are case-insensitive", "Content filters are case-insensitive". The code
  filters by `name` and compares the content itself, without quotes (`unquoteTxt`).

## Creating a record
- `POST /zones/{zone_id}/dns_records`, token permission **`DNS Write`**.
  <https://developers.cloudflare.com/api/resources/dns/subresources/records/methods/create/>
- `name` — **the full name with the zone, in punycode** (for the apex — the zone name or `@`).
- `ttl`: `1` = automatic, otherwise 60–86400.
- TXT content is strings of ≤ 255 bytes; Cloudflare splits long ones itself. Whether quotes must be
  sent in `content` — **UNCONFIRMED** (we send none and check the first response).
- Which body fields are required — the page contradicts itself (JSON schema: all optional; Terraform:
  `name`, `ttl`, `type`). We always send `type`, `name`, `content`, `ttl`.

## Token verification (added 2026-12-11)
- User token: `GET /user/tokens/verify`, header `Authorization: Bearer <token>`; `result.status` —
  `active` / `disabled` / `expired`, optional `expires_on`, `not_before`.
  <https://developers.cloudflare.com/api/resources/user/subresources/tokens/methods/verify/>
- Account token (prefix `cfat_`): "The `/user/tokens/verify` endpoint only verifies user API tokens.
  Use the account endpoint for Account API tokens" — `GET /accounts/{account_id}/tokens/verify`.
  <https://developers.cloudflare.com/fundamentals/api/get-started/account-owned-tokens/>
- v4 response: `{success, errors[{code, message}], messages, result}`; error example
  `{"errors":[{"code":7003,"message":"No route for the URI"}],"result":null,"success":false}`. Codes and
  HTTP statuses of authorization errors were **not found** on the pages read.
- The `name` filter is an alias of `name.exact`, `content` an alias of `content.exact` (both exact,
  case-insensitive; checked word for word 2026-12-11, see "Finding a record").
- TXT `content`: "quoted "character strings" (RFC 1035), each with a length of up to 255 bytes"; long
  strings are split automatically. Whether literal quotes are needed in the request — **not said**.
- The record types page: "For new records, if you save your TXT content without any quotes, Cloudflare
  will automatically add double quotes" (dateModified 2026-10-15)
  <https://developers.cloudflare.com/dns/manage-dns-records/reference/dns-record-types/#txt>. Whether
  this applies to the API and what the record list returns — with or without quotes — a live run will
  tell (U-4).

## Global API Key → account token (2026-12-12, ADR-0005)
- Formats: Global API Key — `cfk_` + 40 characters + a checksum; before 2026 — "37–45 character
  lowercase hex string". Tokens: `cfut_…` (user), `cfat_…` (account), before 2026 — "40-character
  alphanumeric string". <https://developers.cloudflare.com/fundamentals/api/get-started/token-formats/>
- The key: "Global API key (legacy)", "When possible, use API tokens instead of Global API key";
  permissions — "the exact same permissions as the user". Headers — `X-Auth-Email` + `X-Auth-Key`
  (examples at <https://developers.cloudflare.com/fundamentals/api/how-to/make-api-calls/>).
- `GET /accounts`: `per_page` 5–50, default 20; fields `id` (32 characters), `name`; accepts both a
  token and "API Email + API Key". <https://developers.cloudflare.com/api/resources/accounts/methods/list/>
- `POST /accounts/{account_id}/tokens`: body `name` (≤ 120), `policies[{effect, permission_groups[{id}],
  resources}]`, optional `expires_on`, `not_before` (UTC like `2018-07-01T05:20:00Z`); response
  `result.id`, `result.value` (the value is given only here). The caller needs
  `Account API Tokens Write`.
  <https://developers.cloudflare.com/api/resources/accounts/subresources/tokens/methods/create/>
- "All zones in an account": `"com.cloudflare.api.account.<ACCOUNT_ID>": {"com.cloudflare.api.account.zone.*": "*"}`.
  <https://developers.cloudflare.com/fundamentals/api/how-to/create-via-api/>
- `DELETE /accounts/{account_id}/tokens/{token_id}` — "Destroy an Account Owned API token".
  <https://developers.cloudflare.com/api/resources/accounts/subresources/tokens/methods/delete/>
- Permission group names: "Zone Read", "DNS Write" (the name "DNS Edit" is not on the page); IDs are not
  on the page — `GET /accounts/{id}/tokens/permission_groups` returns them (Bearer only).
  <https://developers.cloudflare.com/fundamentals/api/reference/permissions/>
- **UNCONFIRMED in the documentation, taken from the working code of another (private) project; a live
  run will check:**
  - creating and deleting an account token with `X-Auth-Email` + `X-Auth-Key` — the create and delete
    pages name only Bearer;
  - group IDs: Zone Read `c8fed203ed3043cba015a93ad1616f1f`, DNS Write (named `DNS Edit` there)
    `4755a26eedb94da69e1066d98aa820be`;
  - key refusal codes: `9103` (unknown key + email pair), `9106`/`9107` (missing or malformed
    headers), `10000` (authentication);
  - Cloudflare rejects `expires_on` with milliseconds (we set no expiry).
- **Verified live 2026-12-12** (a key entered in the panel, an account with a test zone): key + email
  created an account token (`cfat_…`), the connection saved it with `accountId`; with this token
  `GET /zones` → 200 (the zone is visible), `GET /zones/{id}/dns_records` → 200. Confirmed: creating a
  token with the key, and Zone Read. Not yet checked: deleting a token with the key (it runs only when
  saving fails), the refusal codes.
- **TXT live 2026-12-12** (a regular token, zone `example.com`):
  `POST /zones/{id}/dns_records` `{type:"TXT", name:"example.com", content:"google-site-verification=…",
  ttl:1}` **without quotes** → 200; both the response and `GET …/dns_records?type=TXT&name=…` return
  `content` without quotes as well (U-4: quotes are not needed). DNS Write confirmed.
- **A `pending` zone** (same run): `GET /zones` returns the zone with `status: "pending"` when the
  domain's nameservers are still at the registrar (`original_name_servers`), not at Cloudflare
  (`name_servers`). The record is created and read through the API, but it does not exist outside —
  neither `dns.google` nor `cloudflare-dns.com` sees it, and Google answers "token could not be found".
  For us: a zone that is not `active` → the record will not become visible until the site owner switches
  the nameservers.

## Zone status and type (U-21, 2026-12-12)
- `status`: `initializing` | `pending` | `active` | `moved`
  (<https://developers.cloudflare.com/api/resources/zones/methods/get/>). Per
  <https://developers.cloudflare.com/dns/zone-setups/reference/domain-status/>:
  - `initializing` — setup in the dashboard is not finished, Cloudflare does not answer for the domain;
    deleted after 28 days;
  - `pending` — "Pending Nameserver Update": Cloudflare answers only on its assigned nameservers; until
    the delegation changes, public resolvers do not go there (our live run confirmed this); on Free it
    is deleted after 28 days without activation;
  - `active` — nameservers switched (or the TXT confirmed for a partial setup);
  - `moved` — DNS checks failed: Cloudflare's nameservers are no longer in the delegation; on Free the
    zone is deleted after 7 days.
- `type`: `full` (DNS at Cloudflare) | `partial` (CNAME setup: authoritative DNS at another provider,
  records in Cloudflare are not served publicly, <https://developers.cloudflare.com/dns/zone-setups/partial-setup/>)
  | `secondary` (records come from the primary DNS via AXFR/IXFR,
  <https://developers.cloudflare.com/dns/zone-setups/zone-transfers/cloudflare-as-secondary/>) | `internal`.
- `name_servers` — Cloudflare's assigned nameservers (a `pending` zone has them — seen live),
  `original_name_servers` — the nameservers before the move (at the registrar).
- `PUT /zones/{id}/activation_check` — speed up the activation check; needs `Zone Write` (our token has
  only Zone Read), no more than once an hour on Free
  (<https://developers.cloudflare.com/api/resources/zones/subresources/activation_check/methods/trigger/>).

## Creating a zone (ADR-0007, 2026-12-12)
- `POST /zones`: body `account` (`{id}`), `name` (RFC 1035), `type` (`full` | `partial` | `secondary` |
  `internal`, default `full`). Permissions "at least one required: `Zone Zone Edit`, `Zone DNS Edit`".
  Response: `result.id`, `status`, `name_servers` and more. The zone "is created in a pending state and
  must be activated by updating your domain's nameservers to point to Cloudflare". `jump_start` is
  **not** on the page (neither as a field nor as deprecated).
  <https://developers.cloudflare.com/api/resources/zones/methods/create/>
- Bulk adding: "you can only sign up a maximum of 25 domains every 10 minutes"; "if you have over 50
  domains and, of those domains, more are pending than active, you will be blocked from adding more".
  The example uses `Authorization: Bearer`; the permissions needed — "Zone-level `Administrator`",
  "Zone-level `Zone: Edit` and `DNS: Edit`" or "Account-level `Domain Administrator`". A Global API Key
  is not required for adding (the scan example there uses `X-Auth-Email`/`X-Auth-Key`). Error codes for
  the limits are **not described**.
  <https://developers.cloudflare.com/fundamentals/setup/manage-domains/add-multiple-sites-automation/>
- `PUT /zones/{id}/activation_check` with no body, permission `Zone Write`; "every 5 min for paygo/ent
  customers, every hour for FREE Zones".
  <https://developers.cloudflare.com/api/resources/zones/subresources/activation_check/methods/trigger/>
- Permission groups: the table with scope `com.cloudflare.api.account.zone` lists "Zone Edit", "Zone
  Read", "DNS Read", "DNS Write"; the second table has "Zone Write" ("Grants write access to zone
  management"). The names do not match the zone creation page ("Zone Zone Edit"). The IDs of the Zone
  Write/Edit groups are **not printed** in the documentation; create-via-api: "the permission `name` is
  cosmetic and subject to change" — the `id` is the key.
  <https://developers.cloudflare.com/fundamentals/api/reference/permissions/>,
  <https://developers.cloudflare.com/fundamentals/api/how-to/create-via-api/>
- Group list: `GET /accounts/{id}/tokens/permission_groups` (permissions `Account API Tokens Read/Write`)
  and `GET /user/tokens/permission_groups`; filters `name`, `scope` (URL-encoded); fields `id`, `name`,
  `scopes`, `is_selectable`. The documentation shows Bearer authorization only. "Token creation performs
  the authoritative permission check."
  <https://developers.cloudflare.com/api/resources/accounts/subresources/tokens/subresources/permission_groups/methods/list/>
- Scan of existing records: `POST /zones/{id}/dns_records/scan/trigger` (permission `DNS Write`) —
  "this **does not** automatically add records to your zone"; only `POST …/scan/review` with `accepts`
  adds what was found. The scan is "not tailored to the specific zone… not all records are picked up";
  "You should always review your DNS records… before changing your nameservers". Without records after
  the nameserver switch — `DNS_PROBE_FINISHED_NXDOMAIN`; "Changing nameservers while DNSSEC is active can
  cause your domain to become unreachable".
  <https://developers.cloudflare.com/dns/zone-setups/full-setup/setup/>,
  <https://developers.cloudflare.com/dns/zone-setups/reference/dns-quick-scan/>
- Site records: `A` — `content` is IPv4, `CNAME` — a host name that "must not match the record's name";
  `proxied` defaults to `false`; "A/AAAA records cannot exist on the same name as CNAME records". CNAME
  at the apex: "CNAME flattening occurs by default for all plans when your domain uses a CNAME record for
  its zone apex".
  <https://developers.cloudflare.com/api/resources/dns/subresources/records/methods/create/>,
  <https://developers.cloudflare.com/dns/cname-flattening/set-up-cname-flattening/>
- **Not from the documentation:** Cloudflare Tools (the sibling extension) treats code `1061` as "zone
  already exists" and `9109` as missing permissions, and asks for "Zone: Edit" on account resources to
  create zones (`src/shared/types/errors.ts`, not verified live). Maintainer's experience (2026-12-12):
  bulk adding worked only with the key; with a token — one at a time, or roughly as many as the account
  already has domains (U-25).

## Records import (ADR-0018, read 2026-12-22)
- **Create** (`POST /zones/{id}/dns_records`, [create](https://developers.cloudflare.com/api/dns/records/methods/create/)):
  `A`/`AAAA`/`CNAME`/`NS` take `content`; `MX` takes `content` and `priority` (0–65535, "Required for MX");
  `TXT` content is quoted character strings — "Cloudflare will automatically add double quotes" to
  unquoted content, and "strings exceeding this allowed maximum length are automatically split"
  ([record types](https://developers.cloudflare.com/dns/manage-dns-records/reference/dns-record-types/));
  `CAA` and `SRV` take `data` (`{flags, tag, value}`; `{priority, weight, port, target}`); `ttl` is 1
  (automatic) or 60–86400; `proxied` defaults to `false`.
- **Same name:** "A/AAAA records cannot exist on the same name as CNAME records"; "NS records cannot exist
  on the same name as any other record type". MX or TXT next to a CNAME — not stated. Error codes for a
  duplicate or a conflict — not stated.
- **Batch** (`POST /zones/{id}/dns_records/batch`, [how-to](https://developers.cloudflare.com/dns/manage-dns-records/how-to/batch-record-changes/)):
  `deletes`, `patches`, `puts`, `posts` (new records, no `id`), run in that order "in a single database
  transaction"; "If any of the individual action fails, no changes are applied and the API returns the
  first error it encountered". Free: 200 records per action. Permission `DNS Write`.
- **Zone size:** Free zones created on or after 2024-09-01 hold 200 records
  ([manage records](https://developers.cloudflare.com/dns/manage-dns-records/)).
- **List** (`GET /zones/{id}/dns_records`): `name` is an exact, case-insensitive match; `per_page`
  defaults to 100; `page`; `result_info.total_pages`.
- **Quick scan** ([trigger](https://developers.cloudflare.com/api/dns/records/methods/scan-trigger/),
  [list](https://developers.cloudflare.com/api/dns/records/methods/scan-list/),
  [review](https://developers.cloudflare.com/api/dns/records/methods/scan-review/)): the trigger "initiates
  an asynchronous scan… Useful if you haven't updated your nameservers yet", with no result and no
  completion signal; `GET …/scan/review` lists "records discovered up to this point… Additional records
  may be discovered by the scan later"; `POST …/scan/review` takes `accepts` (record objects) and
  `rejects` (`{id}`). The scan looks for common names (`@`, `www`, `mail`, MX); "it is expected that the
  scan will not find" custom hostnames or DKIM ([quick scan](https://developers.cloudflare.com/dns/zone-setups/reference/dns-quick-scan/)).
  Whether a zone created through the API is scanned by itself — not stated.

## Limits
- **1200 requests per 5 minutes per user**, counted together with the dashboard; exceeding it gives `429`
  on all calls for the next 5 minutes.
  <https://developers.cloudflare.com/fundamentals/api/reference/limits/>

## What follows for us
- The minimal token for domain verification: `Zone Zone Read` + `DNS Write` on the zones needed. The
  instructions in the UI ask for exactly that. A Global API Key pasted instead of a token is not stored:
  it creates such an account token (ADR-0005).
- A batch of N domains = ~3N requests (zone, record lookup, creation) → 300+ domains at once hit the
  limit; the queue keeps a margin (see the spec, NFR "limits").
