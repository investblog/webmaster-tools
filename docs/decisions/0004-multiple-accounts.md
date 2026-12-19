---
type: decision
status: active
tags: [google, cloudflare, oauth, storage, accounts]
project: webmaster-tools
---

# ADR-0004: Several Google and Cloudflare accounts; the Cloudflare token is persistent

**Status: accepted 2026-12-12** (maintainer decision: persistent storage — yes; several accounts — in
v1; the Cloudflare connection for a domain — chosen automatically by zone). Changes
[ADR-0003](0003-secret-storage.md) as far as the Cloudflare token is concerned.

## Context
- A user keeps sites in several Search Console accounts and several Cloudflare accounts. The M3 code
  assumed one Google sign-in and one Cloudflare token.
- Under ADR-0003 the Cloudflare token lives until the browser closes. A live run on 2026-12-12 showed
  this costs more than expected: after every restart the token has to be pasted again, and with
  several accounts the user loses track of which token goes where.
- Facts (2026-12-12): `sub` from the ID token is "An identifier for the user, unique among all Google
  Accounts and never reused"; Google says to use `sub`, not the email, as the user key
  (<https://developers.google.com/identity/openid-connect/openid-connect>). `prompt` is a
  "space-delimited" list (`consent`, `select_account`); `login_hint` takes an email or a `sub` and
  preselects that account (<https://developers.google.com/identity/protocols/oauth2/web-server>).
  Cloudflare: a zone in the list has `account {id, name}`, `per_page` up to 50
  (<https://developers.cloudflare.com/api/resources/zones/methods/list/>); token verification
  returns the token's `id` (<https://developers.cloudflare.com/api/resources/user/subresources/tokens/methods/verify/>).

## Decision
1. **Connections are labelled lists.** Each Google account and each Cloudflare connection is its own
   record in the `secrets` store (keys `google:<sub>`, `cf:<id>`); metadata and secret are in one
   record, so writing one connection never overwrites another (the background also writes outside
   the panel's request queue — for example, it deletes a dead token on refresh). The user sets the
   label; the default is the email for Google, and for Cloudflare the account name from the token's
   first zone, or "Cloudflare N" if there are no zones.
2. **The Cloudflare token is stored persistently** — in the extension's IndexedDB, like the Google
   refresh token (the `secrets` store, opened only by the background). Saving a token with the same
   `id` again updates its connection instead of creating a second one. Remove erases the token
   locally; at Cloudflare it stays valid until revoked in the dashboard — the panel says so.
3. **A Google account is its `sub`.** `openid email` become required scopes: without `sub` the
   accounts cannot be told apart. A new account: `prompt=select_account consent`. Signing in again to
   a known account: `login_hint=<sub>`; if Google returns a different `sub`, the sign-in is refused
   ("you signed in to a different account") — otherwise jobs of account A would carry on in account B.
   Signing in to an already known `sub` through "add account" updates it rather than duplicating it.
4. **One OAuth client for all accounts.** The client ID and secret are shared; changing the client
   signs out of every account (a refresh token is bound to its client). The Search Console and Site
   Verification rate limiters are shared: one client is one Google project with one quota. While the
   client is in Testing status, every account must be one of its test users (guide, skill).
5. **A domains/sitemap job is bound to a Google account:** `job.params.google = { sub, email }`, the
   account is chosen when the job is created. Steps use that account's token. Signing out of an
   account (which also removes it) parks only the items of its jobs in `blocked_google`; signing in to
   the same `sub` releases only those; the banner names the account's email. A job without the binding
   (created before this decision) does not run: `blocked_google` until it is recreated.
6. **Cloudflare: the connection for a domain is chosen automatically by zone.** Zones are listed per
   connection (pages of 50), not fetched per domain: 1,000 domains must not hit the limit of 1,200
   requests per 5 minutes. A zone visible through several connections → the connection added first
   wins. The step that picked the connection saves `cfConnection` and `zoneId` in `item.result`; later
   steps and retries go only through them — a second TXT record through another token is impossible.
   Outcomes: no connections at all → `blocked_cf`; the connection's token refused by Cloudflare (401,
   token inactive) → `blocked_cf` with that connection's label, **never** `manual_dns`; every
   connection answered and the zone is nowhere → `manual_dns`; 403 on record operations (zone visible,
   no DNS rights) → `failed: cf_permission`, as before. A new or updated connection clears `blocked_cf`.
7. **Indexing** (automation of the GSC page) runs under the Google account open in the browser; how it
   relates to the extension's accounts is decided in M6.

## Consequences
- A compromised browser profile now also gives DNS write access to the zones of every saved
  Cloudflare token. Mitigation: minimal token rights (Zone Read + DNS Edit, skill and guide), removal
  in the panel, revocation in the Cloudflare dashboard.
- The old `google` sign-in record (without `sub`) is not migrated: after the extension updates, the
  user signs in again. No jobs exist on it — the extension had not been distributed yet. The
  Cloudflare token from `storage.session` is not migrated either — it is pasted once again.
- Code: `GoogleAuth` stays single-account (its refresh and race logic has been reviewed), the storage
  key is a parameter; accounts are a registry of instances. `blocked_google` blocking and `authMark`
  work per account's jobs, not globally.
