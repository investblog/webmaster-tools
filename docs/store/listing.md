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

The manifest's `extDescription` (`public/_locales/*/messages.json`) carries the same text — Chrome and
Edge take it from the package, so a change reaches them with the next version. It names only what the
package does (no planned consoles).

- **en:** Bulk work in webmaster consoles. Now in Google Search Console: request indexing, submit
  sitemaps, add and verify sites in bulk.
- **ru:** Массовая работа в панелях вебмастера. В Google Search Console: запрос индексирования, sitemap,
  добавление и подтверждение сайтов.

## Full description

Below in Markdown, which only Firefox renders. Chrome and Edge show the text as is: paste the plain
copies instead — [description-plain.en.txt](description-plain.en.txt),
[description-plain.ru.txt](description-plain.ru.txt) (one line per paragraph, "•" bullets). Change
both copies together.

### English

Webmaster Tools does the bulk work in webmaster consoles that otherwise takes hours of clicking. Today
it works in Google Search Console; Bing Webmaster Tools and Yandex.Webmaster are planned.

The main case: you submitted a sitemap, yet Search Console lists pages as "Crawled – currently not
indexed" or "Discovered – currently not indexed". The extension requests indexing for them and
validates the fix, while you do something else.

**What it does in Google Search Console**
- **Request indexing for the pages Google skipped.** Open the reason page in the Page indexing report
  and press "URLs from the reason page" in the side panel. The extension clicks "Request indexing" for
  each URL in your open Search Console tab, keeps a human pace, pauses at Google's daily quota, does
  not repeat a request on its own, and presses "Validate fix" at the end. A pasted list, a file, a
  sitemap or a Search Console export work too.
- **Sitemaps in bulk.** Submits a sitemap for every site from one address template and shows what
  Search Console reports back.
- **Add and verify sites in bulk.** Paste a list of domains. The extension adds them as Search Console
  properties and verifies ownership with a DNS TXT record. With a Cloudflare API token, it creates the
  record itself and waits until Google sees it. With any other DNS host, it shows the record to add by
  hand.
- **Cloudflare zones and records.** Optionally adds the domains to Cloudflare with their site records,
  and tells you which nameservers to set at your registrar.
- **Several accounts.** Several Google accounts and Cloudflare connections side by side; each job
  remembers whose it is.

Jobs run in the background, survive a browser restart, can be paused and resumed, and can be exported
to CSV. The toolbar icon shows when a job needs you.

The extension does not index anything itself and cannot make Google index a page: Google decides. It
takes the routine clicking off your hands.

**What's next**
Planned, with no dates: Bing Webmaster Tools and IndexNow, Yandex.Webmaster, bulk URL removal, switching
nameservers at registrars (Namecheap first), Bunny DNS. The roadmap and a place for your ideas:
https://webmaster.software/#roadmap

**Privacy**
No analytics, no telemetry, nothing kept on a server. Requests go from your browser to Google and
Cloudflare under your own accounts. Only sign-in with the built-in Google client passes through the
sign-in server auth.webmaster.software, which stores nothing. You can use your own Google OAuth client
instead. The source code is open (MIT).

### Русский

Webmaster Tools берёт на себя массовую работу в панелях вебмастера, на которую иначе уходят часы
кликов. Сейчас оно работает в Google Search Console; Bing Webmaster Tools и Яндекс Вебмастер — в планах.

Главный случай: sitemap отправлен, а Search Console всё равно показывает страницы как «Страница
просканирована, но пока не проиндексирована» или «Обнаружена, не проиндексирована». Расширение
запросит для них индексирование и проверку исправления, пока вы заняты другим.

**Что умеет в Google Search Console**
- **Запрашивает индексирование страниц, которые Google пропустил.** Откройте страницу причины в отчёте
  «Индексирование страниц» и нажмите в боковой панели «URL со страницы причины». Расширение нажимает
  «Запросить индексирование» для каждого URL в открытой вкладке Search Console, работает в
  человеческом темпе, встаёт на паузу на дневной квоте Google, сам запрос не повторяет и в конце
  нажимает «Проверить исправление». Подойдут и вставленный список, файл, sitemap или экспорт Search
  Console.
