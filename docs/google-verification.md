---
type: guide
status: draft
tags: [google, oauth, verification]
project: webmaster-tools
---

# Google OAuth app verification — what we submitted

For the publisher client (ADR-0014). The texts below go into Google Auth Platform → Branding / Data
access / Verification Center **in English**. Facts behind them: `docs/research/auth-relay.md`
(requirements, scopes per method).

**Outcome (2026-12-18):** the app is **In production**; brand verification passed in about a minute and
the branding (name, home page, privacy policy, logo) is published. Verification Center: "Verification is
not required since your app is not requesting any sensitive or restricted scopes" — all four scopes below
are non-sensitive, so no data-access review and no demo video were needed. Order that worked: domain
verified in Search Console → Production → "Verify branding" → "Publish branding".

## Branding
- **App name:** Webmaster Tools (accepted by brand verification).
- **Home page:** https://webmaster.software — describes the extension, links the privacy policy.
- **Privacy policy:** https://webmaster.software/privacy/ (same URL on the consent screen and the home
  page — Google checks they match).
- **Authorized domain:** `webmaster.software` — ownership verified in Search Console by an owner or
  editor of the Cloud project.
- **Logo:** the extension icon (`public/icons/icon-128.png`, as a 120×120 PNG). Adding it needs brand
  verification again; the console does not let a verified app remove its logo.

## Scopes and justifications
All four are classed non-sensitive by the Google Cloud console. The justifications are kept for a future
review (e.g. if a sensitive scope is ever added).

### `https://www.googleapis.com/auth/webmasters`
> Webmaster Tools is a browser extension for site owners who manage many sites in Google Search
> Console. With the user's consent it lists the user's Search Console properties (sites.list), adds
> new domain properties the user typed in (sites.add) and submits the user's sitemaps to them
> (sitemaps.submit, sitemaps.list) — in bulk, from the extension's side panel. The narrower
> webmasters.readonly scope does not allow sites.add or sitemaps.submit, which are the extension's
> core actions; without them the user would have to add every site and submit every sitemap by hand.
> Data is used only to show the user their own properties and the results of the actions they
> started. It is not stored on any server, not shared, and not used for advertising or AI training.

### `https://www.googleapis.com/auth/siteverification.verify_only`
> To add a domain property the user must prove ownership. The extension requests a DNS TXT
> verification token for each domain the user listed (webResource.getToken), creates the TXT record
> in the user's own Cloudflare account through the Cloudflare API, then asks Google to verify the
> domain (webResource.insert). These are the only Site Verification methods the extension calls, and
> verify_only is the narrowest scope that allows both.

### `openid`, `email`
> Used only to tell the user's Google accounts apart in the extension (account id and e-mail shown
> next to each job).

## Demo video
Not needed (no sensitive or restricted scopes). Google's requirements, should a review ever ask for one
(quoted in research): the whole sign-in including the complete consent screen with the same scopes,
consent-screen language set to English, the same app name and branding, and how each scope is used.
Link: YouTube (unlisted) or Google Drive.

## Data handling statement (for the form and the policy)
> Authorization codes and tokens pass through our exchange server auth.webmaster.software only to add
> the client secret to Google's token request; the server stores nothing and keeps no logs. Refresh
> tokens are kept only in the user's browser (the extension's IndexedDB). No Google user data leaves
> the user's browser except in requests to Google's own APIs.
