---
type: research
status: active
tags: [yandex, legacy, php, dns-verification]
project: webmaster-tools
---

# Legacy: an earlier PHP plugin

Source: an earlier private WordPress plugin (PHP, last commit 2026-01-06). Code that adds domains to webmaster consoles exists **only for Yandex.Webmaster**. For Google —
only instructions for obtaining OAuth tokens; for Bing — nothing.

## Yandex.Webmaster — the API class

API v4, base `https://api.webmaster.yandex.net/v4/user/{user_id}/hosts`, header
`Authorization: OAuth <token>`.

| Method | Request | Meaning |
|---|---|---|
| `check_credentials` | `GET /hosts/` | token and user_id are valid if the response has `hosts` |
| `get_host_id` | `GET /hosts/` | looks for `unicode_host_url === "https://{domain}/"` |
| `add_domain` | `POST /hosts`, `{"host_url":"https://{domain}/"}` | adds; if already there — nothing |
| `init_verification` | `POST /hosts/{host_id}/verification?verification_type=DNS` | gets `verification_uin` |
| `trigger_verification` | the same POST | starts the verification again |
| `check_verification_status` | `GET /hosts/{host_id}/verification` | `VERIFIED` = success |

Scopes of the Yandex OAuth app: `webmaster:verify`, `webmaster:hostinfo`.

## The flow — the "add site to Yandex" AJAX handler

1. Decrypt the Yandex token and user_id from the project settings.
2. `init_verification` → add the site and get the UIN.
3. Cloudflare: a TXT record `yandex-verification: <UIN>` at the domain apex (TTL 120).
4. `trigger_verification`, return the link `https://webmaster.yandex.ru/site/?host=...`.

## What not to carry over as is

- **Verification starts before the record exists.** `init_verification` already POSTs a verification
  before the TXT is created, and `trigger_verification` is called right after the record is created —
  DNS has not updated yet. In the extension: create the record → wait → verify with retries.
- **The NS branch is made up.** The code looks for `ns_hosts` / `ns` / `nameservers` in Yandex's
  response; API v4 does not describe such fields (UNCONFIRMED — check against the documentation when
  porting). In practice the TXT path always fires.
- **`get_host_id` compares only `https://{domain}/`.** A site added as `http://` or with `www.` is not
  found, and a duplicate add is attempted.

## Google in the plugin

The plugin's help page has instructions: enable the Google Search Console API and the Google Site
Verification API, create an OAuth 2.0 Client ID, get a refresh token with a PowerShell script with the
scope `https://www.googleapis.com/auth/webmasters https://www.googleapis.com/auth/siteverification`. A
"Google" account type exists in the plugin's database schema (API Key, Client ID, Client Secret, Refresh
Token). There are no Google API requests in the code or in the git history.
