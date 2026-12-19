---
type: reference
status: draft
tags: [privacy, release, m7]
project: webmaster-tools
---

# Webmaster Tools — Privacy Policy / Политика конфиденциальности

Draft for v1 (M7), 2026-12-13; indexing from a reason page, "Validate fix" and the full storage list added 2026-12-14; the backup file 2026-12-16; the sign-in server of the built-in client 2026-12-17. To be published on `webmaster.software` and linked from the store listings.
Every statement here traces to `docs/spec.md` (§7, NFR-SEC-1…4) and the ADRs; change it together with them.

## English

**Webmaster Tools keeps nothing on a server.** Its developer runs one server, `auth.webmaster.software`,
only for signing in to Google with the built-in client (see "What it sends"): it passes tokens through
and does not store or log them. Nothing else goes to the developer: no analytics, no telemetry, no
crash reports, no remote code. Everything the extension keeps stays in your browser profile.

### What it stores, and where
| Data | Where | When it is removed |
|---|---|---|
| Google sign-in per account: refresh token, account ID and email, your label | the extension's IndexedDB (not readable by web pages or by the extension's script on Search Console pages) | "Sign out" — removed locally; the extension also asks Google to revoke the token (if Google cannot be reached, revoke it in your Google Account). If Google stops accepting the token, the token is removed and the account stays listed (email, label) for signing in again; it goes when you press "Remove" or change the client ID |
| Your own Google OAuth client, if you set one instead of the built-in client: client ID; client secret | client ID — extension storage; secret — the extension's IndexedDB | replaced by you; a new client ID removes the old secret and signs every Google account out; "Use the built-in client" removes both and signs every Google account out |
| Google access token (short-lived) | the memory of the extension's background only | when the background stops (browser closed, idle) and on sign-out |
| Cloudflare connections: API token, account ID, your label | the extension's IndexedDB | "Remove" — locally only; the token stays valid at Cloudflare until you revoke it in the Cloudflare dashboard |
| Cloudflare Global API Key and login email | **not stored** — kept only in memory (the side panel's and the extension background's) while you set up a connection: to list your accounts and create account API tokens | when the setup and the requests it started end |
| Jobs and their items: domains, the site address (IPv4 or CNAME) and proxy mode, sitemap addresses, URLs you entered or asked the extension to read from a sitemap, a Search Console report or an exported file, the Search Console property and reason, the Google account (ID, email) and the Cloudflare connection and zones (IDs, names, label) used, statuses, step results (e.g. DNS TXT value, record ID), the state of "Validate fix" (time, tab and offer IDs, the texts Google shows in its block and dialog — also when the button could not be pressed), a short log | the extension's IndexedDB | you delete a job — signing out or removing a connection does not remove them from jobs; at 50 jobs, a new one removes the oldest finished job that is not busy (if there is none, the new job is refused) |
| "Validate fix" requests: the property and the reason, and when the extension started pressing "Validate fix" for them (written just before the click, also if the click then does not happen) | the extension's IndexedDB | holds that pair back for 30 days — **also after you delete the job**: a second job of the same reason must not press it again while Google validates; entries older than 30 days are dropped the next time one is written |
| Cloudflare rate marks: when zones were created or tried per connection, when a zone's nameserver check was last requested | the extension's IndexedDB | kept after a job or connection is removed, so Cloudflare's limits hold; old marks are dropped or overwritten at the next such action |
| The running indexing session: IDs of the session, the job, the Search Console tab, the batch of URLs handed out and the URL in progress, the time of the last message | the extension's IndexedDB | when the session ends, when its job is deleted, or at the next check (about once a minute) after 3 minutes without a message |
| A move to a reason page: the job's ID, the time and the Google account number (`/u/<N>/`) | the Search Console tab's session storage (readable by Search Console's own page) | when the extension's script next starts in that tab or the move fails; ignored after 60 seconds; gone when the tab closes |
| Settings (sitemap template, pauses, DNS wait) and a "storage is full" flag | extension storage | settings — uninstalling the extension; the flag — once a deleted job frees the space |
| A mark that the welcome page was shown | extension storage | uninstalling the extension |
| The theme you chose | the side panel's local storage | you switch back to the system theme |

Uninstalling the extension removes all of it from the browser, except a move mark still in an open Search
Console tab: it goes when that tab closes.

**Backup file.** Only when you press "Export", the extension writes a file with your Google OAuth client
(client ID and secret), your Cloudflare connections (API tokens, account IDs, labels) and your settings,
encrypted with a password you choose (PBKDF2-SHA256 and AES-256-GCM). The file goes where your browser
saves downloads; the extension does not keep it and does not send it anywhere. Your password is not
stored. Google sign-ins and jobs are not in the file. Anyone with the file and its password can use the
tokens in it: keep them apart.

### What it sends, and to whom
Only for an action or a job you started (a job goes on in the background until it is done), and only to:
- **Google** — `www.googleapis.com` (Search Console and Site Verification APIs: list and add sites,
  verify ownership, submit sitemaps and read their status), `oauth2.googleapis.com` and
  `accounts.google.com` (sign-in, token refresh, revocation). Permissions requested: `webmasters`,
  `siteverification.verify_only`, `openid`, `email`.
- **The sign-in server** `auth.webmaster.software` — only when you sign in with the built-in Google
  client (the default; not with your own client). Sign-in starts there and Google sends you back
  through it to the extension. To get and renew tokens, the extension sends the sign-in code (with its
  one-time PKCE verifier) or your refresh token there; the server adds the developer's client
  credentials, forwards the request to Google and returns Google's answer — the tokens — to the
  extension. When you sign in again to an account already in the list, its Google account ID goes along
  as a hint, so that Google offers that account. It keeps nothing: no database, logging off. Revoking a
  token goes to Google directly.
- **Cloudflare** — `api.cloudflare.com` (check the token, list your accounts and find zones, read the
  DNS records of a site's name to check what is already there, create the DNS TXT record for verification, ask Cloudflare to re-check the nameservers of a zone still waiting for
  activation, and, if you choose, add zones and site records; with a Global API Key — create account API
  tokens; a token that cannot be saved is
  deleted again, and if that fails the extension tells you to delete it in the dashboard). The extension
  does not delete your DNS records or zones.
- **Your own sites** — to load a sitemap whose address you gave. The browser asks you to allow that site
  first; the extension reads only that sitemap and the sitemaps it lists on the same site. If the site
  redirects the request elsewhere, the browser follows the redirect; the answer of another site is not
  used.
- **Google Search Console page** — while the side panel is open, the extension reads which property,
  language and report the open Search Console tab shows. For bulk "Request indexing" it clicks in that
  tab, as you would. From a reason page of the Page indexing report it reads the URLs the report lists
  when you ask it to (the reason may also come from a Search Console export you load). After such a job,
  unless you turned it off, it opens the reason page again in a Search Console tab and tries to press
  "Validate fix" at most once — not when no URL was requested, when the same reason was pressed recently,
  or when the button is not available. It reads only what that needs from the page.

Requests go from your browser straight to these services under your own accounts — except the sign-in
requests of the built-in client, which pass through the sign-in server; their privacy policies apply to
them. Sign-in tokens, API tokens, keys and the client secret are masked in logs, CSV
exports and error messages. A CSV export does show the DNS TXT verification value: it is meant to be
published in DNS.

Webmaster Tools' use and transfer of information received from Google APIs adhere to the
[Google API Services User Data Policy](https://developers.google.com/terms/api-services-user-data-policy),
including the Limited Use requirements. Data from Google is used only to show you your own properties
and the results of the actions you started; it is not sold, not used for advertising, and not used to
train AI models.

### Contact
Questions: open an issue at [github.com/investblog/webmaster-tools](https://github.com/investblog/webmaster-tools/issues),
or use the contact on `webmaster.software`.

## Русский

**Webmaster Tools ничего не хранит на сервере.** У разработчика один сервер — `auth.webmaster.software`,
только для входа в Google встроенным клиентом (см. «Что отправляется»): он передаёт токены дальше, не
сохраняя их и не записывая в журнал. Больше разработчику ничего не уходит: ни аналитики, ни
телеметрии, ни отчётов о сбоях, ни удалённого кода. Всё, что расширение хранит, остаётся в профиле браузера.

### Что хранится и где
| Данные | Где | Когда удаляется |
|---|---|---|
| Вход в Google по каждому аккаунту: refresh token, ID и email аккаунта, ваша метка | IndexedDB расширения (её не читают ни сайты, ни скрипт расширения на страницах Search Console) | «Выйти» — удаляется локально; расширение также просит Google отозвать токен (если Google недоступен — отзовите его в аккаунте Google). Если Google перестал принимать токен, токен удаляется, а аккаунт (email, метка) остаётся в списке, чтобы войти снова; он удаляется кнопкой «Удалить» или при смене client ID |
| Ваш собственный OAuth-клиент Google, если вы задали его вместо встроенного: client ID; client secret | client ID — хранилище расширения; секрет — IndexedDB расширения | заменяете вы; новый client ID удаляет старый секрет и выводит из всех аккаунтов Google; «Вернуться к встроенному клиенту» удаляет оба и выводит из всех аккаунтов Google |
| Access token Google (короткоживущий) | только память фоновой части расширения | когда фоновая часть останавливается (браузер закрыт, простой) и при выходе |
| Подключения Cloudflare: токен API, account ID, ваша метка | IndexedDB расширения | «Удалить» — только локально; в Cloudflare токен действует, пока вы не отзовёте его в дашборде |
| Global API Key Cloudflare и email логина | **не хранятся** — только в памяти (боковой панели и фоновой части расширения), пока вы настраиваете подключение: чтобы получить список аккаунтов и создать токены аккаунтов | когда настройка и начатые ею запросы закончились |
| Задания и их элементы: домены, адрес сайта (IPv4 или CNAME) и режим проксирования, адреса sitemap, URL — введённые вами или прочитанные по вашей просьбе из sitemap, отчёта Search Console или файла экспорта, ресурс Search Console и причина, использованный аккаунт Google (ID, email), подключение и зоны Cloudflare (ID, имена, метка), статусы, результаты шагов (значение TXT, id записи), состояние «Проверить исправление» (время, ID вкладки и выдачи, тексты, которые Google показывает в блоке и диалоге проверки, — и когда нажать не удалось), короткий журнал | IndexedDB расширения | удаляете задание — выход из аккаунта или удаление подключения из заданий их не удаляет; при 50 заданиях новое удаляет самое старое завершённое и не занятое шагом (если такого нет, новое задание не создаётся) |
| Запросы «Проверить исправление»: ресурс, причина и когда расширение начало нажимать для них «Проверить исправление» (пишется прямо перед нажатием, даже если нажатие потом не состоялось) | IndexedDB расширения | 30 дней удерживает эту пару — **и после удаления задания**: второе задание той же причины не должно нажать снова, пока Google проверяет; записи старше 30 дней удаляются при следующей записи |
| Отметки лимитов Cloudflare: когда создавались или пытались создаться зоны по каждому подключению, когда для зоны последний раз запрашивалась проверка NS | IndexedDB расширения | остаются после удаления задания или подключения, чтобы лимиты Cloudflare соблюдались; старые отметки удаляются или перезаписываются при следующем таком действии |
| Идущая сессия индексирования: ID сессии, задания, вкладки Search Console, выданной пачки URL и URL в работе, время последнего сообщения | IndexedDB расширения | когда сессия закончилась, при удалении её задания или при следующей проверке (примерно раз в минуту) после 3 минут без сообщений |
| Переход на страницу причины: ID задания, время и номер аккаунта Google (`/u/<N>/`) | сессионное хранилище вкладки Search Console (его видит и сама страница Search Console) | когда скрипт расширения снова запустился в этой вкладке или переход не удался; через 60 секунд не действует; исчезает при закрытии вкладки |
| Настройки (шаблон sitemap, паузы, ожидание DNS) и флаг «хранилище заполнено» | хранилище расширения | настройки — удаление расширения; флаг — когда удалённое задание освободило место |
| Отметка, что приветственная страница показана | хранилище расширения | удаление расширения |
| Выбранная тема | локальное хранилище боковой панели | вы вернулись к системной теме |

Удаление расширения удаляет из браузера всё перечисленное, кроме метки перехода в ещё открытой вкладке
Search Console: она исчезает, когда вкладку закрывают.

**Файл резервной копии.** Только когда вы нажимаете «Экспорт», расширение записывает файл с вашим
OAuth-клиентом Google (client ID и секрет), подключениями Cloudflare (токены API, account ID, метки) и
настройками, зашифрованный выбранным вами паролем (PBKDF2-SHA256 и AES-256-GCM). Файл сохраняется туда,
куда браузер сохраняет загрузки; расширение его не хранит и никуда не отправляет. Пароль не хранится.
Входа в Google и заданий в файле нет. Кто получит файл и пароль, сможет пользоваться токенами из него —
храните их раздельно.

### Что отправляется и кому
Только для действия или задания, которое вы запустили (задание продолжается в фоне, пока не закончится), и только:
- **Google** — `www.googleapis.com` (API Search Console и Site Verification: список и добавление
  ресурсов, подтверждение прав, отправка sitemap и чтение их состояния), `oauth2.googleapis.com` и
  `accounts.google.com` (вход, обновление и отзыв токена). Запрашиваемые права: `webmasters`,
  `siteverification.verify_only`, `openid`, `email`.
- **Сервер входа** `auth.webmaster.software` — только при входе встроенным клиентом Google (он по
  умолчанию; со своим клиентом — нет). Вход начинается там, и Google возвращает вас через него в
  расширение. Чтобы получить и обновить токены, расширение отправляет туда код входа (с его
  одноразовым PKCE verifier) или ваш refresh token; сервер добавляет данные клиента разработчика,
  передаёт запрос в Google и возвращает расширению ответ Google — токены. При повторном входе в
  аккаунт, который уже есть в списке, вместе с запросом идёт ID этого аккаунта Google как подсказка,
  чтобы Google предложил именно его. Сервер ничего не хранит: базы нет, журналы выключены. Отзыв
  токена идёт прямо в Google.
- **Cloudflare** — `api.cloudflare.com` (проверка токена, список ваших аккаунтов и поиск зон, чтение
  DNS-записей имени сайта, чтобы проверить, что там уже есть, создание TXT-записи для подтверждения, запрос повторной проверки NS зоны, которая ждёт активации, а если вы
  выбрали — добавление зон и записей сайта; с Global API Key — создание токенов аккаунтов; токен,
  который не удалось сохранить, удаляется, а если и это не удалось — расширение просит удалить его в дашборде). Ваши DNS-записи и зоны
  расширение не удаляет.
- **Ваши сайты** — загрузка sitemap по адресу, который вы указали. Сначала браузер просит разрешить
  доступ к этому сайту; расширение читает только этот sitemap и перечисленные в нём sitemap того же
  сайта. Если сайт перенаправляет запрос, браузер идёт по перенаправлению; ответ чужого сайта не
  используется.
- **Страница Google Search Console** — пока открыта боковая панель, расширение читает, какой ресурс,
  язык и отчёт показывает открытая вкладка Search Console. Для массового «Запросить индексирование» оно
  нажимает кнопки в этой вкладке, как сделали бы вы. Со страницы причины отчёта «Индексирование
  страниц» оно читает перечисленные в отчёте URL, когда вы об этом просите (причина может прийти и из
  загруженного вами экспорта Search Console). После такого задания, если вы это не отключили, оно снова
  открывает страницу причины во вкладке Search Console и пытается нажать «Проверить исправление» не
  больше одного раза — не нажимает, если ни один URL не был запрошен, если ту же причину недавно уже
  отправляли или если кнопка недоступна. Со страницы читается только нужное для этого.

Запросы идут из вашего браузера прямо в эти сервисы под вашими аккаунтами — кроме запросов входа
встроенного клиента, которые проходят через сервер входа; к ним применяются их политики
конфиденциальности. Токены входа, токены API, ключи и client secret скрываются в журналах,
CSV и текстах ошибок. В CSV есть значение TXT-записи для подтверждения: оно предназначено для публикации в DNS.

Использование и передача Webmaster Tools информации, полученной из API Google, соответствуют
[Google API Services User Data Policy](https://developers.google.com/terms/api-services-user-data-policy),
включая требования Limited Use. Данные Google используются только чтобы показать вам ваши ресурсы и
итоги начатых вами действий; они не продаются, не используются для рекламы и для обучения моделей ИИ.

### Связь
Вопросы — в issues на [github.com/investblog/webmaster-tools](https://github.com/investblog/webmaster-tools/issues)
или через контакт на `webmaster.software`.
