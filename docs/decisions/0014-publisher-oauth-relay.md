---
type: decision
status: active
tags: [google, oauth, security, cloudflare, workers]
project: webmaster-tools
---

# ADR-0014: The publisher's Google client — code exchange through our own server `auth.webmaster.software`

**Status: accepted 2026-12-17** — the probes passed in Chrome, Edge and Firefox (results below), with an
amendment for Firefox: sign-in starts at `/start/<browser>`. Previously "proposed": neither of the two
things the decision rests on is described in the documentation. Maintainer decision (2026-12-17): the
"own server" option — no need to reinvent anything, since the extension asks nothing sensitive of its
users. Facts — [research/auth-relay.md](../research/auth-relay.md). Closes the open question of
[ADR-0002](0002-google-oauth-client.md): which publisher client (option A) works without a secret in the
build.

## Context
- A Google Web client accepts the `chromiumapp.org` redirect but exchanges the code only with the secret
  (U-2, 2026-12-12). A secret in the build is visible to anyone — ADR-0002 forbids it.
- A Desktop client without a secret rejects the `chromiumapp.org` redirect; the "Chrome extension" type
  is Chrome-only, and Edge has no `getAuthToken`.
- Google allows only verified domains in a project, and `chromiumapp.org` cannot be verified — app
  verification with such redirects is in doubt.
- Considered: a separate client type per browser (no solution for Edge); submitting without a
  publisher client (a long setup for every user); our own exchange server — chosen.

## Decision
1. **The server is a Cloudflare Worker on the `auth.webmaster.software` subdomain** (Custom Domain:
   Cloudflare creates the DNS record and certificate). A route on the Pages domain is not used: route
   precedence over Pages is not documented. The server **stores nothing**: no tokens, no codes, no users.
2. **The publisher client's redirects are three fixed addresses**, one per browser:
   `https://auth.webmaster.software/cb/chrome`, `/cb/edge`, `/cb/firefox`. Each answers `302` to its own
   preset extension address (`https://iddcak….chromiumapp.org/`, `https://ohafcg….chromiumapp.org/`, the
   Firefox redirect from `gecko.id`) and passes the query string (`code`, `state`, `error`, `scope`…)
   unchanged. The target address is **never taken from parameters** — otherwise it would be an open
   redirect for codes. Any other path — `404`.
3. **`POST /token`** — a thin proxy to `https://oauth2.googleapis.com/token`. It accepts only
   `grant_type=authorization_code` (`code`, `code_verifier`, `redirect_uri` — one of the three addresses of
   p. 2) and `grant_type=refresh_token` (`refresh_token`). The server adds `client_id` and `client_secret`
   (a Worker secret). Google's response — status and body **as is**, so the extension's `invalid_grant`
   handling does not change. The server's own refusals — `400` (`{"error":"invalid_request"}`); a failure
   to reach Google — `502` (`{"error":"upstream_unavailable"}`); a body over 8 KB — `413`; another method — `405`.
4. **Token revocation goes straight to Google** (`/revoke` needs no secret). The refresh token, as before,
   lives only in the extension.
5. **Logs are off:** Workers observability is on by default, and the code arrives in the callback URL.
   The config has `observability.enabled = false`; there is no `console.log` in the code.
6. **CORS:** `Access-Control-Allow-Origin: *`, only `POST` and `OPTIONS`, no cookies. Protection does not
   rely on CORS (in Firefox the extension origin is random per install) but on p. 2 and PKCE. No host
   permission is needed in the manifest — the new address goes into the table of external addresses
   (NFR-PERM).
7. **Two client sources in the extension** (FR-AUTH-6 changes):
   - **the publisher's client — the default:** the client ID is built into the build; the redirect is
     this browser's address from p. 2, exchange and refresh go through `/token`;
   - **the user's own client — the fallback** (as now): client ID and secret from the settings, redirect
     `identity.getRedirectURL()`, exchange directly with Google.
   A server failure (`5xx`, network, `429` limit) is a temporary error: the token is not deleted and the
   account is not blocked.

**Amendments during implementation (2026-12-17, spec FR-AUTH-1b, FR-AUTH-6):**
- p. 7: the publisher's client ID is **not built into the build** — sign-in in all three builds starts at
  `/start/<build>` (one code path), and the server sets the ID and the callback itself. `<build>` is the
  WXT build target, not the browser. The publisher's client is offered only if
  `identity.getRedirectURL()` equals the build's address in `REDIRECT_*` (a test checks the constants
  against `wrangler.toml`); otherwise (a build without the key, a fork) — only one's own client.
