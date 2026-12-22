---
type: research
status: active
tags: [registrar, namecheap, nameservers, backlog]
project: webmaster-tools
---

# Registrars: changing nameservers through the API (for the backlog, 2026-12-12)

Why: after a zone is created in Cloudflare (ADR-0007) the user changes the nameservers at the registrar
by hand. Automating the main registrars comes after v1 (ROADMAP).

## Namecheap
Read: API FAQ (updated 2026-11-30)
<https://www.namecheap.com/support/knowledgebase/article.aspx/9739/63/api-faq/>.
The method pages refuse automated fetches (HTTP 403); read in a browser on 2026-12-20:
- [Global parameters](https://www.namecheap.com/support/api/global-parameters/): every request carries
  `ApiUser`, `ApiKey`, `UserName` ("Generally, the values of ApiUser and UserName parameters are the
  same"), `Command`, `ClientIp` ("only IPv4 can be used"). Error `1011150` "Parameter RequestIP is invalid".
- [`namecheap.domains.dns.setCustom`](https://www.namecheap.com/support/api/methods/domains-dns/set-custom/):
  `SLD`, `TLD`, `Nameservers` ("A comma-separated list"); answer `<DomainDNSSetCustomResult Domain=…
  Updated="true"/>`; errors `2019166` "Domain not found", `2016166` "Domain is not associated with your
  account". Note: URL/email forwarding and Dynamic DNS stop working for a domain on custom nameservers.
- [`namecheap.domains.dns.getList`](https://www.namecheap.com/support/api/methods/domains-dns/get-list/):
  `SLD`, `TLD`; answer `<DomainDNSGetListResult Domain=… IsUsingOurDNS="true|false">` with
  `<Nameserver>` elements.
- Address (from the examples): `https://api.namecheap.com/xml.response?…` (GET, XML answer).

**Live, 2026-12-20** (the promo-video domains, a home IPv4 on the whitelist): `getList` and `setCustom`
answered `Status="OK"`; after `setCustom` to the Cloudflare pair, public resolvers showed the new NS
within a minute and Cloudflare accepted the next zone of a new account (FR-DOM-9, `zone_limit`).

- Enabling the API — one of: "have at least 20 domains under your account", "at least $50 on your
  account balance", "at least $50 spent within the last 2 years", "have any SSL purchase".
- "you should whitelist at least one IP before your API access begin to work. Please keep in mind that
  only IPv4 addresses can be used." How many IPs are allowed, and whether the list can be changed through
  the API — not said.
- Limit: "50/min, 700/hour, and 8000/day across the whole key".
- "API can be used for the domains that are registered with us only"; domains on PremiumDNS/FreeDNS are
  not managed through the API.
- "Our API works in the background… (i.e., it's a backend process)". CORS and calls from a browser — not
  said.

**Conclusion for the extension:** the IPv4 whitelist and the enabling thresholds make a direct call from
a browser with a home (dynamic) IP awkward, but it works while the IP stays on the list. Namecheap is the
first registrar to integrate (owner, 2026-12-20; ROADMAP). The design is in
[ADR-0016](../decisions/0016-namecheap-nameservers.md). Fallbacks for registrars without an API:
automating the registrar's page (like indexing in GSC), or the nameserver pair in the CSV for a bulk
change by hand (already in ADR-0007).

**Live probes, 2026-12-21.** All read-only (`domains.getList`, `domains.dns.getList`), from a
whitelisted home IPv4:
- **IPv6:** `api.namecheap.com` has an A record and no AAAA record, so a browser always reaches it over
  IPv4.
- **`ClientIp`:** a well-formed but wrong IPv4 (`192.0.2.1`) still answered `OK`, so the whitelist is
  checked against the request's source address. `ClientIp=abc` → `1011105` "Parameter ClientIP is
  invalid". That is one sample.
- **Errors:** a user that does not exist with any key gives `1011102` "API Key is invalid or API access
  has not been enabled". Errors come as HTTP 200 with `Status="ERROR"`.
- **CORS:** a request with an extension's `Origin` got HTTP 200 with no `Access-Control-*` headers. A
  call needs the host permission and must come from the background.
- **POST:** a form-encoded body with every parameter gives the same answer as GET. The [intro
  page](https://www.namecheap.com/support/api/intro/) documents GET only.
- **Your IPv4:** `https://api.namecheap.com/cdn-cgi/trace` (Cloudflare in front of Namecheap) gives the
  caller's `ip=`, which is the address Namecheap sees.
- **`namecheap.domains.getList`** (`PageSize=10`): `<Domain>` with the attributes `ID`, `Name`, `User`,
  `Created`, `Expires`, `IsExpired`, `IsLocked`, `AutoRenew`, `WhoisGuard`, `IsPremium`, `IsOurDNS`,
  and `<Paging><TotalItems>…<CurrentPage>…<PageSize>…</Paging>`. `PageSize=100` returned all 98 domains;
  `PageSize=101` → `2013275` "Parameter PageSize is OutOfRange". The method page sits behind a bot
  check and was not read.
- **The [error list](https://www.namecheap.com/support/api/error-codes/)**, read in a browser:
  - common to all commands: `1011102` key missing/invalid, `1011150` "Parameter RequestIP is invalid",
    `1017150` RequestIP disabled or locked, `1017105` ClientIP disabled or locked, `1017101` ApiUser
    disabled or locked, `1019103` UserName not available, `1016103` UserName unauthorized, `1017103`
    UserName disabled or locked;
  - `dns.*`: `2019166` "Domain not found", `2016166` "Domain is not associated with your account".

**Host records, read 2026-12-22** (importing a domain's records before the NS switch, ADR-0018):
- [`namecheap.domains.dns.getHosts`](https://www.namecheap.com/support/api/methods/domains-dns/get-hosts/)
  (read in a browser): `SLD`, `TLD`; answer `<DomainDNSGetHostsResult Domain=… IsUsingOurDNS="true">` with
  `<Host HostId Name Type Address MXPref TTL />` (the example has `MXPref="10"` on `A` rows too). `Name` is
  `@` or the label; `Address` is "IP address for A record, URL for URL redirects, etc.". Errors include
  `2030288` "Cannot complete this command as this domain is not using proper DNS servers" and `4023330`
  "Unable to get DNS hosts from list".
- [`namecheap.domains.dns.setHosts`](https://www.namecheap.com/support/api/methods/domains-dns/set-hosts/):
  record types "A, AAAA, ALIAS, CAA, CNAME, MX, MXE, NS, TXT, URL, URL301, FRAME"; TTL "any value between
  60 to 60000", default 1800; CAA as `Address` `0 issue "ca.example"` (flag, tag, quoted value);
  `EmailType` — `MXE`, `MX` (custom MX of a mail provider), `FWD` (Namecheap's free forwarding), `OX`
  (Namecheap's Private Email). Whether `getHosts` returns `EmailType`, or the MX of `FWD`/`OX` — not said.
- [Host records](https://www.namecheap.com/support/knowledgebase/article.aspx/434/2237/how-do-i-set-up-host-records-for-a-domain/):
  only "for the domains using Namecheap BasicDNS, FreeDNS or PremiumDNS"; the dashboard also offers `SRV`,
  URL Frame and wildcard hosts. [Email forwarding](https://www.namecheap.com/support/knowledgebase/article.aspx/308/2214/how-to-set-up-free-email-forwarding/):
  "The MX records will be set automatically once you Save all changes" — a mail setting, not host
  records. The records a new domain has by default (the parking page) are not documented.
- **Live, 2026-12-22** (read-only, the maintainer's key): every domain of the account was on custom
  nameservers (`IsOurDNS=false`; the 30 checked pointed to Cloudflare). `getHosts` for two of them →
  `2030288` with `<DomainDNSGetHostsResult IsUsingOurDNS="false" />`: Namecheap gives a domain's records
  only while it is on Namecheap's own DNS. No domain on Namecheap's DNS was at hand, so the shape of real
  host rows (entities in `TXT`, a trailing dot on targets, the parking rows) is unverified (U-29).
