---
type: decision
status: active
tags: [site, agents, seo, cloudflare, bunny]
project: webmaster-tools
---

# ADR-0015: What the site offers AI agents — four surfaces, the rest refused

**Status: accepted 2026-12-21** (owner: "поровнять сайт по агентским метрикам", isitagentready.com;
Content Signals: "ai-train=yes", as on spintax.net). The same choice as spintax.net's ADR 0001.

## Context
Cloudflare's audit <https://isitagentready.com/webmaster.software> scored the site Level 1 "Basic Web
Presence" (2026-12-21): robots.txt, the sitemap and "AI bot rules" passed; everything else failed. Our own
inspector (`../agent-readiness`, `scripts/calibrate.mts`) agreed: composite 25.

## Decision
Four surfaces, on both hosts unless noted:

1. **Content Signals** in robots.txt: `search=yes, ai-input=yes, ai-train=yes` in the `User-agent: *`
   group, under the policy's preamble (contentsignals.org).
2. **Agent Skills index** `/.well-known/agent-skills/index.json` (Agent Skills Discovery RFC v0.2.0):
   the two SKILL.md files, `name` and `description` from their frontmatter, `digest` of the served bytes.
   The files stay at `/skills/<slug>/SKILL.md` — the guides' agent prompts and other sites point there,
   and the RFC lets `url` point anywhere.
3. **A Markdown mirror of every page** (`/` → `/index.md`, `/guides/x/` → `/guides/x.md`), built from the
   same sources as the HTML (i18n, content `.md`, the privacy policy), served as `text/markdown` with
   `X-Robots-Tag: noindex`, and a **`Link` header** on each page: its mirror (`alternate`), the skills
   index (`describedby`), `/guides/` (`service-doc`).
4. **Markdown content negotiation — webmaster.software only.** `site/functions/_middleware.js`: a request
   for a page with `Accept: text/markdown` gets its mirror under the same URL, 200, `Vary: Accept`; every
   other request gets the static page with `Vary: Accept`. `_routes.json` (from `PAGES`) keeps assets,
   `.md` files and the 404 away from the Function, within the free plan's 100,000 requests a day.

**Refused:** API Catalog, OAuth / OIDC discovery, OAuth Protected Resource, auth.md, MCP Server Card, A2A
Agent Card, WebMCP, DNS-AID, Search for Agents, ARD, Personal Agent Protocol, and the commerce protocols.
Each is a promise to a client: an API, an authorization server, an agent endpoint, something to buy. The
site has none — `auth.webmaster.software` is the extension's sign-in relay (ADR-0014), not this site's
authorization server. A missing file is the honest answer and costs a client nothing.

## Consequences
- The English host is no longer purely static: one Function on ten paths. The Russian host stays static.
- **No negotiation on ru.webmaster.software.** bunny Edge Rules set headers and redirect, but cannot pick
  a file by the `Accept` header; that needs Edge Scripting, a separate paid product outside our deploy
  script. The mirrors are there and named by the `Link` header (one Edge Rule per page).
- Adding a page to `PAGES` adds its mirror, its `Link` header (both hosts) and its route together.
- Re-audit: `curl -sS -X POST https://isitagentready.com/api/scan -H 'content-type: application/json'
  -d '{"url":"https://webmaster.software"}'`, or `npx tsx scripts/calibrate.mts <origin>` in
  `../agent-readiness`.
