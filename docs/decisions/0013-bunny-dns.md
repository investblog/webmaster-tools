---
type: decision
status: active
tags: [bunny, dns, auth, security]
project: webmaster-tools
---

# ADR-0013: Bunny DNS — a second DNS provider on a par with Cloudflare

**Status: accepted 2026-12-17; implementation in the next version, not in v1.** Maintainer decisions of
2026-12-17:
- "as with Cloudflare": TXT, adding the domain to Bunny DNS, and the site records;
- keys: both kinds are accepted, only a scoped key is stored;
- the same day, after the documents: do not ship the full set at launch, keep it for an extension
  update. In v1 the "Add connection" menu has a "Bunny DNS" item with the bunny.net mark and a "soon"
  note, like Yandex.Webmaster and Bing.

Facts — [research/bunny-dns-api.md](../research/bunny-dns-api.md); live probes run with the maintainer's
go-ahead. Extends ADR-0004 (several connections), ADR-0005 (a key that is not stored), ADR-0006 (zone
state) and ADR-0007 (zone creation).

## Context
- Sites are moving to bunny.net, and their DNS may be in Bunny DNS. Today such a domain gets
  `manual_dns`: the user enters the TXT value by hand.
- bunny has two kinds of keys:
  - the account key: no prefix, 72 characters, full access to the account;
  - a scoped key: `bnyscpd_…`, rights per product, on all or selected resources, with or without an
    expiry.
  A scoped key can be created through the API with the account key.
- A scoped key cannot see itself (401 on `/apikey/scoped/*`) or the account. So there is no `Id` for it,
  no account name and no "account already connected" signal.
- Bunny does not say where the nameservers are: `NameserversDetected` does not change. So there is no
  counterpart of Cloudflare's `pending` or `moved` (ADR-0006).
- A key scoped to selected zones cannot list them (403 on the list), and without the list a domain's zone
  cannot be found.

## Decision
1. **A Bunny connection** is stored in the `secrets` store as a record `bunny:<id>`, next to `cf:<id>`
   (ADR-0004). The record holds the scoped key, the label, `addedAt`, and `keyId` if the extension created
   the key.
   - `id` — the first 16 hex characters of the key's SHA-256. The same key saved again updates its
     connection.
   - The default label is "Bunny N". A scoped key cannot see the account name.
2. **Which key** — by its form and by bunny's answer:
   - **`bnyscpd_…`:**
     - `GET /apikey/scoped/permissions` → 200: the key has `GlobalAllow` and equals an account key, see
       p. 3;
     - → 401 — an ordinary scoped key: check with `GET /dnszone?perPage=5&view=1`;
     - 200 — saved;
     - 403 — refused with an explanation: the key needs DNS Zones on **all** zones (Read, Update,
       Create);
     - 401 — invalid key.
   - **Any other key** (an account key or `GlobalAllow`) — like a Cloudflare Global API Key (ADR-0005):
     - the background uses it to create a scoped key: `POST /apikey/scoped`, `Name` "Webmaster Tools DNS
       <date>", `Permissions` `DnsZone.Read` + `DnsZone.Update` + `DnsZone.Create`,
       `Resources: {DnsZone: ["*"]}`, no expiry;
     - it saves only the created key (`Key`) and its `Id`;
     - the original key is stored nowhere and never appears in responses, errors or the log.
     Created but not saved — deleted with the same key (`DELETE /apikey/scoped/{Id}`).
   - The `Update` and `Create` rights of a pasted key cannot be checked in advance: if they are missing,
     a write gets 403.
3. **Remove** erases the key in the extension. The panel reminds the user that at bunny the key lives
   until deleted in the dashboard (Account → API → Scoped API keys). The extension cannot delete it: it
   has no account key.
4. **Zone lookup** (`ZoneResolver`) goes through the zone lists of all connections of both providers.
   - The bunny list: `GET /dnszone?view=1`, pages of 1,000, cached for 10 min, as for Cloudflare.
   - The longest matching zone wins.
   - The same name at both providers: an `active` Cloudflare zone > a Bunny zone > other Cloudflare
     zones; within a provider — the older connection. Why: `active` is the only verified sign that the
     nameservers are at Cloudflare; a Bunny zone says nothing about the nameservers, but is more likely
     the live one than a `pending`/`moved` copy.
   - A list refused for a connection — as now: `blocked` if no other connection has the zone.
