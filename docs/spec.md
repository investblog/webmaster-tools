---
type: spec
status: active
tags: [spec, v1, google, search-console]
project: webmaster-tools
---

# v1 requirements — Webmaster Tools for Google Search Console

What the first version does and how to check that it does it. The development plan and the
"requirement → milestone → check" matrix live in the internal v1 plan.

**Sources of facts** (every statement about an API comes from there, not from memory):
[Google API](research/google-api-facts.md) · [Cloudflare DNS API](research/cloudflare-dns-api.md) ·
[extension platform](research/extension-platform.md) · [competitors](research/competitors.md) ·
[legacy PHP plugin](research/legacy-php-plugin.md). **Decisions:** [ADR-0001](decisions/0001-stack-and-layout.md)
stack · [ADR-0002](decisions/0002-google-oauth-client.md) OAuth client ·
[ADR-0003](decisions/0003-secret-storage.md) secret storage.

**How to change it:** edit this file first (and the ADR, if a decision changes), then the code.
Requirements have IDs (`FR-…`, `NFR-…`); the plan and the tests cite them. Items marked **[U-n]** rest
on unconfirmed facts — see the [register](#12-register-of-unconfirmed-facts); no code is built on such an
item until it is closed.

## 1. Goal
The owner of hundreds of sites adds them to Google Search Console, verifies them through DNS, submits
sitemaps and requests indexing — in bulk, from the browser's side panel, without clicking through each
site by hand.

**v1 scale:** up to 1000 domains per job (this is also the property limit of a GSC account), up to 100
URLs per indexing job (Google's quota on indexing requests is undocumented; from the maintainer's
experience it is around 10 a day per account, so 100 URLs are already days of work). Scale is checked
against API mocks; real runs use 3–5 of the maintainer's properties.

**Success criterion:** domains from the user's Cloudflare accounts go the whole way "list → verified in
GSC → sitemap submitted" with no manual action other than signing in; a list of URLs is submitted for
indexing, with a report that matches GSC.

## 2. User and scenarios
The user is a webmaster or SEO specialist who owns their domains, with DNS in Cloudflare. They sign in to
Google through the publisher's built-in client (ADR-0014); whoever wants to can set up their own OAuth
client by following the instructions (ADR-0002, option B).

- **S1. New sites.** Pasted a list of domains → the extension created TXT records in Cloudflare, verified
  each one within minutes to hours, added a domain property to GSC → downloaded a CSV report.
- **S2. Sitemaps in bulk.** Ticked the properties → submitted `https://{domain}/sitemap.xml` → saw the
  processing status of each.
- **S3. Indexing.** Opened a property in GSC, pasted URLs (or a sitemap.xml) into the panel → started →
  the extension went through "URL inspection → Request indexing" one URL at a time, stopped at the
  quota, and kept the rest for tomorrow.
- **S4. Several accounts** ([ADR-0004](decisions/0004-multiple-accounts.md)). Connected two Google
  accounts and three Cloudflare tokens, gave them labels → picked the Google account in a job, and the
  extension found the right Cloudflare token by the domain's zone by itself. After a browser restart
  everything is still there.

## 3. Scope

**In v1:** Chrome, Edge (MV3), Firefox 140+ (MV2, built by WXT; on install Firefox asks for consent to
share sign-in data — `authenticationInfo`, ADR-0014); the UI is a side panel (ADR-0001); Google Search
Console only; DNS verification only through the Cloudflare API or by hand; adding the domain to
Cloudflare and the site's `A`/`CNAME` records — an option in the domains job (ADR-0007); extension UI
languages — en, ru.

**Not in v1** (do not build, even if it is "quick"): Yandex Webmaster, Bing, IndexNow; bulk URL
removal; URL-prefix properties when *adding* (only `sc-domain:`); verification by HTML file, meta tag
or Analytics; DNS providers other than Cloudflare (Bunny DNS is the next version: FR-SET-3b,
FR-DOM-11, ADR-0013; in v1 it is a "soon" item in the menu); changing NS at registrars other than
Namecheap (Namecheap is the update after v1.0.0: FR-SET-3c, FR-DOM-12, ADR-0016; ROADMAP);
importing existing records into a new zone; deleting GSC properties, our TXT records or Cloudflare
zones; search analytics; publisher servers (except the code-exchange server `auth.webmaster.software`,
ADR-0014, which stores nothing), telemetry, sync between devices.

**In v1 (maintainer decision, 2026-12-17):** the publisher's built-in OAuth client (ADR-0002 option A,
via ADR-0014) is the default; the user's own client (option B) is the fallback in the Google wizard.

## 4. Terms
- **Property** — a Search Console property: a domain property `sc-domain:example.com` or a URL-prefix
  property `https://example.com/`.
- **Job** — one batch of one kind (domains / sitemaps / indexing) with a list of **items**.
- **Item** — a domain, a "property + sitemap" pair, or a URL; each has its own status, step and log.
- **Step** — one action of an item (`token`, `dns`, `verify`, `add`, `confirm`, `submit`, …).
- **Lease** — a mark "this item is being executed now" with an expiry time (FR-JOB-5).

## 5. Architecture

```mermaid
flowchart LR
  P[Side panel] <-- messages --> B[Background: service worker / background page]
  B --> S[(IndexedDB: jobs, items, Google and Cloudflare tokens<br/>storage.local: non-secret settings)]
  B --> G[Google APIs]
  B --> C[Cloudflare API]
  P <-- messages --> CS[Content script<br/>search.google.com/search-console]
  CS <-- messages --> B
```

- **The background** runs domains and sitemap jobs. The worker can stop at any moment
  ([30 s idle](research/extension-platform.md#service-worker-chrome-mv3)) → all state, including the
  retry time, is in storage; on worker start-up and on a "pulse" alarm (once a minute) it picks up items
  with `nextAttemptAt ≤ now` and no live lease. No alarm is set per item.
- **The content script on the GSC page** runs the indexing loop: the tab has to be open anyway, and the
  worker would not survive waiting for a live inspection (1–2 min). The extension has no IndexedDB of its
  own in the content script (that one belongs to the GSC origin) → state is saved only through messages
  to the background, with a confirmed write. The content script gets no tokens (NFR-SEC-3).
- **Code layers** (ADR-0001): `src/providers/google/api/` (OAuth, Site Verification, Search Console),
  `src/providers/google/automation/` (content script, `selectors.ts`), `src/providers/cloudflare/`
  (client, connections), `src/shared/` (parsing, jobs, CSV, i18n, message protocol).
- **Carried over from `cloudflare-tools`:** `cf-client.ts` (zones; not `vault.ts`, ADR-0003),
  `ledger.ts` (IndexedDB) as the base of the storage, the message protocol with sender checks, i18n,
  the theme. **Not carried over:** the retry scheduler `queue.ts`: it keeps the queue in memory and
  retries with `setTimeout`, so a worker stop loses it; only the backoff-with-jitter calculation is taken.
  **Written from scratch:** Cloudflare DNS records, the Google clients, the job engine, GSC automation.

## 6. Functional requirements

### 6.1 Connections and settings (FR-SET)
- **FR-SET-1.** The "Connections" screen shows what is already connected: a list of Google accounts
  (label, email, "Sign out" or "Sign in again"), a list of Cloudflare connections (ADR-0004; label,
  "Remove") and a list of Namecheap connections (FR-SET-3c; label, "Remove"). Job settings (FR-SET-4)
  are on their own "Settings" tab (§8). Adding is one "Add connection" button at the top of the screen:
  a menu of types — Google, Cloudflare, Namecheap (with its mark); Yandex Webmaster,
  Bing and Bunny DNS (with the bunny.net mark, ADR-0013) are shown disabled and marked "soon". A menu
  item opens the drawer with the wizard for that type (FR-SET-2). The Google OAuth client is the
  publisher's built-in client (FR-AUTH-6) until the user sets their own; their own client (client ID
  and client secret — NFR-SEC-4) is set, changed and removed in the Google wizard.
- **FR-SET-1a. Client JSON.** The main way to set a client is "Load client JSON": the file Cloud
  Console gives when the client is created (file picker, or drag-and-drop into the Google wizard). The
  panel reads it locally and the file itself is not stored anywhere; the client ID and secret go to the
  background in one message, as with manual entry. Parsing
  ([format](research/google-api-facts.md#oauth-in-the-extension)):
  - `web` → `client_id` and `client_secret` are taken; without `client_secret` only the ID is saved (an
    already saved secret of the same client is left alone) and the panel warns "the file has no secret";
  - `installed` (Desktop) → refused: "this browser needs a client of type Web application" (U-1);
  - not JSON, no `web`/`installed`, or an empty `client_id` → refused: "this is not a Google OAuth
    client JSON";
  - `redirect_uris` lacks this browser's redirect → the client is saved, but the panel warns "add the
    redirect URI to the client" (the file may be out of date).

  The manual client ID and secret fields remain as the fallback.
  *Check:* parsing tests — web, installed, broken file, no redirect.
- **FR-SET-2. Connection wizards.** A drawer with numbered steps in one scroll; a step is an expandable
  block: title, what to do, links into the console, fields. Completed steps are collapsed and ticked,
  the rest are expanded (for Cloudflare, what is saved says nothing about a new account — both steps
  are always expanded). The step texts follow the skills
  [`skills/webmaster-tools-google-setup`](../skills/webmaster-tools-google-setup/SKILL.md) and
  [`…-cloudflare-token`](../skills/webmaster-tools-cloudflare-token/SKILL.md) (verified live).
  - **Google, built-in client (FR-AUTH-6):** one step — "Sign in to Google". Below it, a collapsed
    block "Your own OAuth client (advanced)" with steps 1–5 below; saving one's own client switches the
    source. While an own client is set, the steps are shown as below, and at the bottom there is "Use
    the built-in client" (after a confirmation dialog: it signs out of every Google account, FR-AUTH-6).
    If the built-in client is unavailable (FR-AUTH-1b), only the own-client steps are shown, with a line
    saying why.
  - **Google, own client:** 1) a Google Cloud project; 2) enable the Search Console API and the Site
    Verification API; 3) consent screen: External, with every account that will sign in as a test user
    [U-3]; 4) an OAuth client "Web application" (Chrome/Edge [U-1]) with the redirect URI of **the
    current browser** (a read-only field, from `identity.getRedirectURL()`), "Download JSON"; 5) the
    client JSON (FR-SET-1a) or the client ID and secret → "Save"; 6) "Sign in to Google". The links go to
    console pages without a project ID (the panel does not know it): steps 1–2 ask the user to pick the
    project in the console's switcher (that the console then opens it is not verified live); step 6
    reminds that the account must be a test user. With a saved client, steps 1–4 are done; with a client
    that has a secret, step 5 as well: only sign-in is expanded, and the next account is added in one step.
  - **Cloudflare:** 1) create an API token (link to API Tokens; the "Edit zone DNS" template + Zone
    Read, no IP filter; the token is shown once); 2) paste the token; the account ID field appears only
    when an account token `cfat_…` is pasted (otherwise it is hidden and empty), a label → "Add". A
    Global API Key in the same field — FR-SET-3a.
  - At the bottom of every wizard — a "Set it up with an AI agent" link to the skill's page on the
    project site: `https://webmaster.software/skills/google-setup`, `…/skills/cloudflare-token`; for the
    Russian UI — `https://ru.webmaster.software/skills/…/` (ADR-0012; the addresses are in one constants
    file; the address carries nothing about the user; the pages are in `site/content/{en,ru}/skills/`).
  - A successful sign-in or add closes the drawer; the result is a status on the screen (including the
    FR-SET-3a warning about an already connected account). Errors, the key's account selection and
    failed accounts are shown in the drawer; if it was closed while saving was under way — on the
    screen. Closing the drawer clears the entered token, key, email, secret, label and account list.
