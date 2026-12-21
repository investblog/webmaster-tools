---
type: research
status: active
tags: [google, oauth, cloudflare, workers, identity]
project: webmaster-tools
---

# The publisher's client through our own exchange server (2026-12-17)

Facts for [ADR-0014](../decisions/0014-publisher-oauth-relay.md). Pages read on 2026-12-17.
**(paraphrase)** — the page was not quoted word for word, the text is retold; **not said** — the pages
read do not say this. Such points are checked by experiment before anything relies on them.

## Google: a Web client's code exchange
<https://developers.google.com/identity/protocols/oauth2/web-server>
- Exchange parameters: `code`, `client_id`, `client_secret`, `redirect_uri`, `grant_type`
  (`authorization_code`). `client_secret` is marked **Optional** in the table; by experiment on
  2026-12-12 (U-2) a Web client without a secret answers `client_secret is missing.` — the secret is
  needed ([facts](google-api-facts.md#oauth-in-the-extension)).
- Refresh (paraphrase): `grant_type=refresh_token`, `refresh_token`, `client_id`, `client_secret`.
- `access_type=offline` — "instructs the Google authorization server to return a refresh token".
- **PKCE for a Web client — not said:** the page has no `code_challenge` or `code_verifier`. Whether
  Google checks the verifier of a Web client with a secret — **check by experiment** (ADR-0014, probe 2;
  result below).
- "Designed for applications that can store confidential information"; "Don't store the
  client_secret.json file in a publicly-accessible location."

## Google: redirect URI and domains
- "The value must exactly match one of the authorized redirect URIs for the OAuth 2.0 client"; the
  scheme, case and trailing slash must match too (web-server, word for word).
- (paraphrase of the uri-validation section) HTTPS only (except localhost), no `*`, no IP addresses, the
  top-level domain from the public suffix list, no fragments.
- "Google restricts your OAuth 2.0 application to using Authorized Domains." "All domains used in your
  project, whether in the branding page or client configuration pages must be pre-registered here."
  <https://support.google.com/cloud/answer/15549049>

## Google: app verification
<https://support.google.com/cloud/answer/13464321>, <https://support.google.com/cloud/answer/13463073>,
<https://support.google.com/cloud/answer/7454865>, <https://support.google.com/cloud/answer/13461325>
- Verification is mandatory for sensitive and restricted scopes; for non-sensitive ones "it is not
  mandatory".
- The home page is "hosted on a verified domain you own" and describes the features; the privacy policy
  is on the consent screen and on the home page.
- "You must verify that you own all domains listed in your Authorized domains section" — through Search
  Console, by an account that is an owner or editor of the project.
- A justification of every scope, including "why narrower scopes would not work".
- Video: "the end-to-end flow of your app including the OAuth grant process", the whole consent screen.
- "Apps in development, testing or staging are not applicable for verification" — publish (In
  production) first. Time: "might require several months" (7454865); no other times are given.
- The security assessment (CASA) — the section is titled "For restricted scopes only".
- The class of `webmasters` and `siteverification` (sensitive/restricted) — **not said**; Google refers
  to Cloud Console, which shows the class next to each scope on the consent screen (U-3).

### Testing, branding, user limits (read 2026-12-17)
- <https://developers.google.com/identity/protocols/oauth2>, "Refresh token expiration": "A Google
  Cloud Platform project with an OAuth consent screen configured for an external user type and a
  publishing status of 'Testing' is issued a refresh token expiring in 7 days, unless the only OAuth
  scopes requested are a subset of name, email address, and user profile". We request `webmasters` → in
  Testing a token lives 7 days.
- <https://support.google.com/cloud/answer/15549945> (Audience): "Projects configured with a
  publishing status of Testing are limited to up to 100 test users listed in the OAuth consent
  screen" — whatever the scopes. The limit of 100 new users ("user cap") is for "unapproved sensitive or
  restricted scopes"; non-sensitive scopes do not trigger it. Separately: "a limit of 100 refresh tokens
  per Google Account per OAuth 2.0 client ID".
- <https://support.google.com/cloud/answer/13463073>: with non-sensitive scopes verification is "not
  mandatory"; to show a name and logo on the consent screen — "a lighter-weight verification process
  known as 'brand-verification'". <https://support.google.com/cloud/answer/15549049>: "Without
  verification, only your application domain will be visible to users."
- <https://developers.google.com/identity/protocols/oauth2/production-readiness/brand-verification>:
  the brand is verified when External + In production + a name/logo is wanted on the consent screen; the
  home page is open to everyone, the policy is on the same domain, the authorized domains are verified in
  Search Console. A video is mentioned only for "sensitive or restricted scopes".
- **Conclusion for the publishing stages of the internal launch plan:** since the console put all four
  scopes among the non-sensitive ones, a video and scope justifications apparently will not be needed —
  brand verification is.

### Brand verification: order and timing (read 2026-12-18)
- <https://support.google.com/cloud/answer/15549049> (Branding): the "Verify Branding" button — "start
  the evaluation process, which usually completes in a few minutes"; on refusal the status is "Need to
  fix issues". After success, press "Publish branding" within 7 days. In Testing "verification is not
  required". Changing the name, logo or addresses creates a draft that "may need to go through the
  verification process again"; the brand cannot be changed during verification.
- Same page: the home page is on the owner's verified domain, describes the features, is not just a
  sign-in page, and links to the same policy as the consent screen; the policy is on the home page's
  domain. All authorized domains are verified in Search Console by "an account listed as a project owner
  or editor". Logo — a 120×120 square, up to 1 MB, JPG/PNG/BMP.
- <https://support.google.com/cloud/answer/13464321> (requirements): links to the home page and the
  policy are mandatory for external apps in Production; without them the app cannot be submitted. The
  pages do not directly forbid submitting the brand from Testing, but brand verification is described
  for In production.
- **Conclusion:** there is nothing to "start" in advance — brand verification takes minutes, not weeks.
  Order: the domain in Search Console → Production → "Verify Branding". Fix the name and logo before
  verification, or it has to be repeated.
- **Outcome (2026-12-18):** Production was switched on with no dialog; "Verify branding" passed in about
  a minute; Verification Center: "Verification is not required since your app is not requesting any
  sensitive or restricted scopes". The Testing limits (100 test users, 7-day tokens) are gone.

## Scopes by method (for justifications, 2026-12-17)
The Authorization section of each method page:
- Site Verification `webResource.getToken` and `webResource.insert` — "at least one of"
  `siteverification`, **`siteverification.verify_only`**.
  <https://developers.google.com/site-verification/v1/webResource/getToken>,
  <https://developers.google.com/site-verification/v1/webResource/insert>
  The extension calls no other Site Verification methods → the narrow `verify_only` is enough. (At the
  time the extension requested the broad scope; it now requests `verify_only` —
  `src/shared/oauth.ts`, `SCOPES`.)
- Search Console `sites.add` and `sitemaps.submit` — only `webmasters`; `sites.list` and
  `sitemaps.list` — `webmasters.readonly` or `webmasters`. The narrow `readonly` does not fit.
  <https://developers.google.com/webmaster-tools/v1/sites/add>,
  <https://developers.google.com/webmaster-tools/v1/sitemaps/submit>
- (paraphrase) `siteverification` — "Manage the list of sites and domains you control";
  `siteverification.verify_only` — "Manage your new site verifications with Google".

### What Google Cloud Console showed (2026-12-17)
- Data Access → "Add or remove scopes": all four — `webmasters`, `siteverification.verify_only`,
  `openid`, `userinfo.email` — Console put under **"Your non-sensitive scopes"**; the sensitive and
  restricted sections are empty (the same after a page reload). This is an observation in Console, not a
  documentation page: what it means for verification (brand only or not) — check against the docs
  before publishing.
- Verification Center in Testing: "Verification is not required since your app is configured with a
  Testing publishing status".
- Web client: the secret is shown only in the creation dialog — "You will no longer be able to view or
  download the client secret once you close this dialog"; afterwards only "Add secret" (rotation without
  downtime).

## Cloudflare Workers
- Custom Domain: "Cloudflare will create DNS records and issue necessary certificates on your behalf";
  in wrangler — `routes = [{ pattern = "...", custom_domain = true }]`; "You cannot create a Custom
  Domain on a hostname with an existing CNAME DNS record".
  <https://developers.cloudflare.com/workers/configuration/routing/custom-domains/>
- A Worker route on a host with a Pages domain: which one wins — **not said**
  (<https://developers.cloudflare.com/workers/configuration/routing/routes/>). Hence a subdomain.
- Secrets: `wrangler secret put <KEY>`, in code — `env.<KEY>`; "Do not use `vars` to store sensitive
  information". <https://developers.cloudflare.com/workers/configuration/secrets/>
- Free plan: 100,000 requests per day (beyond that — Error 1027), 10 ms CPU per request.
  <https://developers.cloudflare.com/workers/platform/limits/>
- Logs: "All newly created Workers will come with the observability setting enabled by default";
  request bodies are not logged, but URLs and headers are: "Do not put secrets in URLs". The
  authorization code arrives in the callback URL → invocation logs are switched off
  (`invocation_logs = false`).
  <https://developers.cloudflare.com/workers/observability/logs/workers-logs/>
- Wrangler without `wrangler login`: `CLOUDFLARE_API_TOKEN` or `CLOUDFLARE_API_KEY` + `CLOUDFLARE_EMAIL`.
  <https://developers.cloudflare.com/workers/wrangler/system-environment-variables/>

## `launchWebAuthFlow` and an intermediate server
- Chrome: "When the provider redirects to a URL matching the pattern `https://<app-id>.chromiumapp.org/*`,
  the window will close". A chain through another server — **not said**.
  <https://developer.chrome.com/docs/extensions/reference/api/identity>
- Firefox: the promise resolves with the redirect URL on success; intermediate redirects — **not said**.
  <https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/identity/launchWebAuthFlow>
- Edge: `identity` is supported, `getAuthToken` is not; `launchWebAuthFlow` instead.
  <https://learn.microsoft.com/en-us/microsoft-edge/extensions/developer-guide/api-support>
- **Check by experiment in three browsers** (ADR-0014, probe 1; results below).
- **Firefox, source** (`child/ext-identity.js`, gecko-dev mirror `master`,
  <https://raw.githubusercontent.com/mozilla/gecko-dev/master/toolkit/components/extensions/child/ext-identity.js>):
  `redirectURI = URL.parse(url.searchParams.get("redirect_uri") || baseRedirectURL)`; if it does not
  start with `baseRedirectURL` (`https://<sha1 hex of the id>.<redirectDomain>/`) or with
  `http://127.0.0.1/mozoauth2/<hash>` — "redirect_uri not allowed". The parent
  (`parent/ext-identity.js`) catches the end of sign-in by `startsWith(redirectURI)` on **every** channel
  of the window, including after a `302` through other servers. Conclusion: a foreign `redirect_uri` in
  the start address is not allowed, but passing through our own server is, if the start address has no
  `redirect_uri`.
- **Verified by experiment in Chrome, Edge 158 and Firefox 161 (2026-12-17):**
  - Chrome: Google → `auth.webmaster.software/cb/chrome` → `302` to `chromiumapp.org` — the window
    closed, the promise returned the address with `code` and `state`.
  - Edge 158: as Chrome — `…/cb/edge` → `ohafcg….chromiumapp.org`.
  - Firefox 161, a Google address with `redirect_uri=…/cb/firefox`: at once "redirect_uri not allowed",
    as in the source. The return address for `webmaster-tools@301.st` is
    `https://feffc3dc47fc1c531728da0cb4ae6337f78af602.extensions.allizom.org/`.
  - Firefox 161, sign-in starting at `/start/firefox`: a chain of `302`s through our server to
    `…allizom.org` — the window closed, the code was received. Firefox under WebDriver BiDi (puppeteer):
    Google says "This browser or app may not be secure"; through `web-ext run` (no WebDriver) it lets
    the user in.
- **Experiment, PKCE with a Web client (2026-12-17):** a wrong `code_verifier` → `invalid_grant`
  "Invalid code verifier.", and the code is spent after that (the right verifier on the same code also
  gives `invalid_grant`).

## One sign-in window at a time
Chromium source, `main`, read 2026-12-21 (`chrome/browser/extensions/api/identity/`):
- `identity_launch_web_auth_flow_function.cc`, `Run()`: only an interactive flow is tracked —
  `auth_flow_tracker_ = id_api->StartTrackingWebAuthFlow(extension()->id());` and, if that fails,
  `RespondNow(Error(ErrorToString(Error::kWebAuthFlowInProgress)))`.
- `identity_api.cc`: the tracker is a per-extension set,
  `if (active_web_auth_flows_.insert(extension_id).second) {…}`; the slot frees when the flow ends.
- `web_auth_flow.cc`: a flow ends on the redirect to `https://<id>.chromiumapp.org/`, on the window
  closing (`WINDOW_CLOSED` → `kUserRejected`) or on a load failure (a net error or HTTP ≥ 400 →
  `LOAD_FAILED` → `kPageLoadFailure`). An interactive window is shown only after the first load stops
  (`DidStopLoading` → `AfterUrlLoaded` → `DisplayAuthPageInPopupWindow`), and `MaybeStartTimeout()`
  returns at once unless the mode is `SILENT`: an interactive flow has no timeout.
- The text of `kWebAuthFlowInProgress` — "Only one web auth flow is allowed at a time" — comes from a
  user's report (2026-12-21); `identity_constants.cc` was not read.
- Consequence: a start page that never finishes loading (our relay or Google unreachable, the
  connection hanging) leaves a flow with no window to close; every later sign-in gets this error until
  the browser restarts. Closing the side panel does not end the flow.

## Video for app verification
<https://support.google.com/cloud/answer/13804565>, <https://support.google.com/cloud/answer/13464321>,
<https://support.google.com/cloud/answer/13461325>
- "The end-to-end flow of your app including the OAuth grant process"; with several consent paths —
  "you must demonstrate each of these methods".
- "The complete OAuth Consent Screen" with "the same exact scopes you are requesting"; "Please ensure
  the language setting on the bottom-left corner of the consent screen is toggled to 'English.'"
- Show "how each of the requested scopes is being used"; the same app, "including app name, branding".
- Narration is optional: "Voice or text narration … can greatly help facilitate our review".
- The link — "a YouTube, Google Drive, or otherwise accessible link". Length, one video for all scopes,
  visibility of the client ID in the address bar — **not said**.
- Submission comes after "Publish App" (Production); the request holds the video and an explanation of
  each scope.

## Firefox: `data_collection_permissions`
- The key is mandatory for new add-ons on AMO since 2025-11-03; its value is "The optional and required
  data types that the extension collects and transmits for storage and processing outside the
  extension"; `required`: `none` or categories (`authenticationInfo`, `personallyIdentifyingInfo`,
  `websiteContent`, …).
  <https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/manifest.json/browser_specific_settings>
- (paraphrase) "data transmission refers to any data collected, used, transferred, shared, or handled
  outside the add-on"; `authenticationInfo` — passwords, user names, sign-in data.
  <https://extensionworkshop.com/documentation/develop/firefox-builtin-data-consent/>
- Whether exchanging the OAuth code and tokens through our own server counts as transmission — **not
  said**; by the definition, most likely yes (`authenticationInfo`).
- Re-read 2026-12-19 (same pages): the built-in consent is Firefox 140+ (Android 142+); for `required`
  the user consents at install time, otherwise the install is cancelled; for older versions — a custom
  consent dialog or `strict_min_version`. There are no exceptions for an intermediate server.
- **Maintainer decision (2026-12-19):** `required: ['authenticationInfo']`, `strict_min_version: '140.0'`
  (no custom dialog for older Firefox), Android — `gecko_android.strict_min_version: '142.0'`
  (otherwise a web-ext lint warning); `wxt.config.ts`, test `test/manifest-key.test.ts`; web-ext lint —
  0 errors, 0 warnings.
