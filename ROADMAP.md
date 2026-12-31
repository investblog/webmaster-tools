# ROADMAP

One line per item. Requirements: [docs/spec.md](docs/spec.md); decisions: [docs/decisions/](docs/decisions/);
background and API facts: [docs/research/](docs/research/).

## v1 — Google Search Console

Implemented (covered by tests on mocks; the main flows also run live in Chrome and Firefox):
- [x] Extension skeleton for Chrome / Edge (MV3) and Firefox (MV2), fixed extension IDs, side panel / sidebar
- [x] Job engine on IndexedDB: background queue, retries, pause / cancel, job history, CSV export
- [x] Connections: Google sign-in with the built-in client through `auth.webmaster.software` (ADR-0014) or the
  user's own OAuth client; several Google accounts; Cloudflare API token or Global API Key (FR-AUTH, FR-SET)
- [x] Google OAuth app in Production with verified branding; only non-sensitive scopes, incl. the narrow
  `siteverification.verify_only`
- [x] Bulk add and verify domain properties: DNS TXT through Cloudflare, optional zone creation and site records
  in Cloudflare (ADR-0007), manual TXT for domains outside Cloudflare (FR-DOM)
- [x] Bulk sitemap submission (FR-MAP)
- [x] Bulk "Request indexing" by UI automation: URLs from a list, a file, a Search Console export, a sitemap or a
  Page indexing reason page; "Validate fix" at the end (FR-IDX, ADR-0008…0010); runs in any Search Console
  language (quota and "Validate fix" texts are recognised in English and Russian)
- [x] "Waiting for you" signals: toolbar badge, job banners, manual TXT instructions with "copy all" (spec §8)
- [x] Encrypted backup file of connections and settings (FR-SET-6, ADR-0011)
- [x] Welcome page on install (spec §8)
- [x] Privacy policy, en/ru (`docs/privacy-policy.md`)
- [x] Project site: `webmaster.software` (Cloudflare Pages) and `ru.webmaster.software` (bunny.net, ADR-0012),
  with the Google and Cloudflare setup guides ([docs/site.md](docs/site.md))

