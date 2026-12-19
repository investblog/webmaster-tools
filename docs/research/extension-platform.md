---
type: research
status: active
tags: [mv3, service-worker, alarms, storage, firefox, chrome]
project: webmaster-tools
---

# Extension platform: verified facts (2026-12-10)

What limits background work (hours of waiting for DNS, long queues). Every statement comes with a
documentation page read on 2026-12-10. **UNCONFIRMED** — not found; to be checked on a build.

## Service worker (Chrome, MV3)
- It stops after **30 s of inactivity**; an event or an extension API call resets the timer. Also when a
  single event takes longer than 5 min to handle, or a `fetch()` response takes longer than 30 s.
  <https://developer.chrome.com/docs/extensions/develop/concepts/service-workers/lifecycle>
- Consequence: queue state lives only in storage (IndexedDB / `storage.local`); the worker's memory is
  only a cache. The "1–2 minutes of a live URL test" wait cannot be held in the worker.

## alarms
- Minimum period — 30 s since Chrome 120 (1 min before).
  <https://developer.chrome.com/docs/extensions/develop/concepts/service-workers/lifecycle>,
  <https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/alarms/create>
- Whether they survive a browser restart: `persistAcrossSessions` (Chrome 150+, default `true`); before
  Chrome 150 the behaviour is unpredictable (paraphrase) — the documentation advises checking for the needed alarms
  at every worker start.
  <https://developer.chrome.com/docs/extensions/reference/api/alarms>
- Alarms do not wake a sleeping device; missed ones fire after wake-up, repeating ones — no more than
  once.
- Firefox: minimum period and behaviour after a restart — **UNCONFIRMED**.
- Consequence: the check schedule is stored as a "next attempt time" on each task; at worker start and on
  a single "pulse" alarm, overdue tasks are taken. No alarm per task.

## storage.local and content scripts
- `storage.local` is **available to content scripts by default**; to restrict it —
  `storage.local.setAccessLevel({accessLevel: 'TRUSTED_CONTEXTS'})` (values `TRUSTED_CONTEXTS`,
  `TRUSTED_AND_UNTRUSTED_CONTEXTS`). `storage.session` is closed to content scripts by default.
  <https://developer.chrome.com/docs/extensions/reference/api/storage>
- **Firefox does not support `setAccessLevel`** (browser-compat-data: `StorageArea.setAccessLevel` and
  `session.setAccessLevel` — `"firefox": { "version_added": false }`, bug 1724754). The Chrome version
  for `storage.local` in BCD read ambiguously (96 or 140) — for us it is only extra hardening.
  <https://github.com/mdn/browser-compat-data/blob/main/webextensions/api/storage.json>, read
  2026-12-11. Consequence — secrets are not kept in `storage.local` (ADR-0003).
  <https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/storage/StorageArea/setAccessLevel>
- IndexedDB opened from a content script belongs to the page's origin, not to the extension (a general
  property of the web platform) → a content script saves extension data only through the background.

## IndexedDB and `storage.local` quota (U-18, 2026-12-15)
- **Experiment (Chromium and Firefox): the quotas are separate.** A throwaway probe (not in the
  repository) fills the extension's IndexedDB with random bytes to the last kilobyte of the quota — in
  chunks of 2 MB, then 256 KB, 16 KB, 1 KB, each until `QuotaExceededError` (a new connection after each
  refusal) — and only then writes a small value (the FR-JOB-6 flag) and 1 MB to `storage.local`.
  - *Edge 158* headless, temporary profile, `edge-mv3` build with a probe page; the quota of the
    `chrome-extension://<id>` origin lowered to 40 MB (CDP `Storage.overrideQuotaForOrigin`). IndexedDB —
    40,864 KB; both writes to `storage.local` — `ok` (`getBytesInUse` ≈ 1 MB); `estimate().usage` is the
    same before and after the write (41,956,567), `usageDetails` holds only `indexedDB` and
    `serviceWorkerRegistrations`; 4 KB into IndexedDB after that — `QuotaExceededError` again.
  - *Firefox 161* (Portable), headless, `-no-remote`, temporary profile, storage limit lowered with
    `dom.quotaManager.temporaryStorage.fixedLimit` = 100,000 KB → group quota 20,480,000 bytes; the
    `firefox-mv2` build installed temporarily through WebDriver BiDi `webExtension.install`; the probe
    runs in a copy's background (BiDi does not open `moz-extension://` pages), the result is POSTed to a
    local port. IndexedDB — 19,745 KB, `usage` 20,476,844 of 20,480,000; both writes to
    `browser.storage.local` — `ok`, `usage` unchanged; 4 KB into IndexedDB — `QuotaExceededError`. (In
    Firefox `chrome.storage.*` without a callback returns no promise — the probe uses `browser.*`; the
    extension code goes through `wxt/browser`.)
  - The first version of the experiment (2026-12-15, 2 MB chunks) did not prove this: after the refusal up
    to 2 MB could remain below the quota, and a 1 MB write would have fit even with a shared quota.
    Conclusions come only from the precise experiment.
  - Conclusion: the `storageFull` flag is written when the IndexedDB quota is exhausted and survives a
    restart in both browsers. If the disk runs out of space, both may refuse — then the flag is held in
    the background's memory, as the spec says.
