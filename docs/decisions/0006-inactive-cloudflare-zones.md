---
type: decision
status: active
tags: [cloudflare, dns, domains]
project: webmaster-tools
---

# ADR-0006: The Cloudflare zone is not active — what the `dns` step does

**Status: accepted 2026-12-12** (maintainer decision: on `pending`, create the TXT record and wait for
the nameserver switch). Closes U-21; extends FR-DOM-2/3/4 and [ADR-0004](0004-multiple-accounts.md)
p. 6 (choosing the connection by zone).

## Context
- Live run 2026-12-12: a test zone in Cloudflare was `pending` (the domain's nameservers were still at
  the registrar). The TXT record is created and readable through the API, but it is not visible from
  outside, and Google answers "token could not be found". Without special handling the job would wait
  72 h in silence and fall back to manual mode without saying why.
- A zone has a `status` (`initializing` | `pending` | `active` | `moved`) and a `type` (`full` |
  `partial` | `secondary` | `internal`); on Free, `pending` and `initializing` zones are deleted after
  28 days, `moved` ones after 7. `partial` and `secondary` zones do not serve Cloudflare's records
  publicly. `name_servers` are the nameservers to set at the registrar. Facts and links:
  [research](../research/cloudflare-dns-api.md#zone-status-and-type-u-21-2026-12-12).
- One domain can be a zone in several accounts (seen live: `example.org` in two connections;
  `example.com` `pending` in a third).
- Activation cannot be sped up (`activation_check`): it needs `Zone Write`, and our token has only Zone
  Read.

## Decision
1. **Choosing the zone.** If the domain is found in several connections, the `active` + `full` zone
   wins; otherwise the first one found in ADR-0004 order, then the points below.
2. **The preview (FR-DOM-2)** shows for each domain, before the start: "Cloudflare, active" /
   "Cloudflare, nameservers not switched — set <name_servers> at the registrar" / "Cloudflare, the
   domain has moved away (moved)" / "Cloudflare does not serve this domain's DNS (partial/secondary)" /
   "not in Cloudflare". None of these blocks the start.
3. **`full` + `pending` or `initializing`:** the TXT record is created as usual (it becomes visible the
   moment the nameservers switch); the item → `waiting_dns` with reason `ns_pending` and the
   `name_servers` pair in the report. While the zone is not `active`, only the zone is re-read on the
   FR-DOM-4 schedule (`GET /zones/{id}`, through the same connection) — `webResource.insert` is not
   called: no Google quota is spent, and Google's resolvers do not get to cache a negative answer. The
   zone becomes `active` → `verify` after 1 min. The wait limit runs out → as for any `waiting_dns`
   (FR-DOM-4): a final zone check, then `failed: dns_timeout` — with the same nameserver hint and the
   TXT value in the report; "Retry errors" resumes from the check, since the record already exists.
4. **`moved`:** no record is created (Cloudflare no longer serves the domain) → `manual_dns`, reason
   `zone_moved`, the TXT value is for the current DNS host.
5. **`partial`, `secondary`, `internal`:** no record is created → `manual_dns`, reason
   `zone_not_authoritative`, the TXT value is for the main DNS host.
6. The zone status comes from the `GET /zones` response (the zone lookup already makes it) — no extra
   requests.

## Consequences
- No new item statuses: `waiting_dns` and `manual_dns` get a reason (`ns_pending`, `zone_moved`,
  `zone_not_authoritative`); the report and CSV show it.
- While the nameservers are not switched, the load is one `GET /zones/{id}` per item on the FR-DOM-4
  schedule.
- If the site owner never switches the nameservers, after the wait limit the item ends in
  `failed: dns_timeout` with a clear reason (`ns_pending` and the required nameservers), not just
  "record not visible".
