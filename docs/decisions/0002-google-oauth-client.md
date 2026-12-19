---
type: decision
status: active
tags: [google, oauth, auth]
project: webmaster-tools
---

# ADR-0002: Whose Google OAuth client the extension uses

**Status: accepted 2026-12-10 — option C** (see "Decision" below). **Amended by
[ADR-0014](0014-publisher-oauth-relay.md) (2026-12-17):** the built-in client is the publisher's, its code
exchange goes through `auth.webmaster.software`; the client is in Production with verified branding.

## Context
Facts and sources: [google-api-facts.md](../research/google-api-facts.md).
- Only `launchWebAuthFlow` works in all three browsers (code flow + PKCE + `access_type=offline`).
- The `webmasters` and `siteverification` scopes are probably sensitive (not confirmed). Without app
  verification Google shows an "unverified app" screen, and the project gets at most 100 new users
  over its whole lifetime. In Testing status a refresh token lives 7 days.

## Options

**A. Our own published client** (the publisher's Google Cloud project, client ID built into the
extension). The user just clicks "Sign in with Google".
- Pro: a proper product for the stores.
- Cons: Google app verification (branding, domain, privacy policy, demo video, up to ~10 days); before
  verification, 100 users for the whole life of the project; we must check whether Google accepts a
  `chromiumapp.org` redirect.

**B. The user's own client** (as in the old PHP plugin). The user creates their own Google Cloud
project and pastes the client ID (and the secret, if needed) into the settings.
- Pro: no Google verification; the 100-user limit does not matter — there is one user.
- Cons: a complex setup for every user. If the client stays in Testing, sign-in must be repeated every
  7 days. Moving it to "In production" without verification presumably removes that — **to be
  checked**.

**C. Hybrid: B first, then A.** B right away for our own use. Before store publication — our own
verified client (A), with B kept as an "advanced mode".

## Recommendation
**C.** Work on the API side starts at once without waiting for Google verification, and publication
stays possible.

## What to check before implementation (any option)
1. Which client type accepts each browser's redirect: a Web client with `https://<id>.chromiumapp.org/`
   and a Desktop client with Firefox's loopback.
2. Whether the code-for-token exchange with PKCE works without `client_secret`.
3. How the consent screen in Cloud Console classifies the scopes.

## Decision
**C — hybrid** (maintainer decision, 2026-12-10).

1. **Now — B.** In the extension settings the user enters their own client ID and — if check 2 shows
   that the client type accepting this browser's redirect cannot exchange the code without it — the
   client secret of **their own** client (maintainer clarification 2026-12-11; spec, NFR-SEC-4). The
   secret is stored locally per [ADR-0003](0003-secret-storage.md); PKCE is always used. The UI has a
   step-by-step guide to creating a Google Cloud project, enabling the Search Console API and the Site
   Verification API, and choosing the client type and redirect URI for one's browser. Storage follows
   [ADR-0003](0003-secret-storage.md) (refresh token and client data persistently, not in the session
   vault).
