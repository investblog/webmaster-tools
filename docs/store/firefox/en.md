You submitted a sitemap, yet Search Console still lists pages as "Crawled – currently not indexed" or "Discovered – currently not indexed"? Webmaster Tools requests indexing for them and validates the fix while you do something else. It also adds and verifies sites in bulk, submits sitemaps, moves domains to Cloudflare and switches their nameservers at Namecheap.

One sidebar for the bulk work in webmaster consoles that otherwise takes hours of clicking. Today it works in Google Search Console; Bing Webmaster Tools and Yandex.Webmaster are planned.

**GOOGLE SEARCH CONSOLE**

- Request indexing for the pages Google skipped. Open the reason page in the Page indexing report and press "URLs from the reason page". The extension clicks "Request indexing" for each URL in your open Search Console tab, keeps a human pace, pauses at Google's daily quota and presses "Validate fix" at the end. A pasted list, a file, a sitemap or a Search Console export work too.
- Check the list before requesting. The reason table holds what Google remembers, not what the site serves now: often a redirect, a 404, a page with noindex or a canonical elsewhere, a host that no longer resolves. "Check URLs" asks each page from your browser and marks the ones Google would reject; "Remove from the list" takes them out of the job, so the daily quota goes to pages that can be indexed.
- Sitemaps in bulk. Submits a sitemap for every site from one address template and shows what Search Console reports back.
- Add and verify sites in bulk. Paste a list of domains: the extension adds them as Search Console properties and verifies ownership with a DNS TXT record. With Cloudflare it creates the record itself and waits until Google sees it; with any other DNS host it shows the record to add by hand.

**CLOUDFLARE AND NAMECHEAP**

- Cloudflare zones and records. Optionally adds the domains to Cloudflare together with the site's records.
- Nameservers at Namecheap. With a Namecheap API key, the same job switches the domains' nameservers to Cloudflare. First it copies each domain's DNS records from Namecheap to the new zone, so the site and mail keep working. A domain whose records cannot all be copied (URL redirects, Namecheap mail forwarding) is left as it is, and the job log says why.
- Find. One table of every domain your Cloudflare and Namecheap connections see: which account holds it, its state and nameservers. Type to filter or paste a list of domains; open a zone in the Cloudflare dashboard in one click; export to CSV.

**LOGINS VAULT**

- Keep the login, password and 2FA secret of each Google, Cloudflare and Namecheap account next to its connection, and get the current 2FA code with one click.
- Encrypted in your browser under a master password (AES-256-GCM, key derived with Argon2id). Locks itself after the time you choose and on a browser restart.

**JOBS**

- Jobs run in the background, survive a browser restart, can be paused and resumed, and export to CSV.
- The toolbar icon shows when a job needs you.
- Several Google accounts, Cloudflare and Namecheap connections side by side; each job remembers whose it is.
- An encrypted backup file moves your Cloudflare and Namecheap connections, settings and the vault to another browser.

The extension does not index anything itself and cannot make Google index a page: Google decides. It takes the routine clicking off your hands.

**WHAT'S NEXT**

Planned, with no dates: Bing Webmaster Tools and IndexNow, Yandex.Webmaster, bulk URL removal, more registrars, Bunny DNS. The roadmap and a place for your ideas: [webmaster.software/#roadmap](https://webmaster.software/#roadmap)

**INTERFACE LANGUAGES**

English and Russian. More languages are planned.

**PRIVACY**

No analytics, no telemetry, nothing kept on a server. Requests go from your browser to Google, Cloudflare and Namecheap under your own accounts. Only sign-in with the built-in Google client passes through the sign-in server auth.webmaster.software, which stores nothing. Privacy policy: [webmaster.software/privacy](https://webmaster.software/privacy/)

Open source (MIT): [github.com/investblog/webmaster-tools](https://github.com/investblog/webmaster-tools)

Guides: [webmaster.software/guides](https://webmaster.software/guides/)