- Chrome's documentation gives `storage.local` its own limit: "QUOTA_BYTES 10485760… This value will be
  ignored if the extension has the `unlimitedStorage` permission" — and does not say whether it is part
  of the origin quota. <https://developer.chrome.com/docs/extensions/reference/api/storage>
- MDN on Firefox: "the amount of data an extension can store is subjected to the same storage limits as
  applied to IndexedDB databases" — the same *rules*, but not a shared *count* with the extension's
  IndexedDB; the experiment above shows a separate count.
  <https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/storage/local>

## Clipboard: "Copy" buttons without the `clipboardWrite` permission (2026-12-15)
- MDN: "The methods are available from a secure context but only function after the extension's user
  performs transient activation. However, with the "clipboardWrite" permission, transient activation
  isn't required." — writing on a click needs no permission (Firefox; for Chrome the page implies the
  same for extension pages). <https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/Interact_with_the_clipboard>
- Chrome's permission list is silent about `navigator.clipboard` and the user gesture
  (<https://developer.chrome.com/docs/extensions/reference/permissions-list>), so it was checked by
  experiment: Chrome 159, the extension's panel page without `clipboardWrite`, a click on a "Copy" button
  → `writeText` succeeded (`ok`), the button showed "Copied". No permission was added to the manifest
  (NFR-PERM unchanged). Reading the clipboard (`readText`) is another matter: Chrome asks the user; the
  extension does not need it.

## Host permissions at run time (Chromium)
- Hosts that become known only at run time: declare `"https://*/*"` in `optional_host_permissions`, then
  call `permissions.request({origins: [...]})` **inside a user gesture** (a click handler).
  <https://developer.chrome.com/docs/extensions/reference/api/permissions>
- Firefox MV2: the counterpart is `optional_permissions` with an origin pattern (MDN,
  [facts](sitemap-loading.md#permission-for-the-sitemaps-site-firefox-mv2)); the request from the side
  panel — check live (U-17; closed live in Firefox 161 on 2026-12-15, per the spec).

## storage.session
- In memory only, cleared when the browser closes; not available to content scripts by default.
  <https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/storage/session>
- Firefox — since version **115** (browser-compat-data `storage.session`: `"firefox": {"version_added": "115"}`,
  with no notes about MV2/MV3; Chrome — 102). MDN: "By default, it's not exposed to content scripts",
  "When the browser stops, all session storage is cleared". Read 2026-12-11. Check live that it works in
  the MV2 build (U-14); in case the API is missing — a fallback in the background's memory.
- Chrome: "The storage is cleared if the extension is disabled, reloaded, updated, and when the browser
  restarts"; closed to content scripts by default.
  <https://developer.chrome.com/docs/extensions/reference/api/storage>
- Consequence (ADR-0003, 2026-12-11): the Cloudflare token goes straight into `storage.session` —
  encrypting it with a key kept in the same `storage.session` adds nothing; the vault from
  `cloudflare-tools` is not carried over.

## A stable ID in Chromium: the `key` field (2026-12-11)
- "This value maintains the unique ID of an extension, or theme when it is loaded during development."
  The documentation advises taking the key from the store's Developer Dashboard (upload a package without
  publishing → Package → View public key) — then the development ID matches the store ID.
  <https://developer.chrome.com/docs/extensions/reference/manifest/key>
- How the ID is derived from the key the page **does not say**. We compute it as SHA-256 of the DER key,
  the first 32 hex digits, written as the letters a–p, and checked it by experiment: the `dist/edge-mv3`
  build loaded into Edge 158 (headless, `--load-extension`) got exactly the predicted ID. Chrome 158
  (branded build) in the same experiment did not load the extension from the command line even with
  `--disable-features=DisableLoadExtensionCommandLineSwitch` — an automated extension test in branded
  Chrome cannot be set up this way; Edge 158 accepts `--load-extension`. In Chrome the ID is seen through
  the redirect URI on the Connections tab.
- Our own key rather than the store's — decision of 2026-12-11, consequences in
  [ADR-0002](../decisions/0002-google-oauth-client.md#fixed-extension-id-2026-12-11).
  **Since 2026-12-16 — the store's key:** a draft in the Chrome Web Store, item ID
  `iddcaknmbnpcnjoabjkpfjngfjghhgao`; the same ID computation from its key gave exactly this ID.
- **Edge Add-ons and `key` (2026-12-17):** Partner Center rejects a package with `key`: "Package
  Validation Errors: The manifest shouldn't contain the key field." Microsoft's documentation says
  nothing about this, about the ID issued, or whether the draft's key is visible
  (<https://learn.microsoft.com/en-us/microsoft-edge/extensions/publish/publish-extension>,
  <https://learn.microsoft.com/en-us/microsoft-edge/extensions/developer-guide/port-chrome-extension>);
  `identity` is supported in Edge, `getAuthToken` is not, `launchWebAuthFlow` instead
  (<https://learn.microsoft.com/en-us/microsoft-edge/extensions/developer-guide/api-support>).
  A package without `key` was accepted (2026-12-17); Partner Center shows the Store ID, the CRX ID and the
  item's public key (PEM), and computing the ID from that key gave exactly the CRX ID
  `ohafcgkbcdhohnlaolbahlbbemenhblk` — the same method as in Chrome.
- Firefox: the ID is set by `browser_specific_settings.gecko.id` (`webmaster-tools@301.st` since
  2026-12-17); the redirect `identity.getRedirectURL()` depends on it (seen on the Connections tab,
  Firefox 161, 2026-12-11).

## `tabs.onRemoved` without the `tabs` permission (ADR-0008, 2026-12-13)

- Chrome: "Most features don't require any permissions to use." The `tabs` permission unlocks only the
  `url`, `pendingUrl`, `title`, `favIconUrl` fields of the `tabs.Tab` object; `onRemoved` — "Fired when a
  tab is closed", arguments `(tabId, removeInfo)`, not a word about permissions.
  <https://developer.chrome.com/docs/extensions/reference/api/tabs>
- Firefox: "You can use most of this API without any special permission." The `tabs` permission (or host
  permissions) is needed for `Tab.url`, `Tab.title`, `Tab.favIconUrl`; `onRemoved` gives the id of the
  closed tab.
  <https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/tabs>,
  <https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/tabs/onRemoved>
- Neither has an explicit "onRemoved without permissions" sentence: an inference from the general rule.
  Check on a build together with the M6 content script (tab closed → job `interrupted`).

## Hidden-tab timers (ADR-0008, 2026-12-13)

- Chrome 88+: in a hidden page timers are checked "once per **second**"; "intensive throttling" — "The
  page has been *hidden* for more than 5 minutes", "The *chain count* is 5 or greater", "The page has
  been silent for at least 30 seconds", "WebRTC is not in use" → "the browser will check timers in this
  group once per **minute**". `setInterval` is a chain too ("each iteration is part of the *chain*").
  <https://developer.chrome.com/blog/timer-throttling-in-chrome-88>
- Firefox: "Firefox Desktop has a minimum timeout of 1 second for inactive tabs."
  <https://developer.mozilla.org/en-US/docs/Web/API/Window/setTimeout>
- Both pages are silent about extension content scripts; we assume the page's rules apply to it too (it
  lives in the page's event loop). Conclusion for FR-IDX-9a: a 15 s heartbeat in a background tab thins
  out to ~1/min; the abandoned-session threshold is 3 min. Check live (ADR-0008, "Consequences").
