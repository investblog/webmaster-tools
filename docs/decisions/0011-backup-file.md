---
type: decision
status: active
tags: [security, storage, backup, cloudflare, oauth]
project: webmaster-tools
---

# ADR-0011: Connection backup — a password-encrypted file (FR-SET-6)

**Status: accepted 2026-12-16** (maintainer decision: make the export password-protected).

## Context
- The Google client (client ID in `storage.local`, secret in the `secrets` store), the Cloudflare
  connections (`cf:<id>`, `secrets` store) and the job settings live only in the extension install
  (ADR-0003, ADR-0004). The extension's data is bound to its ID.
- Reasons to move them: another browser or computer, a reinstall, an ID change. An ID change has
  already happened: on 2026-12-16 the Chromium build switched to the Chrome Web Store key (ADR-0002,
  "Fixed extension ID").
- A Cloudflare token is shown in the dashboard only once; the Google client secret is likewise shown
  only at creation (as far as we know; not verified). Losing them means creating them again.
- Encryption without a user password is obfuscation (ADR-0003, "Context").

## Options
- **A. A file encrypted with the user's password** (PBKDF2 → AES-GCM, WebCrypto).
- **B. `storage.sync`.** Small limits, the secrets would go to the browser's cloud; Firefox sync works
  differently. The privacy policy's promise "everything stays with you" would no longer hold.
- **C. An unencrypted file.** Tokens with `DNS Write` rights in plain text on disk, in downloads, in
  mail — no.

## Decision
**A.**
1. **Contents.** The Google client (ID and secret, if any), the Cloudflare connections (`id`, label,
   `accountId`, token, `addedAt`; without the `zonesAccount` cache), the job settings (FR-SET-4).
   **Google accounts are not included** (maintainer decision 2026-12-16): signing in is one click per
   account, and a refresh token gives access to Search Console and must not be copied between installs.
   Jobs, history, the indexing session, rate-limit timestamps and the theme are not included.
2. **Format.** JSON: outside, only `format: "webmaster-tools-backup"`, `version: 1`, the `kdf`
   parameters (PBKDF2, SHA-256, iterations, 16-byte salt) and `cipher` (AES-GCM, 12-byte IV), and
   `data` — the ciphertext in base64. No labels and no connection count outside. Inside — JSON with
   `version`, `exportedAt`, `google?`, `cloudflare[]`, `settings`.
3. **Key.** PBKDF2-HMAC-SHA256, 600,000 iterations (OWASP), a new salt and IV for every export;
   AES-256-GCM ([facts](../research/backup-crypto.md)). Import accepts iterations only within
   100,000 … 10,000,000: fewer is a weakened file, more would hang the background. The salt is exactly
   16 bytes, the IV 12. One bound on both ends — a file of up to 1 MB (a real one is a few kilobytes):
   export does not make a bigger one (error "backup larger than 1 MB"), and import reads none, neither
   in the panel nor in the background. So whatever is exported can always be imported, and a hostile
   file cannot hold the background queue for long. The content is checked against its full shape before
   the first write (clarified after a Codex review, 2026-12-16).
4. **Password** — at least 8 characters, entered twice on export; stored nowhere, and closing the
   drawer erases it. A wrong password and a damaged file are not told apart: one error.
5. **Where.** The background encrypts and decrypts (`AUTH_EXPORT`, `AUTH_IMPORT`): the secrets never
   reach the panel, which gets the finished file or the import result. `AUTH_*` messages are accepted
   only from the panel (NFR-SEC-3) and go through the shared `serialAuth` queue.
6. **Import merges and deletes nothing.** The Cloudflare connections are written in one transaction
   (all or none) and release waiting jobs at once; then the client (secret first, ID last), then the
   settings — these are different storages, and a write error there stops the import with what has
   already been written. Importing the same file again is safe and finishes the rest:
   - Google client: not saved yet — written; same ID — the secret is added if missing; another ID — left
     alone, and the panel warns. Not through `AUTH_SET_CLIENT`: changing the ID signs out of every
     account;
   - a Cloudflare connection with a new `id` is saved under the same `id` (jobs refer to it); an
     existing `id` is skipped — it is the same token. No network calls: the token was verified when it was
     first saved, and a revoked one behaves as in an ordinary install (`blocked_cf`). Items waiting for
     the connection are released, as after saving a token;
   - settings are replaced if they pass validation; otherwise the current ones stay, with a warning.

## Consequences
- The file plus its password unlocks the Cloudflare tokens (zone DNS) and the client secret: its
  strength is the password's strength. The panel asks to keep the file and the password apart.
- This is the only place where secrets leave the extension (NFR-SEC-1, exception) — only encrypted and
  only on the user's action.
- After an import into another browser, that browser's redirect URI must be added to the Google client
  (each browser has its own), and the Google accounts signed in to.
- The format is versioned (`version`); new contents mean a new version, and older files stay readable.