Open:
- [ ] **User report (2026-12-21): Google sign-in shows the raw browser error "Only one web auth flow is allowed at a
  time".** Chromium allows one interactive `launchWebAuthFlow` per extension (`StartTrackingWebAuthFlow`); the flow
  ends only on the redirect, a closed window or a load failure, and closing the side panel does not end it. An
  interactive flow loads the start URL in a hidden tab, shows the window only after that load, and has no timeout
  (`web_auth_flow.cc`, `MaybeStartTimeout` is SILENT only), so a start page that never finishes loading leaves a
  flow with no window to close until the browser restarts. Suspects, not reproduced: an earlier Google window left
  open (three sign-in buttons, each guarded only within its own block), or `auth.webmaster.software` (a Cloudflare
  Worker; reachability from Russia never checked, cf. ADR-0012) hanging. **Fixed 2026-12-21 (FR-AUTH-1a):** the
  error has its own message, and the panel probes the relay and Google's sign-in page (6 s) before opening the
  window ([facts](docs/research/auth-relay.md#one-sign-in-window-at-a-time)). Open: a live check in Chrome, and
  ask the reporter: browser, VPN/country, whether a window appeared, whether a restart helps
- [ ] Close the remaining items of the unknowns register (spec §12), e.g. the indexing quota (U-10), Firefox
  alarms after a restart (U-14), Cloudflare zone-creation limits (U-23, U-25)
- [ ] v1 acceptance in Chrome, Edge and Firefox (spec §11), incl. the live checks still pending: browser restart
  while a domain waits for DNS, built-in-client sign-in in Edge, Search Console's answer to "Validate fix",
  a hidden or closed Search Console tab during indexing (ADR-0008), the backup file and the welcome page in
  each browser
- [ ] Public release: store listings, screenshots, promo video; publish to Chrome Web Store, Firefox Add-ons
  (AMO) and Edge Add-ons; store links on the site
- [ ] Store uploads by CI (`.github/workflows/submit.yml`): move Chrome to the Web Store API v2 (a service
  account) before v1 is switched off on 2027-06-30 ([migration](https://developer.chrome.com/docs/webstore/api/migration));
  protect `v*` tags with a repository ruleset

## Next version (owner, 2026-12-22)
Namecheap, the Find tab and the logins vault (above), plus:
- [x] The welcome page links the "How it works" guide; its Connections line names the built-in Google client,
  Namecheap and the vault
- [ ] Copy a domain's DNS records into its Cloudflare zone before the Namecheap nameserver switch, so the switch
  does not take a working site down. Built 2026-12-22 ([ADR-0018](docs/decisions/0018-dns-records-import.md)):
  from Namecheap's own DNS only, in one Cloudflare batch; the switch is held (`ns_held`) for a domain whose
  DNS is elsewhere or whose records cannot all be copied. Open: a live run on a domain on Namecheap's DNS
  (U-29: the real host rows, the parking rows); later, if wanted, pre-filling a held domain's zone from
  Cloudflare's scan for the user to review
- [ ] Check the URLs before requesting indexing (FR-IDX-2b, owner 2026-12-25: "important, in 1.1"): a reason
  table holds what Google remembers — on the test properties 15 of 17 "Crawled – currently not indexed" URLs
  were dead hosts, 404s or duplicates, and Google rejected every request. "Check URLs" in the preview asks the
  site itself (in the panel, one permission per origin), notes unreachable, redirected, missing, noindex and
  canonical-elsewhere URLs and takes them out of the list with one button. Built 2026-12-25; open: the live run
  (U-32). Also: "Indexing request rejected" is now an error of the URL and the job goes on
  (`d28f6d2`, seen live 2026-12-24). Added 2026-12-27: the comparison with the site's sitemap, and
  2026-12-28 the URLs the site's robots.txt closes to Googlebot ([facts](docs/research/robots-txt.md))
- [x] Bug (seen live 2026-12-25): "URLs from the reason page" lowercased the URLs — GSC's `data-string-value` is a
  lower-cased sort key; the cell's text is read now, checked against it (fixed 2026-12-25)
- [x] Recognise GSC's answer to "Validate fix" (ADR-0010 p. 5, captured live 2026-12-25, English): no dialog —
  the reason's block turns into "Validation Started · Started: <date>"; that block now ends the step
  `requested` by itself. Open: the Russian text (until then a Russian console still asks the user)
- [x] Panel layout fixes (owner, 2026-12-25): the drawer's close button (`.drawer__header .btn-icon`, the
  cross of a job's details) sits off — the cross and its orange focus ring are not centred together and the
  button does not line up with a two-line subtitle; at a 360 px panel width the seven tab icons wrap (the
  gear goes to a second row). Fixed 2026-12-26: a long subtitle squeezed the button to 21 × 32 px — it keeps
  its 2rem circle and sits by the title; the tabs stay one row at 360 px whichever is chosen (en and ru), the
  chosen name is cut with an ellipsis below that (measured in a 360 px panel page)
- [ ] After the code: rework the site (features, guides); store descriptions in as many languages as the recent
  extensions have; the site itself stays en / ru for now. Prepared 2026-12-22, deployed when 1.1 is in the
  stores (owner): the home page's Namecheap, Find and vault cards, the roadmap without what shipped, the
  guide [namecheap-to-cloudflare](site/content/en/guides/namecheap-to-cloudflare.md), "How it works" with
  Find and the vault; store texts in 21 languages ([docs/store/listing.md](docs/store/listing.md),
  [research](docs/research/store-localization.md)), the package's 19 extra `_locales` with the name and
  description only (NFR-I18N). Release 1.1.0 waits for the tests and UX fixes, and for Edge and AMO to
  approve 1.0.0 (owner, 2026-12-22); AMO listed 1.0.0 on 2026-12-24, Edge is still in review

## Later
- [ ] **Ask the URL Inspection API before and after requesting** (idea from google-indexing-script, 2026-12-31,
  [notes](docs/research/competitors.md#outside-the-stores-google-indexing-script-reviewed-2026-12-31)). The
  official API reads a URL's index status at 2,000 a day per property, while the interface allows ~10
  requests a day ([facts](docs/research/google-api-facts.md#request-indexing)); our `webmasters` scope covers
  it. (1) In "Check URLs": a reason table lags behind, so drop the URLs Google has indexed meanwhile and show
  Google's own view next to the site's (`robotsTxtState`, `indexingState`, `googleCanonical`, last crawl).
  (2) After the job: inspect the requested URLs again a few days later and show how many got indexed — the
  result the user cares about, and a number for the guides. The Indexing API itself stays out: it is for
  JobPosting and BroadcastEvent pages only. On the site's "What's next" as "Did it get indexed?" (2026-12-31)
- [ ] Read Google's answer to "Validate fix" later on (Passed / Failed, from the reason page's validation
  block) and show it in the job: today the job records only that the validation started (FR-IDX-12)
- [ ] Take the URLs of a reason page under the report's filter too (one sitemap, submitted pages): GSC keeps
  the filter in the reason's key, so 1.1 only says to choose all known pages
  ([facts](docs/research/gsc-ui.md#the-reports-filter-in-item_key-read-only-2026-12-29)). First find out
  what "Validate fix" covers when pressed on a filtered page
- [ ] **Namecheap — the first registrar connection:** after `zone_create`, the domains job points the domain's
  nameservers to the Cloudflare pair itself (`namecheap.domains.dns.setCustom`), so a domain bought at
  Namecheap goes from "add to Cloudflare" to verified in Search Console with no manual step. Proven by hand
  on the promo-video domains (2026-12-20, [notes](docs/research/registrars.md)). Built 2026-12-21
  ([ADR-0016](docs/decisions/0016-namecheap-nameservers.md), FR-SET-3c, FR-DOM-12): connection wizard,
  `ns_switch` step, backup. Open: a live run in a dev build with the owner's go-ahead; privacy policy,
  store texts and site on release day
- [ ] **Where a domain lives (owner's idea, 2026-12-22).** Part 1 built 2026-12-22 (FR-FIND): the "Find" tab —
  every domain the Cloudflare and Namecheap connections see, which account holds it, filter and list lookup,
  CSV. U-28 (the zone link in the dashboard) and the tab checked live by the owner, 2026-12-30. Part 2 built
  2026-12-22 (FR-VAULT, [ADR-0017](docs/decisions/0017-login-vault.md)): a vault of Cloudflare, Namecheap and
  Google logins, opened from each connection and from the Find tab, (login, password, TOTP with the current code, note) behind a master password — Argon2id in a panel
  worker, auto-lock, wrong-password waits, in the backup file. Checked live by the owner in Chrome and
  Firefox, 2026-12-30; the privacy paragraph is published (2026-12-29). Open: the store texts on release day
- [ ] Vault: clear a copied password or two-factor code from the clipboard after a while (30 s, as password
  managers do), only if the clipboard still holds it, so a later copy of the user's own is kept. Open: how
  to check that without the `clipboardRead` warning, and how to do it once the panel is closed (an
  offscreen document in Chrome and Edge; Firefox differs) — research first. Then the privacy paragraph
  "Clipboard" changes too
- [ ] Vault: a password generator in the login form (length, character sets), for the new accounts a
  webmaster opens at Cloudflare and the registrars; `crypto.getRandomValues`, nothing stored but the login
- [ ] Bunny DNS as a second DNS provider next to Cloudflare (ADR-0013, FR-SET-3b, FR-DOM-11) — next version;
  shown as "soon" under "Add connection" in v1
- [ ] Bulk URL removal in Search Console (list, prefixes, CSV, retry of failures)
- [ ] "sitemap.xml → URL list" input for removals (indexing has it in v1)
- [ ] Bing Webmaster Tools: add sites, submit URLs
- [ ] **IndexNow — first after 1.1 (owner, 2026-12-22):** report new and changed URLs in bulk to the search
  engines that accept it, from the URL inputs indexing already has. Automatic only, no "put this file on your
  site" step: (1) switch on Cloudflare's Crawler Hints for the user's zones — few know it exists; (2) serve the
  key file from Cloudflare so bulk submission needs nothing from the user. Researched 2026-12-22
  ([facts](docs/research/indexnow.md)): Crawler Hints has no documented API and skips HTML by default; on the
  Free plan only a Worker route can serve the key file (token + `Workers Scripts Write`, `Workers Routes
  Write`), proxied hostnames only. Decided (owner, 2026-12-22): Crawler Hints as a hint on the zone with a link to its
  dashboard page, and a paragraph in the IndexNow guide (no undocumented API); hostnames not proxied by
  Cloudflare are skipped with the reason shown. Spec FR-INX and [ADR-0019](docs/decisions/0019-indexnow.md)
  written 2026-12-23 (proposed); next: the live checks U-30, U-31 with the owner's go-ahead, then the code
- [ ] Yandex.Webmaster: port from the legacy PHP plugin ([notes](docs/research/legacy-php-plugin.md))
- [ ] Other registrars after Namecheap (switch nameservers by API, or automate the registrar's page where the
  API is closed) ([notes](docs/research/registrars.md))
- [ ] CSV import / export for every queue
- [ ] **Search Console dashboard (owner's idea, 2026-12-23):** a full extension page, not the side panel.
  Start simple: one table of every property of the signed-in accounts — clicks, impressions, CTR, average
  position for the last 28 days — sortable, CSV. Data from the Search Analytics API (`searchanalytics.query`,
  expected under the `webmasters` scope the extension already asks for — to confirm in `docs/research/` first)
- [ ] Interface locales beyond en / ru (the store listings and the package name and description are in 21 languages
  from 1.1; the site stays en / ru). A narrow panel shows only the chosen tab's name: `test/panel-tabs.test.ts`
  estimates every language's tab names against the room at 360 px (about 13 Latin / Cyrillic letters or 8 CJK
  characters), and each new language still gets one look in the real panel at 360 px.
