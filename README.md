# Webmaster Tools

[![Chrome Web Store](https://img.shields.io/chrome-web-store/v/iddcaknmbnpcnjoabjkpfjngfjghhgao?label=Chrome%20Web%20Store)](https://chromewebstore.google.com/detail/webmaster-tools/iddcaknmbnpcnjoabjkpfjngfjghhgao)
[![Firefox Add-ons](https://img.shields.io/amo/v/webmaster-tools?label=Firefox%20Add-ons)](https://addons.mozilla.org/firefox/addon/webmaster-tools/)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Edge Add-ons](https://img.shields.io/badge/Edge%20Add--ons-available-0a7cff)](https://microsoftedge.microsoft.com/addons/detail/ohafcgkbcdhohnlaolbahlbbemenhblk)

A browser extension for Chrome, Edge and Firefox for bulk work in webmaster consoles. It works in
Google Search Console today; Bing Webmaster Tools and Yandex.Webmaster are planned
([roadmap](ROADMAP.md)).

![Webmaster Tools in the side panel next to a Search Console reason page: "Check URLs" has marked the pages Google would reject](docs/images/main.png)

The main case: you submitted a sitemap, yet Search Console lists pages as *Crawled – currently not
indexed* or *Discovered – currently not indexed*. Fixing that by hand means inspecting each URL,
clicking *Request indexing*, waiting, and finally pressing *Validate fix*. In Google Search Console
the extension does those clicks and more:

- **Request indexing for a reason's pages.** Open the reason page in the *Page indexing* report,
  press *URLs from the reason page* in the side panel, and the extension requests indexing for each
  URL in your open Search Console tab, at a human pace. It pauses at Google's daily quota and presses
  *Validate fix* at the end. A pasted list, a file, a sitemap or a Search Console export work too.
- **Check the URLs before requesting them.** A reason table holds what Google remembers, often addresses
  the site no longer serves. *Check URLs* asks each page from your browser and marks the ones Google would
  reject (a redirect, 404, `noindex`, a canonical elsewhere, a host that no longer resolves); *Remove from
  the list* takes them out of the job.
- **Submit sitemaps** for many sites at once.
- **Add many sites to Google Search Console** and verify them with a DNS TXT record. The record is
  created in Cloudflare automatically, or you add it by hand at any other DNS host.

Around the console:

- **Cloudflare and Namecheap.** Add the domains to Cloudflare with the site's records. With a
  Namecheap API key the same job copies each domain's DNS records to the new zone and switches its
  nameservers to Cloudflare.
- **Find.** One table of every domain your Cloudflare and Namecheap connections see: which account
  holds it, its state and nameservers.
- **Logins vault.** The login, password and 2FA secret of each Google, Cloudflare and Namecheap
  account, encrypted in your browser under a master password (AES-256-GCM, key derived with
  Argon2id); the current 2FA code in one click.

The extension does not index anything itself and cannot make Google index a page: Google decides.
It takes the routine clicking off your hands.

Ideas and bugs: [GitHub Issues](https://github.com/investblog/webmaster-tools/issues/new/choose).

Website: [webmaster.software](https://webmaster.software)
([на русском](https://ru.webmaster.software)).

## Install

- **Chrome:** [Chrome Web Store](https://chromewebstore.google.com/detail/webmaster-tools/iddcaknmbnpcnjoabjkpfjngfjghhgao).
- **Edge:** [Edge Add-ons](https://microsoftedge.microsoft.com/addons/detail/ohafcgkbcdhohnlaolbahlbbemenhblk).
- **Firefox:** [Firefox Add-ons](https://addons.mozilla.org/firefox/addon/webmaster-tools/).

From source:

- **Chrome, Edge:** `pnpm build` (or `pnpm build:edge`), open `chrome://extensions`, turn on
  *Developer mode*, then click *Load unpacked* and pick `dist/chrome-mv3` (or `dist/edge-mv3`).
- **Firefox:** `pnpm build:firefox`, open `about:debugging#/runtime/this-firefox`, then click
  *Load Temporary Add-on* and pick `dist/firefox-mv2/manifest.json`.

## How it works

The extension does two kinds of work, and the code keeps them apart:

- **Official APIs** (OAuth sign-in): adding sites, DNS verification and sitemaps go through the
  Search Console and Site Verification APIs (`src/providers/google/api/`), and zones, records and nameservers through the Cloudflare and
  Namecheap APIs.
- **UI automation**: Google offers no API for *Request indexing*. A content script on the
  Search Console page does the clicks (`src/providers/google/automation/`) at a human pace, stops
  at the daily quota and does not repeat a request on its own. All selectors live in one file
  (`selectors.ts`), so a Search Console change is a one-file fix.

Work runs as jobs in the background. A job survives a browser restart and shows what is waiting
for you, both in the side panel and on the toolbar icon.

## Privacy

- No analytics or telemetry. Your data stays in your browser.
- Requests go only to Google, Cloudflare, Namecheap (once you connect it) and, when you ask, to your
  own sites: sitemaps, robots.txt and the pages "Check URLs" looks at.
- Google sign-in with the built-in client passes the code and token exchange through
  `auth.webmaster.software`, a stateless relay that stores nothing (see
  [ADR-0014](docs/decisions/0014-publisher-oauth-relay.md)). You can use your own OAuth client
  instead.

Full policy: [docs/privacy-policy.md](docs/privacy-policy.md).

## Permissions

| Permission | Why |
|---|---|
| `storage`, `alarms` | Jobs survive a browser restart, and the job queue wakes once a minute. |
| `identity` | Google sign-in. |
| `sidePanel` (Chrome, Edge) / sidebar (Firefox) | The user interface. |
| `www.googleapis.com`, `oauth2.googleapis.com` | Search Console and Site Verification APIs, and tokens. |
| `auth.webmaster.software` | Sign-in with the built-in Google client: code exchange and token refresh. |
| `api.cloudflare.com` | DNS records and zones. |
| Content script on `search.google.com/search-console` | Requesting indexing. |
| Any `https://` site (**optional**, asked per site) | The Namecheap API (`api.namecheap.com`); loading a sitemap you point to; checking the URLs of a list before requesting indexing ("Check URLs"). |
| Any `http://` site (**optional**, asked per site) | "Check URLs" for old `http` addresses (they often come from Google's own reports). |
| `notifications` (**optional**, off by default) | The quota reminder: a day after the quota paused a job, a notice that the quota may be back. |

## Development

Stack: TypeScript, [WXT](https://wxt.dev), vanilla DOM, pnpm, Biome and Vitest.

```bash
pnpm install
pnpm dev            # Chrome with hot reload (pnpm dev:firefox for Firefox)
pnpm check          # typecheck + lint + tests
pnpm build          # production build (build:firefox, build:edge)
pnpm zip:all        # store packages for Chrome, Firefox and Edge
```

Documentation:

- what v1 does: [docs/spec.md](docs/spec.md);
- why it is built this way: [docs/decisions/](docs/decisions/);
- API and UI facts with sources: [docs/research/](docs/research/);
- what comes next: [ROADMAP.md](ROADMAP.md).

How to contribute: [CONTRIBUTING.md](CONTRIBUTING.md). How to report a security issue:
[SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE)