5. **Stored names do not change:**
   - the status `blocked_cf` (in users' databases and CSV) means "no DNS connection, or its key was
     refused" for both providers; panel texts do not say Cloudflare;
   - `result.cf` gets an optional `provider: 'bunny'`; without the field it is Cloudflare, as in older
     records;
   - `cfMark` and `params.createZone` — the same, with `provider`.
   New error codes: `bunny_permission` (bunny 403); `zone_elsewhere` is shared.
6. **The `dns` step in a Bunny zone:**
   - a record in `GET /dnszone/{id}` with the same value → straight to `verify`, otherwise
     `PUT {Type: 3, Name, Value, Ttl: 300}` → `waiting_dns`;
   - `Name` is relative and computed in code: `""` for the apex, otherwise the labels left of the zone.
     Comparison is case-insensitive;
   - the value as getToken returns it, without quotes: bunny stores quotes as part of the string.
   Bunny zones have neither `ns_pending` nor `moved`; the check runs on the FR-DOM-4 schedule.
   Errors:
   - 401 → `blocked_cf`;
   - 403 → `failed: bunny_permission`;
   - 409, 429, 5xx, network → the step is retried.
7. **`zone_create` in Bunny** (ADR-0007, the choice "Add to Bunny DNS: <label>"):
   - first a zone search across all connections, then `POST /dnszone {Domain}` through the chosen
     connection;
   - `dnszone.name_taken` while our connection cannot see the zone → `failed: zone_elsewhere` (the zone
     is in someone else's bunny account);
   - 403 → `failed: bunny_permission` (`DnsZone.Create` needed);
   - pace — the same limiter as for Cloudflare (25 per 10 min per connection): bunny publishes no
     numbers;
   - a removed connection gets no replacement (a scoped key's account cannot be found out) →
     `blocked_cf`;
   - the report shows the nameserver pair (`Nameserver1/2`) with the reason `ns_unknown`: the extension
     does not know whether the nameservers were switched and checks the TXT on schedule.
8. **Site records in Bunny** (FR-DOM-10):
   - on the apex and `www`, `Ttl: 300`: IPv4 — `A` (type 0), host name — `CNAME` (type 2);
   - bunny serves a CNAME on the apex flattened (verified);
   - an `A`/`AAAA`/`CNAME` already on the name → left alone;
   - there is no "Through Cloudflare" toggle for Bunny.
9. **Permissions and data:**
   - `https://api.bunny.net/*` in `host_permissions`, like `api.cloudflare.com`;
   - the backup (FR-SET-6) gets an optional `bunny` array within the same `version: 1`. An older
     extension version cannot read it and skips it;
   - privacy policy: the key and domain names go to bunny.net only if the user connected bunny.
10. **Rate limiter for bunny requests:** the documentation gives no numbers (U-26). Our own pace — 10
    requests per second and 300 per minute per connection; 429 → the step is retried with `Retry-After`,
    if present.

## Rejected options
- **Storing the account key:** the browser would hold a key that can delete every site and zone of the
  account.
- **Scoped keys only:** an extra manual step, the same argument as in ADR-0005.
- **A key scoped to selected zones:** the zones cannot be listed (403), and a job's domains are not known
  in advance.
- **Detecting nameservers ourselves** (DoH to a public resolver): a new host in the permissions and in the
  policy just for convenience. Checking the TXT on schedule gives the same result. Can be revisited after
  v1.
- **Renaming `blocked_cf` and `result.cf`:** needs a data migration for users, and the gain is only the
  names in code.

## Order of work
Three slices, as in ADR-0007, each with `pnpm check`, tests and a commit:
1. Connections (keys, panel, backup, permissions, policy) + TXT in existing Bunny zones.
2. Adding a domain to Bunny DNS.
3. Site records.
The key guide on the site and the agent skill come after the first slice.

## Consequences
- Domains on Bunny DNS go all the way to `done`, as on Cloudflare.
- Without a nameserver signal, the TXT check in a zone the job added runs on schedule up to the 72 h
  limit. Nameservers switched later — "Retry errors".
- Keys created by the extension pile up in the bunny account if connections are removed and added again.
  The panel says so.
