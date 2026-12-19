---
type: decision
status: active
tags: [stack, architecture]
project: webmaster-tools
---

# ADR-0001: Stack and code layout

## Context
A new browser extension for Chrome, Edge and Firefox. The publisher's sibling extension, Cloudflare
Tools, already proved the WXT + TypeScript + vanilla DOM stack with a side panel, locales and a
Cloudflare API client — the client we need for DNS verification.

## Decision
- **WXT 0.21 + TypeScript + vanilla DOM**, MV3 for Chromium, MV2 for Firefox (WXT builds both).
- **The UI is a side panel** (Chromium `side_panel`, Firefox `sidebar_action`), opened by the toolbar
  button, with no popup: long queues and reports do not fit in a popup, and the side panel stays next
  to the open console tab.
- **pnpm, Biome, Vitest.**
- **Two separate layers per console:**
  - `src/providers/<console>/api/` — official APIs (OAuth): adding sites, verification, sitemaps;
  - `src/providers/<console>/automation/` — a content script on the console page for actions that
    have no API. Selectors live in one file per console page.
- Shared code goes to `src/shared/` (domain parsing, jobs, messaging), background services to
  `src/background/` (storage in `store.ts`, the engine); the Cloudflare client
  (`src/providers/cloudflare/client.ts`) is ported
  from Cloudflare Tools.

## Alternatives
- **React/Preact UI** — needless weight for a panel of lists and forms; the sibling extension does
  fine with plain DOM.
- **A popup instead of the side panel** (as in Wizweb) — it closes when it loses focus, which does not
  suit queues that run for tens of minutes.
- **eslint** — Biome covers both lint and formatting in one tool, as in
  Cloudflare Tools.

## Consequences
- Patterns and code are copied from Cloudflare Tools rather than reinvented.
- A change in Google's UI breaks only `automation/`; the API side is not affected.
