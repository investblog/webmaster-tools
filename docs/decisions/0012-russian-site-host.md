---
type: decision
status: active
tags: [site, hosting, bunny, cloudflare-pages, russia, seo]
project: webmaster-tools
---

# ADR-0012: The Russian version of the site gets its own host, `ru.webmaster.software`, on bunny.net

**Status: accepted 2026-12-16** (maintainer decision: move the Russian version to bunny.net or GitHub
Pages, because Cloudflare Pages is served poorly in Russia; a trial mirror opened fine from Russian
networks).

## Context
- Since 2025-06-09 Russian ISPs let only ~16 KB of each response through from Cloudflare addresses;
  Cloudflare cannot restore access
  (<https://blog.cloudflare.com/russian-internet-users-are-unable-to-access-the-open-internet/>).
- The site (`docs/site.md`) is on Cloudflare Pages, with the Russian version under `/ru/` on the same
  domain. While the Russian version is on the same host, its traffic goes through Cloudflare.
- A trial mirror on bunny.net (`pnpm site:bunny --probe`, 2026-12-16): its pages and an incompressible
  256 KB file opened from Russian networks load completely.

## Options
- **A. The Russian version on the `ru.webmaster.software` subdomain at bunny.net** (storage + pull zone,
  a DNS record at Cloudflare without proxying). Headers and 301s via Edge Rules; a point of presence in
  Moscow; from $1 a month.
- **B. GitHub Pages on a subdomain.** Free, but on the free plan only for a public repository (ours was
  private at the time), no custom headers or redirects (CSP only via `<meta>`), the terms forbid sites
  for commercial transactions and SaaS; access to GitHub from Russia got worse in 2026.
- **C. The whole site on bunny.** Cloudflare does not hurt the English version; two hosts cannot be
  avoided, and uniformity alone is no reason — not needed.
- **D. Keep `/ru/` on Cloudflare.** Russian users — the main audience of the first installs — get
  truncated pages.

## Decision
**A.**
- The site is built into two trees: `site/dist/en` — the root of `webmaster.software` (Cloudflare
  Pages), `site/dist/ru` — the root of `ru.webmaster.software` (bunny, `pnpm site:bunny`). Each has its
  own styles, scripts, icons, `SKILL.md`, 404, `robots.txt` and `sitemap.xml`.
- Every page's canonical is its own host; hreflang and the language switcher point to the other host by
  absolute address; `x-default` is the English version. Each host's sitemap lists its own addresses with
  alternates on the other.
- `webmaster.software/ru` and `/ru/*` — 301 to the same path on `ru.webmaster.software` (Pages
  `_redirects`).
- The extension links its Russian interface to `ru.webmaster.software` (`src/shared/links.ts`); the
  phrase for an AI agent in the Russian guides points to this host too (an agent in the user's browser
  uses the user's network).
- The Russian host's headers are the same as in `_headers` (one list in `site/build.mjs`), as Edge Rules;
  the `*.b-cdn.net` address gets `X-Robots-Tag: noindex`, like `*.pages.dev`.

## Consequences
- Two deployments: Pages (`wrangler pages deploy dist/en`) and bunny (`pnpm site:bunny`); bunny first,
  then Pages, otherwise the `/ru/*` redirect points to the still-old tree.
- bunny serves `/dir` without a slash as `/dir/` (200, no redirect) — hence the absolute canonical on
  every page.
- A new provider: the bunny account key in `site/.env` (`BUNNY_API_KEY`), $1+ a month.
- If bunny starts being throttled in Russia too, only the host of the Russian tree and its DNS record
  change.
