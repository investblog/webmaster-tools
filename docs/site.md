---
type: reference
status: active
tags: [site, release, cloudflare-pages]
project: webmaster-tools
---

# Project site `webmaster.software`

Static site, pre-rendered by `site/build.mjs` (no bundler; Markdown via `marked`) into two trees, one per
host (ADR-0012): English — `webmaster.software`, Cloudflare Pages (`site/dist/en`); Russian —
`ru.webmaster.software`, bunny.net (`site/dist/ru`), because Cloudflare is throttled in Russia. Colours
come from the extension (`test/site.test.ts` keeps them equal).

## What it serves

Each host serves the same paths:

| Path | Source |
|---|---|
| `/` | `site/i18n/<locale>.json` (every interface string; same keys in both) |
| `/privacy/` | `docs/privacy-policy.md`, its `## English` / `## Русский` section; date = last git commit of the file |
| `/skills/google-setup/`, `/skills/cloudflare-token/` | `site/content/<locale>/skills/<slug>.md` — guides for people (distilled, not copied from the skills) |
| `/guides/` | `site/build.mjs` `guidesPage` + `site/i18n` `guides.*` — every guide as a card: "The extension" (`ABOUT`, then the setup guides), then the Search Console articles (`ARTICLES`). The menu's "Guides" and the footer link here; each guide's breadcrumb goes Home / Guides / name |
| `/guides/<slug>/`: `how-it-works`, `search-console-domain-verification`, `submit-sitemap-to-google`, `crawled-currently-not-indexed`, `discovered-currently-not-indexed`, `namecheap-to-cloudflare` | `site/content/<locale>/guides/<slug>.md` (frontmatter `title`, `name`, `metaTitle`, `description`, `lead`) — `how-it-works` describes the extension (spec §5–§8, the privacy policy); `namecheap-to-cloudflare` moves domains' DNS (spec FR-SET-3c, FR-DOM-12, ADR-0018, `docs/research/registrars.md`); the rest are Search Console articles: Google's wording from `docs/research/page-indexing-help.md` and `docs/research/search-console-help-facts.md`, the extension's from the spec and the released `_locales` (only what the store version does). Each article is linked from a home feature card, `how-it-works` from the "What it does" lead (`[words](guide:<slug>)`), and all from `/guides/` |
| `/skills/<slug>/SKILL.md` | `skills/<skill>/SKILL.md`, byte for byte — for an agent in the user's browser |
| `/uninstall/` | `site/content/<locale>/uninstall.md` (frontmatter `title`, `crumb`, `reinstall`, `description`, `lead`) — opened by the browser when the extension is removed (spec §8); not indexed, not in the sitemap; facts in `docs/research/uninstall-facts.md` |
| `/404.html` | not indexed |
| `sitemap.xml`, `robots.txt` | generated, per host; robots.txt carries the Content Signals (ADR-0015); `<lastmod>` — the last commit of the page's source (i18n file, policy, content `.md`). A browser draws the sitemap in the site's look: `js/sitemap.js` (generated per host, addressed by its content hash) is named by `<xhtml:script>` at the end of the last `<url>` — the casino-platform recipe (owner, 2026-12-21). Not XSLT: Chrome 159 has none and shows such a file as one block of text. Risk on record: clx.cx got "Invalid XML tag" (parent `url`, tag `script`) in Search Console for the same element (its ADR 0020) — check the sitemap report after the next crawl |
| `_headers`, `_redirects`, `_routes.json` | generated, Pages tree only. `_routes.json` (= `PAGES`) sends only the pages to `site/functions/_middleware.js` |
| `/index.md`, `/guides.md`, `/guides/<slug>.md`, … | ADR-0015: the Markdown mirror of each page of `PAGES` (`mirrorPath`), from the same sources; `text/markdown`, noindex. On webmaster.software a page asked for with `Accept: text/markdown` answers with its mirror (`site/functions/_middleware.js`); each page's `Link` header names its mirror, the skills index and `/guides/` |
| `/.well-known/agent-skills/index.json` | ADR-0015: the Agent Skills index — the two SKILL.md files with their frontmatter `name`, `description` and SHA-256 |

