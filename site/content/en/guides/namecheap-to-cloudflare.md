---
title: Move domains from Namecheap to Cloudflare — nameservers and DNS records, in bulk
name: Namecheap to Cloudflare
metaTitle: Move domains from Namecheap to Cloudflare in bulk
description: Moving DNS from Namecheap to Cloudflare: the steps, turning on the Namecheap API, and switching nameservers for many domains without losing records.
lead: A domain registered at Namecheap moves its DNS to Cloudflare in three steps — a zone at Cloudflare, the domain's records in it, the nameservers switched at Namecheap. For one domain that is a few minutes by hand; for fifty it is an afternoon. Here is each step, and how Webmaster Tools does them for a whole list.
---

## What the move takes

1. **A zone at Cloudflare.** Adding the domain to a Cloudflare account gives it a zone and a pair of
   nameservers.
2. **The records in the zone.** Once the nameservers change, Cloudflare answers for the domain — with
   only what is in the zone. Whatever the domain had at Namecheap (the site's A record, `www`, MX for mail,
   TXT for SPF and verifications) has to be there first, or the site and mail stop working. Cloudflare
   scans for common records when a zone is added, but a scan does not find everything.
3. **The nameservers at Namecheap.** In the domain list, the domain's **Manage** page, **Nameservers** →
   **Custom DNS** with Cloudflare's two names. Cloudflare activates the zone once it sees them there.
   Turn DNSSEC off at the registrar before the switch, or the domain becomes unreachable.

A zone whose nameservers are never switched is deleted by Cloudflare after 28 days on the Free plan.

## Turn on the Namecheap API

Webmaster Tools talks to Namecheap through its API, with your key. Namecheap opens API access for an
account that meets one of its conditions: at least 20 domains, at least $50 on the balance, at least $50
spent in the last two years, or any SSL purchase.

1. In your Namecheap account: **Profile → Tools → Namecheap API Access**, turn it on.
2. **Whitelist your IPv4.** Namecheap answers only requests from addresses on its list, and only IPv4 can
   be added. The extension's **Show my IP** button shows the address Namecheap sees, with a copy button.
3. **The key.** On the **Connections** tab: **Add connection → Namecheap**, your Namecheap user name and
   the API key. The extension checks the key and says how many domains the account has.

The browser asks you once to allow the extension to reach `api.namecheap.com`; nothing goes there before
you click. If your IPv4 changes, Namecheap refuses the next request, and the extension names the address
to add to the list.

## Many domains at once with Webmaster Tools

You need a Cloudflare connection whose token can create zones ([Connect Cloudflare](/skills/cloudflare-token/))
and a Namecheap connection.

1. On the **Domains** tab, paste the list of domains. The preview shows where each one is: already in
   Cloudflare, or not.
2. For the new ones choose **Add to Cloudflare** and the account. Optionally give a **site address** (an
   IPv4 or a host name): the job creates the A or CNAME record for the domain and its `www`.
3. Tick **Switch nameservers at Namecheap**: the preview counts the domains Namecheap has.
4. Read the dialog and press **Got it, start**.

For each domain the job adds the zone, creates the site records, then **copies the domain's records from
Namecheap's DNS into the zone** in one batch — all of them or none — and only after that switches the
nameservers at Namecheap. The site address you gave wins over the old records for the domain and `www`.
The job then waits until Cloudflare activates the zone and goes on to verify the site in Search Console.
The **Jobs** log lists what was copied and what was left out — record types and names, never contents.

## When the nameservers are not switched

The job leaves the nameservers alone, and says why in its log, when a switch could break something:

- **The DNS is not at Namecheap.** The domain already uses other nameservers — another provider, or
  another Cloudflare account — so Namecheap has no records to copy.
- **URL redirects.** Namecheap's redirect records have no copy at Cloudflare. A parked domain whose
  redirects point back to itself is the exception.
- **Namecheap's mail.** Email forwarding or Private Email runs on Namecheap's DNS.
- **Records that cannot be copied as they are**, more than 200 records, or a refusal from Cloudflare.

The log line reads "Nameservers not switched — switch them by hand". The zone stays; add what is missing
there, then change the nameservers at Namecheap yourself. A domain whose nameservers already are the
zone's pair is fine as it is.

## Find the domain afterwards

With many accounts, the **Find** tab shows every domain your Cloudflare and Namecheap connections see:
which Cloudflare account holds the zone, its state (active, or waiting for the nameservers) and the
nameservers. A zone opens in the Cloudflare dashboard in one click. How the rest of the panel works:
[How it works](/guides/how-it-works/).
