---
type: decision
status: active
tags: [vault, security, crypto, cloudflare, find]
project: webmaster-tools
---

# ADR-0017: A small vault of Cloudflare and Namecheap logins, behind a master password

**Status:** accepted 2026-12-22.

Maintainer decisions of 2026-12-22:
- The "Find" tab (FR-FIND) answers *which account* holds a domain. This vault answers *how to log in
  to it*.
- Per Cloudflare account it stores the login email, the password and the TOTP secret, and shows the
  current code.
- Help with logging in is limited to copy buttons and the dashboard link. There is no autofill and no
  access to Cloudflare's pages.
- The key is derived with **Argon2id**: master passwords may be weak, and a memory-hard KDF makes each
  guess costly on GPUs, unlike PBKDF2.
- The encryption follows the envelope scheme of our OTP.pink extension
  (`../otp.pink/packages/core/FORMAT.md`).

Builds on:
- ADR-0003 (secrets live only in the background's IndexedDB);
- ADR-0011 (the backup file);
- NFR-SEC-1 (secrets never reach a content script).

## Context
- The maintainer works with many Cloudflare logins. Each login reaches one or more accounts, and
  finding the right login for a domain is the daily pain.
- The extension does not store login emails today. The email of a Global API Key is used only to make
  scoped tokens (FR-SET-3a).
- A password and a TOTP secret in one place mean that whoever opens the vault has both factors. The
  maintainer accepts this for convenience.
- The vault must therefore be:
  - locked by default;
  - expensive to brute-force offline;
  - never readable by the panel as a whole.

## Decision
1. **Entries.** One entry per Cloudflare account ID, the same ID the Find tab shows. An entry holds:
   - the account name (for display) and the login email;
   - the password;
   - optionally the TOTP secret (base32), with `digits`, `period` and `algorithm`, defaulting to
     6 / 30 / SHA-1;
   - a note and `updatedAt`.

   One login reaching several accounts is several entries, and the panel offers to copy an existing
   entry's email and password into a new one.
2. **Envelope encryption (as OTP.pink, our own context strings).**
   - The data key (DEK) is 32 random bytes.
   - The data is AES-256-GCM under the DEK. Every write uses a new 12-byte nonce. The AAD names
     `webmaster-tools/v1/vault-data`, the format and its version and the vault ID; the wrapper's AAD
     names `webmaster-tools/v1/vault-wrap`, the version, the vault ID and the KDF name, parameters and salt.
   - The key-encryption key (KEK) is Argon2id of the NFC-normalised master password with a 16-byte
     random salt. Parameters: m = 64 MiB, t = 3, p = 1, as in OTP.pink. The citations go into
     `docs/research/` before any code.
   - The DEK is wrapped with AES-256-GCM under the KEK. The wrapper's AAD covers the KDF name,
     parameters and salt. A wrong password fails the GCM tag, so no verifier is stored.
   - Argon2id comes from `@noble/hashes` (pure JS, no WASM), the library OTP.pink uses. It is a new
     runtime dependency, and its version, licence and bundle cost are checked before adding it.
3. **Where the work happens.**
   - The KDF runs in a dedicated Worker started by the panel, because an MV3 service worker cannot
     start workers.
   - The unlock is a two-step handshake, as in OTP.pink: the background gives the wrapped key and a
     one-time ticket, the panel's worker unwraps the DEK, and the background accepts the DEK only if
     it opens the stored vault and the ticket is still current.
   - The entries are encrypted and decrypted only in the background.
   - The panel gets only what it shows:
     - the list of entries with names and emails;
     - the current TOTP code, computed in the background;
     - a password on an explicit "Copy" click, written to the clipboard by the panel and not kept.
4. **Storage and lock** (auto-lock choices: see the answers below).
   - The encrypted container is one record in the background's `secrets` store (IndexedDB,
     ADR-0003).
   - While the vault is unlocked, the DEK and the lock deadline are in `storage.session` with
     `TRUSTED_CONTEXTS`. Where that is not available (Firefox MV2), they are kept in memory only.
   - **Auto-lock** after 15 minutes without use (an alarm). The vault also locks on a "Lock" button,
     when the browser restarts and when the session write fails (fail-closed).
5. **Wrong passwords.** Argon2id already costs about a second per try. The background cannot see a
   wrong password (the panel's worker finds it), so it counts unlock starts not followed by a success.
   After 5 such tries in a row, each further try waits twice as long as the one before, up to 5
   minutes. This is not in OTP.pink.
6. **Master password.** At least 10 characters, entered twice, with a plain strength hint. There is no
   recovery. "Forgot the password" offers only to delete the vault, after a confirmation; the
   connections are not touched.
7. **Changing the master password** rotates the DEK and re-encrypts everything, as in OTP.pink.
8. **What does not change.**
   - No new permissions or hosts.
   - The vault is not used for the API connections: those keep their own records and need no unlock to
     run jobs.

## Answered by the maintainer (2026-12-22)
- **Backup file (ADR-0011):** the vault goes into it as its own container, unchanged (still encrypted
  with the master password, inside the file's own encryption).
- **Namecheap logins:** yes, the vault holds them too, an entry per Namecheap connection.
- **Google logins (owner, 2026-12-22):** yes, an entry per Google account signed in (`g:<sub>`), started
  with its address; the sign-in link is accounts.google.com.
- **Auto-lock:** 15 minutes by default; the user picks 1, 5, 15, 60 minutes or "while the browser runs".
- **Minimum master password:** 10 characters.

## The KDF, reconsidered and kept (2026-12-22)
The maintainer asked whether OTP.pink works without dependencies. It does not: its one runtime
dependency is `@noble/hashes` 2.4.0 (MIT), used only for Argon2id; AES-GCM, PBKDF2 and the random bytes
are WebCrypto. The library's README says its Cure53 audit (2022) covered everything **except**
`argon2` (and `blake3`, `sha3-addons`, `sha1`), and that "Argon2 can't be fast in JS". Options:
- Argon2id from `@noble/hashes` — memory-hard; the implementation is outside the audit, so RFC 9106
  test vectors go into our tests;
- scrypt from the same library — memory-hard too, inside the audit;
- PBKDF2-SHA256 from WebCrypto — no dependency, as the backup file (ADR-0011), but not memory-hard.

Whatever is chosen, the wrapper names its KDF and parameters, so a later change only re-wraps the DEK
at the next unlock. **Maintainer: Argon2id stays, with the RFC 9106 test vectors** ([facts](../research/vault-crypto.md)): m = 64 MiB, t = 3, p = 1, `@noble/hashes` pinned exactly.

## Consequences
- The extension starts holding the maintainer's most sensitive secrets. A bug here costs more than
  anywhere else, so the crypto code gets its own tests with fixed test vectors (as OTP.pink's), and a
  Codex review before release.
- The privacy policy gains a paragraph: passwords and TOTP secrets are stored only encrypted, on this
  device, and never sent anywhere.
- Accepted risk: whoever can write the extension's storage can put back an older container of the
  same vault (its entries, or a wrapper under an older password). The vault does not detect this
  rollback; such a writer could as well read the panel's memory.
- A user who forgets the master password loses the vault. This is said at creation, next to the
  password field.
