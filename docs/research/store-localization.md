---
type: research
status: active
tags: [stores, i18n, chrome, edge, firefox]
project: webmaster-tools
---

# Store listings in many languages — what the stores do (read 2026-12-22)

For the plan "19 more `_locales` with only `extName` and `extDescription`, the interface stays en / ru"
(NFR-I18N, [listing.md](../store/listing.md)). Official pages unless marked *code*.

## The browsers: missing keys fall back to `default_locale`
- **Chrome** — [i18n API](https://developer.chrome.com/docs/extensions/reference/api/i18n), "Search for
  messages": the user's locale, then the locale without its region, then the default locale. "As long
  as the default locale's `messages.json` file has a value for every string, your extension or app will
  run no matter how sparse a translation is." All 19 codes are in that page's locale table.
- **Firefox** — [MDN, Internationalization](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/Internationalization):
  "Any message strings that are not available in the browser locale are taken from the default locale
  instead."
- **addons-linter** — [rules](https://github.com/mozilla/addons-linter/blob/master/docs/rules.md): no rule
  compares a locale's keys with the default locale's (`NO_MESSAGE` is an error only for a key without
  `message`). *Code (addons-server)*: a locale file that has the file but not the key gives the raw
  `__MSG_…__` for that key at AMO — harmless while every catalog has both keys (the test keeps them).

## Chrome Web Store
- [Listing tab](https://developer.chrome.com/docs/webstore/cws-dashboard-listing): "Each locale corresponds
  to one of the `_locales/LOCALE_CODE` directories included in the extension"; a detailed description per
  locale; a mismatch warning "doesn't block submission". Promo tiles are not localised.
- Name ≤ 75 ([manifest name](https://developer.chrome.com/docs/extensions/reference/manifest/name)),
  description ≤ 132 ([manifest description](https://developer.chrome.com/docs/extensions/reference/manifest/description)),
  both localisable. That the listing's name and summary come from `_locales` is implied, not stated; no
  limit is given for the detailed description.

## Edge Add-ons (Partner Center)
- [Publish an extension](https://learn.microsoft.com/en-us/microsoft-edge/extensions/publish/publish-extension)
  (updated 2026-11-23): "The following Required properties must be provided for *each* language … that's
  listed in the extension's `.zip` package: **Description**, **Extension logo**." Description: "Minimum
  250 characters, maximum 10,000 characters". Languages are found from the `__MSG_` references; name and
  short description are read from the package.
- Search terms: up to 7, each ≤ 30 characters, ≤ 21 words in all; per language; not shown to users.
- So 21 package languages = 21 descriptions and 21 logos (the logo has a "Duplicate" button). Unknown:
  whether a language found in the package can be removed, and how `es_419`, `pt_PT`, `zh_TW` map to
  Partner Center's languages.
- Updating while in review ([update an extension](https://learn.microsoft.com/en-us/microsoft-edge/extensions/update/update-extension)):
  "Cancel submission" stops the review and "a new review starts, using the new submission" (written for
  an extension not yet published). The REST API refuses a new submission while one is in progress
  (`InProgressSubmission`, [API reference](https://learn.microsoft.com/en-us/microsoft-edge/extensions/update/api/addons-api-reference)).

## Firefox Add-ons (AMO)
- [addons-server API](https://mozilla.github.io/addons-server/topics/api/addons.html): metadata comes
  "from the manifest (e.g. name)", "but a submission that updates an existing listing will not use data
  from the manifest". The add-on exists (1.0.0), so **the new `_locales` do not reach the AMO listing**:
  name, summary and description per language are entered in the Developer Hub (or the API).
- [Create an appealing listing](https://extensionworkshop.com/documentation/develop/create-an-appealing-listing/):
  summary "limited to 250 characters"; no practical limit on the description; "a limited set of
  Markdown": bold, italic, links, abbreviations, quotes, code blocks, numbered and bulleted lists — **no
  headings**, so `firefox/<lang>.md` uses bold lines for them. One set of screenshots for all languages.
- *Code* (`src/olympia/core/languages.py`): the production language list seems to lack `ar`, `id`, `hi`
  and any `es-419`; `es` becomes `es-ES`.
- **Confirmed in the Developer Hub (2026-12-31):** its language menu has no `ar`, `id` or `hi`, so those
  three Firefox texts stay unused (users with those UI languages see the default `en-US` listing). `fa` is
  offered, but it is Persian, not Arabic. There is no `es-419`; Latin American Spanish is offered per
  country: `es-mx`, `es-ar`, `es-cl` (the `es_419` text fits them), next to `es-es` (the `es` text).
  Other names: `pt-br`, `pt-pt`, `zh-cn`, `zh-tw`, `en-gb`, `en-ca`.
- *Code* (`src/olympia/versions/models.py`, `disable_old_files`): uploading a new listed version disables
  older listed versions still awaiting review — only the new one stays in the queue.

## Consequences
- The two-key catalogs are safe in both browsers; `test/store-listing.test.ts` keeps both keys in each.
- Edge needs all 21 descriptions (we have them) and a logo per language.
- AMO is filled by hand per language: 18 of the 21 texts (no `ar`, `id`, `hi`); `es_419` goes into
  `es-mx`, `es-ar`, `es-cl`. Plus 9 AMO-only texts (fa, cs, ro, hu, el, he, sv-se, fi, nb-no), see `docs/store/listing.md`.
- Owner, 2026-12-22: wait for Edge and AMO to approve 1.0.0 before sending 1.1.
