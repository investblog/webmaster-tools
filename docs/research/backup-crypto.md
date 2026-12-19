---
type: research
status: active
tags: [security, webcrypto, backup]
project: webmaster-tools
---

# Password encryption of the backup file (2026-12-16)

Facts for [ADR-0011](../decisions/0011-backup-file.md) and FR-SET-6. Pages read on 2026-12-16.

## PBKDF2 iteration count
- OWASP Password Storage Cheat Sheet: "PBKDF2-HMAC-SHA256: 600,000 iterations (recommended)". The page
  does not name a salt length.
  <https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html>

## WebCrypto: PBKDF2 → an AES-GCM key
- `SubtleCrypto.deriveKey()`: "For AES-CTR, AES-CBC, AES-GCM, or AES-KW, pass an AesDerivedKeyParams
  object". The page's example is exactly our scheme: `importKey("raw", password, "PBKDF2", false,
  ["deriveBits", "deriveKey"])`, then `deriveKey({name: "PBKDF2", salt, iterations, hash: "SHA-256"},
  …, {name: "AES-GCM", length: 256}, …, ["encrypt", "decrypt"])` (the example uses 100,000 iterations —
  we take 600,000 per OWASP).
  <https://developer.mozilla.org/en-US/docs/Web/API/SubtleCrypto/deriveKey>
- Salt: "This should be a random or pseudo-random value of at least 16 bytes".
  <https://developer.mozilla.org/en-US/docs/Web/API/Pbkdf2Params>

## AES-GCM
- IV: "The AES-GCM specification recommends that the IV should be 96 bits long" and "never reuse an IV
  with the same key". Every export gets a new salt (hence a new key) and a new 12-byte IV.
  <https://developer.mozilla.org/en-US/docs/Web/API/AesGcmParams>
- A decryption that does not check out is rejected with `OperationError` ("there was an error
  decrypting the ciphertext"). The page does not tell a wrong password from a damaged file — and neither
  do we.
  <https://developer.mozilla.org/en-US/docs/Web/API/SubtleCrypto/decrypt>

## Where it is available
- `SubtleCrypto` — only in a secure context; "available in Web Workers". The page does not name service
  workers separately; extension pages and the background are a secure context, and
  `crypto.subtle.digest` already works in the background (PKCE, `src/shared/oauth.ts`). **UNCONFIRMED**
  until a live check: PBKDF2 and AES-GCM in Chrome's background (service worker) and Firefox's (MV2,
  background page) — check at the first export.
  <https://developer.mozilla.org/en-US/docs/Web/API/SubtleCrypto>