- **FR-SET-3.** Cloudflare connections — an API token (and an account ID for an account token `cfat_`);
  the instructions ask for the permissions `Zone Zone Read` + `DNS Write` + `Zone Edit` (the last one
  only to add domains to Cloudflare, ADR-0007;
  [facts](research/cloudflare-dns-api.md#what-follows-for-us)). The token is checked on save; an invalid
  one is not saved. Stored permanently, in IndexedDB (ADR-0004). There can be several connections; a
  token with the same `id` saved again updates its own connection. "Remove" erases the token in the
  extension; the panel reminds that at Cloudflare it stays valid until revoked in the dashboard.
- **FR-SET-3a. Global API Key** ([ADR-0005](decisions/0005-cloudflare-global-key.md)). A key in the token
  field (`cfk_…` or 37–45 lowercase hex) is not rejected: the panel asks for the email of its login, and
  the background uses them to create, for each selected account, an account token `Zone Read` +
  `DNS Write` + `Zone Edit` on all zones, with no expiry, and saves it as a connection (the ID of the
  `Zone Edit` group is found by name in `permission_groups`, U-24; if it is not found, the token is
  created without it and the panel warns that it will not be able to add domains). If the login has
  several accounts, the user ticks the ones they need.
  The key and the email are not stored anywhere and never appear in responses or errors; a token that
  was created but not saved is deleted with the key. An account that already has a connection (its
  account ID, or the account of all its zones, ADR-0005 p. 8) does not get a token:
  in the list it is marked "already connected" and cannot be ticked, and a single one gives an error
  with its name. To replace the token — remove the connection and add the key again. "Remove" on a
  connection comes after a confirmation dialog: the token keeps working at Cloudflare, and jobs stop
  seeing the connection's zones. A plain token for an already connected account is saved with a
  warning naming the connection the account already belongs to.
- **FR-SET-3b. Bunny DNS connections — next version, not v1** (maintainer decision 2026-12-17: leave it
  for an extension update; [ADR-0013](decisions/0013-bunny-dns.md), [facts](research/bunny-dns-api.md)).
  When it comes: §3, FR-SET-1, FR-SET-5, FR-SET-6, §7, NFR-PERM and NFR-LIM are extended per ADR-0013.
  One field, "bunny.net API key".
  - **A scoped key** (`bnyscpd_…`) is checked with `GET /dnszone`. A 200 response — the key is saved.
    A 403 response — refused: the key needs DNS Zones on all zones, Read + Update + Create.
  - **An account key** (no prefix), or a scoped one with `GlobalAllow`, is not stored anywhere. The
    background uses it to create a scoped key — DNS Zones on all zones, Read + Update + Create, no
    expiry — and saves only that. A key that was created but not saved is deleted by the background with
    the same account key.
  - **Connection** — `bunny:<id>`, where `id` is the first 16 hex of the key's SHA-256; the same key again
    updates its own connection. Default label — "Bunny N".
  - **"Remove"** — after a confirmation dialog. The panel reminds: at bunny the key lives until it is
    deleted in the dashboard (Account → API → Scoped API keys).
  - **Errors:** a key rejected later (deleted, expired) gives the items `blocked_cf`. A missing
    `Update`/`Create` permission gives `failed: bunny_permission` on the step that needed it.
- **FR-SET-3c. Namecheap connections** ([ADR-0016](decisions/0016-namecheap-nameservers.md),
  [facts](research/registrars.md)). The wizard has three steps:
  1. **Turn on API access** — a link to Profile → Tools → Namecheap API Access, with Namecheap's
     conditions (20+ domains, $50 on the balance or spent in two years, or an SSL purchase).
  2. **Whitelist your IPv4** — the "Show my IP" button asks for access to `api.namecheap.com` (an
     optional host, NFR-PERM). It shows the IPv4 Namecheap sees (`/cdn-cgi/trace` on the same host), with
     a Copy button and a reminder that only IPv4 can be whitelisted.
  3. **The key** — the fields "API user" (the Namecheap user name), "API key" (a `password` field) and
     an optional label → "Add". If host access is not granted yet, the click asks for it first.

  The background checks the key with `namecheap.domains.getList` (one page) and saves only a key that
  passed. It saves `nc:<user>` in the `secrets` store with the key, the label, the IPv4 and the time.
  The IPv4 comes from the trace; if the trace did not answer, an "IPv4" field appears for the user to
  type it. The same user again updates its connection. The status line says how many domains the
  account has.
  - **Errors** (Namecheap answers HTTP 200 with `Status="ERROR"`):
    - `1011102`: the key is wrong or API access is off;
    - `1011150`, `1017150`, `1017105`: the address is not on the whitelist. The message names the IPv4
      to add (U-27);
    - `1016103`, `1019103`, `1017103`, `1017101`: the user name is wrong or locked;
    - no host access: "allow access to api.namecheap.com";
    - anything else: Namecheap's own text.
  - **Default label:** the user name. Labels change as they do for Cloudflare (FR-SET-5).
  - **"Remove"** comes after a confirmation dialog. It forgets the key in the extension only: at
    Namecheap the key works until it is reset or API access is turned off.
  - **"Check"** on each connection asks for host access first (so it also restores access after an
    import into a new browser), then reads one page of `domains.getList` with the saved key and IPv4.
    The row turns green with "works · N domains", or red with the refusal in words (the errors above).
    The result stays while the panel is open, until the next check — nothing is stored and nothing is
    checked without the click.
  - Closing the drawer clears the user name, the key, the IPv4 and the label.
- **FR-SET-5. Labels.** Every Google account and Cloudflare connection has a label, shown in the lists,
  in the account choice in jobs, and in banners. Default: the email; for Cloudflare — the account name
  from the token's first zone, or "Cloudflare N" if it has no zones. The label can be changed.
- **FR-SET-4.** Job settings — their own "Settings" tab (§8): the sitemap template (default
  `https://{domain}/sitemap.xml`), indexing pauses (min/max, default 20–60 s), the DNS wait limit
  (default 72 h). The same tab holds the quota reminder switch (FR-IDX-8a), which is not a job setting.
- **FR-SET-6. Backup** ([ADR-0011](decisions/0011-backup-file.md)). "Export" and "Import" buttons next
  to "Add connection"; each opens a drawer.
  - **File contents:** the Google client (ID, and the secret if saved), Cloudflare connections (label,
    account ID, token), Namecheap connections (user, key, label, IPv4; FR-SET-3c), job settings. The
    Namecheap list is optional in format version 1: an older build ignores it. Google accounts, jobs and history are not in the file — the export
    drawer says so: sign in to the Google accounts again, and in another browser add its redirect URI to
    the client.
  - Every password field has an eye button "Show password" / "Hide password" (maintainer decision,
    2026-12-16: otherwise people type blind); closing the drawer hides it again.
  - **Export:** a password of 8+ characters, twice → "Download file" `webmaster-tools-backup-YYYY-MM-DD.json`.
    The background encrypts (PBKDF2-SHA256, 600,000 iterations, 16-byte salt → AES-256-GCM, 12-byte IV;
    [facts](research/backup-crypto.md)) and hands the panel the finished file; the only plain fields in
    the file are the format, the version and the encryption parameters. The drawer reminds the user to
    keep the file and the password apart.
  - **Import:** a file (picker or drag-and-drop) and the password → "Import"; the background decrypts
    and merges, deleting nothing: an own Google client from the file is written if no own client is
    saved **and** the extension has no Google accounts (otherwise this would be a source change that
    signs out of the accounts, FR-AUTH-6: the client is left alone, with a warning to change it in the
    Google wizard); the same ID — the secret is added if missing; a different ID — left alone (same
    warning). A file without a client changes nothing. A Cloudflare connection with a new ID is added
    (no network call), and one with an existing ID is skipped. Namecheap connections are merged the same
    way, by user. Settings are replaced if valid, otherwise the
    current ones stay, with a warning. Items that were waiting for a Cloudflare connection
    (`blocked_cf`) continue.
  - **Errors:** passwords do not match / shorter than 8 — in the drawer, no request is sent; "this is
    not a backup file" (not JSON, a foreign format, an unknown version, iterations outside
    100,000 … 10,000,000, salt not 16 bytes, file over 1 MB, content of the wrong shape), checked before
    any write; "wrong password, or the file is damaged" (decryption failed); on export — "the backup is
    over 1 MB" (import would not read such a file). Cloudflare connections are written in one
    transaction; importing the same file again is safe (ADR-0011 p. 6).
  - The import result is a message on the screen (success; attention if a different client stayed, a
    connection was skipped or the settings were not accepted):
    the client, how many connections were added and skipped, the settings. Closing the drawer clears the
    password and the chosen file.

  *Check:* tests — round trip, wrong password, corrupted ciphertext, foreign file, iterations out of
  range; the merge rules; the export response has no tokens in plain text.

*Acceptance:* enter a client ID → sign in → the account with its email is in the list; a second account
is added, labels change; an invalid CF token → a clear error, the connection is not saved; after a
browser restart, accounts and connections are still there; changed settings apply to new jobs; export in
one installation → import in another (Chrome and Firefox) — the client, the Cloudflare connections and the
settings are there.

### 6.2 Google sign-in (FR-AUTH)
- **FR-AUTH-1.** `identity.launchWebAuthFlow`, authorization code + PKCE (S256), `access_type=offline`.
  A new account — `prompt=select_account consent`; signing in again to a known one — `prompt=consent`,
  `login_hint=<sub>`, and if Google returns a different `sub`, the sign-in is rejected (ADR-0004). The
  implicit flow is not used ([facts](research/google-api-facts.md#oauth-in-the-extension)).
- **FR-AUTH-1b. Built-in client: the exchange server** ([ADR-0014](decisions/0014-publisher-oauth-relay.md)).
  - **Sign-in** starts at `https://auth.webmaster.software/start/<build>?…` — without `client_id` and
    `redirect_uri` (the server sets them; Firefox rejects a foreign `redirect_uri` in the start address).
    `<build>` is `chrome`, `edge` or `firefox` by the WXT build target, not by the browser the extension
    is installed in (the Chrome Web Store build in Edge is `chrome`). Google redirects to `/cb/<build>`,
    the server answers `302` to the extension's `identity.getRedirectURL()`.
  - **Exchange and refresh** — `POST https://auth.webmaster.software/token` (fields as Google's, without
    `client_id` and secret; `redirect_uri` = `https://auth.webmaster.software/cb/<build>`). Revocation
    goes straight to Google (FR-AUTH-5).
  - **Server responses:** only `invalid_grant` (Google declared the token dead; the server passes the
    body through as is) kills the refresh token (FR-AUTH-4). Everything else — network, `5xx`,
    `502 upstream_unavailable`, other `4xx` (a Cloudflare error page, `404`, `invalid_client` — a
    publisher error, not the user's: signing in again will not fix it) — is a temporary error: the step
    is retried, the token is left alone, the account is not marked "sign in again"; during sign-in the
    panel says "The sign-in server is not answering. Try again later."
  - **Availability:** the built-in client is offered only if `identity.getRedirectURL()` equals this
    build's address in the constants (the same values as the server's `REDIRECT_*`; a test compares them
    with `site/auth/wrangler.toml`). Otherwise (a build without the key, a fork) — only the own client,
    and the wizard says why.
  - The publisher's client is in Production with verified branding (2026-12-18, U-3): any Google
    account can sign in, and tokens do not expire after 7 days ([facts](research/auth-relay.md)).
- **FR-AUTH-2.** Scopes: `webmasters`, `siteverification.verify_only`, `openid email` [U-12].
  `siteverification.verify_only` is the narrowest scope that both called Site Verification methods
  accept (`webResource.getToken`, `webResource.insert`; [facts](research/auth-relay.md)); for both
  client sources. An account that signed in earlier with `siteverification` works without signing in
  again (the broad scope covers the narrow one).
  `webmasters.readonly` will not do: `sites.add` and `sitemaps.submit` are needed. The account is the
  `sub` from the ID token (ADR-0004); the email is for display. Google lets the user grant only some of
  the scopes ([facts](research/google-api-facts.md#oauth-in-the-extension)): without `webmasters` or
  `siteverification.verify_only` (or `siteverification`) the sign-in does not count, and the panel says
  that not every permission was granted; without `sub` (no `openid`) —
  the same: accounts could not be told apart. The granted scopes are read from the token response; when
  it omits `scope` (RFC 6749 §5.1: allowed when the scope is the one requested), from the redirect's
  `scope`, and with neither, the requested scopes count as granted. An explicit partial grant in the
  token response still fails, whatever the redirect said.
- **FR-AUTH-1a.** The sign-in window (`launchWebAuthFlow`) is opened by the panel, not the background:
  sign-in does not depend on the MV3 worker's lifetime while the user types the password. Only the code
  and the PKCE verifier go to the background; the exchange, refresh and revocation of the token happen
  in the background. Changing the client ID signs out of the account (the refresh token is bound to the
  client). The background runs connection requests (sign-in, sign-out, CF token) strictly one at a
  time — even from several open panels. Chromium allows one sign-in window per extension and gives it
  no timeout: the window shows only once its first page has loaded, so a server that never answers
  leaves a flow with no window until the browser restarts
  ([facts](research/auth-relay.md#one-sign-in-window-at-a-time)). So before opening the window the panel
  checks, with a 6 s limit, that the pages it will load answer: the sign-in server (built-in client) and
  Google's sign-in page. No answer → the matching message, and no window. While a sign-in of the panel
  runs (probe included), every other sign-in button of it gets the "already open" message. The browser's refusal of a
  second window becomes "a Google sign-in window is already open — finish or close it; if none is
  visible, restart the browser".
- **FR-AUTH-3.** The refresh token — one per account, in the extension's IndexedDB, survives a restart
  (ADR-0003, ADR-0004). One OAuth client for all accounts; changing the client (including the source,
  FR-AUTH-6) signs out of all of them. Refresh goes where the sign-in came from: the built-in client —
  through the exchange server (FR-AUTH-1b; its temporary errors mean a retry, not `blocked_google`), an
  own client — straight to Google. The access token
  refreshes itself 60 s before expiry and on a 401 response (one attempt; if a fresh token is rejected
  too, access is considered revoked: the refresh token is deleted, `blocked_google`, the panel offers to
  sign in).
- **FR-AUTH-4.** An account's refresh token is revoked/expired (`invalid_grant`) → that account's job
  items go to `blocked_google`; a banner "Sign in to <email> again"; after signing in to the same
  account they continue from the same step. Other accounts' jobs are not affected.
- **FR-AUTH-5.** "Sign out" (which is also removing the account from the list): the token is revoked at
  Google (`oauth2.googleapis.com/revoke`) and deleted locally; that account's job items go to
  `blocked_google`. An account whose token Google revoked (FR-AUTH-4) has "Remove" next to "Sign in
  again": the same sign-out message, nothing to revoke — the record is deleted locally, without signing
  in. That account's jobs stay in `blocked_google` (they can be cancelled or deleted; after signing in
  to the same account they continue).
- **FR-AUTH-7.** Domains and sitemap jobs are bound to a Google account (`job.params.google` = `sub` and
  email), chosen when the job is created; the property list (FR-DOM-2, FR-MAP-1) is that account's. A
  job without a binding does not run (`blocked_google`); "Retry errors" on it is refused
  (`job_no_google`) — its DNS/zone/site steps would run before the account is checked.
- **FR-AUTH-6. Client source** (ADR-0002, ADR-0014). One active source per extension:
  **own**, if the user's client ID is saved, otherwise **built-in** (the publisher's client, FR-AUTH-1b).
  There is no separate setting: the source follows from whether an own client ID is saved. Saving an own
  client (including the first time, while on the built-in one) and "Use the built-in client" (erases the
  own client ID and secret) are a client change: sign-out from every Google account with token
  revocation (FR-AUTH-5), and their jobs go to `blocked_google` until signed in again. Importing a backup
  does not change the source if there are accounts (FR-SET-6). The rest of the sign-in code (PKCE, the
  scope and `sub` checks, storage) does not depend on the source. The build does not need the
  publisher's client ID (the server sets it); the publisher's secret lives only in a Worker secret
  (NFR-SEC-4). Installations that already have an own client saved stay on it.

*Acceptance:* after sign-in and a browser restart, `sites.list` answers without signing in again — in
Chrome, Edge, Firefox; after "Sign out" the token is in no storage; a revoked token → `blocked_google`,
and after sign-in the item continues from the interrupted step; signing out of account A does not stop
account B's jobs; signing in again to A as account B is rejected.

### 6.3 Adding and verifying domains (FR-DOM)
- **FR-DOM-1. Input:** paste, or a TXT/CSV file (from CSV — the first column) → `parseDomainList`
  (`src/shared/domains.ts`): normalisation, punycode, duplicates; invalid lines are shown before the
  start. Up to 1000 domains. The "Clear" button empties the field (as FR-IDX-1).
- **FR-DOM-2. Pre-check:** `sites.list`; a domain that is already `siteOwner` for `sc-domain:` → `exists`
  with no requests. If the properties would exceed 1000 (the account limit,
  [facts](research/google-api-facts.md#site-verification-api--domain-verification-through-dns-txt)) — a
  warning before the start, and only what fits is taken (already owned ones — always; the surplus new
  ones are marked "left out" in the table). Only the preview that was shown is started: editing the list,
  switching the account or coming back to the tab resets it. For each domain — where its Cloudflare zone
  is and its state (ADR-0006): active / NS not switched (with the required NS pair) / domain moved away
  (`moved`) / Cloudflare is not authoritative for DNS (`partial`, `secondary`) / not in Cloudflare. This
  does not block the start. If there are root domains "not in Cloudflare", there is a choice "Add to
  Cloudflare: [connection · account]" (FR-DOM-9); with it, a warning dialog comes before the start.
  If there are Namecheap connections, the preview also marks the domains whose nameservers the job can
  switch, and offers "Switch nameservers at Namecheap" (FR-DOM-12).
- **FR-DOM-3. Item statuses** (in IndexedDB, survive a restart). An item always has a `step` (the last
  step started) and the saved step results (the TXT value, the CF record id).

```mermaid
stateDiagram-v2
  [*] --> queued
  queued --> exists: already siteOwner
  queued --> working: step token
  working --> working: token → dns; dns → zone_create → [site] → dns; [dns → ns_switch]; verify → add → confirm
  working --> waiting_dns: TXT just created / record not visible / NS not at Cloudflare
  working --> manual_dns: zone not in Cloudflare / zone moved, partial, secondary
  waiting_dns --> working: nextAttemptAt reached (verify)
  waiting_dns --> blocked_google: sign-out (status and nextAttemptAt kept in resume)
  blocked_google --> waiting_dns: signed in (status and schedule from resume)
  manual_dns --> working: nextAttemptAt reached (verify)
  working --> blocked_google: invalid_grant / sign-out
  working --> blocked_cf: no CF connection / token rejected
  blocked_google --> working: signed in (same step, at once)
  blocked_cf --> working: connection added/updated (same step)
  working --> done: confirm = siteOwner
  working --> failed: final error (failedStep)
  waiting_dns --> failed: wait limit expired
  manual_dns --> failed: wait limit expired
  failed --> working: "retry errors" from failedStep
  queued --> cancelled: cancel
  working --> cancelled: cancel (after the current step, if it gave neither done nor failed)
  waiting_dns --> cancelled: cancel
  manual_dns --> cancelled: cancel
  blocked_google --> cancelled: cancel
  blocked_cf --> cancelled: cancel
```

`exists`, `done`, `cancelled` are final; `failed` is final until "retry errors".

| Step | What it does | Special outcomes |
|---|---|---|
| `start` | `sites.list` of the job's account (one list per minute for all domains) | already `siteOwner` for `sc-domain:` → `exists` |
| `token` | `webResource.getToken` (INET_DOMAIN, DNS_TXT); the value is saved | — |
| `dns` | the zone for the domain (dropping left-hand labels) — from the zone lists of all Cloudflare connections; the connection is chosen automatically (ADR-0004, p. 6; with several — the `active` + `full` zone, ADR-0006) and saved together with `zoneId` in `result` with the step's outcome; the following steps (`zone`) go only through it, and a failed `dns` chooses again; look for a TXT with the same value; if none — create it: `name` = the domain (FQDN, punycode), `content` = the value from getToken as is, without quotes (U-4), `ttl` = 1 | **record created now → `waiting_dns`, first check in 1 min — never in the same pass** (lesson from the PHP plugin, [legacy-php-plugin](research/legacy-php-plugin.md)); exactly this record already existed → straight to `verify`; all connections answered and the zone is nowhere → `zone_create` if the job allows creation and the domain is a root domain (FR-DOM-9), otherwise `manual_dns` (the TXT value in the report); zone `full` but `pending`/`initializing` (NS not at Cloudflare) → the record is created, `waiting_dns` with reason `ns_pending` and the `name_servers` pair (ADR-0006); zone `moved` → no record, `manual_dns: zone_moved`; `partial`/`secondary`/`internal` → no record, `manual_dns: zone_not_authoritative`; no connections, or the token is rejected (401, inactive) → `blocked_cf`, never `manual_dns`; CF 403 on records → `failed: cf_permission` |
| `zone_create` | only with `params.createZone` (FR-DOM-9): `GET /zones?name=` with the chosen connection (if it was removed — a connection of the same account, ADR-0007 p. 5); if none — once more across all connections (another job may have added the domain) and only then `POST /zones {name, account:{id}, type:"full"}`; the zone is pinned in `result.cf` with `name_servers` at once, the zone cache is reset → `site` (if `params.siteRecord` is set and this `POST` created the zone, FR-DOM-10), otherwise `dns` (the zone was found, not created — no site records, a note in the log); no more than 25 creations per 10 min per connection, the count is kept in IndexedDB, survives worker restarts and is counted from Cloudflare's response (a request our own limiter held back returns its slot) (no room — it waits its turn without an error) | "already exists" but not visible to this connection → `failed: zone_elsewhere`; 403/9109 → `failed: cf_permission` (the Zone Edit permission is needed); 401 → `blocked_cf`; Cloudflare's error code `1118` ("You have exceeded the limit for adding zones. Please activate some zones.", whatever the HTTP status; live 2026-12-20: HTTP 429 on a new account with one zone pending, U-23) → `waiting_dns` with reason `zone_limit`, the step stays `zone_create` and is repeated on the FR-DOM-4 schedule within the wait limit, then `failed: dns_timeout`; any other 429 — the common retry; any other refusal → `failed: zone_create` + raw response |
| `site` | only in a zone that this job's `POST` created, with `params.siteRecord` (FR-DOM-10); connection replaced — a connection of the same account (ADR-0007 p. 5), none — skipped with an error in the log; for the root and `www` — `GET …/dns_records?name=`; no `A`/`AAAA`/`CNAME` — `POST {type, name, content, proxied, ttl: 1}` → `dns` | such a record exists → `exists`, left alone; 401 → `blocked_cf`; any other refusal — an error in the log, the item goes on to `dns`; 429/5xx — retry, after 10 in a row — skipped with an error |
| `ns_switch` | only with `params.switchNs` (FR-DOM-12), entered from `dns` instead of its `ns_pending` wait: the Namecheap connection whose domain list has the domain; `domains.dns.getList` — the NS already the zone's pair → nothing; on Namecheap's DNS — `domains.dns.getHosts`, the records copied into the zone in one batch (ADR-0018), then `domains.dns.setCustom` with the pair; on other NS, or records that cannot be copied in full → no `setCustom` (`ns_held`); then the `ns_pending` wait as from `dns` (→ `zone`) | never `failed` and never blocked: not in any Namecheap connection, a Namecheap refusal, no host access, an unknown answer, a held switch, or the 10th transient failure in a row → an entry in the log (an error where it is one) and the same `ns_pending` wait; 429/5xx/network — retried as in the common table first |
| `verify` | `webResource.insert`, `verificationMethod=DNS_TXT` | only the "record not visible" response — `400` with `message` "The necessary verification token could not be found on your site." (U-5; its `reason` is the generic `badRequest`) → `waiting_dns` / `manual_dns` on schedule; any other 4xx and any unknown response → `failed: api_error` + raw response |
| `zone` | only with `ns_pending` (ADR-0006): `GET /zones/{id}` through the pinned connection, on the FR-DOM-4 schedule; zone still `pending` — after the read, no more than once an hour per zone (one shared mark for all items) `activation_check` (no permission — skipped, ADR-0007); `webResource.insert` is not called | zone `active` → `verify` in 1 min; it became `moved`/not `full` → `manual_dns` with the reason; connection removed → straight to `verify` checks |
| `add` | `sites.add sc-domain:<domain>` — always needed: after verification the property does not appear by itself (U-6); a repeat is safe (204) | — |
| `confirm` | `sites.list` → `siteOwner`; any list requested after this item's `add` response will do — one for all items added before it (for 1000 domains ≈ 100 lists, not 1000) | no → `add` once more, then `failed: not_owner` |

**Errors common to all steps:**

| Response | Action |
|---|---|
| 401 Google | refresh the access token, retry the step once; refresh failed (`invalid_grant`) → `blocked_google` |
| 429, 5xx, network, timeout | retry the same step: pause 30 s × 2ⁿ with jitter, up to 30 min, kept in `nextAttemptAt`; 10 failures in a row → `failed: transient` (for `verify` and `zone` — continue the FR-DOM-4 schedule) |
| 403 Google | `failed: google_permission` + raw response |
| other 4xx, unknown response | `failed: api_error` + raw response (except "record not visible" on `verify`, see above) |

- **FR-DOM-4. Check schedule** (`waiting_dns`, `manual_dns`): 1 min, 5 min, 15 min, then every hour.
  The limit (default 72 h) counts from the record's creation or the move to `manual_dns`.
  Reason `ns_pending` (ADR-0006): while the zone is not `active`, the check is only `GET /zones/{id}`,
  without `webResource.insert`; once the zone is `active` → `verify` in 1 min.
  Reason `zone_limit` (FR-DOM-9): Cloudflare adds no zone to the account until one of its pending zones
  is active; each check repeats `zone_create` (one `POST /zones`, counted in the 25-per-10-minutes slots),
  and the limit counts from the first refusal.
  Pausing the job does not extend the limit. If the limit expired while the job was paused or the
  computer was asleep, **one final check** is made, and only then `failed: dns_timeout`. Attempts
  missed during sleep do not pile up: after waking — one.
- **FR-DOM-5. Retrying errors** resumes the item from `failedStep`, keeping the TXT value and the CF
  record (`getToken` is not called again, no new record is created); the wait limit starts over.
- **FR-DOM-6. Other records are not touched.** Other TXT records on the name (including
  `google-site-verification=`) are not deleted or changed; v1 never calls DNS record update or delete at
  all. Our record **stays** after verification (Google re-checks it later). Cancelling does not delete
  the record. Two identical records (a race after a failure) are harmless: v1 does not clean them up, but
  does not create them in normal operation either (FR-JOB-5).
- **FR-DOM-7. Controls:** pause/resume the job (items keep their status and the engine does not pick
  them up; a step under way writes its result), cancel (unfinished items → `cancelled`), "retry errors",
  "check now" for `waiting_dns`/`manual_dns` (an immediate check, including one already overdue; the wait
  limit does not change; blocked items and items being executed right now are not touched).
- **FR-DOM-8. Report:** domain, status, step, reason, TXT value, Cloudflare connection and zone, what
  the item is waiting for (the ADR-0006 reason) and the NS for the registrar, the time of every status
  change; CSV (FR-JOB-3). Status changes outside a step (cancel, retry, Google sign-out and sign-in, a new
  CF connection, "check now") are also written to the item's log; a series of identical checks is one
  entry, so that the log (20 entries) does not push out the history. A `manual_dns` item in the drawer
  comes with instructions, the name, the deadline and the next check; "Copy all TXT records" gives zone
  file lines (§8).
- **FR-DOM-9. Add the domain to Cloudflare** ([ADR-0007](decisions/0007-create-cloudflare-zones.md)).
  The choice on the tab (connection and account: for `cfat_` — its own account, for a user token — from
  `GET /accounts`) is saved in `params.createZone`; without a choice, behaviour is as before. A zone is
  created only for a root domain (two labels, or three with `co`/`com`/`net`/`org`/`edu`/`gov`/`ac`/`me`
  as the second). Before the start — a dialog with "Got it, start": move the records of a working site to
  Cloudflare before changing NS (there is no import, and the scan does not find everything); turn off
  DNSSEC at the registrar before changing NS; Cloudflare's limits (25 domains per 10 minutes; with 50+
  domains, adding is blocked while pending zones outnumber active ones); an inactive zone on Free is
  deleted after 28 days; the extension does not delete zones. The user changes the NS at the registrar
  themselves: the NS pair is in the report and the CSV. A new Cloudflare account holds one pending zone at
  a time (live 2026-12-20, U-23): the other domains wait with reason `zone_limit` ("Cloudflare adds no
  more domains to this account until a pending one is active: change the nameservers of the domains
  already added") and are added by themselves once one is active.
- **FR-DOM-10. Site records** (the second slice of ADR-0007). Optional, only together with FR-DOM-9:
  "Site address" — an IPv4 address (`A`) or a host name (`CNAME`; at the root Cloudflare flattens it),
  for the root (`<domain>`) and `www.<domain>`, with a "Through Cloudflare" switch (`proxied`, off by
  default).
  - **Where:** only in zones that this job's `POST` created; site records are never written into zones
    that were already in Cloudflare. A zone that `zone_create` found instead of creating it (another job
    added it, or the response to an earlier `POST` was lost) is pinned but gets no site records — a note
    in the log. Connection replaced — a connection of the same account writes them (ADR-0007 p. 5);
    none — skipped with an error in the log.
  - **Saved** in `params.siteRecord = {type, content, proxied}` when the job is created; the background
    checks the address itself (an IPv4 of four octets 0–255 → `A`; otherwise a host name by the domain
    rules → `CNAME`; shortened or hexadecimal IPv4 notation, `\`, a path, a port — refused); the panel's
    input is not trusted. A CNAME to one of the job's domains (or its `www`) is refused, and the panel
    says so before the dialog: Cloudflare does not accept a CNAME to itself.
  - **Idempotent:** for each name, first `GET …/dns_records?name=<name>`; an `A`/`AAAA`/`CNAME` exists
    → left alone (outcome `exists`), otherwise `POST` with `ttl: 1`. An interrupted step is retried
    without a second record; existing records are neither changed nor deleted.
  - **Does not block verification:** a Cloudflare refusal of a site record is written to the item's log
    as an error and the item goes on (`dns` → TXT → `verify`); 401 → `blocked_cf`, as everywhere;
    429/5xx — the step is retried, after 10 in a row the record is skipped with an error in the log.
  - **The FR-DOM-9 dialog** says which records will be created (type, address, both names, proxying).
  - **Requests:** up to 4 per added zone (2 lookups, 2 creations) — within the zone creation rate.

- **FR-DOM-11. Bunny DNS in the domains job — next version, not v1**
  ([ADR-0013](decisions/0013-bunny-dns.md)). The steps and
  statuses are the same as above. Where a Bunny zone differs:
  - **Where the zone is:** the zone lists of all connections of both providers (`GET /dnszone?view=1`,
    pages of 1000, cached for 10 min). The longest matching zone wins. With the same name at both:
    Cloudflare `active` > Bunny > other Cloudflare zones. Within one provider — the older connection.
    Pinning — `result.cf` with `provider: 'bunny'` (no field — Cloudflare).
  - **Preview (FR-DOM-2):**
    - the domain shows "in Bunny DNS" and the connection label;
    - the "Add to …" choice lists the connections of both providers ("Bunny DNS: <label>");
    - the dialog for Bunny: the user changes the NS to `kiki.bunny.net` / `coco.bunny.net`; the
      extension does not know whether they were switched.
  - **`dns`:**
    - the TXT is looked up in `GET /dnszone/{id}`: the same `Name`, case-insensitive, the same `Value`;
    - none — `PUT /dnszone/{id}/records {Type: 3, Name, Value, Ttl: 300}`. `Name` is relative
      (`""` — the root), the value without quotes;
    - Bunny zones have no `ns_pending`, no `moved` and no `zone` step: after the record — `waiting_dns`
      and checks per FR-DOM-4.
  - **`zone_create`:**
    - a lookup across all connections, then `POST /dnszone {Domain}` with the chosen Bunny connection;
    - `dnszone.name_taken`, while the connection does not see the zone → `failed: zone_elsewhere`;
    - after creation, `waiting_dns` with reason `ns_unknown` and the zone's NS pair (`Nameserver1/2`) in
      the report;
    - the rate — the shared zone creation limiter (25 per 10 min per connection);
    - a removed connection gets no replacement → `blocked_cf`.
  - **`site`:**
    - `A` (type 0) or `CNAME` (type 2), `Ttl: 300`, on `""` and `www`;
    - an `A`/`AAAA`/`CNAME` on the name exists — left alone;
    - bunny serves a CNAME at the root flattened;
    - there is no "Through Cloudflare" switch (`proxied: false`).
  - **bunny responses:**
    - 401 (key deleted or expired) → `blocked_cf`;
    - 403 `scopedApiKey.forbidden` → `failed: bunny_permission`;
    - 409, 429, 5xx, network → the step is retried, as in the common table.
  - **Texts** of the `blocked_cf` status and banner — without the word Cloudflare: "a DNS connection is
    needed".
  - *Acceptance:* the same mock-based integration tests for a Bunny zone: every row, no second TXT, no
    `POST /dnszone` without the choice; a domain at both providers picks the zone by the rule above.
    Live — the maintainer's test domain in Bunny DNS reaches `done`.

- **FR-DOM-12. Nameservers at Namecheap** ([ADR-0016](decisions/0016-namecheap-nameservers.md)).
  Optional, per job.
  - **The choice:** "Switch nameservers at Namecheap" is a checkbox in the preview, off by default. It is
    shown when at least one taken domain is at a Namecheap connection and either waits for its NS
    (`ns_pending`) or will be added to Cloudflare by this job. Saved as `params.switchNs: true`. The
    background accepts it only for a domain job with a Namecheap connection.
  - **Preview:** the domain lists of all Namecheap connections, read at most every 10 minutes (pages of
    100). A domain at one of them gets "Namecheap: <label>" in the DNS column. A connection whose list
    failed is named in a warning under the table, and its domains are not marked. Without Namecheap
    connections, nothing is read.
  - **Dialog:** before the start, when the box is ticked. It joins the FR-DOM-9 dialog if there is one,
    otherwise it is its own. It says how many domains will be switched, that their DNS moves to
    Cloudflare once the records on Namecheap's DNS are copied there, and that a domain whose DNS is
    elsewhere, or whose records cannot be copied in full, is not switched: URL redirects, Namecheap's mail
    forwarding or Private Email, unusual record types.
  - **Steps:** `dns` → `ns_switch` → the `ns_pending` wait (the table above). Which domains: every
    domain of the job whose zone `dns` finds `ns_pending`, whether the job added the zone or not. The
    domain is passed as `SLD` (the first label) and `TLD` (the rest), in punycode.
  - **Records first** ([ADR-0018](decisions/0018-dns-records-import.md)). The switch happens only when the
    records are copied exactly or there are none:
    - only from Namecheap's own DNS (`IsUsingOurDNS`), with `domains.dns.getHosts`;
    - `A`, `AAAA`, `CNAME`, `TXT`, `MX` (with `MXPref`), `CAA`, `ALIAS` (as `CNAME`) and `NS` on a
      subdomain; TTL kept when 60–86400, otherwise automatic; DNS-only;
    - left out: a record identical to one in the zone, and an `A`/`AAAA`/`CNAME` on a name that already
      has one there (the job's site records win);
    - the rest in one Cloudflare `batch`: all or nothing, at most 200, and 200 in the zone with what it
      already has.

    **The switch is held** (`ns_held`, the reason in the detail), and the item waits for a switch by hand.
    The reasons:
    - `dns_elsewhere`: the DNS is not at Namecheap, or `getHosts` says so;
    - `not_portable`: another record type, or URL redirects on a domain that is not parked (ADR-0018 p. 4);
    - `mail`: Namecheap's mail settings;
    - `import_failed`: Cloudflare refused the batch, or Namecheap's records could not be read (an
      error);
    - `too_many`: more than 200 records to add;
    - `no_connection`: the zone's connection is gone.
  - **Report:** the `ns_switch` log entry says what was there and what is set (`switched`), with how many
    records were copied and their names and types (never their contents). Otherwise it is `already`,
    `not_at_namecheap`, `ns_held` with the reason, or `namecheap_refused` with Namecheap's code and text.
  - **Limits:** 40 calls a minute and 600 an hour per connection (NFR-LIM). A domain costs three
    Namecheap calls and up to three Cloudflare calls.
  - *Acceptance:* on mocks: without `switchNs`, not a single Namecheap request; with it, `setCustom`
    only for `ns_pending` domains, never when the NS already match; every refusal leaves the item in
    the `ns_pending` wait; the key never in a URL, log or error. Records: every mapped type; a held
    switch for each reason sends no `setCustom`; a retry after the batch adds nothing; the site records
    are not overwritten; record contents never in the log. Live: a domain bought at Namecheap goes
    from "not in Cloudflare" to `done` with no step by hand.

*Acceptance:* mock-based integration tests cover every row of both tables and every transition of the
diagram; a 1000-domain job on mocks stays within NFR-LIM; the maintainer's test domain reaches `done`
and is visible in GSC; a second run → `exists`; a browser restart in `waiting_dns` does not lose the
item; a domain outside Cloudflare → `manual_dns` with the correct TXT value; retrying an error on
`verify` does not create a second TXT record; creating a TXT does not call `insert` in the same pass; on
mocks with several foreign TXT records and a cancel after our record is created — not a single request
to update/delete records; without `params.createZone` not a single `POST /zones`; an interrupted
`zone_create` does not create a second zone; 1000 domains with zone creation — no more than 25 creations
per 10 minutes; site records — only in zones the job added, no second record on a retry, existing
`A`/`AAAA`/`CNAME` are not changed, a site record refusal does not hinder verification.

### 6.4 Bulk sitemap submission (FR-MAP)
- **FR-MAP-1. Targets:** properties from `sites.list` of the selected Google account (FR-AUTH-7) with
  `siteOwner` or `siteFullUser` permission, chosen with checkboxes, a substring filter, "Select all
  shown" and "Clear selection" (clears everything, including what the filter hides; disabled when
  nothing is selected). Below the list — how many are selected and how many of them the filter hides:
  what is selected under the filter goes into the job too. Up to 1000 pairs per job.
- **FR-MAP-2. Sitemap URL** — `feedpath`, a full URL
  ([facts](research/google-api-facts.md#search-console-api-webmasters-v3)).
  - *Template:* `{domain}` = the domain of a domain property or the host of a URL-prefix property; for a
    URL-prefix property the default is the prefix + the path from the template.
  - *List of full URLs:* each URL is matched to a property — the longest matching URL-prefix property,
    otherwise the domain property of the same domain or a parent domain. The matching is visible in the
    preview before the start; without a property → `failed: no_property`.
- **FR-MAP-3. Steps:** `submit` (`sitemaps.submit`) → `status` (`sitemaps.list` for the property): the
  submission date, whether it is pending processing, the number of errors and warnings — from the
  response fields (`lastSubmitted`, `isPending`, `errors`, `warnings`).
- **FR-MAP-4.** Submitting an already submitted sitemap is not an error. Errors, retries, cancelling, the
  report and CSV follow the common rules of FR-DOM-3 (the error table) and FR-JOB.

*Acceptance:* on mocks — the template and the list matching (including a domain + a prefix on the same
host); for real — `sitemaps.list` shows the submitted sitemap on every selected test property, and the
report matches the Sitemaps screen in GSC.

### 6.5 Bulk URL indexing (FR-IDX)
There is no official API ([facts](research/google-api-facts.md#request-indexing)) → a content
script on `https://search.google.com/search-console/*` goes through "URL inspection → Request indexing"
in the user's session. No OAuth is needed.

- **FR-IDX-1. Input:** paste or a file; duplicates are removed (a `#…` fragment is dropped — for Google
  it is the same page); a job takes **up to 100 URLs**, a job with a reason (FR-IDX-2a) too (maintainer
  decision 2026-12-13: at a quota of ~10 a day, 1000 table rows are ~100 days, and the fix validation at
  the end would be months away). From a reason table the first 100 are taken. Fix validation is a
  button of the reason page, not of single URLs; for the next job on the same reason it will most likely
  be already running (→ `skipped`, FR-IDX-12). The surplus is marked in the preview and not taken.
  The preview shows an estimate "≈ N days at a quota of ~10 a day" — an estimate, not a promise [U-10].
  **Cleaning the list** (a UX review of the tab, maintainer decision 2026-12-16 — the quota is small, a
  place in a job is precious):
  - "Clear" empties the list (and with it the reason, as any emptied list does); disabled while the
    list is empty or locked (a start or a file read is under way).
  - **Not in the property:** URLs that do not belong to the property of the active tab (the FR-IDX-3
    rule) are counted in the preview as a warning "N URLs are not in <property>" with a "Remove from the
    list" button; without a suitable tab they are not counted. Otherwise they take a place in the job and
    get `not_in_property` straight away.
  - **Already requested:** URLs that are in indexing jobs with status `requested` no older than 7 days
    (by the item's time) or still waiting their turn (`queued`, `requesting`, `outcome_unknown`) — a
    warning "N URLs were requested in the last 7 days or are still waiting in jobs" with a "Remove from
    the list" button. Repeating does not help: "Submitting a page multiple times will not change its
    queue position or priority" (GSC dialog, [facts](research/gsc-ui.md)); 7 days is our choice, not a
    Google rule. The panel gets this set from the background (`IDX_RECENT`) when the tab opens and on
    every job change; the job does not check it itself — the user decides.
  - "Remove from the list" rewrites the list: the remaining URLs one per line (already normalised),
    followed by the invalid lines as they were. No cleaning asks for confirmation: the list is edited by
    hand and pasted again.
  - **Preview table:** the job's URLs and, only if any of them has a mark, a "Note" column ("not in the
    property", "already requested"). The surplus over 100 is not in the table — its count is in the
    warning. **The file format is determined by the content, not by the
  extension** ([facts](research/gsc-ui.md#reason-page-and-validate-fix-read-only-2026-12-13)):
  - starts with `PK` (ZIP): contains `xl/workbook.xml` — a GSC Excel export, URLs from the `Table`
    sheet; contains `Table.csv` — a GSC CSV export, URLs from `Table.csv`; in both cases the reason is
    taken from `Metadata` (`Issue`) if its name is one of the four known ones (FR-IDX-2a,
    English/Russian), otherwise the file gives only URLs. File and sheet names are in the console's
    language (a German export: `Tabelle.csv`, `Metadaten.csv`, key `Problem`; maintainer, 2026-12-19): no
    `Table` — the table is the only CSV (sheet) whose first line starts with the header `URL`; no
    `Metadata` — the reason comes from any "name, value" row of the other files (sheets) whose value is a
    known name; any other ZIP (or more than one such table) — error "unknown archive"; unpacking —
    `DecompressionStream("deflate-raw")`, no library; the `Table` sheet is found by name
    (`xl/workbook.xml` → the relationship in `xl/_rels/workbook.xml.rels`), URLs — column `A`;
  - otherwise — text (UTF-8, or UTF-16 with a BOM). CSV (the first column, the delimiter as in FR-IDX-2)
    if the first line is the header `URL` followed by a delimiter (`URL,Last crawled`), the text contains
    a tab (URLs never do), or the file is named `.csv` / has type `text/csv`; otherwise TXT (URLs
    separated by spaces and lines). The content alone does not decide: the line
    `https://a.com/x,2026-01-01` is a valid URL too, and URLs may contain `,` and `;`. A first line `URL`
    (a header) is skipped silently.
  - **File limits and errors:** a file up to 20 MB (larger — "the file is over 20 MB", not read); up to
    20 MB unpacked from an archive in total — counted as it unpacks — and up to 20 million characters of
    XLSX cell text (more — "the archive holds too much data");
    an archive that cannot be read (truncated, damaged — CRC-32, size or directory entries do not match,
    ZIP64, multi-volume, encrypted, compressed by something other than deflate; in an XLSX — a reference
    to a missing string) — "the archive cannot be read";
    a null byte in the text (a binary file, e.g. an old `.xls`) — "not a text file". A file error changes
    nothing in the list already entered. While a file is being read, the list and "Add" from a sitemap
    are locked: the file that was read replaces the whole list.
- **FR-IDX-2. Input from a sitemap:** one sitemap.xml URL or a sitemap index (one level). Only `https`
  and **one origin** — the one the user entered, within the open property; a redirect or a nested
  sitemap to another origin → an error for that file. The permission for the origin is requested by the
  "Load" button (a user gesture) through `optional_host_permissions`
  ([facts](research/extension-platform.md#host-permissions-at-run-time-chromium)); Firefox [U-17].
  Loading happens **in the panel** (it is a preview before the job is created; the worker takes no part):
  up to 20 MB in all, no more than 50 nested files (51 requests), a 15 s timeout per file, reads up to
  50,000 URLs (as many as the protocol allows in one file — [facts](research/sitemap-loading.md)). From
  what was found, the user selects with filters: "Only URLs containing" (a substring) and "Except URLs
  containing" (one or more substrings separated by spaces — URLs have no spaces; a URL with any of them
  is not taken, e.g. `/tag/ /page/`); a job takes up to 100 (FR-IDX-1). If the panel is closed, the
  load is repeated. While loading, "Stop" sits next to "Load": no more files are requested, what this
  load found is not shown, the address stays. Errors per file are in the preview; the other URLs are
  used.
  - **Redirect:** the browser follows it by itself; the final address of the response must be `https` on
    the same origin, otherwise the file is an error and its content is not used. `fetch` cannot stop a
    request to a foreign address before sending it
    ([facts](research/sitemap-loading.md#fetch-and-redirects)); nested sitemaps from an index are checked
    before the request.
  - **A nested index** (an index inside an index) is an error for that file (Google does not support
    these).
  - **A compressed file** (`.gz` in the address or a gzip signature at the start) — error "give an
    uncompressed sitemap"; we do not decompress.
  - Only absolute `http(s)` URLs stay in what was found; other `loc` lines count as invalid.
  - **Finding the address** (1.1, maintainer decision 2026-12-27): while the active tab shows a property,
    "Find the property's sitemap" sits next to "Load". Its click asks first for `https://B/*` and
    `https://www.B/*` (`B` — the property's site, FR-IDX-2b), then looks where FR-IDX-2b does: the
    `Sitemap:` lines of `https://B/robots.txt` and `https://www.B/robots.txt` (those on these two https
    origins, in the file's order, without repeats); none → `https://B/sitemap.xml`, then
    `https://www.B/sitemap.xml`, whichever answers `200` on its own origin. The first address found goes
    into the field and is loaded as "Load" loads it; the others are listed under the field as buttons —
    one press puts that address in the field and loads it. Nothing found → said, the field stays empty for
    an address typed by hand. "Stop" ends the search as it ends a load. Nothing is stored.
  - **Sitemap address:** a plain host name (letters, digits, `-`, `.`), no port, user name or password.
    An asterisk in the host would turn the permission request into a pattern for many sites, Firefox does
    not support a port in a pattern (MDN, Match patterns), and a password would end up in error texts —
    such an address is refused before the permission request. Error messages show addresses without the
    user name and password.
  - **CSV file:** the first column is taken; the delimiter is whichever of tab, `,`, `;` occurs equally
    in the first records (a quoted field may contain the delimiter and a line break — the record then
    spans several lines; among the matching delimiters the one right after the header `URL` wins,
    otherwise the one whose records do not merge lines; empty lines are skipped; a quote left open to the
    end of the file — the file is split by lines). A first field spanning several lines (a cell holding a
    list) gives one URL per line.
- **FR-IDX-2a. Input from a reason report.** Only two reasons: "Crawled – currently not indexed" and
  "Discovered – currently not indexed" (their `item_key` are `CAMYFyAC` and `CAMYFiAC`, the same on all
  properties and in all languages; the names are in the
  [facts](research/gsc-ui.md#reason-page-and-validate-fix-read-only-2026-12-13)).
  The active tab is open on the page of such a reason (`…/index/drilldown?…&item_key=<key>`) → the panel
  shows the "URLs from the reason page" button; it replaces the list with all rows of the table (all
  rows are in the DOM, URLs — the text of `td[data-string-value]`, whose attribute is the same URL
  lower-cased: a text that differs but for case is `ui_changed`; nothing is clicked on the page). The visible
  "Validate fix" block must name the same reason (`data-p` with the key), and there must be exactly one
  visible table with URLs; otherwise `ui_changed` and the list is not changed. The reason is given by the
  tab's address, not by text; from an export file (FR-IDX-1) — by the `Issue` name, checked against the
  known ones. The preview shows a checkbox "Validate the fix at the end: “<reason>”" (ticked; unticked —
  a job without a reason). With it ticked, the job is created **with a reason**: the key is stored in the
  job (`params.reason`) next to the property. A new list source (the page, a file) sets its own reason
  or none; an emptied list loses the reason. The GSC table is a sample of no more than 1000 URLs and
  "not necessarily all URLs" of the reason (Google's help); the first 100 rows go into the job, the rest
  stay in the list with the same reason (FR-IDX-1).
  "Pages affected" is not read from the page: its markup is not captured, and the job takes the table
  rows, not the number. The visible block must name both the reason and the property of the address
  (`data-p`), and every table row must have exactly one cell with an http(s) URL; otherwise
  `ui_changed`. On start, a job with a reason from the page is only for that page's property (otherwise
  an error, or untick the fix validation).
  **The report's filter** (1.1, maintainer decision 2026-12-29;
  [facts](research/gsc-ui.md#the-reports-filter-in-item_key-read-only-2026-12-29)): GSC keeps the filter
  above the chart ("All submitted pages", "Unsubmitted pages only", one sitemap) inside the reason's
  `item_key`, so a filtered page of a known reason has another key. Such a page gives no URLs: the tab line
  says, as a warning, that a filter is on and to choose all known pages. The job's validation step opens
  the reason without a filter, the same set the URLs were taken from.
- **FR-IDX-2b. Check the URLs before the request** (1.1, maintainer decision 2026-12-25). Why: a reason
  table holds what Google remembers, not what the site serves — on three test properties 15 of 17
  "Crawled – currently not indexed" URLs were left over from the domains' earlier owners (a `www.` or a
  parking `ww16.` host that no longer resolves, 404, an empty 204, a duplicate whose canonical is the home
  page), and Google rejected every request after its live test (FR-IDX-8, seen live 2026-12-24).
  Requesting such a URL spends a quota slot and a minute for nothing.
  - **What and when:** the preview has a "Check URLs" button for any list (paste, file, sitemap, reason
    page); it checks the URLs the job would take (the previewed first 100, FR-IDX-1) that are inside the
    property shown. The check is not forced — a job can start without it. On a list from the reason page
    the preview says why it is worth pressing.
  - **Access:** the click asks first (a user gesture, no wait before it) for the origins of those URLs
    (`<scheme>://<host>/*`, each once), through the optional host permissions, as "Load" does for a sitemap
    (FR-IDX-2);
    `http://*/*` joins `https://*/*` there (optional, so an update does not turn the installed extension
    off). The browser answers for the whole prompt: refused → nothing is checked and the panel says so. A
    URL whose host is not a plain name or that has a port is not checked (FR-IDX-2, *Sitemap address*).
  - **The check, in the panel** (the worker takes no part; the only requests are these, to the site
    itself): `GET` without cookies (`credentials: 'omit'`), past the HTTP cache (`cache: 'no-store'`) and
    without following redirects (`redirect: 'manual'`), up to 4 at a time, 15 s per URL; the body is read
    up to 2 MB and only for a `200` HTML answer. "Stop" ends it; what was checked stays shown.
  - **Verdicts**, each in the preview's "Note" column next to its URL. *Not worth requesting*:
    `unreachable` (a network error: the host does not resolve, refuses or fails TLS); `redirect` (3xx —
    Google indexes the target; it is never asked — it may be anyone's host, and an opaque redirect carries
    no `Location`, so the target is shown only when the answer names one); `not_found` (404, 410); `no_content` (a 2xx
    other than 200); `server_error` (5xx); `noindex` (`none` or `noindex` in `<meta name="robots">` or
    `name="googlebot"`, or in an `X-Robots-Tag` without a user agent or for `googlebot`);
    `canonical_elsewhere` (a `<link rel="canonical">` whose address, resolved against the URL, differs);
    `robots_blocked` (below).
    *Unsure*, said but not counted: `timeout`, and any other 4xx (401, 403, 429 — a firewall or a rate
    limit may answer the browser and not Googlebot). `ok` says nothing.
  - **robots.txt** (1.1, maintainer decision 2026-12-27; [facts](research/robots-txt.md)):
    - `robots_blocked` means the URL's own `robots.txt` closes it to Googlebot, so Google cannot crawl it.
      The note names the rule, e.g. "Disallow: /tag/". It counts as not worth requesting.
    - Before its pages, each origin of the list has its `/robots.txt` read once per check. The `GET` is
      the same as for a page, but follows redirects. It has its own 15 s limit and reads the first 500 KiB.
    - A URL the file closes is not asked for itself.
    - Rules apply only from a `200`. A 4xx means no limits. Anything else gives no mark, and the page is
      checked as usual: a 5xx, a 429, no answer, or a redirect to a host the browser may not read.
    - The rules are Googlebot's:
      - the `googlebot` group, else `*`; groups of the same agent combined;
      - path and query matched case-sensitively, with `*` and `$`;
      - the longest rule wins, and a tie goes to Allow;
      - lines that are not rules are ignored, so an HTML page in place of the file closes nothing.
    - Every doubt gives no mark: a wrong mark would drop a good URL from the job.
  - **The site's sitemap** (maintainer decision 2026-12-27, a separate banner): a site that answers 200 for
    any address (a parked domain, a "home page for everything" site) passes the check above, but the
    sitemap lists what the site itself wants indexed. The site of the property is its host without a
    leading `www.` (`B`): the check compares only the URLs on `B` or `www.B`; a URL on another subdomain
    gets no sitemap note. The same click asks for `https://B/*` and `https://www.B/*` with the URLs' own
    origins. The sitemap is found in this order, the first that gives URLs wins: the `Sitemap:` lines of
    `https://B/robots.txt`, then of `https://www.B/robots.txt` (at most 5 sitemaps, all on these two
    origins: a line on another origin, not https, or past the fifth makes the read partial), then
    `https://B/sitemap.xml`, then `https://www.B/sitemap.xml`; each is read as
    "Load" reads one (FR-IDX-2: one https origin, an index one level deep, the same limits). A URL is
    *in the sitemap* when its address is listed; *another address* when the sitemap lists the same path
    and query under the other scheme or with/without `www.` (the note names the listed address — that is
    the one to request); otherwise *not in the sitemap*. Only a complete read counts: no sitemap found, an
    error in any of its files, or the URL limit reached → no URL gets a sitemap note and the panel says
    why. The URLs not in the sitemap or under another address and not already counted as not worth
    requesting get their own banner with "Remove from the list"; the check's summary names the sitemap and
    its count. The sitemap is not stored; the next check reads it again.
  - **At Start** (maintainer decision 2026-12-27, after a live run where the banner was missed): the
    preview's summary counts the job's URLs that the check flagged (not worth requesting, or not in the
    sitemap). If any of them would go into the job, Start first asks in a dialog with the two counts:
    "Start without them" removes them from the list and starts the rest (nothing left → no job, the
    panel says what the reason page's "Validate fix" is for, as above); "Start all" starts the list as it
    is; Cancel, Escape or × start nothing.
  - **Taking them out:** the not-worth-requesting URLs get a banner with their count and "Remove from the
    list", as the URLs outside the property and those already requested do (FR-IDX-1); nothing is removed
    without the press, so a URL can still be requested anyway (edit the list). The verdicts are kept per URL
    for as long as the panel is open (a list edited or shortened by Start keeps them) and not stored; a new
    check asks again. If removing leaves the list empty, there is no job and so no fix validation
    (FR-IDX-12): the panel says that the reason page's own "Validate fix" lets Google drop such URLs.
  - Open (U-32): live in the Chrome side panel and the Firefox sidebar (incl. HTTPS-Only mode); the
    privacy policy gets the line on release day.
- **FR-IDX-3. Property** — the one open in the active GSC tab: the `resource_id` parameter of its address,
  which equals the API's `siteUrl` ([facts](research/gsc-ui.md#u-8-the-property-in-the-page-address--closed)); the
  interface text is not used for this (a field caption may be left over from the previous property). A
  URL outside the property → `not_in_property` at once (domain property: the host is the domain or a
  subdomain; prefix: the URL starts with the prefix), with no input into GSC. The property is taken from
  the tab when the job is created (the panel asks the open GSC tab) and stored in the job; resuming works
  only in a tab of the same property ([ADR-0009](decisions/0009-indexing-start.md)). A console alert
  after entering a URL (including "URL not in property") → `error: google_error` with the alert's text:
  URLs outside the property are filtered out before input, and the other alerts are not captured.
  **Finding the tab** (owner's report, 2026-12-24: an open GSC tab was not seen until it was reloaded):
  the panel asks the active tab again when the tab is switched or loaded, when the panel gets focus, and
  when a GSC page's content script says it has started (`IDX_READY`, sent once by the script): a script run
  at `document_idle` may start after the load that set off the last probe (Chrome: "between
  `document_end` and immediately after the `window.onload` event fires"). A GSC tab opened before the
  extension was installed, updated or reloaded has no content script at all: the warning under Preview
  then has a **"Reload the tab"** button, which reloads the active tab (`tabs.reload` needs no
  permission). The panel does not inject the script itself: that would need the `scripting` permission
  and an explicit host permission for Search Console.
  **After Start** the outcome is said next to the Start button, with a **Jobs** button that opens the
  Jobs tab: "started, keep the tab open" (success), or "created but not started: <reason>" (warning).
  Started (1.1, maintainer decision 2026-12-27): the panel also moves to the Jobs tab and opens the
  job's items drawer (§8), which follows the job as it runs; URLs left over the 100 stay in the
  Indexing list. Not started: the panel stays here — the reason and its button ("Reload the tab") are
  next to Start.
- **FR-IDX-4. Self-check** — in two stages, because an arbitrary GSC page has only the inspection field,
  and the request block appears after the URL is inspected ([facts](research/gsc-ui.md)):
  - *at the start* (if it fails, the job does not start), in order: the tab's address contains a
    property (`resource_id`); there is exactly one visible URL inspection field, otherwise `ui_changed`
    with the element's name.
    **The interface language is not checked** (maintainer decision, 2026-12-19: the loop targets the
    common elements): the loop relies on the page structure, not on texts. Texts are needed only by the
    quota and refusal alerts (FR-IDX-8) and the "Validate fix" button (FR-IDX-12); the quota alert has no
    marker in the markup other than its title ([facts](research/gsc-ui.md)). A language other than English
    or Russian (the primary subtag of the page's `lang`) → the tab line in the preview shows a warning
    "the quota and “Validate fix” are recognised only in English/Russian: in this language the quota
    alert stops the job and its URL gets “outcome unknown”"; starting is not forbidden;
  - *after the URL is inspected* — a visible request block with the button; none → the URL gets
    `error: ui_changed` with the element's name.

  Only what the loop touches is checked: every extra anchor is an extra false `ui_changed`.
- **FR-IDX-5. Loop per URL:**
  1. enter the URL into the inspection and wait for the result (3 min timeout; a live inspection takes
     1–2 min): a new inspection `id` in the address, the same property, and exactly this URL in the
     result header;
  2. report `requesting` to the background and **wait for the write to be confirmed**; after that check
     step 1 and the request block again, and only then click "Request indexing";
  3. wait for Google's answer [U-10]. Success: close the dialog, report `requested`, wait for the write to
     be confirmed. Quota (FR-IDX-8): report `quota`, wait for the write to be confirmed, then close the
     alert — only if the same quota alert is open on the same inspection. An unrecognised dialog, 3 min
     with no outcome, or the tab leaving this inspection after the click → `outcome_unknown` with the
     dialog's text in the log (FR-IDX-7); the dialog is not touched;
  4. a random pause within the setting (FR-SET-4).
- **FR-IDX-6. URL statuses:** `queued`, `requesting`, `requested`, `outcome_unknown`,
  `not_in_property`, `invalid_url`, `quota`, `error` (`timeout`, `ui_changed`, `google_error`,
  `google_refused`, `google_rejected` + the dialog's text), `skipped` (cancel).
- **FR-IDX-7. No double requests.** A URL in `requesting` at a break (tab closed, reload, crash) →
  `outcome_unknown`; it is not retried automatically. The user checks in GSC and chooses for the item
  (or for all such items at once): "Mark as requested" → `requested`, "Request again" → `queued`,
  "Skip" → `skipped`. URLs in `queued` stay in the queue after a break. "All" means the URLs the user saw, in the
  version they saw (`updatedAt`): a URL that broke again after that (a retry from another panel) is a new
  unknown outcome, and the old decision does not apply to it.
- **FR-IDX-8. Quota and errors.** A quota message [U-10] → the current URL gets `quota`, the job is
  `paused`, the rest is kept. Any URL `error` (before the click) pauses the job too: page errors repeat on
  every next URL. The quota alert is recognised only as a whole: an alert with no progress, one visible
  title with the `error_outline` icon and visible text verbatim from the captured languages ("Quota
  exceeded"; the US "Quota Exceeded"; «Квота превышена»), the same text in the alert's `aria-label`; the alert is closed with its
  only button. **The "try again later" refusal** is recognised the same way, as a whole, by the title
  "Oops! Something went wrong" (captured 2026-12-16, en-GB, Firefox; text "We had a problem submitting
  your indexing request. Please try again later." — the request was not accepted,
  [facts](research/gsc-ui.md#the-oops-something-went-wrong-window-firefox-2026-12-16))
  → the URL gets `error` with the dialog's text (`google_refused: <title> — <text>`; dialogs of every
  kind go to the log as read: without the icon name and the button caption), and the dialog is closed;
  "Retry errors" puts the URL back in the queue. The refusal can be temporary (Google accepted the
  following URLs again), so the job goes on, but the next URL comes after 3 min instead of the usual
  pause. **Three refusals in a row** in one session → the job is `paused`; only `requested` resets the
  counter (maintainer decision 2026-12-16; the competitor Wizweb does not pause at all,
  [comparison](research/competitors.md#code-of-v17-reviewed-2026-12-16)).
  If the dialog did not close while the job goes on — the session is interrupted, as with the success
  dialog; if the job is paused — as with the quota alert: the next start under the open dialog enters
  nothing. The Russian title is not captured, so for now it is unrecognised.
  **The refusal after the live test** is recognised the same way, by the title "Indexing request
  rejected" (captured 2026-12-24, `lang=en`, Chrome; text "During live testing, indexing issues were
  detected with the URL"; buttons "Dismiss" and "View live test",
  [facts](research/gsc-ui.md#indexing-request-rejected-chrome-2026-12-24)): Google tested this URL and did
  not take the request — the page itself, not Google's state, so it is not counted among the refusals in a
  row and does not reset them. The URL gets `error` (`google_rejected: <title> — <text>`), the alert is
  closed with its "Dismiss" — the button the markup marks as the dialog's `ok` action, not by its caption —
  and the job goes on after the usual pause. "Retry errors" puts the URL back once the page is fixed. An
  `error` is not a final outcome, so a job with rejected URLs ends "Done with errors" and its validation
  waits until they are retried or skipped (FR-IDX-12; seen live 2026-12-24: all 8 URLs of a reason
  rejected, the validation not started). The Russian title is not captured. Any other alert after the
  click is an unrecognised outcome, `outcome_unknown`: "Retry errors" puts a `quota` URL back in the
  queue, so a misrecognition would cost a double request ([ADR-0009](decisions/0009-indexing-start.md) p. 4.5).
  The same goes for quota and refusal dialogs in a language whose title is not captured (FR-IDX-4): their
  markup is the same as any error alert's, and the dialog's text goes to the log. There is no
  auto-resume — the user presses "Resume".
- **FR-IDX-8a. Quota reminder** (maintainer decision, 2026-12-21: a system notification only — no badge
  count, no merged button). Off by default. The "Settings" tab has a switch "Remind me when the indexing
  quota may be back"; turning it on requests the optional `notifications` permission as the first thing
  of the click, turning it off removes it. The switch shows the permission itself
  (`permissions.contains`): it is not a job setting and is not in the backup, and a permission the user
  revoked in the browser turns it off. With the permission, the background checks on every pulse: an
  indexing job with `control: paused` that has a `quota` URL, whose latest `quota` URL changed
  (`updatedAt`) 24 h ago or earlier, is reminded once per such moment. The marker (job id → that
  `updatedAt`) is written to `storage.local` before the notification, and a failed write shows nothing
  (FR-JOB-6); a later quota stop of the same job reminds again; markers of deleted jobs are dropped.
  24 h because when the quota resets is unknown (U-10), so the text does not say it has: title "The
  indexing quota may be back", body — the property and "N URLs left. Open Search Console, then press
  “Retry errors” and “Resume”." (N — `quota` and `queued` URLs). A click opens a new tab with the property
  in Search Console (`https://search.google.com/search-console?resource_id=<siteUrl, encodeURIComponent>`,
  [U-8](research/gsc-ui.md#u-8-the-property-in-the-page-address--closed)) and closes the notification.
  The job does not keep the Google account number (`/u/<N>/`), so the page opens under the browser's
  first account; with another one the user switches it in Search Console. A marker older than the
  latest `quota` URL is a new stop; one as new or newer is not (retrying only the newest quota URL does
  not remind the older one). Nothing leaves the browser; the privacy policy gains the marker row with
  the release that carries the reminder. *Acceptance:* tests of the due function — the 24 h boundary, once per
  moment, again after a new quota stop, none for an active, interrupted or cancelled job, a job without
  `quota` URLs or of another kind; the manifest keeps `notifications` optional only (a required one
  would disable the installed extension on update until the user accepts it); live in Chrome and
  Firefox with a seeded job, not a real Search Console run.
- **FR-IDX-9. Tab.** It may be in the background, but open. Closed, moved off the property or reloaded →
  the job is `interrupted`; it resumes with a button after the same property is opened.
  **The banner names the cause** (maintainer decision, 2026-12-20: a generic "closed, reloaded or left"
  was shown when the tab was in place and an unrecognised dialog had stopped the job). The break writes
  `Job.interruptedBy`: `tab_closed`, `tab_reloaded` (a new start in the same tab), `no_answer` (no
  message for 3 min, FR-IDX-9a), from the content script `left_page` (the tab left the property or the
  inspection), `no_outcome` (no outcome 3 min after the click), `unknown_dialog` (an alert not
  recognised, FR-IDX-8; its text is in the URL's log), `dialog_open` (a dialog stayed open in the way),
  `page_error`; any other break (a protocol slip, storage full) — none, and the banner says the session
  ended before the work was done. Each break overwrites the cause.
- **FR-IDX-9a. One indexing session per browser profile.** The two-minute FR-JOB-5 lease does not apply
  to indexing. Instead the background keeps a session `{sessionId, jobId, tabId, heartbeatAt, itemId, offerId, refusals?}`
  (refusals in a row, FR-IDX-8): the content script sends a heartbeat every 15 s, and a session with no
  accepted message for 3 min is considered abandoned (in a hidden tab timers fire once a minute —
  ADR-0008) — the job is `interrupted`, `requesting` → `outcome_unknown`. A second tab cannot start
  while the session is alive. The message protocol — [ADR-0008](decisions/0008-indexing-session.md).
- **FR-IDX-10. Controls and report:** pause (after the current URL), resume, cancel, "retry errors"
  (except `outcome_unknown` — by hand only), progress "X of Y", the current URL, a timestamped log, CSV
  (status, URL, reason, time). "Start job" and "Resume" work through the active tab: first the tab check
  (FR-IDX-4) and, for resuming, a match of its property against the job's property — if it fails, the job
  is not changed; then the job becomes active (if it changed during the check — refused, and the job is
  left as it was: the pause is not lifted) and the tab gets the command. Without a tab, "Resume" only
  lifts the pause: when the job still
  has a session (the loop goes on in its own tab) and when no URLs are queued. An `active` job
  without a session (start refused, `storage_full`, the tab did not answer) is shown in the panel as "not
  running" with "Resume", not "Pause" ([ADR-0009](decisions/0009-indexing-start.md) p. 8).
- **FR-IDX-11.** Selectors and interface texts live only in
  `src/providers/google/automation/selectors.ts`; a GSC interface change = an edit of one file.
- **FR-IDX-12. Fix validation at the end** (a job with a reason, [ADR-0010](decisions/0010-validate-fix.md)).
  Once, when **the loop has reached the end**: every URL has a final outcome (`requested`,
  `not_in_property`, `invalid_url`, `skipped` by the user's decision), there is no `queued`,
  `requesting`, `outcome_unknown`, `quota`, `error`; at least one `requested` (otherwise the validation
  is `skipped` at once — nothing to validate); the job is not cancelled. Quota pauses and breaks between
  days do not prevent it — the validation waits for the end. Then the reason page is opened with a full
  load in the tab of the same property (with the same `/u/<N>/`; if the tab has meanwhile moved to another
  property, it is not opened, and the validation waits for "Resume") and:
  1. it is checked that: the `item_key` and the property in the address are the job's; the interface
     language is English or Russian; there is exactly one visible "Validate fix" block whose `data-p`
     starts with the property and names exactly one reason — this one, and in it exactly one visible,
     enabled "Validate fix" button with a known text; no dialog is over the page. No block for 30 s (the
     page did not finish loading), a block not tied to the address, an open dialog or another language →
     the validation stays `due` with a text saying why, without the tab: only "Resume" starts it again.
     There is a block but no button, several buttons, a different text, or a disabled button (validation
     already running or passed) → `skipped` with what is visible; the button is not pressed;
  2. the background writes `requesting` (only from `due`) and confirms, the page is checked again, then
     the click; a confirmation later than 60 s gives no click (→ `outcome_unknown`);
  3. GSC's answer to the click (captured live 2026-12-25, English): no dialog — the job's block itself
     turns into "Validation Started · Started: <date> · see details", without the button. That block,
     still tied to the property and the reason, is recognised → `requested` with its text; an
     unrecognised dialog, silence, the tab leaving → `outcome_unknown` with the dialog's text (and every
     click in a Russian console, whose text is not captured yet). **The extension never presses it a second time** (Google's help: do not press again
     until the validation has finished; it runs up to ~2 weeks) — the user resolves `outcome_unknown`
     themselves: "Validation requested" or "Skip validation". Closing the tab, or silence over 3 min while
     `requesting` → `outcome_unknown`.
  4. **Across jobs:** the background remembers the move to `requesting` per (property, reason) pair for
     30 days, separately from the job history; while the record is fresh, another job's validation of
     that pair → `skipped` ("a validation of this reason was requested lately") — the rest of the reason
     list (FR-IDX-2a) will not make a second click.

  The validation state (`due` / `requesting` / `requested` / `outcome_unknown` / `skipped`) is kept on
  the job and shown in the panel as a line "Validate fix: …" with a text saying why (known codes — in
  words, the GSC page's text — as is). The card's buttons:
  - `due` (the job is not cancelled, in any control state — active, paused, interrupted): the status line
    says that "Resume" will press "Validate fix" in Search Console. "Resume" checks the active tab (GSC,
    the job's property), then `JOB_VALIDATE` (by the card's `updatedAt`; the background makes the job
    active itself) and `IDX_VAL_RUN` to that tab; `IDX_RUN` and `JOB_CONTROL` are not sent.
    If the tab is busy (a loop or a step), it says so, and "Resume" stays. "Skip validation" →
    `skipped`. "Pause" is not shown;
  - `requesting` (in any control state, including paused after a late "Pause"): neither "Resume" nor
    "Pause" — the click is already under way, and its outcome arrives by itself; "Cancel" waits for the
    outcome;
  - `outcome_unknown`: "Validation requested" (the user saw it in GSC) and "Skip validation";
    above the list — a job banner ("outcome unknown — check the reason in Search Console") with a
    "Decide" button that leads to "Validation requested" on the card; the banner goes away with the
    decision.
  Decisions send `JOB_VALIDATION` with the `at` of the validation that was shown: if it changed — refused,
  in words. Cancelling a job with `due` → `skipped`. A job whose validation is in `requesting` cannot be
  deleted (`job_requesting`).

*Acceptance:* self-check tests on GSC snapshots (FR-IDX-4, both languages; a "foreign" language — the
start goes ahead, with a warning in the preview);
loop tests on message mocks: a break between `requesting` and the outcome → `outcome_unknown`, the three
actions on it, quota → `paused`, a second tab does not start while a session is alive, a session without
heartbeats → `interrupted`; content-based file parsing on export snapshots (ZIP with CSV, XLSX, text, a
foreign ZIP); fix validation: not pressed before the loop ends, with `outcome_unknown` in the job, on a
different reason or property, with a different button text, or a second time; for real (with the
maintainer's consent for each run) — one validation on a test property to capture GSC's answer, then a
loop with a reason to the end;
FR-IDX-2 network filter tests: a foreign start origin and a nested sitemap on another origin are refused
before the request, a response after a redirect to another origin is not used, an allowed origin passes;
an index with 51+ nested files and a series of timeouts
stop at the limit; a real run of 3–5 URLs with the maintainer's consent → `requested`, and GSC shows the
request mark on these URLs;
closing the tab mid-job → `interrupted` → resuming without repeated requests.

### 6.6 Jobs, history, reports (FR-JOB)
- **FR-JOB-1.** The job list: kind, created, progress, state. Progress is "N planned, M done" (N — items
  in the job, M — items that reached a final status, errors included; `outcome_unknown` waits for a
  decision and is not done) plus a bar of the same share, in the colour of the state dot. While the job
  is really running (`running`, and not an indexing job without its own session — "not running",
  ADR-0009 p. 8), a highlight (shimmer) runs along the bar; the highlight's phase comes from the clock, so
  redrawing the list does not reset it; with `prefers-reduced-motion` there is no highlight. The bar is
  decoration: the numbers are read from the text. A job stores a `control` field
  (`active` / `paused` / `interrupted` / `cancelled` — set by the user or by the system: quota, a broken
  session). The panel sets only `active` (resume) and `paused`; `cancelled` only by cancelling, and for
  good: a cancelled job does not resume. "Cancel" and "Delete" on a job act only after a confirmation
  dialog that says what will disappear and what will stay (v1 deletes nothing in Search Console or
  Cloudflare). Above the list — "Delete finished" (present when there are such jobs; also after a
  confirmation): deletes the jobs in `done`, `done_with_errors`, `cancelled` among those the panel showed
  — each only if it is still finished (checked in the same transaction as the delete; a step of a
  cancelled job that is still under way holds it, as in FR-JOB-6).
  **Item selection** (the job screen): an item that can be acted on has a checkbox;
  "Select all shown", "Clear selection", "N selected" (and how many are hidden by the status filter).
  "Cancel selected" (after confirmation) — unfinished ones (`queued`, `working`, `waiting_dns`,
  `manual_dns`, `blocked_*`) → `cancelled`, indexing URLs → `skipped`; the job goes on. "Retry selected" —
  like "retry errors", but only for the selected ones. The background touches only items unchanged since
  they were shown (`seen` — their `updatedAt`), not held by a step (a live lease) and not a URL held by
  the indexing session; the panel says how many of the selected ones had changed. A cancelled job has no
  actions. Background refusals that the user sees come as codes
  (`job_cancelled`, `job_gone`, `job_no_google`, `job_requesting` — deleting a job whose click is waiting
  for its outcome, ADR-0008 p. 5; `job_changed` — resuming with `seenAt` when the job changed after the
  panel read it, ADR-0009 p. 8; `job_finished` — cancelling a job that finished
  (`done`/`done_with_errors`) while the confirmation dialog was open: it does not become cancelled), and
  the panel shows them as locale text. Every change of `control`
  writes an `updatedAt` strictly greater than the previous one. The state
  is derived from `control` and the item statuses, the first matching row from the top:

| State | When |
|---|---|
| `cancelled` | the user cancelled the job |
| `paused` / `interrupted` | the user paused it / indexing quota / the indexing session broke (`interrupted` — while there are unfinished items; once the user has decided the last one, the state is derived from the rows below) |
| `blocked` | there are `blocked_google` / `blocked_cf` items |
| `running` | there are unfinished items (`queued`, `working`, `requesting`, `waiting_dns`, `manual_dns`) or the fix validation is `due` / `requesting` (FR-IDX-12) |
| `needs_review` | no unfinished items, there is an `outcome_unknown` — on an item or on the fix validation |
| `done_with_errors` | all final, there is a `failed` / `error` / `quota` / `not_in_property` / `invalid_url` |
| `done` | all final, no errors |

The panel names `running` as "Waiting for you: …" when every unfinished item is waiting for the user at
DNS — `manual_dns` or `waiting_dns` with `ns_pending` (§8 "Waiting for you"; maintainer decision,
2026-12-19: "Running" hid that the next move was the user's), by what they wait for: only `manual_dns` —
"add the DNS records"; only `ns_pending` — "change the nameservers at the registrar"; both — "add the DNS
records and change the nameservers" (live 2026-12-20: a job waiting only for NS said "add the DNS
records"). The state and the engine are the same.

- **FR-JOB-2.** Item log: time, step, outcome, error text; no more than 20 entries (old ones are pushed
  out, the first error is kept). The raw API response — only for unknown errors, cut to 2 KB, without
  authorization headers and tokens.
- **FR-JOB-3. CSV:** UTF-8 with a BOM, comma as the delimiter, escaping per RFC 4180; the columns depend
  on the job kind; the name is `webmaster-tools-<kind>-<date>.csv`. The "reason" column (in the item table
  as well) is the error the item failed with or the one it is currently waiting out; for successful,
  stopped and blocked items (the status itself says what is missing)
  it is empty; the full history is in the FR-JOB-2 log.
- **FR-JOB-4.** Domains and sitemap jobs run in parallel with indexing; the API limits are shared
  (NFR-LIM).
- **FR-JOB-5. Item lease** (domains and sitemap jobs; indexing — FR-IDX-9a). Before a step the engine,
  in one IndexedDB transaction, checks that there is no lease or that it has expired, and writes
  `leaseId` + `leaseUntil` (now + 2 min). The step's result is written only if `leaseId` matches. An
  expired lease (the worker stopped mid-step) is taken over by the next pass; steps are idempotent (a
  lookup before creating a TXT, `sites.list` before `sites.add`).
- **FR-JOB-6. History retention:** 50 jobs; when the 51st is created, the oldest finished one is deleted
  (with its items); unfinished ones are never deleted automatically; if all 50 are unfinished, the new
  job is not created — the panel asks to delete or finish one of them. A write error due to the quota is
  **a global engine state**, not a job's: the engine stops all jobs (including indexing — after the
  current URL), the `storageFull` flag is written to `storage.local` (one small value; that a write there
  succeeds when the IndexedDB quota is exhausted is [U-18]: verified by experiment in Chromium and
  Firefox; if the write (disk full) fails, the flag is kept in the background's memory), the panel gets
  a message at once; a banner offers to delete old jobs, after the deletion the flag is cleared and all
  jobs continue from the saved step. A step whose write failed is executed again (FR-JOB-5: steps are
  idempotent). **An external action never goes out without a successful write before it:** the item
  lease (FR-JOB-5) writes to IndexedDB before the API call, and indexing writes `requesting` before the
  click (FR-IDX-5). So if the flag was lost when the worker stopped, the very first lease on a full
  storage fails and stops the engine again, having sent nothing.

*Acceptance:* tests: two engine passes at once on one item — the step runs once; an expired lease is
taken over; the FR-JOB-1 state table — one test per row; a CSV with Cyrillic and commas opens in
Excel/LibreOffice; deleting a job deletes its items; the 51st job evicts the oldest finished one; a
simulated `QuotaExceededError` with two parallel jobs → the `storageFull` flag, both stopped, a panel
message; after the deletion both continue; a log overflow keeps the first error.

### 6.7 Where a domain lives (FR-FIND)
The owner's problem (2026-12-22): many Cloudflare accounts and registrar accounts, and no quick answer
to "which account holds this domain". Part 1 answers *which account*; *how to log in to it* is part 2
(a small password vault, its own ADR), because the login email is not stored: a Global API Key's email
is used only to make the scoped tokens (FR-SET-3a).
- **FR-FIND-1. The table.** The "Find" tab is one table of every domain the connections see: the zones
  of every Cloudflare connection and the domains of every Namecheap connection, no Google needed. A row
  per domain name (lower case), sorted by name. In a row:
  - Cloudflare — every zone of that name, one entry per zone ID: two connections into one account see
    one zone (the entry keeps both labels), the same name in two accounts is two entries, the one that
    serves the domain (`active`) first. An entry: the account's name and ID (`zone.account` of List
    Zones; without it — the connections only), the connections' labels, the state as in the domains preview (`active`,
    `ns_pending` with the nameservers, `moved`, `not_authoritative`) — shown as a linked-domain mark in
    the state's colour, the state's words its alt text and tooltip (owner, 2026-12-29);
  - Namecheap — the labels of the connections whose account has the domain.
- **FR-FIND-2. Search.** One field filters as you type, case-insensitive, by substring of the domain,
  the Cloudflare account name or a connection label. Two or more names in it (separated as in the
  Domains tab; a pasted column's line breaks become spaces), or one full name the filter does not find,
  switch to a lookup: one row per name in the order given, a subdomain matched to its zone (the most
  specific, as the `dns` step does); a name no readable connection has — "not found".
- **FR-FIND-3. Not found is not unknown.** A connection whose list could not be read is named above the
  table with its reason, and while any is unread a missing name says "not found in the connections that
  could be read". Namecheap without host access (ADR-0016) — "Allow access" in that notice: the request
  is made only by that click, never on opening the tab. A temporary error or our own limit at Namecheap
  does not hide the Cloudflare rows.
- **FR-FIND-4. Data.** The background answers `FIND_LIST` with names, account names and IDs, labels,
  states and nameservers — never a token or a key (NFR-SEC-1). It uses the same 10-minute lists as the
  jobs (`ZoneResolver`, `NamecheapDomains`); "Refresh" forgets them and reads every connection again.
- **FR-FIND-5. Size.** The first 200 rows that match are drawn, with "200 of N shown — narrow the
  search" above them; a lookup of more than 200 names is refused like the Domains tab's list limit.
- **FR-FIND-6. Actions.** A Cloudflare entry: copy the account ID; open the zone in the dashboard at
  `https://dash.cloudflare.com/<account ID>/<zone>` (U-28: the zone-level address is not documented —
  checked live before release; documented is only `?to=/:account/…` for account pages). "Export CSV" —
  the rows that match, one line per entry (domain, provider, account, account ID, connection, state,
  nameservers).

*Acceptance:* tests on mocks: a zone seen by two connections of one account — one entry; one name in two
accounts — two entries, `active` first; a Namecheap-only domain is a row; a failed Cloudflare
connection → named, and a missing name says "in the connections that could be read"; Namecheap
without access → the button, no permission request on opening; a Namecheap timeout → Cloudflare rows
stay; a pasted list keeps its order and matches `blog.x.com` to `x.com`; the answer has no token; 201
matches → 200 drawn and the count.

### 6.8 Logins vault (FR-VAULT)
Part 2 of FR-FIND: *how to log in* to the account that holds a domain. Decisions and crypto:
[ADR-0017](decisions/0017-login-vault.md), facts: [research/vault-crypto.md](research/vault-crypto.md).
- **FR-VAULT-1. Entries.** One entry per Cloudflare account ID (`cf:<account ID>`), per Google account
  (`g:<sub>`, owner 2026-12-22) or per Namecheap connection (`nc:<connection ID>`): a display name, the
  login (email or user name), the password, an
  optional TOTP (secret in base32, `digits` 6/7/8, `period` 15–120 s, `algorithm` SHA-1/256/512 —
  taken from an `otpauth://totp/…` URI when one is pasted, else 6 / 30 / SHA-1) and a note. A new entry
  may start as a copy of another's login, password and TOTP — one sign-in reaches several Cloudflare
  accounts, and its 2FA is the sign-in's — but never of its note.
- **FR-VAULT-2. Master password and lock.** The vault is created with a master password of at least
  10 characters, typed twice; the panel says that a forgotten password cannot be recovered. It is
  locked after the auto-lock time without use (1, 5, 15 — the default — or 60 minutes, or "while the
  browser runs"), on "Lock", on a browser restart, and whenever keeping the session fails. Use is what
  the user does: unlocking, saving or removing an entry, copying a password, showing a note, changing
  the auto-lock. Reading the list and the TOTP code (the panel refreshes it on a timer) is not use, so
  an open panel still locks.
- **FR-VAULT-3. Crypto.** A random 32-byte data key (DEK); the entries are AES-256-GCM under it with a
  new 12-byte nonce on every write. The key that wraps the DEK is Argon2id (m = 64 MiB, t = 3, p = 1,
  16-byte salt, version 0x13) of the NFC-normalised master password, derived in a Worker of the panel.
  Both GCM operations authenticate a context string, the format version, the vault ID and (for the
  wrapper) the KDF name, parameters and salt. A wrong password fails the GCM tag; nothing else is
  stored to check it. The KDF parameters read from storage are accepted only within bounds
  (m 19 456–262 144 KiB, t 2–6, p 1–4: OWASP's floor up, about 8 s at most).
- **FR-VAULT-4. Who sees what.** The entries are decrypted only in the background. Unlocking is a
  handshake: the background gives the wrapper with a one-time ticket, the panel's worker unwraps the
  DEK, and the background takes it only if it opens the stored vault and the ticket is still current.
  The panel gets names, logins and the current TOTP code; a password only on "Copy password", for the
  clipboard; a note only on "Show note" (it may hold 2FA backup codes); a TOTP secret never (the
  editor can replace it, not show it). This keeps secrets off the screen and out of the panel's memory
  until asked for; it is not an isolation boundary — the panel is the same extension, its worker sees
  the master password and the DEK during the handshake.
- **FR-VAULT-5. Wrong passwords.** The background counts unlock starts not followed by a success;
  from the 5th in a row, the next one waits 2^(n−5) seconds after the last, at most 5 minutes; the
  panel says how long. A success resets the count.
- **FR-VAULT-6. Change and delete.** Changing the master password asks for the current one, makes a
  new DEK and re-encrypts every entry. "Forgot the password" offers only to delete the vault, behind
  a confirmation; connections are not touched.
- **FR-VAULT-7. Where it shows.** A person button — the entry point for saving a login — on each Google
  account, each Cloudflare connection whose account is known and each Namecheap connection in the
  Connections tab, and on each Cloudflare zone line and Namecheap cell in the Find tab (there it is the
  cell's only content: its title names the connection). It is shown whatever the vault's state: with no
  vault it creates one, locked it unlocks, then it goes on to that login — the entry (login, password
  and current code with copy buttons, the note on request, the sign-in page: dash.cloudflare.com/login,
  Namecheap's login, accounts.google.com; edit, delete) or the form to add one, a Google account's
  address filled in. It turns green when a login is saved. The Find tab's bar has the vault's key button
  (create / unlock / the list); auto-lock, changing the password and deleting the vault are in its
  drawer. One vault serves both tabs. *Acceptance:* a view left or a drawer closed while a key is
  derived makes nothing (no vault from an abandoned create form); one unlock runs at a time; a closed
  drawer keeps no typed password and no shown note in the page; an action that finds the vault locked
  takes the drawer to the unlock form and the buttons back to their locked state.
- **FR-VAULT-8. Backup.** The backup file (FR-SET-6) carries the vault container as it is stored —
  still under the master password, inside the file's own encryption. Import adds the vault only where
  there is none; an existing vault is never replaced, and the panel says so.

*Acceptance:* the RFC 9106 §5.3 Argon2id vector; RFC 6238 Appendix B TOTP vectors (SHA-1/256/512);
our own vectors for the wrapper and the container; a wrong password → no DEK, a counted attempt; the
5th wrong attempt delays the next; a DEK that does not open the vault, or an old ticket → refused;
auto-lock fires after the chosen time and survives a service-worker restart; a password reaches the
panel only from "Copy password"; the TOTP secret never; a backup round-trip keeps the vault, and an
import into a browser with a vault leaves that vault alone.

### 6.9 IndexNow (FR-INX): planned, not built
Decided in [ADR-0019](decisions/0019-indexnow.md) (proposed 2026-12-23). Facts:
[research/indexnow.md](research/indexnow.md). It is not in any release yet. When it is built, the
permissions table (NFR-PERM), the store texts and the privacy policy change with it.

- **FR-INX-1. What it does.** It submits new and changed URLs in bulk to the engines that take IndexNow:
  Bing, Yandex, Seznam, Naver, Yep and others. One POST to `api.indexnow.org` reaches all of them. Google
  does not take part, and the panel says so. It is automatic only: the key file is served from Cloudflare,
  and the user uploads nothing.
- **FR-INX-2. Input and the job.**
  - **Input:** the inputs of the Indexing tab (a list, a file, a Search Console export, a sitemap).
    Duplicates and `#` fragments are dropped. A job takes up to 10,000 URLs.
  - **Job:** kind `indexnow`, one item per host with its URLs. The steps are `zone` → `worker` → `route` →
    `check` → `submit` (ADR-0019 p. 2–6).
  - **Permission:** "Start job" asks for `https://api.indexnow.org/*` and the job's origins in one
    permission request. If the user refuses, there is no job.
- **FR-INX-3. Which hosts.** A host needs a zone in a Cloudflare connection and a proxied `A`, `AAAA` or
  `CNAME` record. The exact name is checked first, then the zone's wildcard. Otherwise the host is
  `skipped`, and the reason is shown in words:
  - `not_in_cloudflare`: no connection has its zone;
  - `not_proxied`: no proxied record. A zone that is not `active` counts as not proxied.
- **FR-INX-4. The key and the Worker.**
  - **Key:** one per install, 32 lowercase hex characters, kept in the settings and in the backup (FR-SET-6).
  - **Worker:** one per Cloudflare account, `webmaster-tools-indexnow`. It answers the key from the path.
  - **Route:** one exact route `<host>/<key>.txt` per host, never `/*`.
  - **Someone else's Worker or route** with the same name or pattern is never overwritten. The item fails
    with `worker_name_taken` or `route_taken`.
- **FR-INX-5. Check and submit.** Before the first POST the item fetches the key file from the host and
  compares it with the key. If it still does not match after the retries, the item fails with `key_file`.
  IndexNow's answers:

  | Answer | Result |
  |---|---|
  | 200 | `done` |
  | 202 | `done`, logged as "the key is being checked"; no resubmit |
  | 403 | retries, then `failed: key_rejected` |
  | 400, 422 | `failed: indexnow_rejected`, with the answer's text |
  | 429 | waits for `Retry-After` |
  | 5xx | transient error |
- **FR-INX-6. Token rights.** A token made from a Global API Key gets `Workers Scripts Write` (account) and
  `Workers Routes Write` (zones); their group IDs are looked up by name. The token guide asks for both. An
  existing connection without them fails with `cf_permission`, and the hint says to replace the connection
  (FR-SET-3a).
- **FR-INX-7. "Also send to IndexNow".** A checkbox when starting a Search Console indexing job. At once it
  creates a separate `indexnow` job with the same URLs.
- **FR-INX-8. Crawler Hints.** It has no API. The preview lists the job's zones, each with a link to its
  caching settings in the dashboard [U-31], and one line on what Crawler Hints does: HTML is reported only
  with a Cache Rule. The IndexNow guide has a paragraph on it.
- **FR-INX-9. Taking it back.** Settings has "Remove from Cloudflare". It asks for confirmation, showing the
  counts, then deletes:
  - the routes `*/<key>.txt` of our Worker, in every zone the connections see;
  - our Worker, in each account where no route points to it any more.

*Acceptance:*
- **On mocks:**
  - grouping by host and the 10,000 cap;
  - the skip reasons;
  - the Worker by name: 404 → create and deploy; ours → nothing; someone else's → refused;
  - routes: reuse, taken, create;
  - the check;
  - every IndexNow answer;
  - a token made from a key, with and without the Workers groups;
  - the removal.
- **Live** (the maintainer's go-ahead, a test host): U-30, then one real submission answered 200 or 202.

## 7. Data and storage

| What | Where | Survives a restart |
|---|---|---|
| Jobs, items, logs | IndexedDB `webmaster-tools`, stores `jobs` (index `createdAt`), `items` (indexes `jobId`, `nextAttemptAt`, `status`) | yes |
| Settings, the own client's client ID (no ID — the built-in client, FR-AUTH-6) | `storage.local` (non-secret, NFR-SEC-3) | yes |
| Google accounts (`google:<sub>`: refresh token, email, label), client secret | IndexedDB `webmaster-tools`, store `secrets` (ADR-0003, ADR-0004) | yes |
| Cloudflare connections (`cf:<id>`: token, account ID, label) | IndexedDB `webmaster-tools`, store `secrets` (ADR-0004) | yes |
| Namecheap connections (`nc:<user>`: API key, label, IPv4; FR-SET-3c, ADR-0016) | IndexedDB `webmaster-tools`, store `secrets` | yes |
| Logins vault (FR-VAULT, ADR-0017) | IndexedDB `webmaster-tools`, store `secrets`: key `vault` (the container: every entry in one AES-256-GCM block under the DEK, the DEK wrapped by the Argon2id key) and `vault-meta` (wrong tries in a row, the last try, auto-lock; kept when the vault is deleted) | yes |
| The vault's unlocked DEK (FR-VAULT-2, FR-VAULT-4) | `storage.session`, key `vault` (trusted contexts only); Firefox MV2 — background memory | no (a browser restart locks) |
| Google access token | background memory only | no |
| Indexing session (FR-IDX-9a, ADR-0008) | IndexedDB `webmaster-tools`, store `secrets`, key `indexing-session` (read-write in one transaction; the content script does not read it) | yes (a session without heartbeats counts as abandoned) |
| "Validate fix" requests (FR-IDX-12, ADR-0010) | IndexedDB `webmaster-tools`, store `secrets`, key `validation-guard` (property + reason pair → time; written before the click; records older than 30 days are removed on the next write; survives job deletion) | yes |
| Cloudflare limit marks (ADR-0007) | IndexedDB `webmaster-tools`, store `secrets`, keys `zones-created:<connectionId>`, `zone-activation:<zoneId>` (survive job and connection deletion) | yes |
| Navigation mark to the reason page (ADR-0010) | `sessionStorage` of the GSC tab, key `wmt-validate` (time, account `/u/<N>/`, job ID; removed on the next content script start; not valid after 60 s) | until the tab is closed |
| Panel theme | the panel's `localStorage`, key `wmt_theme` | yes |
| Welcome page shown (§8) | `storage.local`, key `welcomeSeen` (not in the backup) | yes |
| Help button shown (§8) | `storage.local`, key `helpHinted` (not in the backup) | yes |
| Quota reminders given (FR-IDX-8a) | `storage.local`, key `quotaReminded` (job ID → the quota stop reminded; deleted jobs' markers dropped; not in the backup) | yes |
| Backup file (FR-SET-6, ADR-0011: Google client, Cloudflare and Namecheap connections, settings, the vault container as stored — encrypted with a password) | the user's disk, wherever they saved it; the extension does not keep it | — |
| `storageFull` flag | `storage.local` if the write succeeded; otherwise background memory | restores itself: see FR-JOB-6 |

- IndexedDB is versioned by `DB_VERSION` (`onupgradeneeded`); migrations are "version N → N+1"
  functions with tests. Settings in `storage.local` are read with defaults filled in, without a version.
- Job: `id`, `kind`, `control`, `createdAt`, `updatedAt`, `total`, `params` (Google account
  `google: {sub, email}`, property, reason, Cloudflare connection, etc.; the panel expands the sitemap
  template into addresses before the job is created), `validation` (FR-IDX-12: `state`, `at`, `tabId`,
  `offerId`, `detail`).
- Item: `id`, `jobId`, `kind`, `input`, `status`, `step`, `failedStep`, `attempt`, `nextAttemptAt`,
  `deadlineAt`, `leaseId`, `leaseUntil`, `resume` (status and `nextAttemptAt` before the Google
  sign-out, FR-AUTH-5), `authMark: 'block'` (signed out of Google while a step was under way: the commit
  parks the unfinished result), `googleMark` (Google sign-in fixed while a step was under way: the ID of
  that lease — its late `blocked_google` turns into a retry; also for a lease that outlived its term),
  `cfMark` (the same for a saved Cloudflare connection), `result` (TXT value, CF record
  id, sitemap status …),
  `log[]` (FR-JOB-2).

## 8. Interface (side panel)
Tabs in the order of work (maintainer decision, 2026-12-16): **Connections · Domains · Sitemap ·
Indexing · Jobs · Find · Settings** (FR-SET-4 is its own tab; it used to be a block of "Connections";
"Find" — FR-FIND, 2026-12-22, a reference tool, so after the work tabs).
- The panel opens by state: if there is a job that is running or waiting for a decision (not `done`,
  `done_with_errors`, `cancelled`), or a job that changed in the last 24 h (the job itself or any of its
  items) — "Jobs"; otherwise,
  if nothing is connected (no Google account and no Cloudflare connection) — "Connections"; otherwise —
  "Domains". If the state could not be read — "Jobs". A tab the user picked while this was being worked
  out is not overridden.
- While Google is not connected, Domains and Sitemap show a hint with a link to "Connections";
  Indexing works without sign-in. With several Google accounts, Domains and Sitemap start with an account
  choice (by label); a job card shows the account's email as of the job's creation.
- "Connections": the lists of what is connected and the "Add connection" button with a menu of types →
  a wizard in a drawer (FR-SET-1/2); next to it, "Export" and "Import" of a backup (FR-SET-6).
- Entering a list → preview (how many recognised, invalid lines, already existing, matching to
  properties) → "Start job".
- An item's entry in the drawer is compact, in one column the width of the panel: the title is the item
  on one line (a URL inside its property — without the scheme and host: the property is named in the
  drawer's subtitle or in the entry itself; a long path is shortened at the start, so the end — the last
  segment — stays visible; the full URL is a link that can be opened and copied); the status — only if
  the log does not say the same in its last entry; the log — all entries, one per line: a short time (the
  date — on the first entry and when the day changes; entries from today alone have none) and the
  outcome in locale words (the code if there is no word), with the error text next to it. Decisions on
  "outcome unknown" in the drawer are small buttons. The CSV (FR-JOB-3) stays complete: ISO time, step,
  code.
- The job screen: counters by status, items with a status filter (a drawer, one entry per item), control
  buttons (including "Retry errors" — FR-DOM-5 for every kind), CSV; the panel refreshes after every
  completed step.
- States that need action (`blocked_google`, `blocked_cf`, `interrupted`,
  `outcome_unknown`, `storageFull`) — a banner above the list on the "Jobs" tab, with one fix button
  (except `storageFull`, see below). `blocked_google` — a banner per account ("Sign in to <email> again",
  how many items are waiting), the "Sign in again" button starts sign-in to exactly this account
  (FR-AUTH-4), and after sign-in the items continue by themselves. `blocked_cf` — one banner (how many
  items are waiting), the "Open Connections" button switches to the "Connections" tab; the items continue
  when a connection is added or updated (and so does a step that was running at that moment with the old
  token). A banner lives as long as its cause: a refresh changes only its text (a sign-in in progress,
  its error and the focus are kept); the text is announced to a screen reader when it changes, and the
  button is tied to its banner. `storageFull` is the exception with no button: the user chooses what to
  delete with the "Delete" buttons on the jobs below (FR-JOB-6).
  `interrupted`, `outcome_unknown` — from M6. (`ui_changed` has no banner: it shows as the item's error
  text and in the indexing tab's status.)
  Two more banners per domains job (maintainer decision, 2026-12-19: a needed manual TXT record was not
  visible without opening "Items"): with `manual_dns` — "<job date>: add the TXT record by hand — N", the
  "Show records" button opens the job's drawer filtered to `manual_dns`; with `waiting_dns` and reason
  `ns_pending` — "<date>: change the nameservers at the registrar — N", a "Show nameservers" button
  (filter `waiting_dns`).
- **"Waiting for you"** — one pure function for the panel and the badge (`src/shared/jobs/attention.ts`).
  Categories: a `manual_dns` item — a TXT by hand; `waiting_dns` with `ns_pending` — NS at the registrar
  (`waiting_dns` with `zone_limit` is not counted: it goes on by itself once a pending zone is active, and
  that zone's item is the one counted);
  `blocked_google` — Google sign-in; `blocked_cf` — a Cloudflare connection; an `outcome_unknown` item —
  a decision; a fix validation in `due` or `outcome_unknown` — a decision (one per job); an `interrupted`
  job — resume (one). For a cancelled job — only the decisions on unknown outcomes (its card and banner
  accept them after cancelling too); for a paused one — everything counts (a pause
  does not extend the FR-DOM-4 limit, and the banners speak of them too). The job summary
  (`JobSummary.needs`) carries these numbers.
- **The badge on the extension icon** (maintainer decisions, 2026-12-19: "action only"; on the same day —
  show that work is going on when the side panel is closed, for indexing). In order:
  - **indexing is running** — `…` on the brand orange (`#BF3A0D`, `--accent` of the light theme).
    Running means an indexing job that is not paused (`control: active`) and has a session
    (`JobSummary.live`, including the pause between URLs) or a "Validate fix" click under way
    (`validation: requesting`, FR-IDX-12). It ranks above "waiting for you" (maintainer decision,
    2026-12-19): a session lasts minutes, while waiting (a TXT record) lasts days, and otherwise the
    indicator would never show at all. Other jobs (domains, sitemaps) do not show "work in progress": they
    run by themselves, for days. If the storage is full, nothing runs (FR-JOB-6), even if a session record
    is left (deleting it is a write too);
  - otherwise the text `N` — the sum of "waiting for you" over all jobs (over 99 — `99+`), the background
    in the "attention" tone (`#8A5600`). `!N` read as "11" (seen in Firefox, 2026-12-19) — the number
    stands alone;
  - otherwise, if the storage is full (FR-JOB-6) — `!` ("attention" background); otherwise — empty.

  The icon's tooltip: "Webmaster Tools", then lines — "requesting indexing: X of Y" (X — URLs with an
  outcome, Y — all URLs of the job) for each running one, and "waiting for you: …" by category with
  numbers; without them — the extension's name. The badge is browser-wide (not per tab): Chrome/Edge —
  `action`, Firefox (MV2) — `browserAction`. It is recomputed on background start, after every job change
  (including every indexing session event) and after panel messages that change jobs or sign-in (no more
  than once a second); the badge stores nothing — its source is the jobs in IndexedDB. If the GSC tab
  crashed without closing, `…` stays until the abandoned session check (FR-IDX-9a, up to ~4 min), then
  gives way to a number ("resume").
  *Acceptance:* tests of the "waiting for you" function — one per category, and the exceptions; the badge
  text (0, 1, 99, 100, storage only, indexing running — also together with "waiting for you" and storage),
  colour by state, tooltip, Firefox; live in Chrome and Firefox — a domain without a zone gives `1` and a
  banner, cancelling the item clears the badge; indexing with the panel closed gives `…` (with the
  maintainer's consent — it is a real run in their GSC).
- **A `manual_dns` item entry** — the first line is the hint "Add this TXT record at the domain's DNS host
  — we check it ourselves until <deadline>" (`deadlineAt`); fields "Name" (the domain; for the root at
  the host — `@`), "TXT value" with copying, "Next check" (`nextAttemptAt`). Above the entries of a
  domains job with `manual_dns` — the "Copy all TXT records" button: zone file lines
  `<domain>. IN TXT "<value>"` for all such items of the job (not only those the filter shows), one line
  per item.
- **Copying.** Values the user carries over into another interface — the TXT value, each NS for the
  registrar (one per line: at the registrar these are separate fields), the Google client's redirect
  URI — sit next to a "Copy" icon button (the pattern of the sibling extensions). A click puts the value
  on the clipboard; for 1.6 s the icon changes to "done" and the button's caption to "Copied"; if the
  browser refuses — "Could not copy". The button's caption names what is copied. CSV — unchanged (NS
  separated by commas).
- **Messages.** The outcome of an action, and whatever blocks the next step, is a message in the 301-ui
  form (`.panel.panel--compact.panel--{tone}`: a neutral backing, the tone in the border, a stripe on the
  left and a light fill; text in the main colour, AA in both themes), not a muted line lost among the hints
  (maintainer decision, 2026-12-15: "Found: 51 URLs" got lost). Tones: *success* — a sitemap read with no
  losses, a job created, settings saved, all ticked items cancelled/retried; *attention* — a load with
  losses (files with errors, truncation, invalid `loc`, nothing found), no suitable Search Console tab,
  over the limit, some of the ticked items changed, Cloudflare connection warnings; *note* (neutral: the
  palette has no blue, and the brand orange reads as an alarm) — the property of the active tab, the
  number of domains to start. Errors (`.error`) — the same recipe in the error tone. Counters while
  typing and selecting stay muted lines. Job banners — unchanged.
- **Welcome page** (`welcome.html`, maintainer decision 2026-12-16: as other extensions do). A browser tab
  that the background opens by itself once per profile: on install, and for those who installed the
  extension earlier — on the first update (the `welcomeSeen` flag in `storage.local`; without it,
  reloading a temporary build, which arrives as an `update`, would not show the page). If it did not open
  (a browser error), the flag is already written, and there is no second attempt. Contents:
  - header: logo, name, one line about the extension; an "Open the panel" button — the Chromium side
    panel (`sidePanel.open` in the page's window) or the Firefox sidebar (`sidebarAction.open`), right on
    the click: the browser opens the panel only in response to a user action. If it did not open — a hint
    "click the extension icon in the browser toolbar". The hint to pin the icon is always visible;
  - "Where to start" — the panel's tabs in the same order, with the same icons and names (one list shared
    with the panel in the code), each with a line on what to do there, and a link to the site's "How it
    works" guide in the browser's language; "Connections" has links to the
    webmaster.software guides "Google" and "Cloudflare" in the browser's language (as in the wizards,
    FR-SET-2);
  - "Your data stays in the browser" — one sentence and a link to the site's privacy policy in the
    browser's language.

  The Firefox sidebar does not open by itself on install (`open_at_install: false`): this page opens it.
  No new permissions: `tabs.create` of the extension's own page needs none. The page sends nothing to the
  background and does not read connections.
- **Uninstall page** (maintainer decision 2026-12-21, as debloat.click/uninstall/). The background sets
  `runtime.setUninstallURL` on every start (installs from before it get it with the update; the browser
  language may change): `https://ru.webmaster.software/uninstall/` for a Russian UI, otherwise
  `https://webmaster.software/uninstall/` (`uninstallPage`, the rule of the guide links). The address
  carries nothing about the user. The site page (not indexed, not in the sitemap) says what outlives the
  removal — Google access (revoked by the user at linked apps), Cloudflare tokens, the Search Console
  properties and their TXT records ([facts](research/uninstall-facts.md)) — links the GitHub issue forms
  and, with a store set, "Changed your mind?" with the store buttons. No permission needed.
- **Footer of the panel** (as in the sibling extensions, cloudflare-tools and debloat): "Powered by
  301.st · Rate ★" — the second link opens the reviews page of the build's own store, with that store's
  mark (Chrome Web Store in Chrome, Firefox Add-ons in Firefox; the addresses checked live 2026-12-24;
  Edge Add-ons in Edge since its listing went live, 2026-12-29 — the listing page itself, as Edge has no
  separate reviews page). A review belongs where the build's users install from. The site's store
  buttons carry the same marks (owner, 2026-12-24).
- **Help button** (1.1, maintainer decision 2026-12-27): a "?" in the header, before the theme button.
  - It is a link to the site page for the selected tab, in the panel's language (the guide-link rule,
    `helpPage` in `src/shared/links.ts`), opened in a new tab. The address carries nothing about the
    user. Its name says the tab: "Help: Indexing".
  - The pages: Indexing → `/guides/request-indexing/`; Sitemap → `/guides/submit-sitemap-to-google/`;
    Domains → `/guides/search-console-domain-verification/`; Connections, Jobs, Find, Settings → their
    section of `/guides/how-it-works/` (`#apis`, `#jobs`, `#accounts`, `#panel`).
  - These paths and anchors are fixed (`{#id}` headings, docs/site.md, Diagrams): a shipped version links
    to them.
  - **Once per profile** it blinks three times when the panel opens, to be noticed. The mark
    `helpHinted` in `storage.local` is written first, so it blinks once even if the panel closes at once.
    It is not in the backup.
  - With the system's "reduce motion" on there is no blinking, and the mark is written all the same.
    No permission is needed.
- All strings go through `_locales` (en, ru), no text in the code.
- Look: 301-ui patterns (buttons, drawers, fieldset with legend, listbox selector, icon sprite), colours
  derived from the logo, light and dark themes
  by the system setting or a button in the header (the choice is remembered), WCAG AA contrast —
  [palette](design/palette.md).

## 9. Non-functional requirements
- **NFR-SEC-1.** Secrets never reach logs, CSV, error messages or the console; the `Authorization`
  header is cut out of raw responses. The exception is the backup file (FR-SET-6): the secrets in it are
  only encrypted with the user's password. *Check:* a log/CSV test on mocks with tokens — no tokens; an
  export test — the file has no token or secret in plain text.
- **NFR-SEC-2.** No remote code, third-party scripts, analytics or telemetry; network access only to
  Google, Cloudflare, the exchange server `auth.webmaster.software` (only sign-in and token refresh of
  the built-in client, FR-AUTH-1b), `api.namecheap.com` (only with a Namecheap connection, FR-SET-3c,
  FR-DOM-12) and, on the user's action, their sites: the sitemaps (FR-IDX-2) and, for "Check URLs",
  the listed pages, each origin's `robots.txt` and the property's sitemap (FR-IDX-2b). *Check:* the
  FR-IDX-2 network filter tests (acceptance 6.5) + a search of the build for external URLs as an extra
  check.
- **NFR-SEC-3. Content script isolation.** Secrets (refresh token, client secret) are only in the
  extension's IndexedDB, which the content script does not see in any browser (ADR-0003). `storage.local`
  holds only non-secret data; where the browser supports it, it is additionally closed with
  `setAccessLevel(TRUSTED_CONTEXTS)` ([facts](research/extension-platform.md#storagelocal-and-content-scripts);
  Firefox — no, per MDN). The background
  accepts messages only from its own extension (`sender.id`), and from the content script only from the
  GSC origin and only indexing types; tokens and Google/Cloudflare API calls are not available to the
  content script. The content script reads nothing from the page beyond what FR-IDX needs, and sends
  nothing outside.
  *Check:* a message handler test — foreign types/senders are rejected.
- **NFR-SEC-4. client_secret.** PKCE — always. The secret field is shown: M1 (U-2, 2026-12-12)
  established that a Web client (the only type that accepts the Chromium redirect) does not exchange the
  code without `client_secret`. The field is a `password` field; after saving, the value is not shown
  (only "secret saved"); an empty field on save keeps the saved secret, and changing the client ID deletes
  it. This is the secret of **the user's own client** (ADR-0002,
  option B), stored per ADR-0003; for Desktop clients it is not confidential anyway
  ([facts](research/google-api-facts.md#oauth-in-the-extension)). The secret of the publisher's client
  (option A) never gets into the build: it lives only in a Worker secret of `auth.webmaster.software`
  (ADR-0014); the server adds it to the request and stores and logs nothing. *Check:* a search of the
  build — no `client_secret` value occurs in the code; the secret comes only from the settings.
- **NFR-PERM. Permissions per browser** (added together with the feature that needs them):

| Permission | Chrome / Edge (MV3) | Firefox (MV2) | Why |
|---|---|---|---|
| `storage`, `alarms` | permissions | permissions | data, the job "pulse" |
| `sidePanel` | permissions | — (`sidebar_action`) | UI |
| `identity` | permissions | permissions | Google sign-in |
| `https://www.googleapis.com/*`, `https://oauth2.googleapis.com/*` | host_permissions | permissions | Google API; token exchange, refresh and revocation |
| `https://auth.webmaster.software/*` | host_permissions | permissions | token exchange and refresh for the built-in client (FR-AUTH-1b; the server answers with CORS too, and the permission removes the dependency on CORS in Firefox MV2) |
| `https://api.cloudflare.com/*` | host_permissions | permissions | DNS zones and records (TXT, site records) |
| `https://search.google.com/search-console*`, `https://search.google.com/u/*/search-console*` | content script matches | content script matches | indexing (a second Google account — `/u/<N>/`) |
| `https://*/*` | optional_host_permissions, a specific origin requested by a button | optional_permissions [U-17] | FR-IDX-2; FR-IDX-2b; `https://api.namecheap.com/*` by the Namecheap wizard's buttons (FR-SET-3c) — never required: a new required host would turn the installed extension off until accepted |
| `http://*/*` | optional_host_permissions, the origins of the listed URLs requested by "Check URLs" | optional_permissions | FR-IDX-2b — never required, as above |
| `notifications` | optional_permissions, requested by the settings switch | optional_permissions | the quota reminder (FR-IDX-8a); never required — Chrome would disable the installed extension until the user accepts it ([permission warnings](https://developer.chrome.com/docs/extensions/develop/concepts/permission-warnings)) |

  *Check:* compare the built manifests of the three browsers with the table.
- **NFR-LIM. Limits** (two buckets per provider — per second and per minute): Search Console API ≤ 10/s and
  ≤ 150/min (the limit is 20/s and 200/min, [facts](research/google-api-facts.md#search-console-api-webmasters-v3));
  Site Verification — separately, the same values until clarified [U-11]; Cloudflare ≤ 4/s and ≤ 200/min
  (the limit is 1200 per 5 min, [facts](research/cloudflare-dns-api.md#limits)); Namecheap ≤ 40/min and
  ≤ 600/hour per connection (the limit is 50/min, 700/hour, 8000/day per key,
  [facts](research/registrars.md)). 429 → a pause per
  `Retry-After` or per FR-DOM-3. A limiter wait longer than 5 s is not "slept" in the worker (a timer does
  not keep it alive); instead it moves the step's `nextAttemptAt` without counting it as an error. The
  limits hold **within the worker's lifetime** (the window is in its memory): after a browser restart
  right after a burst of requests, a new worker may exceed the per-minute limit — an accepted risk,
  covered by the margin below the Google/Cloudflare limits and by 429 handling. *Check:* a limiter test
  on a 1000-item job with a fake clock; a deferral test.
- **NFR-REL.** A worker stop, a browser restart or computer sleep neither loses jobs nor creates
  duplicates (FR-JOB-5, FR-DOM-4, FR-IDX-7).
- **NFR-PERF.** The panel opens in < 1 s with 50 jobs × 1000 items; the table is drawn in portions.
  *Check:* a measurement on generated data in M7.
- **NFR-I18N.** Interface locales en, ru; the language follows the browser's. 19 more `_locales`
  (de, fr, es, es_419, pt_BR, pt_PT, it, nl, pl, tr, uk, ja, ko, zh_CN, zh_TW, id, vi, hi, ar) carry
  only `extName` and `extDescription`, for the store listings (owner, 2026-12-22): in those languages the
  browser falls back to en for every other key, and the pages' `lang` says `en` (`siteLanguage`).
  *Check:* a test that the keys of en and ru match; `test/store-listing.test.ts` for the others.
- **NFR-COMPAT.** The latest stable Chrome, Edge, Firefox; Firefox — the MV2 build from WXT.
- **NFR-A11Y.** Keyboard operation, visible focus, statuses not by colour alone. *Check:* a manual
  keyboard pass through the panel in M7.

## 10. Quality and testing
- **Unit (Vitest):** parsing of domains and URLs, sitemap/sitemap index parsing, CSV, URL → property
  matching, the sitemap template, the schedule and transitions of the domains pipeline, token refresh,
  the limiter, item leases, schema migrations, zone by domain, the message filter.
- **Integration (Vitest + a `fetch` mock):** the domains pipeline from `queued` to `done` and every row
  of the FR-DOM-3 tables; "the worker stopped mid-step" — a repeated pass creates no duplicates; the
  indexing loop on message mocks.
- **GSC automation:** a selector self-check on snapshots of GSC pages (anonymised — the rules are in the
  internal plan, M1) + a manual checklist on a real property with the maintainer's consent.
- **Gate:** `pnpm check` is green; the pre-push hook runs lint, typecheck, build, test.

## 11. v1 acceptance
v1 is accepted when, in Chrome, Edge and Firefox on `pnpm build*` builds, the following pass:
1. Sign-in, browser restart, sign-out (FR-AUTH).
2. S1 on 3–5 of the maintainer's test domains, including a domain outside Cloudflare (FR-DOM).
3. S2 on these properties (FR-MAP).
4. S3 on 3–5 URLs with the maintainer's consent, plus closing the tab mid-job (FR-IDX).
5. The CSV of each kind opens in Excel/LibreOffice without garbling Cyrillic.
6. The checks of every NFR in section 9.
7. All automated tests of sections 6 and 10 are green.

## 12. Register of unconfirmed facts
No code is built on an item until it is closed. An item is closed by a step of the plan; the result is
added to `docs/research/`.
The M3 sign-in code does not depend on the answers to U-1/U-2: the redirect comes from
`identity.getRedirectURL()`, the client secret is an optional parameter, and the user chooses the client
type. A live sign-in only after M0 (the builds load in the browsers, a permanent extension ID) and M1.

| ID | What is unknown | Where it matters | Closed by |
|---|---|---|---|
| U-1 | Which Google client type accepts each browser's redirect. **Chromium closed 2026-12-12:** a Web client — yes, Desktop — `redirect_uri_mismatch` ([facts](research/google-api-facts.md#oauth-in-the-extension)). **Firefox closed 2026-12-15 live:** Firefox 161, a temporary extension (`gecko.id` permanent), the same Web client — with the Firefox redirect URI (`getRedirectURL`, wizard step 4) added to the client, sign-in to a Google account succeeded; the Cloudflare connection survived a Reload | FR-AUTH-1, FR-SET-2 | closed |
| ~~U-2~~ | ~~Code exchange with PKCE without `client_secret`~~ — **closed 2026-12-12**: a Web client without the secret → `invalid_request: client_secret is missing.`; the secret field is needed (NFR-SEC-4, [facts](research/google-api-facts.md#oauth-in-the-extension)) | FR-SET-1 | — |
| U-3 | Scope sensitivity; whether "In production" without verification lifts the 7-day token lifetime. **Partly 2026-12-17:** the console classed all four scopes of the publisher's client (`webmasters`, `siteverification.verify_only`, `openid`, `userinfo.email`) as non-sensitive; in Testing a token lives 7 days (except for a set of only name/email/profile), and Production without scope verification needs only brand verification ([facts](research/auth-relay.md)). **Closed 2026-12-18:** the client is in Production, the brand verified and published; Verification Center: no data access verification needed (no sensitive scopes). Per the documentation, the 7-day lifetime applies only to Testing | FR-SET-2, FR-AUTH-3, FR-AUTH-1b | ADR-0014 stage 7 |
| ~~U-4~~ | ~~The prefix in the `getToken` value; quotes in the Cloudflare `content`~~ — **closed 2026-12-12**: the value already has the `google-site-verification=` prefix and goes into the TXT as is; Cloudflare accepts and returns `content` without quotes ([Google](research/google-api-facts.md#site-verification-api--domain-verification-through-dns-txt), [CF](research/cloudflare-dns-api.md)) | FR-DOM-3 `dns` | — |
| ~~U-5~~ | ~~The `webResource.insert` response when the TXT is not visible yet~~ — **closed 2026-12-12**: `400`, `reason: badRequest`, `message: "The necessary verification token could not be found on your site."`; the `reason` is generic — we recognise it by `400` + `message` | FR-DOM-3 `verify` | — |
| ~~U-6~~ | ~~Whether `sites.add` is needed after verification through the API~~ — **closed 2026-12-12** (live, on a test domain): after `insert` 200 the property is not in `sites.list` even after 30 s; `sites.add` → 204, `siteOwner` at once; a repeated `sites.add` → 204 | FR-DOM-3 `add` | — |
| ~~U-7~~ | ~~Whether `siteFullUser` can submit sitemaps~~ — **closed 2026-12-11** by the GSC permissions table: Full user — yes ([facts](research/google-api-facts.md#search-console-api-webmasters-v3)) | FR-MAP-1 | — |
| ~~U-8~~ | ~~How the property is encoded in the GSC page URL~~ — **closed 2026-12-13**: `resource_id` = `encodeURIComponent(siteUrl)` (`https%3A%2F%2Fhost%2F`, `sc-domain%3Ahost`); the URL inspection address has an opaque `id`, inspection only by typing into the field ([facts](research/gsc-ui.md#u-8-the-property-in-the-page-address--closed)) | FR-IDX-3 | — |
| U-9 | Whether structural selectors are enough or texts are needed; what depends on the language. **The inspection page closed 2026-12-13**: the en/ru structure is the same, `role`/`jscontroller` suffice, the outcome is read by the icon ([facts](research/gsc-ui.md#u-9-selectors-and-language--closed-for-the-inspection-page)). Open: the dialog after the request (together with U-10) | FR-IDX-4 | M6 (live run) |
| U-10 | The look of the quota and success messages; the quota size (maintainer: ~10/day per account, undocumented). **Success captured 2026-12-13** (one request, with consent): the "Indexing requested" dialog with the `check_circle` icon, ~11 s after the click ([facts](research/gsc-ui.md#request-indexing-u-10-live-run-2026-12-13)). **Quota captured 2026-12-13** (a panel run with consent, en-GB and ru): the alert "Quota exceeded" / «Квота превышена» with the `error_outline` icon — after a live URL inspection, on submit; on the test property the refusal came on the 12th request of the day — so no fewer than 11, unless the maintainer had requested some by hand ([facts](research/gsc-ui.md#quota-live-panel-run-2026-12-13)). **Success in the Russian interface — 2026-12-15** (5 URLs on a test property, all `requested`, 9–14 s per URL). **The US English title — 2026-12-20** (`lang=en`, a new test account): "Quota Exceeded" with a capital E, the same markup; it was not recognised (`outcome_unknown`, job `interrupted`) until added to the captured titles. The quota came after 10 requests on the property that day. Open: the dialogs of other errors; whether the quota is per property or per account; when it resets | FR-IDX-5, FR-IDX-8 | M6 (first real run) |
| U-11 | Site Verification API quotas | NFR-LIM | M1 (project quotas in Cloud Console) |
| ~~U-12~~ | ~~`openid email` in one consent with `webmasters`/`siteverification`; where to get the email~~ — **closed 2026-12-12**: works, the email comes from the `id_token` ([facts](research/google-api-facts.md#oauth)) | FR-AUTH-2 | — |
| ~~U-13~~ | ~~The code exchange and token revocation endpoints~~ — **closed 2026-12-11** ([facts](research/google-api-facts.md#oauth-in-the-extension)): `accounts.google.com`, `oauth2.googleapis.com` | FR-AUTH-1/5, NFR-PERM | — |
| U-14 | Firefox: the minimum `alarms` period, behaviour after a restart, `storage.session` in MV2 (per BCD — since Firefox 115, [facts](research/extension-platform.md#storagesession); to be checked live) | background architecture (the CF token no longer lives there — ADR-0004) | M1 |
| ~~U-15~~ | ~~Cloudflare filter names `name.exact`/`content.exact`~~ — **closed 2026-12-11** verbatim: `name`/`content` are synonyms of `name.exact`/`content.exact`, case-insensitive ([facts](research/cloudflare-dns-api.md#finding-a-record)) | FR-DOM-3 `dns` | — |
| ~~U-16~~ | ~~The `sitemaps.list` response fields~~ — **closed 2026-12-11**: `lastSubmitted`, `isPending`, `errors`, `warnings` ([facts](research/google-api-facts.md#search-console-api-webmasters-v3)) | FR-MAP-3 | — |
| U-17 | Firefox: requesting `optional_permissions` with an origin pattern in MV2 from the sidebar (the manifest key confirmed by MDN 2026-12-13, [facts](research/sitemap-loading.md#permission-for-the-sitemaps-site-firefox-mv2)). (`setAccessLevel` — closed 2026-12-11: Firefox does **not** have it, [facts](research/extension-platform.md#storagelocal-and-content-scripts)). **Firefox closed 2026-12-15 live:** Firefox 161, "From a sitemap" → a test site's `/sitemap.xml` — one site permission request, 51 URLs | FR-IDX-2 | closed |
| U-18 | Whether the extension's IndexedDB and `storage.local` share a quota (Chrome, Firefox). **Closed 2026-12-15 by experiment in Edge 158 and Firefox 161:** separate — IndexedDB filled up to the last kilobyte of the quota, after which `storage.local` still accepts both the flag and 1 MB ([facts](research/extension-platform.md#indexeddb-and-storagelocal-quota-u-18-2026-12-15)) | FR-JOB-6 | closed |
| U-19 | Whether the Search Console API reports quota/rate overruns with a 403 (not a 429). Currently any Google 403 → `failed: google_permission` (retried with the "Retry errors" button); if quota comes as 403 — tell them apart by the reason in the response body | FR-MAP-4, FR-DOM-3 | M1 |
| U-20 | Whether a Global API Key (`X-Auth-Email` + `X-Auth-Key`) creates an account token and deletes it — the create/delete pages mention only Bearer; the IDs of the `Zone Read` / `DNS Write` groups were taken from another project ([facts](research/cloudflare-dns-api.md#global-api-key--account-token-2026-12-12-adr-0005)) | FR-SET-3a | partly closed 2026-12-12: token creation with the key, Zone Read and DNS Write (a TXT in a test zone) confirmed live; deletion with the key — not yet checked |
| ~~U-21~~ | ~~Zone found but not `active`~~ — **decided 2026-12-12**, [ADR-0006](decisions/0006-inactive-cloudflare-zones.md): `pending` — create the TXT and wait for the NS change (checking only the zone); `moved`/`partial`/`secondary` — straight to `manual_dns` with the reason | FR-DOM-2/3/4 | — |
| U-23 | The `POST /zones` responses to the limits (25 per 10 min; "more pending than active") and to "already exists" (`1061` — from Cloudflare Tools). **Partly closed 2026-12-20 live:** a new account with one pending zone answers HTTP 429 with code `1118` "You have exceeded the limit for adding zones. Please activate some zones." → reason `zone_limit`; the next zone was accepted once the first one's NS were switched at the registrar. Still open: the 25-per-10-min answer and `1061` | FR-DOM-9 | a bulk run past 25 domains |
| U-24 | The ID of the `Zone Edit`/`Zone Write` permission group (not in the documentation); whether `permission_groups` accepts a Global API Key; whether a token on "all zones of the account" with `Zone Edit` creates a zone **Closed 2026-12-15 live:** the key created an account token with the `Zone Edit` group found by name (no warning), and that token created a zone in an empty account | FR-SET-3a, FR-DOM-9 | closed |
| U-25 | Maintainer's observation: in bulk, zones were added only with a key; with a token — one at a time or about as many as the domains in the account; the documentation says 25 per 10 min with a token | FR-DOM-9 | the first live run |
| U-26 | The bunny API request limit (not published) and the limits of `POST /dnszone`; whether bunny checks the NS of a root domain (for a subdomain test zone, `NameserversDetected` did not change) | FR-SET-3b, FR-DOM-11, NFR-LIM | the first live run with the maintainer's domain |
| U-27 | Namecheap's answer to a request from an IPv4 off the whitelist (code, text, whether it names the address): the docs list `1011150` "Parameter RequestIP is invalid"; every whitelist-class code is shown with the IPv4 to add. Also: whether `/cdn-cgi/trace` on `api.namecheap.com` stays (it is Cloudflare's, in front of Namecheap; the IPv4 field is the fallback) | FR-SET-3c | a check from a network whose IPv4 is not whitelisted |
| ~~U-28~~ | ~~Whether `https://dash.cloudflare.com/<account ID>/<zone>` opens the zone~~ — **closed 2026-12-30** by the maintainer's live check in the dev build: the link opens the zone (what a login without that account sees was not part of the check). Cloudflare documents only account pages, `dash.cloudflare.com/?to=/:account/home`, `…/domains/overview` ([find-account-and-zone-ids](https://developers.cloudflare.com/fundamentals/account/find-account-and-zone-ids/), read 2026-12-22) | FR-FIND-6 | a live check in the dev build before release; if it fails — the account's domains page |
| U-29 | The real rows of `domains.dns.getHosts` for a domain on Namecheap's DNS: entities in `TXT`, trailing dots on targets, whether `EmailType` and the MX of forwarding or Private Email are returned, `SRV` rows, and the records of a newly bought (parked) domain. The docs show only an `A` example; ADR-0018 p. 4 holds every unknown form | FR-DOM-12 | the first live run on a domain on Namecheap's DNS |
| U-22 | Whether Cloudflare accepts creating a record in an `initializing` zone (setup in the dashboard not finished) — ADR-0006 treats it as `pending`; checked neither by documentation nor live. **2026-12-15:** in a `pending` zone (created by a job, NS not yet changed) a TXT record was accepted; `initializing` itself has not come up yet | FR-DOM-3 `dns` | the first live `initializing` case |
| ~~U-30~~ | Workers through the API on a real account. **Closed 2026-12-24** ([facts](research/indexnow.md#live-check-2026-12-24-u-30-a-test-account-the-owners-go-ahead)): a route's `script` takes a Worker of the new API by its name; a route made by the API is fail closed by default (`request_limit_fail_open: false`); an account with no workers.dev subdomain accepts the first upload; the planned two-policy token (account: Workers Scripts Write; zones: Zone Read, DNS Read, Workers Routes Write; groups by name) is accepted; on a proxied hostname the key file is served (`200 text/plain`, the key) 2 s after the route is made, and a DNS-only hostname is not served (the `not_proxied` skip) | FR-INX-4 | — |
| U-31 | The dashboard address of a zone's caching settings (Crawler Hints); cf. U-28 | FR-INX-8 | a look in the dashboard |
| U-32 | In the Chrome side panel and the Firefox sidebar: whether a `fetch` of an `http://` URL is allowed at all (mixed content; Firefox HTTPS-Only mode — **Chrome: allowed, and an unresolved host is a fast `TypeError`, 2026-12-25**, [facts](research/sitemap-loading.md#checking-listed-urls-fr-idx-2b-2026-12-25)); what `redirect: 'manual'` gives (an opaque redirect: status 0, no `Location`) and what a host that does not resolve gives (a `TypeError`, told apart from a timeout); whether `http://*/*` as an optional host permission is granted per host the same way as `https`. **Chrome closed 2026-12-25 live:** the hosts granted in one prompt; a test property's 8 reason URLs gave `redirect` (opaque), `unreachable`, `no_content` and `ok` as curl did ([facts](research/sitemap-loading.md#checking-listed-urls-fr-idx-2b-2026-12-25)) | FR-IDX-2b | Firefox: the sidebar, before 1.1 |

## 13. Questions to the maintainer
- Test properties: which domains (in Cloudflare and outside it) and which GSC property may be used for
  the M1, M3–M7 runs.
- ~~Default limits~~ — accepted (2026-12-11); an indexing job takes up to 100 URLs.
- ~~The extra scopes `openid email` (FR-AUTH-2)~~ — answered: kept; a sign-in without `sub` is refused
  (FR-AUTH-2). Originally: only to show which account is signed in.
  Without them the panel would just show "connected". Default — keep them.
