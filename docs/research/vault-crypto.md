---
type: research
status: active
tags: [vault, crypto, argon2, security]
project: webmaster-tools
---

# Vault crypto: Argon2id facts (ADR-0017)

Read 2026-12-22.

## RFC 9106 — Argon2
<https://www.rfc-editor.org/rfc/rfc9106.html>
- §4, the two recommended settings:
  - "Argon2id with t=1 iteration, p=4 lanes, m=2^(21) (2 GiB of RAM), 128-bit salt, and 256-bit tag
    size. This is the FIRST RECOMMENDED option."
  - "Argon2id with t=3 iterations, p=4 lanes, m=2^(16) (64 MiB of RAM), 128-bit salt, and 256-bit tag
    size. This is the SECOND RECOMMENDED option."
- Salt, §3.1: "16 bytes is RECOMMENDED for password hashing."
- §5.3, the Argon2id test vector:
  - inputs: version 19 (0x13); memory 32 KiB; 3 passes; 4 lanes; tag length 32;
  - password: 32 bytes of `0x01`; salt: 16 bytes of `0x02`; secret: 8 bytes of `0x03`; associated
    data: 12 bytes of `0x04`;
  - tag: `0d640df58d78766c08c037a34a8b53c9d01ef0452d75b65eb52520e96b01e659`.

## OWASP Password Storage Cheat Sheet
<https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html>
- "Use Argon2id with a minimum configuration of 19 MiB of memory, an iteration count of 2, and 1 degree
  of parallelism."
- Equal-strength minimums: m=47104 (46 MiB) t=1; m=19456 (19 MiB) t=2; m=12288 (12 MiB) t=3; all with
  p=1.
- PBKDF2: "PBKDF2-HMAC-SHA256: 600,000 iterations".

## `@noble/hashes` 2.4.0 (MIT) — the implementation OTP.pink uses
From the package README (`node_modules/@noble/hashes/README.md` in `../otp.pink`):
- The Cure53 audit (2022) covered everything "besides `blake3`, `sha3-addons`, `sha1` and `argon2`,
  which have not been audited".
- "Argon2 can't be fast in JS, because there is no fast Uint64Array." Their benchmark:
  `argon2id(t: 1, m: 128MB) x 3 ops/sec @ 276 ms/op`.
- Pure JS, no WASM. OTP.pink calls `argon2idAsync` from `@noble/hashes/argon2.js`.

## What we take
- m = 64 MiB and t = 3, as RFC 9106's second option, which is well above OWASP's minimum.
- p = 1, not 4. The JS implementation runs lanes one after another, so with the same memory four lanes
  do not make a guess cheaper for us. They would only make it cheaper for a parallel attacker. OTP.pink
  uses the same values.
- 16-byte random salt, 32-byte key.
- **Correctness check:** the §5.3 vector above runs in our tests, together with vectors for our own
  parameters. A wrong implementation fails the build. The version is pinned exactly (no `^`).

## Cloudflare and two-factor authentication
<https://developers.cloudflare.com/fundamentals/user-profiles/2fa/> (page modified 2026-12-11)
- "We recommend that all Cloudflare user account holders enable two-factor authentication (2FA) to keep
  your accounts secure."
- "Super Administrators can turn on **2FA Enforcement** to require all members to enable 2FA." A
  member must turn on 2FA before accepting an invitation to such an account.
- "Cloudflare recommends that users enable at least two different 2FA factors, as well as safely store
  backup codes."
- TOTP digits, period and algorithm: not stated. Only: "The secret code is only valid for a short period
  of time, about 30 to 60 seconds". The vault reads them from the `otpauth://` URI when one is given;
  otherwise it uses 6 digits, 30 seconds and SHA-1, the RFC 6238 defaults.
