---
type: guide
status: draft
tags: [stores, release, listing]
project: webmaster-tools
---

# Store listings — Chrome Web Store, Edge Add-ons, Firefox Add-ons

The texts for the three store listings, in English and Russian. Every claim traces to
[privacy-policy.md](../privacy-policy.md) and [spec.md](../spec.md); change them together.

Common fields:

- **Name:** Webmaster Tools.
- **Category:** Chrome — *Developer Tools*; Edge — *Developer tools*; Firefox — *Web Development*.
- **Website:** https://webmaster.software.
- **Privacy policy:** https://webmaster.software/privacy/ (Russian: https://ru.webmaster.software/privacy/).
- **Support:** https://github.com/investblog/webmaster-tools/issues.
- **Source code (AMO reviewers):** the sources archive from `pnpm zip:all`
  (`webmaster-tools-<version>-sources.zip`), plus the public repository. Build: `pnpm install`,
  then `pnpm build:firefox`.

## Texts by store and language

21 languages, as in the recent extensions (owner, 2026-12-22): en, ru, de, fr, es, es_419, pt_BR, pt_PT,
it, nl, pl, tr, uk, ja, ko, zh_CN, zh_TW, id, vi, hi, ar. The interface is in English and Russian only;
every listing says so ("Interface languages"). English is the source: change it first, then the others.

| Store | Field | File |
|---|---|---|
| all | name and short description (≤ 132): taken from the package, reach the store with the next version | `public/_locales/<lang>/messages.json` — `extName`, `extDescription` (other languages carry only these two keys, NFR-I18N) |
| Chrome | description, plain text (one line per paragraph, "•" bullets) | [chrome/<lang>.txt](chrome/) |
| Edge | description, plain text | [edge/<lang>.txt](edge/) — the Chrome text |
| Edge | search terms: 7, each ≤ 30 characters, ≤ 21 words in all | [edge/<lang>-search-terms.txt](edge/) |
| Firefox | description, Markdown | [firefox/<lang>.md](firefox/) — "sidebar" for "side panel" |
| Firefox | summary (≤ 250) | [firefox/<lang>-summary.txt](firefox/) |

`test/store-listing.test.ts` keeps every language in every folder and the limits above. What each store
does with the languages ([research](../research/store-localization.md)): Chrome offers a description per
package locale; Edge requires a description (≥ 250) and a logo for every package language; AMO does not
take the new `_locales` into an existing listing — each language is entered in the Developer Hub. Its
language menu has no `ar`, `id`, `hi`; `es_419` goes into `es-mx`, `es-ar`, `es-cl`.

**AMO only** (owner, 2026-12-31): fa, cs, ro, hu, el, he, sv_SE (AMO `sv-se`), fi, nb_NO (AMO
`nb-no`) — a Firefox text and summary only, no `_locales`, since the language menu offers them and the
package need not. The Search Console labels follow Google's help in that language where it exists (cs,
hu, he, sv, fi); Google has no ro, el, nb or fa help pages, so there they are our own wording (ro, el,
nb) or kept in English (fa).

The texts describe version 1.1 (Namecheap, Find, the logins vault, Check URLs). Every claim traces to
[privacy-policy.md](../privacy-policy.md) and [spec.md](../spec.md); the privacy policy itself is updated
on release day. Links: English listings go to webmaster.software, Russian to ru.webmaster.software.

## Chrome Web Store — privacy practices tab

**Single purpose** (what this package does — planned consoles join it when they ship)
> Bulk work on the user's own sites in Google Search Console, from a side panel: requesting indexing
> for pages Google has not indexed and validating the fix, plus the setup this needs: submitting
> sitemaps, adding and verifying sites, and the DNS side of it in the user's Cloudflare and Namecheap
> accounts (zones, records, nameservers, which account holds a domain, the logins of those accounts).

