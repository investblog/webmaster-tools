---
type: research
status: active
tags: [site, uninstall, google-account, search-console, verification]
project: webmaster-tools
---

# What outlives the extension's removal (2026-12-21)

Facts behind the `/uninstall/` page (docs/site.md). Removing an extension runs none of its code, so
nothing is revoked or deleted outside the browser: the browser drops the extension's own storage only.

## Google access — the user removes it

[Google Account Help, 13533235](https://support.google.com/accounts/answer/13533235), section "Share
access to your Google Account with an app from a developer other than Google":

1. "Go to your Google Account's linked apps page (https://myaccount.google.com/linkedapps)."
2. Select "Access to your Google Account", then the linked app.
3. "See details", then "Remove access", then "Confirm".

"If you remove access, the app can't access your Google Account." Neither this page nor
[3466521](https://support.google.com/accounts/answer/3466521) says that uninstalling an app removes its
access. The extension's own "Sign out" revokes the token (FR-AUTH-5); removing the extension does not.

## Search Console verification — keep the DNS record

[Search Console Help, 9008080](https://support.google.com/webmasters/answer/9008080):

- "To stay verified, don't remove the DNS record from your provider, even after verification succeeds."
- "Search Console periodically checks if your verification token is still present and valid."
- "If verification can no longer be confirmed, you will be notified. If the issue is not fixed, your
  permissions on that property will expire after a certain grace period."

## Cloudflare tokens

The extension's "Remove" deletes a connection locally only; the token stays valid at Cloudflare until it
is deleted in the dashboard (docs/privacy-policy.md, FR-SET-3). Removing the extension is the same.
