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
**Not read (HTTP 403 on load):** <https://www.namecheap.com/support/api/intro/> and
<https://www.namecheap.com/support/api/methods/domains-dns/set-custom/> — the parameters of
`namecheap.domains.dns.setCustom`, the names of the authorization parameters and the API addresses are
not confirmed.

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
a browser with a home (dynamic) IP awkward. Options for later: the user's key + their static IP;
automating the registrar's page (like indexing in GSC); exporting the nameserver pair to CSV for a bulk
change in the registrar's interface (already in ADR-0007).