1.1 adds the Find tab and the logins vault; they serve the same domains and accounts, so the purpose
stays one (Chrome's single-purpose policy). If a reviewer reads the vault as a separate purpose, the
answer is that it holds only the logins of the connected accounts, beside each connection.

**Permission justifications**

| Permission | Justification |
|---|---|
| `storage` | Keeps the user's jobs, settings and sign-ins in the browser, so that long jobs survive a browser restart. |
| `alarms` | Wakes the background job queue once a minute to continue running jobs (DNS checks, retries after rate limits). |
| `identity` | Google sign-in (OAuth with PKCE via `launchWebAuthFlow`) to call the Search Console and Site Verification APIs for the user. |
| `sidePanel` | The extension's whole user interface is a side panel next to Search Console. |
| Host `www.googleapis.com`, `oauth2.googleapis.com` | Search Console and Site Verification APIs; token exchange and revocation. |
| Host `auth.webmaster.software` | The publisher's sign-in server: adds the OAuth client secret to Google's token request; stores nothing. |
| Host `api.cloudflare.com` | Creates the DNS TXT verification record and, if the user chooses, zones and site records in the user's Cloudflare account. |
| Optional host `https://*/*` | Asked per site, only on the user's click: when the user loads a sitemap from that site to read its URLs; on "Check URLs", the listed pages of the user's own Search Console property and that site's robots.txt and sitemap, to tell which pages are worth requesting; and `api.namecheap.com` by the buttons of the Namecheap connection wizard (domain list, nameservers, DNS records of the user's own Namecheap account). |
| Optional host `http://*/*` | Asked per site, only on the user's click "Check URLs": before requesting indexing, the extension asks each listed page of the user's own Search Console property whether it answers, redirects or carries `noindex` / a canonical elsewhere — old `http` addresses from Google's reports included (`https` ones go under the row above). No cookies are sent, redirects are not followed, nothing is sent anywhere else. |
| Optional `notifications` | Asked only when the user turns on the quota reminder in Settings: one system notification a day after Google's daily quota paused an indexing job. Off by default. |
| Content script on `search.google.com/search-console` | Requests indexing in the user's open Search Console tab: Google has no API for it. |

**Remote code:** No. All code is in the package.

**Data usage** (checkboxes; Chrome counts data handled only locally too —
[User Data FAQ](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq)):
- *Personally identifiable information* — the Google account's email and ID, kept to tell accounts apart;
- *Authentication information* — Google sign-in tokens, Cloudflare API tokens, Namecheap API keys, and
  the logins, passwords and 2FA secrets the user saves in the vault (encrypted under the master
  password; they leave the browser only in the user's own backup file);
- *Website content* — URLs and Search Console data the user works with.

Tick the three certifications: not sold to third parties; not used for unrelated purposes; not used
for creditworthiness or lending.

## Edge Add-ons — extra fields

- **Search terms:** [edge/<lang>-search-terms.txt](edge/).
- **Notes for certification:** as the Firefox reviewer notes below.

## Chrome Web Store — test instructions (optional tab)

As the Firefox reviewer notes below: no test account is needed, any Google account signs in.

## Firefox Add-ons — extra fields

- **Data collection:** the manifest declares `authenticationInfo` as required
  (`data_collection_permissions`): sign-in codes and tokens pass through `auth.webmaster.software`.
- **Notes for reviewers:** the extension is built with WXT from TypeScript; the sources archive and
  the build commands are above. Sign-in can be tested with any Google account. Bulk indexing needs a
  Search Console property the tester owns.

## Assets

Sizes from the stores' pages, checked 2026-12-20:
[Chrome](https://developer.chrome.com/docs/webstore/images),
[Edge](https://learn.microsoft.com/en-us/microsoft-edge/extensions/publish/publish-extension),
[Firefox](https://extensionworkshop.com/documentation/develop/create-an-appealing-listing/).

| Asset | Chrome | Edge | Firefox |
|---|---|---|---|
| Icon | store icon 128×128 PNG, required, uploaded in the dashboard: artwork 96×96 with 16 px transparent padding | logo 1:1, 300×300 recommended, required | from the package |
| Screenshots | 1280×800 or 640×400, 1–5, required | 1280×800 or 640×480, up to 6, optional | 1280×800 recommended (1.6:1) |
| Small promo tile | 440×280, optional (ranks lower without it) | 440×280, optional | — |
| Marquee / large promo tile | 1400×560, optional (needed to be featured) | 1400×560 PNG, optional | — |
| Video | https://youtu.be/A0bOuKL0HC4 | https://youtu.be/A0bOuKL0HC4 | — |

Chrome and Firefox ask to avoid text on promo images and screenshots: the screenshots are the real
interface with no captions — a Search Console page (860 CSS px) beside the side panel (420 CSS px), as
the extension is used, light theme. The tiles carry only the logo and the name. The Edge logo and the
Chrome store icon are the toolbar icon's artwork (`public/logo-dark.svg`, the monkey with the white face)
on a transparent background. Personal data never appears: accounts, logins and the domain list are demo
values (`example.com`, `*.example`, "Main", "Client", `you@example.com`); the test properties are real.

Screenshot order for 1.1 (owner, 2026-12-30) — the first one leads in every store; Chrome takes five,
the sixth is Edge's only:
1. **The main case:** a "Crawled – currently not indexed" reason page beside the panel after "URLs from
   the reason page" and "Check URLs": 5 of 6 URLs not worth requesting, "Validate the fix at the end"
   ticked.
2. Indexing: a URL the job requested is now "URL is on Google"; the panel lists the job's items.
3. Domains: "You are a verified owner" beside a domains job that added the zones to Cloudflare, switched
   the nameservers at Namecheap and copied the records.
4. Find: the Cloudflare domains list beside the Find tab — which account holds each domain.
5. Logins vault: a Cloudflare login with its two-factor code.
6. (Edge) Sitemaps: Search Console's Sitemaps report beside the sitemap job's items.