2. **Before store publication — A.** The publisher's own client passes Google verification and
   becomes the default. The publisher's client secret is **never built into** the extension: option A
   uses a client type that needs no secret; if there is none, A is reconsidered. B stays as an
   "advanced mode" (the user's own client instead of the built-in one).
3. The sign-in code does not depend on whose client it is: for B the client ID (and secret, if
   needed) comes from the user's settings, for A only the client ID comes from the built-in
   configuration; after that it is the same `launchWebAuthFlow` + PKCE.

The open checks above are run on an option B client and determine which client type and redirect
the guide recommends.

**Consequences:** store publication waits for Google app verification (A) — plan for it in the
publication schedule; until then the extension is an in-house tool.

## Fixed extension ID (2026-12-11)
The Chrome and Edge redirect is `https://<id>.chromiumapp.org/`, and the user registers it in their
OAuth client. Without the `key` field the ID of an unpacked build depends on the folder it is loaded
from, so the redirect changes every time the folder moves.

- **Now:** the Chrome and Edge manifest carries a public key we generated; the ID
  `coeepbhnknhflgfhgcmlbpdfjgbbkncf` must be the same for every install and in both browsers
  (confirmed in Edge and Chrome, 2026-12-12). The private key was not kept: an unpacked build and a
  zip do not need it.
  [Facts](../research/extension-platform.md#a-stable-id-in-chromium-the-key-field-2026-12-11).
- **Cost:** the Chrome store issues its own key. At publication (option A) the ID changes once, and
  users of the in-house build have to add the new redirect to their client. Chrome's documentation
  advises taking the key from the Developer Dashboard right away (upload a package without
  publishing) — then the ID never changes. **Decide before handing out the build (M7).**
- **Decided 2026-12-16 — the store key.** The package was uploaded to the Chrome Web Store as a draft
  (not submitted for review; the zip had no `key` field — the documentation does not say whether the
  store accepts a package with one). The item ID is `iddcaknmbnpcnjoabjkpfjngfjghhgao`; its public key
  is in the Chrome and Edge manifest (`wxt.config.ts`), and a test checks that the key yields this ID.
  The former ID `coeepbhnknhflgfhgcmlbpdfjgbbkncf` is no longer used: the switch is one-off, a fresh
  install (extension data does not carry over between IDs), and the new redirect must be added to
  one's own client. Edge Add-ons will issue its own ID at publication — its redirect goes into the
  publisher's client then.
- **2026-12-17 — Edge Add-ons does not accept `key`:** the Partner Center draft was rejected by the
  package check: "The manifest shouldn't contain the key field". Store packages (`pnpm zip*`) now ship
  without `key` for Chrome and Edge (`wxt.config.ts`; the Chrome Web Store item ID does not change —
  the draft had no `key` either). Unpacked builds (`pnpm build*`, `dev`) keep the key.
- **2026-12-17 — the Edge Add-ons key.** The package without `key` was accepted as a draft: Store ID
  `0RDCKFGJ73N8`, CRX ID `ohafcgkbcdhohnlaolbahlbbemenhblk`; Partner Center also shows the public key,
  and the ID computed from it is exactly this CRX ID. The key is in the unpacked Edge build (`EDGE_KEY`
  in `wxt.config.ts`); Chrome keeps its own (`CHROME_KEY`). Result: each browser has one ID, both from
  the store and when installed by hand. Redirect URIs for the Google client:
  - Chrome — `https://iddcaknmbnpcnjoabjkpfjngfjghhgao.chromiumapp.org/`;
  - Edge — `https://ohafcgkbcdhohnlaolbahlbbemenhblk.chromiumapp.org/`;
  - Firefox — from `gecko.id` `webmaster-tools@301.st` (`identity.getRedirectURL()`; the address is
    shown on Firefox's Connections tab with a Copy button).
  Since 2026-12-17 the `gecko.id` is `webmaster-tools@301.st` (was `webmaster-tools@investblog`),
  following the publisher's other extensions; the extension had not
  been uploaded to AMO yet, so the change cost nothing. The former Firefox redirect is no longer needed
  in the client — the new one is. A manual install in Edge now has a different ID than before
  (`iddcak…` → `ohafcg…`): a fresh install, and the Edge redirect goes into one's own client.

## OAuth checks in Chromium — results (2026-12-12, M1)
Checked on an option B client (in Testing status).
[Facts](../research/google-api-facts.md#oauth-in-the-extension).

- **Check 1 (Chromium):** the `https://<id>.chromiumapp.org/` redirect is accepted by a Web client; a
  Desktop client answers `redirect_uri_mismatch`. The guide recommends the "Web application" type for
  Chrome/Edge.
- **Check 2:** a Web client does not exchange the code without `client_secret` (`client_secret is
  missing.`). For option B the panel gets a field for the secret of one's own client (NFR-SEC-4).
- **For option A the question is open:** a publisher Web client would need a secret in the build —
  forbidden (point 2 of the decision). Not checked: the "Chrome extension" type (`getAuthToken`,
  Chrome only) and the Firefox path. A reconsideration of A comes before publication, as a separate
  decision: [ADR-0014](0014-publisher-oauth-relay.md) (exchange through our own server, proposed and then accepted;
  2026-12-17).

## Maintainer clarification (2026-12-16)
- **The default is the publisher's own client (A):** the user does not go through the long guide to
  create their own client, but simply signs in with Google.
- **The user's own client (B) stays** — it works and is documented; the user turns it on themselves,
  by choice or as a fallback (for example, if the publisher's client is blocked or hits a limit).
- **The video for Google app verification** (the consent screen with its scopes and how the extension
  uses them) is recorded before store submission, together with the promo video.
- Open until recording: the client type for A without a secret in the build (see the check results
  above) and the extension ID key (our own or the store's, section "Fixed extension ID").
