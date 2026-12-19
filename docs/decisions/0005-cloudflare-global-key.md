---
type: decision
status: active
tags: [cloudflare, auth, security]
project: webmaster-tools
---

# ADR-0005: A Cloudflare Global API Key is not refused — it creates a token

**Status: accepted 2026-12-12** (maintainer decision: the key creates a working token directly; if the
login sees several accounts, the user ticks the ones they want). Extends
[ADR-0004](0004-multiple-accounts.md).

## Context
- Out of habit, users paste a Global API Key instead of a token. Token verification currently rejects
  it, and the instruction "create a token with these rights" is an extra manual step that is often
  skipped.
- The key is a root credential: the login's full rights, on all of its accounts, with no expiry and
  no restrictions (<https://developers.cloudflare.com/fundamentals/api/get-started/keys/>). It must
  not be stored.
- The same path already works in another of the publisher's projects: key + login email create an
  account token.
- Facts and documentation gaps: [research](../research/cloudflare-dns-api.md#global-api-key--account-token-2026-12-12-adr-0005).

## Decision
1. A value in the token field shaped like a key (`cfk_…` or 37–45 lowercase hex) is a key. The panel
   shows a field for the login email; without the email the key is not used.
2. The background receives the key and email in one `AUTH_CF_SAVE` request, lists the login's accounts
   and creates an **account token** `Webmaster Tools <date>` for each selected one: `Zone Read` +
   `DNS Write` on all zones of that account, no expiry — like a token created by hand from the guide.
   The token is saved as an ordinary connection (`cf:<id>`, ADR-0004); the default label is the
   Cloudflare account name.
3. One account — the token is created at once. Several — the response returns a list of `{id, name}`,
   the panel lets the user tick the ones they want and repeats the request with them. A given account
   ID selects one account at once.
4. The key and email are written nowhere: not to IndexedDB, not to `storage`, not into responses or
   error texts. The panel fields are cleared after a successful add.
5. If a token was created but could not be saved, the extension deletes it with the same key; if that
   fails, the error names the token so the user can delete it in the dashboard.
6. Accounts are handled independently: one failing does not undo those already saved. The response
   carries both the list of connections and `failed` with reasons; the panel offers to retry only the
   failed ones. The account list is bound to the key and email it was obtained with: another key or
   email resets it.
7. 40 lowercase hex is the shape of both an old key and an old token. Without an email, such a value is
   first verified as a token; if that fails, we ask for the email.
8. Duplicate protection: the key skips an account that already has a saved connection — no new token
   is created, and no stray tokens are left at Cloudflare. A connection's account is its `accountId`;
   for an ordinary token without one, it is the account holding all of its zones (first page, up to 50
   zones; kept in the internal field `zonesAccount`, not in `accountId`, so token verification does
   not change). Zones in several accounts — no account; no zones at all or the network is down — we
   find out next time. Older connections are worked out the first time a key is entered. To replace a
   token, remove the connection and enter the key again; there is no separate "update" button.
9. An ordinary token for an account that is already connected is saved (the user pasted it on
   purpose), but the panel warns which connection already covers that account.

## Consequences
- A connection created with a key is no different from a pasted token: removing it erases it in the
  extension, and at Cloudflare the token stays valid until revoked in the dashboard (FR-SET-3).
- Creating a token with a key, and the permission group IDs, are not documented (the create page only
  names Bearer) — they are checked by the first live run, with the maintainer's consent.
- An account token sees only its own account's zones: a login with three accounts needs three
  connections — which is what the choice in point 3 gives.