- p. 7: a temporary error is anything except `invalid_grant`, including other `4xx` (`invalid_client`
  after a failed secret rotation is the publisher's error, and signing in again would not fix it).
- p. 6: the host permission `https://auth.webmaster.software/*` **was added**: CORS was enough in
  Chromium, but Firefox MV2 without the permission was not tested; the permission removes the dependency
  on CORS.
- Switching the source (own ↔ built-in, including the first own client while the built-in one is in use)
  signs out of every account; importing a backup does not switch the source while accounts exist.

## Threat model
- A secret behind an open `/token` **does not make the client confidential**: anyone with the code and
  the verifier can exchange the code. Protection: the code goes only to the extension's addresses (p. 2),
  and PKCE binds it to a verifier that only this extension instance knows — **if Google checks PKCE for a
  Web client (probe 2)**.
- `/token` with a `refresh_token` refreshes a token for anyone who already has one — this grants no new
  rights.
- The `id_token` (the account's `sub`, ADR-0004) now comes not directly from Google but through our
  server; the server passes the body as is, and trusting it means trusting our Worker.
- Denial of service: exhausting the free limit (100,000 requests a day) makes sign-in and refresh
  temporarily unavailable; the fallback is one's own client. Rate limiting is separate, if ever needed.

## Probes before code (on a client in Testing status)
1. **The intermediate hop:** `launchWebAuthFlow` completes when Google sends the browser to
   `/cb/<browser>` and that answers `302` to the extension's address. In Chrome, Edge and Firefox.
2. **PKCE with a Web client:** an exchange with the correct secret and a **wrong** `code_verifier` is
   rejected by Google. If not, the decision is reconsidered (another way to bind the code to the extension
   is needed).
3. A refresh through `/token` returns an access token; `invalid_grant` reaches the extension as is.

**Chrome results (2026-12-17, publisher client, Testing):** all three passed.
1. `launchWebAuthFlow` with `redirect_uri=…/cb/chrome` completed on `https://iddcak….chromiumapp.org/`
   with a `code` and the same `state`.
2. A wrong `code_verifier` → `400 invalid_grant` "Invalid code verifier."; Google also burns the code (the
   next exchange of the same code with the correct verifier is `invalid_grant` too). A new sign-in with
   the correct verifier → `200`: access, refresh and id tokens, all four scopes; `sites.list` — `200`.
3. A refresh through `/token` → `200` with an access token; after revocation at Google
   (`oauth2.googleapis.com/revoke`, `200`) — `400 invalid_grant`, as is.

**Edge (2026-12-17, a separate profile, account checked against the `id_token`):** probes 1 and 3 passed
the same way (`…/cb/edge` → `ohafcg….chromiumapp.org`, exchange `200`, `sites.list` `200`, refresh,
revocation → `invalid_grant`).

**Firefox:** `launchWebAuthFlow` refuses at once — "redirect_uri not allowed": the `redirect_uri`
parameter in `details.url` must start with `getRedirectURL()` or `http://127.0.0.1/mozoauth2/<hash>`
(source code, research). **Amendment to the decision:** the Worker serves
`GET /start/<browser>?<parameters>` → `302` to Google's consent page with our `client_id` and
`redirect_uri=…/cb/<browser>` (other values are replaced); Firefox starts sign-in at this address without
a `redirect_uri` and waits for its own `getRedirectURL()` at any step of the chain.

**Firefox 161 (2026-12-17, `web-ext run`, temporary profile, account checked):** sign-in via
`/start/firefox` → Google → `/cb/firefox` → `302` to `feffc3dc….extensions.allizom.org` — the window
closed by itself, `state` matched; exchange `200`, `sites.list` `200`, refresh `200`, after revocation —
`invalid_grant`. In Firefox under WebDriver (BiDi) Google refuses sign-in ("This browser or app may not
be secure") — run Firefox probes and live checks through `web-ext run`.

## Consequences
- For the maintainer: a Worker and a DNS record in the `webmaster.software` zone; three redirects in the
  client; the client secret goes into a Worker secret through a secure handoff. Each needs the
  maintainer's go-ahead.
- Privacy policy, the stores' privacy forms and Firefox `data_collection_permissions`: tokens pass
  through our server in memory, are not stored and are not logged — check whether this must be declared
  to Mozilla. **Decided 2026-12-19:** we declare `authenticationInfo`, Firefox 140+
  ([facts](../research/auth-relay.md#firefox-data_collection_permissions)).
- Google app verification: redirects only on the verified domain `webmaster.software`.
- The specification (FR-AUTH-1, FR-AUTH-6, NFR-PERM, §7) is updated once the decision is accepted.
