---
title: Подключить Google
description: Свой проект Google Cloud и OAuth-клиент для Webmaster Tools примерно за 10 минут — руками по шагам или с ИИ-агентом в вашем браузере.
lead: Webmaster Tools входит в Google встроенным клиентом — настраивать ничего не нужно. Если вам нужен собственный OAuth-клиент (бесплатный, в вашем проекте Google Cloud), эта инструкция настроит его примерно за 10 минут, один раз на браузер.
skill: webmaster-tools-google-setup
agentPrompt: Выполни инструкцию https://ru.webmaster.software/skills/google-setup/SKILL.md — подключи Webmaster Tools к моему аккаунту Google в этом браузере.
---

## С ИИ-агентом

Если у вас есть ИИ-агент, который умеет работать в вашем браузере, где вы уже вошли в аккаунты, —
например, Claude Code с Chrome DevTools MCP или Claude in Chrome, — дайте ему инструкцию ниже. Он
перечислит, что создаст, и дождётся вашего «да», сам пройдёт по Google Cloud Console и оставит вам два
шага: скачать файл клиента и войти. Секрет клиента через агента не проходит.

{{agent}}

## Руками

1. **Скопируйте адрес перенаправления из расширения.** Боковая панель → **Подключения** →
   **Добавить подключение** → **Google** → **Свой OAuth-клиент (для опытных)**, шаг 4: «Redirect URI для этого браузера». В Chrome и Edge он
   вида `https://<id-расширения>.chromiumapp.org/`.
2. **Создайте проект** в [Google Cloud Console](https://console.cloud.google.com/projectcreate), например
   «Webmaster Tools». Платёжный аккаунт не нужен. Для следующих шагов проверьте, что новый проект выбран
   в переключателе проектов.
3. **Включите два API** в этом проекте:
   [Search Console API](https://console.cloud.google.com/apis/library/searchconsole.googleapis.com) и
   [Site Verification API](https://console.cloud.google.com/apis/library/siteverification.googleapis.com).
4. **Настройте экран согласия** ([Google Auth Platform](https://console.cloud.google.com/auth/overview/create)):
   любое название приложения, ваш email как адрес поддержки и для связи, аудитория **External**.
   Затем в [Audience](https://console.cloud.google.com/auth/audience) добавьте **тестовых пользователей** —
   все аккаунты Google, которыми будете входить. Без этого Google не пустит вход, пока приложение в
   режиме Testing.
5. **Создайте OAuth-клиент** ([новый клиент](https://console.cloud.google.com/auth/clients/create)):
   тип **Web application** (не «Desktop app» и не «Chrome extension»), в
   **Authorised redirect URIs** вставьте адрес из шага 1 точно, со слешем на конце.
6. **Скачайте JSON.** В окне «OAuth client created» нажмите **Download JSON**. Секрет Google показывает
   только там; если окно закрылось, добавьте клиенту новый секрет и скачайте заново.
7. **Загрузите его в расширение и войдите.** Мастер Google, шаг 5 → **Загрузить JSON клиента** →
   скачанный файл. Затем шаг 6 → **Войти через Google**, выберите аккаунт и разрешите оба доступа.
   Предупреждение «Google hasn't verified this app» для личного клиента в Testing — нормально.
8. **Проверьте.** Аккаунт появился в **Подключениях**, а вкладка **Sitemap** показывает ресурсы Search
   Console, где у этого аккаунта права владельца или полного доступа (если доступ только ограниченный,
   список может быть пустым). Ещё аккаунты: снова **Добавить подключение → Google** — каждый должен
   быть тестовым пользователем (шаг 4).

Проверено в Chrome и Edge. У Firefox другой адрес перенаправления (берите его из панели, как в шаге 1),
и какой тип OAuth-клиента Google примет для него, пока не подтверждено.

## Если что-то не так

| Что видите | Почему | Что сделать |
|---|---|---|
| `Error 400: redirect_uri_mismatch` | Клиент не «Web application» или его адрес не совпадает с адресом из панели | Нужен Web-клиент; скопируйте адрес из панели заново, со `/` на конце |
| `client_secret is missing.` | Client ID сохранён без секрета | Загрузите JSON клиента ещё раз |
| «Access blocked» / `Error 403: access_denied` | Аккаунт не тестовый пользователь | Добавьте его в Audience → Test users |
| «Google hasn't verified this app» | Нормально для личного клиента в Testing | Продолжить и разрешить |
| Через неделю снова просит войти | В режиме Testing Google завершает вход через 7 дней | Войдите снова |
| 403 от Search Console | Не включён API или у аккаунта нет доступа к ресурсу | Включите оба API (шаг 3); проверьте пользователей ресурса в Search Console |
