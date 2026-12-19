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

## Short description (≤ 132 characters)

- **en:** Bulk Google Search Console work: add and verify many sites via DNS, submit sitemaps, request
  indexing for URL lists.
- **ru:** Массовая работа в Google Search Console: добавление и подтверждение сайтов через DNS, sitemap,
  запрос индексирования списков URL.

## Full description

### English

Webmaster Tools takes the repetitive clicking out of Google Search Console when you manage many sites.

**What it does**
- **Add and verify sites in bulk.** Paste a list of domains. The extension adds them as Search Console
  properties and verifies ownership with a DNS TXT record. With a Cloudflare API token, it creates the
  record itself and waits until Google sees it. With any other DNS host, it shows the record to add by
  hand.
- **Cloudflare zones and records.** Optionally adds the domains to Cloudflare with their site records,
  and tells you which nameservers to set at your registrar.
- **Sitemaps in bulk.** Submits a sitemap for every site from one address template and shows what
  Search Console reports back.
- **Request indexing for URL lists.** Clicks "Request indexing" in your open Search Console tab for a
  list of URLs: pasted, loaded from a sitemap, read from a Page indexing report, or taken from a Search
  Console export. It keeps a human pace, stops at Google's daily quota, does not repeat a request on
  its own, and can press "Validate fix" when it is done.
- **Several accounts.** Several Google accounts and Cloudflare connections side by side; each job
  remembers whose it is.

Jobs run in the background, survive a browser restart, can be paused and resumed, and can be exported
to CSV. The toolbar icon shows when a job needs you.

**Privacy**
No analytics, no telemetry, nothing kept on a server. Requests go from your browser to Google and
Cloudflare under your own accounts. Only sign-in with the built-in Google client passes through the
sign-in server auth.webmaster.software, which stores nothing. You can use your own Google OAuth client
instead. The source code is open (MIT).

### Русский

Webmaster Tools избавляет от однообразных кликов в Google Search Console, когда сайтов много.

**Что умеет**
- **Массово добавляет и подтверждает сайты.** Вставьте список доменов — расширение добавит их как
  ресурсы Search Console и подтвердит права TXT-записью в DNS. С токеном API Cloudflare оно создаст
  запись само и дождётся, пока Google её увидит; для другого DNS-хостинга покажет, какую запись
  добавить вручную.
- **Зоны и записи Cloudflare.** По желанию добавит домены в Cloudflare с записями сайта и подскажет,
  какие NS указать у регистратора.
- **Sitemap пачкой.** Отправит sitemap для каждого сайта по одному шаблону адреса и покажет, что
  ответил Search Console.
- **Запрос индексирования списков URL.** Нажимает «Запросить индексирование» в открытой вкладке
  Search Console для списка URL — вставленного, загруженного из sitemap, прочитанного из отчёта
  «Индексирование страниц» или взятого из экспорта Search Console. Работает в человеческом темпе,
  останавливается на дневной квоте Google, сам запрос не повторяет и в конце может нажать
  «Проверить исправление».
- **Несколько аккаунтов.** Несколько аккаунтов Google и подключений Cloudflare рядом; каждое задание
  помнит, чьё оно.

Задания идут в фоне, переживают перезапуск браузера, их можно приостановить, продолжить и выгрузить в
CSV. Значок на панели браузера показывает, когда задание ждёт вас.

**Приватность**
Ни аналитики, ни телеметрии, ничего не хранится на сервере. Запросы идут из вашего браузера в Google
и Cloudflare под вашими аккаунтами. Только вход встроенным клиентом Google проходит через сервер входа
auth.webmaster.software, который ничего не хранит. Можно использовать свой OAuth-клиент Google.
Исходный код открыт (MIT).

## Chrome Web Store — privacy practices tab

**Single purpose**
> Bulk management of the user's sites in webmaster consoles (Google Search Console): adding and
> verifying sites, submitting sitemaps and requesting indexing, from a side panel.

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
| Optional host `https://*/*` | Asked per site, only when the user loads a sitemap from that site to read its URLs. |
| Content script on `search.google.com/search-console` | Requests indexing in the user's open Search Console tab: Google has no API for it. |

**Remote code:** No. All code is in the package.

**Data usage** (checkboxes; Chrome counts data handled only locally too —
[User Data FAQ](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq)):
- *Personally identifiable information* — the Google account's email and ID, kept to tell accounts apart;
- *Authentication information* — Google sign-in tokens, Cloudflare API tokens;
- *Website content* — URLs and Search Console data the user works with.

Tick the three certifications: not sold to third parties; not used for unrelated purposes; not used
for creditworthiness or lending.

## Firefox Add-ons — extra fields

- **Data collection:** the manifest declares `authenticationInfo` as required
  (`data_collection_permissions`): sign-in codes and tokens pass through `auth.webmaster.software`.
- **Notes for reviewers:** the extension is built with WXT from TypeScript; the sources archive and
  the build commands are above. Sign-in can be tested with any Google account. Bulk indexing needs a
  Search Console property the tester owns.

## Assets

| Asset | Chrome | Edge | Firefox |
|---|---|---|---|
| Icon | 128×128 (in the package) | 300×300 | from the package |
| Screenshots | 1280×800, up to 5 | 1280×800, up to 10 | any, up to 10 |
| Small promo tile | 440×280 | 440×280 (optional) | — |
| Video | YouTube link (optional) | YouTube link (optional) | — |

The screenshots come from the same stills as the promo video (5 scenes: sign-in, adding domains,
sitemaps, indexing with the toolbar badge, the jobs list).
