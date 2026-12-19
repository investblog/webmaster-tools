---
type: research
status: active
tags: [bunny, dns, txt, api, scoped-key]
project: webmaster-tools
---

# Bunny DNS API and scoped keys: facts (2026-12-17)

For the Bunny DNS connection in the extension (ADR-0013). First — what the documentation says (pages
read on 2026-12-17), then — what was verified live on a real account with a test zone and key
(2026-12-17). **UNCONFIRMED** — not said anywhere and not verified live.

`docs.bunny.net/reference/...` now redirects to `bunny.net/docs/reference/...`.

## From the documentation

### Keys
- Header `AccessKey: <key>` on `https://api.bunny.net`.
  <https://bunny.net/docs/reference/bunnynet-api-overview>
- The account key: "Your API key has full access to your account".
  <https://bunny.net/docs/account/api-keys.md>
- Scoped keys (Account → Scoped API keys):
  - permissions per product, resources "All" or "Selected", an expiry (30 d, 90 d, 1 year or custom), an
    IP list;
  - shown once and never changed;
  - "Grant all permissions and resources" is the same as the account key.
  <https://bunny.net/docs/account/scoped-api-keys.md>
- `POST /apikey/scoped`:
  - called with the account key; a scoped key can do it only if it has `GlobalAllow`, otherwise 401;
  - body: `Name` (required, 1–100 characters, unique in the account), `Description`, `ValidIps`,
    `Expiry` (null — no expiry), `Permissions` (e.g. `"EdgeScript.Read"`), `Resources` (type → ID or
    `"*"`), `GlobalAllow`;
  - response 200: `{Id, Key}`, `Key` starts with `bnyscpd_` and is returned once;
  - errors: `scopedapikey.duplicate_name`, `scopedapikey.limit_reached`, `scopedapikey.role_forbidden`.
  <https://bunny.net/docs/api-reference/core/scoped-api-keys/create-scoped-api-key.md>
- `DELETE /apikey/scoped/{id}` → 204: "some services can keep accepting it for a few minutes".
  <https://bunny.net/docs/api-reference/core/scoped-api-keys/delete-scoped-api-key.md>
- `GET /apikey/scoped/{id}` (account key or `GlobalAllow`): `Expiry`, `Permissions`, `Resources`,
  `GlobalAllow`. Whether a key without `GlobalAllow` can read itself — not said.
  <https://bunny.net/docs/api-reference/core/scoped-api-keys/get-scoped-api-key.md>
- DNS permissions in the method descriptions: `DnsZone.Read`, `DnsZone.Update`, `DnsZone.Create`,
  `DnsZone.Delete`.
  <https://bunny.net/docs/reference/dnszonepublic_add>

### Zones and records
- `GET /dnszone`:
  - parameters: `page`, `perPage` (5–1000, default 1000), `search` ("filter the results"), `view`
    (0 Full, 1 Lite);
  - response: `{Items, CurrentPage, TotalItems, HasMoreItems}`;
  - zone fields: `Id`, `Domain`, `Records`, `NameserversDetected`, `CustomNameserversEnabled`,
    `Nameserver1/2`, `NameserversNextCheck`, `SoaEmail`, `DnsSecEnabled`, …
  <https://bunny.net/docs/reference/dnszonepublic_index>
- `GET /dnszone/{id}`: the zone with `Records`; record fields — `Id`, `Type`, `Ttl`, `Value`, `Name`,
  `Weight`, `Priority`, `Port`, `Flags`, `Tag`, `Accelerated`, `Disabled`, `Comment`, …
  <https://bunny.net/docs/reference/dnszonepublic_index2>
- `Type`: 0 A, 1 AAAA, 2 CNAME, 3 TXT, 4 MX, 5 Redirect, 6 Flatten, 7 Pull Zone, 8 SRV, 9 CAA,
  10 PTR, 11 Script, 12 NS, 13 SVCB, 14 HTTPS, 15 TLSA. (same page)
- Records:
  - add: `PUT /dnszone/{zoneId}/records` → 201 with the record;
    <https://bunny.net/docs/reference/dnszonepublic_addrecord>
  - update: `POST …/records/{id}` → 204;
    <https://bunny.net/docs/api-reference/core/dns-zone/update-dns-record.md>
  - delete: `DELETE …/records/{id}` → 204, and 409 — "being modified by another request. Retry
    shortly". <https://bunny.net/docs/reference/dnszonepublic_deleterecord>
- `POST /dnszone {Domain, Records?}` → 201. <https://bunny.net/docs/reference/dnszonepublic_add>
- How to write the apex name, whether `Name` is relative, whether TXT needs quotes — the API
  documentation does not say. On the records page: in the dashboard form "Leave empty for the root
  domain", in the CLI "`'@'` targets the zone apex". <https://bunny.net/docs/dns/records.md>
- Default nameservers — `kiki.bunny.net`, `coco.bunny.net`; a change at the registrar "can take up to 48
  hours". <https://bunny.net/docs/dns/nameservers.md>
- Limits: 5000 records per zone, 500 zones per account (raised on request).
  <https://bunny.net/docs/dns/limits.md>
- Errors: `{"ErrorKey","Field","Message"}`; 400, 401, 403, 404, 429, 500. Request rate limit numbers are
  not given. <https://bunny.net/docs/api-reference/core/errors.md>

