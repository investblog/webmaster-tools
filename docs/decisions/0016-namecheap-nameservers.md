---
type: decision
status: active
tags: [namecheap, registrar, nameservers, auth, security]
project: webmaster-tools
---

# ADR-0016: Namecheap: the domains job switches nameservers to Cloudflare itself

**Status:** accepted 2026-12-21. Amended by [ADR-0018](0018-dns-records-import.md) (2026-12-22): `ns_switch`
copies the records on Namecheap's DNS first, and holds the switch when it cannot copy them in full.

Maintainer decisions of 2026-12-21:
- Namecheap is the first registrar (ROADMAP, 2026-12-20). It comes after v1.0.0 with the next extension
  update.
- Which domains are switched: every domain of the job whose Cloudflare zone waits for its nameservers.
  That means zones the job adds (FR-DOM-9) and zones that were already `pending`.
- The Namecheap connection goes into the backup file the same way Cloudflare tokens do (FR-SET-6).

Facts are in [research/registrars.md](../research/registrars.md). The live probes on 2026-12-20/21 used the
maintainer's own key and were read-only, except for the `setCustom` calls on the promo-video domains.

This ADR extends:
- ADR-0004 (several connections);
- ADR-0006 (the `ns_pending` wait);
- ADR-0007 (zone creation, whose dialog it adds to);
- ADR-0011 (the backup file).

## Context
- A zone added to Cloudflare stays `pending` until the registrar points the domain at Cloudflare's two
  nameservers.
- Today the user does that by hand. The pair is in the report and the CSV (ADR-0007).
- A new Cloudflare account takes no second domain while one is pending (`zone_limit`, U-23). So for a
  bulk run, a manual step per domain stops the whole job.
- Namecheap's API is enabled per account and has these properties:
  - It is gated: 20+ domains, $50 on the balance or spent in two years, or any SSL purchase.
  - It answers only from whitelisted IPv4 addresses.
  - The key is the whole account: it can register domains and spend the balance. There are no scopes.
  - The limits are 50 calls a minute, 700 an hour and 8000 a day per key.
- Live, 2026-12-21:
  - `api.namecheap.com` has no IPv6 address, so a browser always reaches it over IPv4.
  - The whitelist is checked against the request's source address. `ClientIp` is only checked for its
    form: a wrong but valid IPv4 passed, `abc` gave `1011105`.
  - The answers carry no CORS headers.
  - Errors come as HTTP 200 with `Status="ERROR"`: `1011102` for a wrong key or API access off.
  - POST with a form body is accepted, so the key need not be in a URL.
  - `/cdn-cgi/trace` on the same host (Cloudflare in front of it) gives the caller's IPv4, the address
    Namecheap sees.
- On 2026-12-20, `namecheap.domains.dns.setCustom` switched three domains. Public resolvers showed the new
  NS within a minute, and Cloudflare accepted the next zone of a new account.

## Decision
1. **A Namecheap connection** is an API user (the account's user name) and an API key, with a label.
   - It is stored like a Cloudflare token: one record `nc:<user>` in the background's secret store
     (ADR-0003). The panel never sees the key.
   - Several connections are allowed (several Namecheap accounts). The same user again updates its own
     connection.
   - The key is checked on save with `namecheap.domains.getList` (one page), and the number of domains
     is shown. A refused key is not saved.
2. **Host permission.** `https://api.namecheap.com/*` is asked for at runtime under the existing optional
   `https://*/*`, never as a required host. A new required host would turn the installed extension off
   until the user accepted it.
   - The wizard asks within the click on "Show my IP" or "Add".
   - The background checks `permissions.contains` before every call. A connection imported from a backup
     may lack the grant; then its calls are refused with "allow access" and nothing is sent.
3. **Calls.** `POST https://api.namecheap.com/xml.response` with a form body. `ClientIp` is the IPv4
   saved with the connection. The background reads it from `/cdn-cgi/trace` on save; if the trace does
   not answer, the user types it. Namecheap checks only its form, so an address that changes later does
   not break the calls: the whitelist decides. When Namecheap refuses the address, the panel shows the
   IPv4 the trace reports at that moment.
   - Errors are read from the body (`Status="ERROR"`), not the HTTP status.
   - The XML is read with plain matching: a service worker has no `DOMParser`.
   - The key is masked in everything a call throws (NFR-SEC-1).
   - A limiter allows 40 calls a minute and 600 an hour per connection, below Namecheap's limits.
4. **The domains job** (FR-DOM-12) switches nameservers only when the user ticked "Switch nameservers at
   Namecheap" in the preview. Without the tick there is not a single call to Namecheap.
   - **Which domains:** every domain whose zone the `dns` step finds `ns_pending`, whether the job added
     the zone or it was there before.
   - **Which connection:** the one whose domain list has the domain. The lists of all connections are
     read once and kept for 10 minutes, a page of 100 per call.
   - **The `ns_switch` step:**
     1. `domains.dns.getList` reads the current NS. If they already equal Cloudflare's pair (as a set,
        case ignored), nothing changes.
     2. Otherwise `domains.dns.setCustom` sets the pair. The log keeps what was there and what is set.
     3. Either way the item goes on to the usual `ns_pending` wait (ADR-0006). The zone poll and its
        hourly `activation_check` then see the switch.
5. **A registrar failure never fails an item.** "Not at this Namecheap account", a refused key, an IP
   off the whitelist, a missing permission or an unknown answer are all logged on the item (as an error,
   where it is one). The item waits for the NS as it does today, and the user can switch them by hand.
   A run of transient failures (network, 5xx) gives up the same way after the usual retries.
6. **Preview and dialog:**
   - The preview marks the domains that will be switched, with the connection's label.
   - The FR-DOM-9 dialog, or its own one when no zone is added, says how many domains will be switched.
     It warns that their DNS moves to Cloudflare: the records of a working site must be there first,
     and Namecheap's URL and e-mail forwarding stop on custom nameservers.
7. **Backup:**
   - The file's `namecheap` list holds the user, key, label, IP and time added.
   - It is optional in format version 1. An older build ignores the field.
   - Import adds the users not yet connected and skips the rest. It sends no request.
8. **Removal** forgets the key in the extension only. The panel reminds that the key works at Namecheap
   until it is reset there, or API access is turned off.

## Rejected
- **Calling Namecheap from the panel.** There is no CORS, and the job runs in the background with the
  panel closed.
- **A third-party "what is my IP" service.** It would be another party seeing the user. The trace on
  Namecheap's own host reports the address Namecheap itself sees.
- **Asking for the IP only by hand.** It is still the fallback, when the trace does not answer.
- **A trace before every call.** Namecheap does not compare `ClientIp` with the source, so the address
  saved once will do.
- **A required host permission.** Shipping it would turn the extension off until accepted.
- **Switching for every domain at the account without the tick.** NS changes move a site's DNS: the
  user must choose it per job.
- **A generic registrar layer now.** One registrar, one client and one step. A second registrar
  (ROADMAP) will show what is common.
- **Automating Namecheap's dashboard** for accounts without API access. That remains a fallback idea for
  registrars that have no API.

## Consequences
- With a Namecheap connection and the tick, a domain bought at Namecheap goes from "add to Cloudflare" to
  verified in Search Console with no step by hand. A new Cloudflare account no longer stalls on
  `zone_limit`.
- One more third party: the privacy policy, the store texts and the site name Namecheap on release day.
  The policy is not edited before then.
- Not confirmed: the exact answer to a request from an IP off the whitelist. The docs list `1011150`
  "RequestIP is invalid". Any refusal is shown with the IPv4 to whitelist, and the maintainer checks from
  another network (U-27).