The canonical URL names the page on its own host; hreflang and the language switch point to the other
host, `x-default` to English. The guide addresses are fixed: the extension's wizards link there by the
browser's UI language (`src/shared/links.ts`): English `webmaster.software/skills/<slug>` (`_redirects`
adds the slash), Russian `ru.webmaster.software/skills/<slug>/` (with the slash — bunny serves the
slashless path as is). Both hand the agent the same English `SKILL.md`, each from its own host.
`webmaster.software/ru` and `/ru/*` are 301s to the same path on the Russian host.

The hero has no image of its own: the light-theme `logo.svg` (orange face, no rim) lies behind it as a
faint CSS background (`.hero::before`). Structured data: the home page is a free `SoftwareApplication`
(`offers.price` 0, the store links as `installUrl`) with its publisher `Organization`; each guide is a
`TechArticle` with `datePublished` / `dateModified` from git. `test/site.test.ts` keeps every page's
meta description at 110–160 characters (the range site audits flag outside of).

The theme choice is a cookie `wmt-site-theme` of the parent domain `webmaster.software` (`Max-Age` a
year, `SameSite=Lax`, `Secure`), so the two language hosts share it: each has its own localStorage, and
the language switch would lose the choice (owner, 2026-12-27). It carries only `light` or `dark`.

