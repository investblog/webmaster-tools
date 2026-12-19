# Security

## Reporting a vulnerability

Please report it privately through GitHub:
[Report a vulnerability](https://github.com/investblog/webmaster-tools/security/advisories/new).
Do not open a public issue for it.

Include what you found, how to reproduce it and what an attacker could gain. You will get an
answer within a few days.

## Scope

- **In scope:**
  - the extension (`src/`);
  - the sign-in relay `auth.webmaster.software` (`site/auth/`);
  - the website build (`site/`).
- **Out of scope:**
  - Google, Cloudflare and browser vendors' own services (report those to them);
  - issues that need an already compromised browser or device.

## How secrets are handled

- Cloudflare tokens and your own Google client secret are stored in the extension's IndexedDB. They
  are sent only to the service they belong to. If you export a backup, an encrypted copy is also
  written to the downloaded file.
- The backup file is encrypted with your password (AES-GCM, PBKDF2); see
  [ADR-0011](docs/decisions/0011-backup-file.md).
- The sign-in relay stores nothing; see
  [ADR-0014](docs/decisions/0014-publisher-oauth-relay.md).