- **Sitemap пачкой.** Отправит sitemap для каждого сайта по одному шаблону адреса и покажет, что
  ответил Search Console.
- **Массово добавляет и подтверждает сайты.** Вставьте список доменов — расширение добавит их как
  ресурсы Search Console и подтвердит права TXT-записью в DNS. С токеном API Cloudflare оно создаст
  запись само и дождётся, пока Google её увидит; для другого DNS-хостинга покажет, какую запись
  добавить вручную.
- **Зоны и записи Cloudflare.** По желанию добавит домены в Cloudflare с записями сайта и подскажет,
  какие NS указать у регистратора.
- **Несколько аккаунтов.** Несколько аккаунтов Google и подключений Cloudflare рядом; каждое задание
  помнит, чьё оно.

Задания идут в фоне, переживают перезапуск браузера, их можно приостановить, продолжить и выгрузить в
CSV. Значок на панели браузера показывает, когда задание ждёт вас.

Само расширение ничего не индексирует и не может заставить Google проиндексировать страницу — решает
Google. Оно снимает с вас рутинные клики.

**Что дальше**
В планах, без сроков: Bing Webmaster Tools и IndexNow, Яндекс Вебмастер, массовое удаление URL,
переключение NS у регистраторов (сначала Namecheap), Bunny DNS. План и место для ваших идей:
https://ru.webmaster.software/#roadmap

**Приватность**
Ни аналитики, ни телеметрии, ничего не хранится на сервере. Запросы идут из вашего браузера в Google
и Cloudflare под вашими аккаунтами. Только вход встроенным клиентом Google проходит через сервер входа
auth.webmaster.software, который ничего не хранит. Можно использовать свой OAuth-клиент Google.
Исходный код открыт (MIT).

## Chrome Web Store — privacy practices tab

**Single purpose** (what this package does — planned consoles join it when they ship)
> Bulk work on the user's own sites in Google Search Console, from a side panel: requesting indexing
> for pages Google has not indexed and validating the fix, plus the setup this needs (submitting
> sitemaps, adding and verifying sites).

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
| Optional `notifications` | Asked only when the user turns on the quota reminder in Settings: one system notification a day after Google's daily quota paused an indexing job. Off by default. |
| Content script on `search.google.com/search-console` | Requests indexing in the user's open Search Console tab: Google has no API for it. |

**Remote code:** No. All code is in the package.

**Data usage** (checkboxes; Chrome counts data handled only locally too —
[User Data FAQ](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq)):
- *Personally identifiable information* — the Google account's email and ID, kept to tell accounts apart;
- *Authentication information* — Google sign-in tokens, Cloudflare API tokens;
- *Website content* — URLs and Search Console data the user works with.

Tick the three certifications: not sold to third parties; not used for unrelated purposes; not used
for creditworthiness or lending.

## Edge Add-ons — extra fields

- **Search terms** (up to 7, each ≤ 30 characters, ≤ 21 words in all):
  - en: Google Search Console · request indexing · bulk indexing · sitemap · site verification ·
    Cloudflare DNS · webmaster
  - ru: Search Console · запрос индексирования · индексация страниц · sitemap · подтверждение сайта ·
    Cloudflare · вебмастер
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
| Video | YouTube link (optional) | YouTube link (optional) | — |

Chrome and Firefox ask to avoid text on promo images and screenshots: the screenshots are the real
interface with no captions — a Search Console page (860 CSS px) beside the side panel (420 CSS px), as
the extension is used. The tiles carry only the logo and the name. The edge logo is the toolbar icon's
artwork (`public/logo-dark.svg`) on a transparent background.

Screenshot order — the first one leads in every store:
1. **The main case** (to be shot when Search Console has report data for the test properties): a
   "Crawled / Discovered – currently not indexed" reason page beside the panel after "URLs from the
   reason page", with "Validate the fix at the end" ticked.
2. Indexing: a URL that the job requested is now "URL is on Google"; the panel lists the job's items.
3. Sitemaps: Search Console's Sitemaps report beside the sitemap job's items.
4. Sites: "You are a verified owner" beside the jobs list.