`_headers`: CSP `'self'` only, plus `frame-src https://www.youtube-nocookie.com` for a guide's video
player (no inline script or style — the theme runs from `/js/theme-init.js`),
`X-Robots-Tag: noindex` on `*.pages.dev` and preview hosts (Pages docs, "Prevent your pages.dev URLs
showing in search results", checked 2026-12-14). Free-plan limits that matter: 100 header rules, 2,000
static redirects, 20,000 files, 25 MiB a file (<https://developers.cloudflare.com/pages/platform/limits/>,
checked 2026-12-14).

## Settings

`site/site.json` holds the outbound links; an empty field leaves its button out:

- `telegram` — the contact, a `https://t.me/…` link. Empty: the contact section, nav item and footer link
  are left out and the build warns.
- `github` — the repository (`https://github.com/<owner>/<repo>`): footer link, a "source" button next
  to the privacy section, and the feedback block of the "What's next" section (`#roadmap`): "Suggest a
  feature" / "Report a bug" open the repository's issue forms (`.github/ISSUE_TEMPLATE/`), "Full roadmap"
  opens `ROADMAP.md`. GitHub Issues is the contact (owner, 2026-12-21): public, no form and no server of
  ours, so the CSP and "nothing on a server" stay true; the privacy policy's contact links to
  `#feedback` (to `#contact` when `telegram` is set).

The "What's next" cards mirror the **Later** list of `ROADMAP.md` (`home.roadmap.*` strings, the
`ROADMAP` list in `site/build.mjs`) — change both together. Everything there is planned, not built: the
cards say so and give no dates. The hero speaks for the product as a whole (bulk work in webmaster
consoles; Search Console now, Bing and Yandex next — owner, 2026-12-21); `<title>`, the meta description
and the JSON-LD name only what is shipped.
- `video` — a YouTube link (`youtube.com/watch?v=…` or `youtu.be/…`), shown in the setup section as a
  button. The home page may get its own video later (owner, 2026-12-29).

A guide can carry a video of its own (owner, 2026-12-29). This is separate from `site.json`.
- **Frontmatter.** `video: <YouTube id>`, and `videoStart: <seconds>` to start at the guide's part
  (`request-indexing`: 64, the indexing chapter).
- **The `VIDEOS` table** in `site/build.mjs` holds each video's upload date and length.
- **Title and description** come from the YouTube text of the page's language,
  `docs/store/youtube/<locale>.txt` (line 1, paragraph 2).
- **What the page shows.** Under the lead goes a cover, `site/static/video/<id>.jpg`: a 1280×720 frame
  of the video without its caption, made from the scene's still and the drawn browser bar. The cover is
  a link to the video on YouTube.
- **The player.** A plain click puts the `youtube-nocookie.com` player in its place (`js/site.js`), so
  nothing is fetched from YouTube before the click. Off English, the player shows the page language's
  subtitles.
- **Elsewhere.** The guide's JSON-LD gets a `VideoObject`, and its Markdown mirror gets the link.
- `stores.chrome`, `stores.edge`, `stores.firefox` — the store listings. With at least one, the hero shows
  the store buttons instead of the "in development" badge. The AMO link may carry any locale or none: the
  build links `/en-US/` on the English site and `/ru/` on the Russian one. Chrome and Edge pick the
  language themselves.

A link that does not match its host's pattern fails the build (`checkLinks` in `site/build.mjs`).

## Build and check

- `pnpm site:build` → `site/dist/en` and `site/dist/ru` (gitignored). `pnpm check` covers the site: Biome lints
  `site/`, `test/site.test.ts` builds into a temp dir and checks links, strings, colours, SEO tags,
  CSP-safety and that no e-mail address is published.
- Local look: any static server on `site/dist/en` or `site/dist/ru` (redirects and headers are not
  served locally); cross-language links are absolute, so they leave the local server.

## Diagrams

A diagram is written in Mermaid inside the guide's Markdown and becomes an inline SVG at build time. The
pattern comes from the 301.sh site; the differences are below.

````markdown
```mermaid How a job requests indexing, URL by URL
flowchart TB
  A[Start job] --> B{Flagged URLs?}
```
````

- **The caption** is everything after `mermaid` on the fence line. It is the figure's caption and its
  accessible name, so always write one.
- **Render:** `pnpm site:diagrams` (`site/diagrams.mjs`) renders every fence that has no SVG yet into
  `site/diagrams/<hash>.svg` + `.css`, and writes `site/static/css/diagrams.css`. Run it after editing a
  diagram or `site/mermaid.config.json`.
  - It drives the Chrome already installed (`CHROME_PATH` or the usual paths).
  - puppeteer's own Chromium download is off (`pnpm-workspace.yaml`, `allowBuilds`).
  - A changed config or processing re-renders everything, and files of removed fences are deleted.
- **The rendered files are committed.** This differs from 301.sh. The site tests build the site on every
  push, and a clone must build without Chrome. `site/build.mjs` only looks the SVG up by the fence's hash,
  and a fence without its SVG stops the build. `test/site-diagrams.test.ts` checks the following:
  - every fence has its files, and none is orphaned;
  - `diagrams.css` matches;
  - no fixed colour and no inline style is left.
- **CSP.** The site sends `style-src 'self'`, so mermaid's `<style>` block and its `style=""` attributes
  would be dropped on the live site and nowhere locally. They move to the static `diagrams.css`:
  - an element's style becomes a rule on a `data-s` attribute;
  - labels are SVG text (`htmlLabels: false`), not HTML with inline styles.
- **Colours follow the light/dark theme.**
  - `mermaid.config.json` paints with the dark tokens of `theme.css`.
  - `TOKENS` in `diagrams.mjs` swaps each of those hexes for its CSS variable.
  - The render stops on a config hex missing from `TOKENS`, and on any colour left outside a `var()`.
  - Look `classic`: mermaid 12 defaults to `neo`, which has a fixed grey shadow.
- **Top to bottom only** (`flowchart TB`): the render stops on `LR`/`RL`.
- **Width on a phone.** A diagram wider than the column keeps at least 3/4 of its natural width, so its
  15 px labels stay readable. The canvas scrolls sideways, and `site.js` opens it at the middle, where a
  top-down diagram starts. Check it by measurement at 390 px (`getBoundingClientRect` against the
  `viewBox`). Short labels keep it narrow.
- **Anchors.** `## Heading {#id}` gives the heading a fixed `id`, the same on both hosts. The extension's
  help links reach these anchors, so never rename an id that a shipped version links to.
- The `.md` mirror keeps the Mermaid source as it is, which is useful for agents.

## Deploy

Auth is a Cloudflare API token (or the Global API Key) in the gitignored `site/.env` — **never
`wrangler login`**: an OAuth session points at whichever account logged in last, which is wrong when one
person works with several Cloudflare accounts.

1. **Credentials, once.** An API token of the chosen account with *Account → Cloudflare Pages → Edit*
   (Pages direct-upload docs), stored in `site/.env` as `CLOUDFLARE_API_TOKEN=…` without pasting it into
   any chat or log. A Global API Key instead: `CLOUDFLARE_API_KEY` + `CLOUDFLARE_EMAIL`. Wrangler reads a
   `.env` in the folder it runs from (wrangler system-environment-variables docs, checked 2026-12-14) — so
   every wrangler command below runs from `site/` — which is also where Pages takes `functions/` from
   (ADR-0015): the deploy log must say "Uploading Functions bundle".
2. **Check the account** before anything else: `cd site && npx wrangler whoami`. With more than one
   account behind the credential, pass the right one as `CLOUDFLARE_ACCOUNT_ID=<account-id>` before each
   command.
3. **First time only:** `cd site && npx wrangler pages project create webmaster-tg --production-branch main --force`.
   (`webmaster-tg` is the project's historical name; `site/pages-domain.mjs` uses it.) Wrangler 4.173 hands
   a new Pages project to "the latest version of Cloudflare Pages, now part of Cloudflare Workers" by
   default; that path failed ("Missing entry-point to Worker script or to assets directory") and created
   nothing. `--force` creates a classic Pages project, which this site is built for (`_headers`, the
   `pages.dev` noindex rules). Needed only at creation — later commands go straight to Pages.
4. **Every deploy:** `pnpm site:build`, then **`pnpm site:bunny` first** (the Russian tree, below), then
   `cd site && npx wrangler pages deploy dist/en --project-name webmaster-tg --branch main` — the other
   way round, the `/ru/*` redirect would point at a Russian host that does not have the pages yet.
   Check after a deploy: files served byte-equal to `site/dist`, 404s noindex, `/skills/X` → 301, CSP and
   the other headers in place, `X-Robots-Tag: noindex` on `webmaster-tg.pages.dev`. A fresh project
   answered 522 on some requests for its first few minutes.
5. **Custom domain** `webmaster.software` (zone in the same Cloudflare account as the Pages project): Pages
   project → Custom domains. An apex needs the zone on Cloudflare with Cloudflare nameservers (Pages
   custom-domains docs). Wrangler has no command for it: `pnpm site:domain` (`site/pages-domain.mjs`,
   same `site/.env` as wrangler) creates the apex `CNAME → webmaster-tg.pages.dev` (proxied) if the name
   has no record — a domain added through the API gets none, unlike the dashboard — adds the domain to
   the project if missing, and prints the project's domains. Then `curl -sI https://webmaster.software/`.
   (The site briefly lived on another domain before `webmaster.software`.)

## Mail: `webmaster@webmaster.software`

Cloudflare Email Routing on the `webmaster.software` zone forwards `webmaster@webmaster.software` to
`webmaster@301.st` (set up 2026-12-30, for directory listings that confirm the domain by mail). Enabling
it added the MX records `route1/2/3.mx.cloudflare.net` and the SPF record
`v=spf1 include:_spf.mx.cloudflare.net ~all`. The destination is in another Cloudflare account, so
Cloudflare had it confirmed by a link mailed to it. The domain sends no mail; there is no DKIM or DMARC.
Other addresses are dropped (the catch-all rule is off).

## Exchange server `auth.webmaster.software` (ADR-0014)

The publisher Google client's code exchange: `site/auth/worker.mjs` + `site/auth/wrangler.toml`
(Worker `webmaster-auth`, Custom Domain — Cloudflare creates the DNS record and certificate). It
stores nothing and logs nothing (`observability.enabled = false`). Tests: `test/auth-worker.test.ts`.

- **Routes:** `GET /start/<build>` → 302 to Google's consent page with our client ID and
  `redirect_uri=/cb/<build>` (every sign-in of the built-in client starts here; Firefox refuses a start
  URL whose redirect is not the extension's own); `GET /cb/<build>` → 302 to that build's extension
  address (`REDIRECT_*`); `POST /token` → Google's token endpoint with our client ID and secret added.
  `<build>` = `chrome`, `edge`, `firefox`. The extension keeps the same addresses in
  `src/shared/oauth.ts` (`PUBLISHER_REDIRECTS`); `test/publisher-client.test.ts` fails if the two differ.
- **Deploy** (same credentials as the site, from `site/`):
  `cd site && npx wrangler deploy --config auth/wrangler.toml`. Live check: `/cb/chrome` → 302 to the
  Chrome extension, `/` 404, preflight 204, `/token` reaches Google.
- **Config:** `GOOGLE_CLIENT_ID` and the extension addresses are `vars` in `wrangler.toml`; the
  client secret is a Worker secret `GOOGLE_CLIENT_SECRET`, never a var. Put it into the gitignored
  `site/.env` as `GOOGLE_CLIENT_SECRET` (without passing it through a chat or a log) and run
  `node site/auth/put-secret.mjs` (stdin to `wrangler secret put`, nothing printed).
  Check without a token: `POST /token` with a made-up refresh token answers Google's `invalid_grant`
  (a wrong client or secret would be `invalid_client`).
- The Worker is outside the AMO sources ZIP (`site/**` is excluded).

## Russian host on bunny.net (ADR-0012)

Russian providers throttle Cloudflare since 2025-06-09: only about the first 16 KB of each response
gets through (<https://blog.cloudflare.com/russian-internet-users-are-unable-to-access-the-open-internet/>).
Hosts compared 2026-12-16 (GitHub Pages vs bunny.net) — ADR-0012. A trial mirror with a 256 KiB
incompressible probe opened fully from Russian networks (2026-12-16); the Russian tree went live the same
day.

- `pnpm site:bunny [dir] [--probe]` (`site/bunny.mjs`; default `site/dist/ru`): storage zone + pull
  zone `webmaster-software-ru` (storage region SE); the response headers of `SECURITY_HEADERS`
  (`build.mjs`, the same list as `_headers`) as Edge Rules, plus `Content-Type` of `SKILL.md` and
  `X-Robots-Tag: noindex` on `webmaster-software-ru.b-cdn.net` only (a rule's URL pattern includes the
  host — seen live); a `header: …` rule no longer in the list is deleted. Upload of changed files
  (SHA-256 against the storage listing), stale ones deleted, `ru.webmaster.software` →
  `webmaster-software-ru.b-cdn.net` CNAME **DNS-only** on Cloudflare, bunny's free Let's Encrypt
  certificate, Force SSL, purge, then every file read back through the CDN (a few tries: right after a
  purge an edge once answered with the old copy). Key: `BUNNY_API_KEY` in `site/.env`.
  `site/bunny.mjs` holds only the site's values; the generic work is `deploySite` in
  `site/bunny-deploy.mjs`.
- Bunny facts seen live: `/dir/` and `/dir` both serve `dir/index.html` with 200 (no slash redirect, so
  every page carries an absolute canonical); the 404 page is `bunnycdn_errors/404.html` (status stays
  404); `_headers`/`_redirects` are not read — left out of the upload; a new certificate reached the
  edges ~75 s after it was issued; `CacheControlPublicMaxAgeOverride: 0` (else browsers keep pages 30
  days).
