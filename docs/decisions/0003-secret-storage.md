---
type: decision
status: active
tags: [security, oauth, cloudflare, storage]
project: webmaster-tools
---

# ADR-0003: Where secrets live across browser restarts

**Status: accepted 2026-12-10** (maintainer decision). **The Cloudflare token changed on 2026-12-12 by
[ADR-0004](0004-multiple-accounts.md):** it is stored persistently, like the Google refresh token; the
point about session storage below is history.

## Context
- The vault in Cloudflare Tools encrypts secrets with AES-GCM and keeps the key in `storage.session` —
  once the browser closes the key is gone and the secret must be entered again.
- Domain verification waits up to 72 h for DNS ([spec](../spec.md), FR-DOM). Everything after the TXT
  record is created is Google requests only (`webResource.insert`, `sites.add`, `sites.list`).
  Cloudflare is needed only at the step that creates the record.
- On-disk encryption without a user password is obfuscation: the key lies next to the ciphertext.

## Options
- **A. Everything in the session** (as in Cloudflare Tools). After a restart the pipeline stops until
  the user signs in again — the 72 h wait does not run by itself.
- **B. Google persistent, Cloudflare in the session.**
- **C. Everything persistent.** Maximum autonomy, but a token with `DNS Write` rights sits on disk.

## Decision
**B.**
- The Google refresh token is stored **in the extension's IndexedDB** (the `secrets` store, opened
  only by the background) and survives a restart; background checks go on without the user. The
  access token lives only in the background's memory. Not in `storage.local`: content scripts can
  read it by default, and according to MDN Firefox cannot close it off (`setAccessLevel`) (U-17;
  clarified 2026-12-11 after a Codex review). An IndexedDB opened by a content script belongs to the
  page's origin, so it cannot reach the extension's secrets in any browser.
- The Cloudflare token is kept for the session, **directly in `storage.session`** (clarified
  2026-12-11): this storage is memory-only, cleared when the browser closes, and closed to content
  scripts in Chrome and Firefox 115+
  ([facts](../research/extension-platform.md#storagesession)). Encrypting with a key from the same
  `storage.session`, as the Cloudflare Tools vault does, adds no protection — the vault is not ported.
  Non-secret profile data (token type, account ID) goes to `storage.local`. Domains that still need a
  TXT record wait after a restart in the status "Cloudflare key needed"; records already created keep
  being checked.
- The client ID / client secret of the user's OAuth client (ADR-0002, option B) are stored next to the
  refresh token: the token cannot be refreshed without them. Sign-in is protected by PKCE, always. A
  **Desktop client** secret is not considered confidential: Google treats such clients as public
  ([facts](../research/google-api-facts.md#oauth-in-the-extension)). The user's **Web client** secret (if
  M1 shows it is needed for the `chromiumapp.org` redirect) is a real secret of the user: it is stored
  like the refresh token (maintainer decision 2026-12-11), never goes into logs, CSV or error
  messages; the risk is the same as for the refresh token, and the user bears it. The publisher's
  client secret (option A) is not built into the extension.
- `storage.local` holds only non-secret settings. Where the browser supports it, the background also
  closes it with `setAccessLevel(TRUSTED_CONTEXTS)`
  ([facts](../research/extension-platform.md#storagelocal-and-content-scripts)); the content script
  gets no tokens, and the background filters its messages (spec, NFR-SEC-3).
- The settings carry an honest note: "the Google token is stored on this computer; Sign out deletes
  it". Sign out revokes the token at Google and erases it locally.

## Consequences
- A compromised browser profile gives access to the user's Search Console (`webmasters`,
  `siteverification` rights), ~~but not to DNS~~ — since ADR-0004 also to the DNS of the zones of the
  saved Cloudflare tokens.
- If password protection is needed later, it is a separate decision; the storage format is versioned
  (`schemaVersion`), so a migration is possible. (2026-12-16: a password exists only for the backup
  file — [ADR-0011](0011-backup-file.md); storage inside the extension has not changed. There is no
  `schemaVersion` in the code — the database version is `DB_VERSION`.)