## Verified live (2026-12-17)

Method: a project script that loaded the key itself, never printing keys. It created a scoped key and the
zone `bunny-dns-test.webmaster.software`, wrote records and read them through the API. In a second run,
for the duration of the test, the name was delegated to `kiki`/`coco` with two NS records in the
Cloudflare zone `webmaster.software`, and the records were read through `dns.google` (DoH). Then the NS
records, the zone and the key were deleted: 0 DNS zones left in the account.

### Keys
- A scoped key created by `POST /apikey/scoped`: `bnyscpd_…`, 53 characters. The account key — no
  prefix, 72 characters.
- Permissions in the response are lower-case: `["dnszone.read","dnszone.update","dnszone.create"]`,
  `Resources: {"dnszone":[{"Id":"*"}]}`, `GlobalAllow: false`.
- The permission catalogue (`GET /apikey/scoped/permissions`, with the account key) — for `DnsZone`:
  - `Read`, `Update`, `Delete`, `Statistics`, `Logs` with `WildcardOnly: false`;
  - `Create` with `WildcardOnly: true`, i.e. only on all zones.
  Resource types: Billing, AuditLog, DnsZone, PullZone, StorageZone, LoadBalancer, Shield, EdgeScript,
  VideoLibrary, MagicContainers, Database.
- A scoped key without `GlobalAllow`:
  - on `/apikey/scoped/permissions` and `/apikey/scoped/{its own Id}` → 401
    `{"ErrorKey":"authentication.failed"}`;
  - on `GET /pullzone` → 403 `{"errorKey":"scopedApiKey.forbidden","field":"ScopedApiKey"}` — keys in
    camelCase, starting lower-case;
  - on `GET /dnszone` → 200.
- No key: `GET /dnszone` → 401 `{"Message":"Authorization has been denied for this request."}`.

### Zones
- `POST /dnszone {Domain}` → 201 with the zone body (`Id`, `Nameserver1: kiki.bunny.net`, `Nameserver2:
  coco.bunny.net`, `SoaEmail`: Bunny's own hostmaster address).
- The same domain again → 400 `{"ErrorKey":"dnszone.name_taken","Field":"Name"}`.
- `NameserversDetected: true` right after creating an undelegated zone. Second run: for 7 min without
  delegation and 7 min with it the field stayed `true`, and `NameserversNextCheck` stayed the same moment
  in the past (creation + 5 min): no check happened. The field does not tell where the nameservers are.
- `view=1` in `GET /dnszone` — the same fields, `Records: null`; without it — the records of all zones.
- `search=webmaster` found `bunny-dns-test.webmaster.software` — a substring search.

### Records
- `PUT …/records` → 201 `{Id, Type, Name, Value, Ttl, …}`.
- `Name` is stored relative:
  - `""` and `"@"` → `""`;
  - `fq.<zone>` and `fq.<zone>.` → `fq`;
  - `UP` → `up`.
  A `Name` equal to the zone itself → `""` (second run).
- `Value` is stored as sent: `"\"quoted value\""` is served by the resolver with the quotes inside the
  string. A 300-character TXT was accepted and resolves in full.
- Repeating the same TXT (name and value) → a second record; there is no duplicate check.
- A CNAME at the apex is accepted (in the first run — next to an A at the apex). It is served flattened:
  the apex `A` returned the target's addresses (`example.com`), the apex `CNAME` — empty. Type 6
  (Flatten) from the documentation → 400
  `{"ErrorKey":"validation_error","Field":"Type","Message":"Unknown record type"}`.
- Without `Ttl` → `Ttl: 0`, the record resolves.
- Update → 204; delete → 204.

### Visibility (delegated zone, `dns.google`)
- A TXT at the apex — 11 s after the NS records were added; two TXT records at the apex are both served.
- A record added to a live zone — after 5 s.
- `A` at the apex and `CNAME www` resolve.
- UDP queries to `kiki`/`coco` from the test machine did not get through (timeout); over TCP `coco`
  answered with an error for an undelegated zone.

### CORS
- `OPTIONS` to `api.bunny.net` with `Origin: chrome-extension://…` → 200, `Access-Control-Allow-Origin: *`,
  `Allow-Headers: accesskey,content-type`. A 401 response without a key also carries `Allow-Origin: *`.
- With a real key — not checked. Not needed for the extension: `api.bunny.net` will be in
  `host_permissions`, like `api.cloudflare.com`.

### Keys: second run
- A deleted key — at once and after 2 min; a key with an expired `Expiry` — the same:
  401 `{"Message":"Authorization has been denied for this request."}`.
- A key without `DnsZone.Create`, `POST /dnszone` → 403 `scopedApiKey.forbidden`.
- A key for one selected zone:
  - `GET /dnszone` (the list) → 403 `scopedApiKey.forbidden`;
  - `GET /dnszone/{id}` of its zone → 200;
  - `PUT` of a record → 201.
  Such a key cannot find zones.
- A scoped key with `GlobalAllow: true`: `GET /apikey/scoped/permissions` → 200; an ordinary scoped key
  gets 401.

## Not verified (U-26)
- The API request rate limit.
- Whether a non-subdomain zone (an apex domain at a registrar) has a nameserver check that the test
  subdomain zone did not have.
