---
title: Google Search Console verification with a DNS TXT record — for one domain or a thousand
name: Domain verification by DNS TXT
metaTitle: Search Console domain verification by DNS TXT record
description: How to verify a Domain property in Google Search Console with a DNS TXT record, why the check fails at first, and how to verify many domains at once.
lead: A Domain property in Search Console covers the whole domain — every subdomain, http and https — and the only way to verify it is a TXT record in the domain's DNS. Here is how that works by hand, why Google often does not see the record at first, and how to verify a whole list of domains without doing it for each.
---

## Domain property or URL prefix

Search Console has [two kinds of property](https://support.google.com/webmasters/answer/34592):

- **URL prefix** — only the URLs under one address, protocol included: `https://example.com/` does not
  cover `http://example.com/` or `https://www.example.com/`. It can be verified many ways: an HTML file, a
  meta tag, Analytics, Tag Manager, DNS.
- **Domain** — `example.com` with all its subdomains and both protocols, www and non-www together. It is
  verified by DNS only.

For a site you own outright, the Domain property is the one that sees everything.

## Verify a Domain property by hand

1. In Search Console, add a new property, choose the **Domain** type and enter the domain without
   `https://`, `www` or a path.
2. Search Console shows a TXT record value that starts with `google-site-verification=`. Copy it.
3. At your DNS host, add a **TXT** record: name `@` (or empty — the root of the domain), value — the
   string you copied.
4. Back in Search Console, start the verification.

## Why the check fails right after you add the record

A new DNS record is not visible to everyone at once. Google's
[verification help](https://support.google.com/webmasters/answer/9008080) says it "can take up to two or
three days for your provider to start serving the record", and when Search Console reports the record not
found, to "wait a day or two then try again". Before you try again, check that the record is really
served: Google's [Admin Toolbox Dig](https://toolbox.googleapps.com/apps/dig/) shows the domain's
TXT records — look for the `google-site-verification=` value.

## Keep the record

"To stay verified, don't remove the DNS record from your provider, even after verification succeeds."
Search Console checks it again from time to time, and the ownership goes away without it. Verifying the
root domain also verifies its subdomains.

## Many domains at once with Webmaster Tools

By hand, every domain is a trip to Search Console, a trip to the DNS host, and a wait you have to come
back after. [Webmaster Tools](/) is a free browser extension that runs the whole sequence as a background
job, through Google's official Site Verification and Search Console APIs:

1. On the **Connections** tab, sign in with Google and add a Cloudflare connection — an API token
   (see [Connect Cloudflare](/skills/cloudflare-token/)).
2. On the **Domains** tab, paste the domains one per line or load a .txt / .csv file — up to 1000 a job —
   and press **Preview**. Each domain shows whether it is already yours in Search Console (then the job
   sends no requests for it) and where its DNS is: in one of your Cloudflare zones or not.
3. Press **Start job**.

For each domain in Cloudflare, the job gets the TXT value from Google, creates the record in the zone, and
does not ask Google in the same step: it checks after 1 minute, 5 minutes, 15 minutes, then every hour —
for up to 72 hours by default (the **Settings** tab changes it). Once Google sees the record, the job adds
the Domain property to your Search Console account, with you as its owner. Verifying through the API alone
does not put the property in your list; the extension does both.

A domain that is **not in Cloudflare** is not skipped:

- **Do not add — TXT by hand:** the job gives you the TXT value, **Copy all TXT records** copies the
  records of every such domain as zone-file lines for your DNS host, and the extension keeps checking by
  itself until the deadline. **Check now** checks at once.
- **Add to Cloudflare:** the job adds the domain to your Cloudflare account and tells you which
  nameservers to set at the registrar. Before the start it warns you about what matters: copy a working
  site's DNS records into the new zone before you switch nameservers, turn off DNSSEC at the registrar
  first, and Cloudflare's own limits on adding domains.

The extension never changes or deletes other TXT records, and leaves its own record in place after
verification. A Search Console account holds up to 1000 properties; the preview warns you when the list
would not fit. The report — status, step, TXT value, the history of each domain — exports to CSV.
