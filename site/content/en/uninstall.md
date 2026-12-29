---
title: Webmaster Tools has been removed
crumb: Removed
reinstall: Changed your mind?
description: Webmaster Tools was removed from your browser. What stays outside it, where to report what went wrong, and how to install it again.
lead: Everything it kept in your browser went with it — jobs, Google sign-ins, Cloudflare tokens, Namecheap keys, the logins vault, settings. There is no account with us, and nothing of yours is kept on a server.
---

## What stays outside the browser

Removing an extension runs none of its code, so these stay until you change them yourself:

- **Google access.** What you allowed at sign-in is not revoked. To revoke it, open
  [linked apps in your Google Account](https://myaccount.google.com/linkedapps), choose *Access to your
  Google Account*, then Webmaster Tools (or the app of your own OAuth client), *See details* and
  *Remove access*.
- **Cloudflare API tokens** you connected, or that the extension created with your Global API Key, stay
  valid until you delete them in the Cloudflare dashboard, on the API Tokens page of your profile or of
  the account.
- **Your Namecheap API key** stays valid, with its IP whitelist, until you reset it or turn API access
  off in Namecheap: Profile → Tools → Namecheap API Access. Nameservers the extension switched to
  Cloudflare stay switched.
- **The logins vault** went with the extension. If you exported a backup, the vault is in that file,
  still under its master password.
- **Your sites in Search Console** keep what the extension did: added properties, submitted sitemaps,
  indexing requests and the DNS TXT verification records. Keep those records: Search Console checks them
  from time to time, and without them your ownership expires.

## Did something go wrong?

If a job stopped, a site would not verify or the panel showed something odd, please
[report it on GitHub](https://github.com/investblog/webmaster-tools/issues/new?template=bug.yml) — what you
did and what you saw are enough. If something was missing,
[suggest it](https://github.com/investblog/webmaster-tools/issues/new?template=feature.yml).

Next time, instead of removing it, you can pause or cancel a job, or sign out of a Google account, from
the side panel.

