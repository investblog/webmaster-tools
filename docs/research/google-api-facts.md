---
type: research
status: active
tags: [google, oauth, search-console, site-verification, indexing, bing, indexnow]
project: webmaster-tools
---

# Google API: verified facts (2026-12-10)

Every statement comes with a page of the official documentation read on 2026-12-10.
**UNCONFIRMED** — not found in the documentation; to be checked by the first real request.

## Site Verification API — domain verification through DNS TXT
- `POST https://www.googleapis.com/siteVerification/v1/token`, body
  `{"site":{"type":"INET_DOMAIN","identifier":"example.com"},"verificationMethod":"DNS_TXT"}` →
  `{"token": "...", "method": ...}`. Scope `siteverification` or `siteverification.verify_only`.
  <https://developers.google.com/site-verification/v1/webResource/getToken>
- The format of the TXT value `google-site-verification=…` is described in Search Console help
  (<https://support.google.com/webmasters/answer/9008080>). **Verified live 2026-12-12 (U-4):** the API
  returns the string already prefixed —
  `{"method":"DNS_TXT","token":"google-site-verification=<43 characters>"}`; it goes into the TXT as is.
- `POST https://www.googleapis.com/siteVerification/v1/webResource?verificationMethod=DNS_TXT`, the same
  `site` object; the method must match getToken. The response is a WebResource with `owners[]`.
  <https://developers.google.com/site-verification/v1/webResource/insert>
- The error when the TXT is not yet visible is not documented. **Verified live 2026-12-12 (U-5)**, twice:
  with no record, and with a record in Cloudflare not yet visible outside (zone in `pending` status) —
  `400`, `error.errors[0].reason = "badRequest"`, `message = "The necessary verification token could
  not be found on your site."`. The `reason` is shared by any bad request, so "record not visible" is
  recognised by `400` + this `message`. Help (paraphrase): a DNS change may take two to three days; the record must
  stay — Google re-checks it later (9008080).
- Does the account become an owner of the `sc-domain:example.com` property in Search Console from API
  verification alone — **no, verified live 2026-12-12 (U-6)** on a real domain (`example.com` below):
  `insert` → 200 (`id: "dns%3A%2F%2Fexample.com"`, one owner), but the property is not in `sites.list`
  even after 30 s. `sites.add` (`PUT …/sites/sc-domain%3Aexample.com`) → 204 with no body, `siteOwner`
  at once; a repeated `sites.add` → also 204. `sites.add` is always needed and safe to repeat.
- Limit: up to 1000 properties in a Search Console account.
  <https://support.google.com/webmasters/answer/34592>

## Search Console API (webmasters v3)
- `sites.add`: `PUT https://www.googleapis.com/webmasters/v3/sites/{siteUrl}`, no body; for a Domain
  property `siteUrl = sc-domain:example.com`. Scope `webmasters`.
  <https://developers.google.com/webmaster-tools/v1/sites/add>
- `sites.list`: `GET …/webmasters/v3/sites` → `siteEntry[]` (`siteUrl`, `permissionLevel`:
  `siteOwner` | `siteFullUser` | `siteRestrictedUser` | `siteUnverifiedUser`).
  <https://developers.google.com/webmaster-tools/v1/sites/list>
- `sitemaps.submit`: `PUT …/sites/{siteUrl}/sitemaps/{feedpath}`, no body. `sitemaps.list`:
  `GET …/sites/{siteUrl}/sitemaps`. <https://developers.google.com/webmaster-tools/v1/sitemaps/submit>
- `feedpath` is the **full URL** of the sitemap (`http://www.example.com/sitemap.xml`); `siteUrl` is the
  property as in Search Console, a Domain example being `sc-domain:example.com` (same page, re-read
  2026-12-10). So for a Domain property we choose the sitemap's scheme and host ourselves.
- `sitemaps.list` answers `{"sitemap": [Sitemap…]}`; optional parameter `sitemapIndex`; scope
  `webmasters.readonly` or `webmasters`. `errors`/`warnings` are of type `long`; whether they come as a
  string or a number in JSON the page does not say — we accept both.
  <https://developers.google.com/webmaster-tools/v1/sitemaps/list>
- **Who can submit a sitemap** (U-7, 2026-12-11): in the Search Console permissions table the row
  "Submit sitemap" is ticked for Owner and Full user, not for Restricted user
  (<https://support.google.com/webmasters/answer/2453966>). In the API the levels `siteOwner`,
  `siteFullUser`, `siteRestrictedUser`, `siteUnverifiedUser` are listed without descriptions
  (<https://developers.google.com/webmaster-tools/v1/sites>); `sitemaps.submit` needs the scope
  `…/auth/webmasters`, the required level is not named. Full user ↔ `siteFullUser` is matched by name; a
  403 on submission is handled as a final item error anyway.
- The Sitemap resource (U-16, closed 2026-12-11; <https://developers.google.com/webmaster-tools/v1/sitemaps>):
  `path`, `lastSubmitted` (RFC 3339), `isPending` ("not been processed"), `isSitemapsIndex`, `type`,
  `lastDownloaded`, `warnings` (long), `errors` (long), `contents[]` (`type`, `submitted`; `indexed` —
  deprecated).
- Encoding of `sc-domain:` and `feedpath` in the path is not documented; percent-encoding is our
  inference.
- Quotas (<https://developers.google.com/webmaster-tools/limits>): sites and sitemaps — 20 requests/s and
  200/min per user; URL Inspection — 2000/day and 600/min per property. Site Verification API quotas —
  **UNCONFIRMED**.

## OAuth
- Scopes: `https://www.googleapis.com/auth/webmasters`, `…/webmasters.readonly`, `…/siteverification`,
  `…/siteverification.verify_only`. <https://developers.google.com/identity/protocols/oauth2/scopes>
- Whether they are sensitive or restricted — **UNCONFIRMED** (look in Cloud Console on the consent
  screen). (Later, 2026-12-17: Cloud Console placed the scopes in use among the non-sensitive ones —
  [auth-relay.md](auth-relay.md).)
- For sensitive scopes without app verification: an unverified-app warning screen, no more than 100 new users
  **over the project's whole lifetime**; verification — brand, justification, demo video, up to ~10 days.
  <https://support.google.com/cloud/answer/7454865>, <https://support.google.com/cloud/answer/15549945>
- **Testing** status: up to 100 test users, the refresh token lives **7 days**. Separately: no more than
  100 refresh tokens per Google account per client ID — the oldest is silently revoked.
  <https://developers.google.com/identity/protocols/oauth2>

## OAuth in the extension
- `chrome.identity.getAuthToken` — Chrome only (a "Chrome Extension" client bound to the extension ID).
  Edge officially does not support it
  (<https://learn.microsoft.com/en-us/microsoft-edge/extensions/developer-guide/api-support>);
  Firefox has only `getRedirectURL` and `launchWebAuthFlow`
  (<https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/identity>).
- **`launchWebAuthFlow` is the only path for all three browsers.** Redirect in Chrome:
  `https://<app-id>.chromiumapp.org/*` (<https://developer.chrome.com/docs/extensions/reference/api/identity>);
  in Firefox — `identity.getRedirectURL()` or the loopback `http://127.0.0.1/mozoauth2/<subdomain>`
  (since Firefox 86).
- Google requires verified domains in redirect URIs
  (<https://support.google.com/cloud/answer/15549049>); `chromiumapp.org` cannot be verified.
  **Verified live 2026-12-12 (U-1, Chromium):** a Web client accepts `https://<id>.chromiumapp.org/` both
  in the Cloud Console form and at sign-in (Google returned a code). A Desktop client rejects the same
  redirect: `Error 400: redirect_uri_mismatch`. For Chrome/Edge a Web client works. The "Chrome
  extension" type (for `getAuthToken`) was not tested.
- Desktop client type: always PKCE, secret optional, loopback redirect, a refresh token is always issued.
  <https://developers.google.com/identity/protocols/oauth2/native-app>
- Same page: "Desktop apps are public clients and cannot keep secrets confidential"; in the code exchange
  `client_secret` is **Optional**. This is about Desktop clients; the page says nothing of this kind about
  a Web client's secret.
- Web client: whether `client_secret` is needed in the code exchange — the documentation contradicts
  itself. **Verified live 2026-12-12 (U-2):** a Web client's code exchange with PKCE and no secret →
  `HTTP 400 {"error": "invalid_request", "error_description": "client_secret is missing."}`. The Web
  client's secret is required. Desktop without a secret was not tested (Chromium does not accept its
  redirect).
- **Client JSON** ("Download JSON" in Cloud Console, file `client_secret_<client_id>.json`): one
  top-level key — `web` (Web application) or `installed` (Installed application); inside, the required
  `client_id`, `client_secret`, `redirect_uris` (a list), `auth_uri`, `token_uri`; optional
  `client_email`, `auth_provider_x509_cert_url`, `client_x509_cert_url`.
  <https://github.com/googleapis/google-api-python-client/blob/main/docs/client-secrets.md>
  (a page of Google's client library; the file name is an observation of 2026-12-12).
- **Endpoints** (U-13, closed 2026-12-11; <https://developers.google.com/identity/protocols/oauth2/native-app>):
  - authorization `https://accounts.google.com/o/oauth2/v2/auth`; `code_challenge_method` — `S256` or
    `plain` (default `plain` → we pass `S256` explicitly);
  - code exchange `POST https://oauth2.googleapis.com/token`: `client_id`, `client_secret`
    (**Optional**), `code`, `code_verifier`, `grant_type=authorization_code`, `redirect_uri`;
  - refresh — the same endpoint: `client_id`, `client_secret` (Optional), `grant_type=refresh_token`,
    `refresh_token`;
  - revoke `POST https://oauth2.googleapis.com/revoke`, parameter `token` (access or refresh),
    `Content-type: application/x-www-form-urlencoded`.
  - The page for Web clients (<https://developers.google.com/identity/protocols/oauth2/web-server>) uses
    the same endpoints; PKCE is not mentioned there (read partly, paraphrased) — U-2 remains a live
    check.
- Code exchange response (same page): `access_token`, `expires_in` (s), `id_token` (only with
  `openid`/`email`/`profile`), `refresh_token` ("always returned for installed applications"), `scope`
  (granted scopes, space-separated), `token_type` = `Bearer`; ignore unknown fields. An expired or invalid
  refresh token → error `invalid_grant` ("Authenticate the user again"); the page does not name the HTTP
  status.
- **Partial consent:** the user may grant only some scopes; "Your app must verify which scopes were
  actually granted" from the response's `scope` field. Checkboxes appear when more than one
  non-Sign-In scope is requested — our case (`webmasters` + `siteverification`).
  <https://developers.google.com/identity/protocols/oauth2/resources/granular-permissions>
- The scopes `openid`, `email` / `…/auth/userinfo.email` are in Google's scope list
  (<https://developers.google.com/identity/protocols/oauth2/scopes>; partly from a paraphrase of the
  page). **Verified live 2026-12-12 (U-12):** `openid email` in one consent with `webmasters` and
  `siteverification` works; the email is taken from the `id_token` of the code exchange response — the
  panel showed "Connected: <email>", `sites.list` returned the account's properties.
- Implicit flow (`response_type=token`) — Google calls it insecure, it gives no refresh token. Not to be
  used.

## "Request indexing"
- The URL Inspection API (`POST https://searchconsole.googleapis.com/v1/urlInspection/index:inspect`)
  only reads the index status; it does not start a live test.
  <https://developers.google.com/webmaster-tools/v1/urlInspection.index/inspect>
  Scope `…/auth/webmasters` or `…/auth/webmasters.readonly` (we already ask for `webmasters`).
  Quota, "index inspection quota": per site "2000 QPD" and "600 QPM"; per project "10,000,000 QPD",
  "15,000 QPM" (<https://developers.google.com/webmaster-tools/limits>, read 2026-12-31). The result's
  `indexStatusResult` (from the API's discovery document, read 2026-12-31): `verdict` (PASS, PARTIAL,
  FAIL, NEUTRAL), `coverageState` ("Could Google find and index the page"), `robotsTxtState`,
  `indexingState` (noindex), `pageFetchState`, `lastCrawlTime`, `googleCanonical`, `userCanonical`,
  `sitemap`, `referringUrls`, `crawledAs`.
- The Indexing API is only for pages with JobPosting or BroadcastEvent; attempts to get around the quotas
  may end in revoked access. <https://developers.google.com/search/apis/indexing-api/v3/quickstart>
- **There is no official API to request indexing of an arbitrary URL** → only automation of the Search
  Console interface. The manual request has an undocumented quota; repeated requests do not speed up
  crawling. <https://developers.google.com/search/docs/crawling-indexing/ask-google-to-recrawl>
- Quota size: from the maintainer's experience — about **10 requests per day per account** (2026-12-11;
  not documented, refined on the M6 runs; see [gsc-ui.md](gsc-ui.md) for the measured run).

## Bing and IndexNow (later)
- Bing Webmaster API with a key: `AddSite`, `SubmitUrlbatch` (up to 500 URLs at once, quota —
  `GetUrlSubmissionQuota`).
  <https://learn.microsoft.com/en-us/dotnet/api/microsoft.bing.webmaster.api.interfaces.iwebmasterapi.addsite>
- IndexNow: `GET /indexnow?url=…&key=…` or POST of up to 10,000 URLs; key file `{key}.txt` at the site
  root. <https://www.indexnow.org/documentation>
