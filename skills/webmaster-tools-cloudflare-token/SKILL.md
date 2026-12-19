---
name: webmaster-tools-cloudflare-token
description: Create a least-privilege Cloudflare API token (Zone Read + DNS Edit) for the Webmaster Tools browser extension by driving the Cloudflare dashboard in the user's signed-in browser, then have the user paste it into the extension and verify it. Use whenever someone wants Webmaster Tools to verify domains through DNS on Cloudflare, sees "No Cloudflare connections." in its Connections tab, asks which Cloudflare token or permissions the extension needs, or its token check fails.
---

# Webmaster Tools: Cloudflare API token

To verify many domains in Google Search Console, Webmaster Tools creates the verification TXT
records itself through the Cloudflare API. For that it needs an API token that can find the user's
zones and edit their DNS — nothing more. Not the Global API Key: a token limited to two
permissions can't touch anything else in the account. This skill builds that token in the user's
dashboard and leaves it in the extension.

**Shortcut — the user already has their Global API Key.** The extension accepts it in the token
field: it asks for the e-mail of that Cloudflare login, creates a token itself (`Webmaster
Tools <date>`, Zone Read + DNS Write on all zones of the account, no expiry, plus Zone Edit so it can
add new domains — when Cloudflare offers that permission; if not, the panel says the connection cannot
add domains) and keeps only that token, never the key. With several accounts it lets the user tick
which to connect. Offer this when
the user would rather not build the token by hand; they paste the key and e-mail themselves — the
key is a root credential, so it never passes through you either.

## What you need
- A browser-driving tool that acts in the user's **own, signed-in** browser (for example the
  chrome-devtools MCP attached to their Chrome, or Claude in Chrome). The user signs in to
  <https://dash.cloudflare.com/> themselves.
- Webmaster Tools installed in that browser.

## Ground rules (why they matter)
- **This is the user's real Cloudflare account.** Before creating the token, say what it will be
  able to do and ask the two choices below (zones, expiry); create it only after an explicit yes.
- **The token never passes through you.** Cloudflare shows it once, on the page after **Create
  Token**. Do not read, screenshot or copy it: the user copies it straight into the extension. If you
  read that page with a script, redact long strings first (anything of 24+ letters, digits, `_`, `-`).
- **Close the tabs you opened, never the browser.**

## Choices to ask the user
- **Zones.** "All zones from an account" — every current and future domain of that account is
  usable, the usual choice for bulk work. "Specific zone" — stricter, but each new domain has to be
  added to the token later. The token can never reach other Cloudflare accounts.
- **Expiry.** Cloudflare offers No expiration / 7 / 30 / 90 days / 1 year / custom. The extension
  keeps the token in the browser profile until the user removes it, so an expiring token means
  pasting a new one when it runs out. Removing it in the extension does not revoke it at Cloudflare.
- **Several Cloudflare accounts.** One token per account; repeat these steps in each and add every
  token to the extension with its own label. The extension finds the right token for a domain by
  its zone.

## Steps
1. Open **My Profile → API credentials → API tokens**
   (<https://dash.cloudflare.com/profile/api-tokens>) → **Create token**.
2. **Token name:** e.g. "Webmaster Tools".
3. **Policies:** pick the template **Edit zone DNS**. It adds one *Zone policy* with **DNS Write**.
   Open it with **Edit policy**:
   - under **DNS & Zones**, tick **Zone → Read** as well (the extension looks zones up by domain
     name, which needs Zone Read); **DNS → Edit** is already ticked;
   - **Zone → Edit** only if the user wants the extension to add new domains to Cloudflare (ask;
     verifying domains already in Cloudflare does not need it);
   - **Resource type:** "All zones from an account" and pick the account, or "Specific zone" and the
     zones — whatever the user chose; adding new domains needs "All zones from an account" (a new
     zone is outside any list of specific ones);
   - **Close editor.** The policy line now lists DNS Write and Zone Read (and Zone Edit if chosen).
4. **Token expiration:** as chosen. **Client IP address filtering:** leave empty — the extension
   calls Cloudflare from the user's browser, whose address changes.
5. **Continue to summary.** Check it shows the chosen zones, **DNS: Edit** and **Zone: Read** (and
   **Zone: Edit** if chosen), and nothing else. **Create Token.**
6. **The user's step:** copy the token from the success page (Cloudflare will not show it again), then
   in the extension: **Connections → Add connection → Cloudflare** → step 2, **Cloudflare API
   token** → paste → optionally a label → **Add** (the wizard closes once the token is kept).
   No "Account ID" field shows for it: the panel asks for one only when the token is an
   account-owned one (`cfat_…`). Without a label the extension names the connection after the Cloudflare account.
7. **Verify:** the connection appears in the Cloudflare list with its label. The extension checked it
   against Cloudflare's token-verify endpoint before keeping it. Close the tab you opened.

## When something fails
| Symptom | Cause | Fix |
|---|---|---|
| Token check fails right after Add | Pasted with a space or cut short; or the token was deleted/expired | Copy again; if lost, roll or recreate it in API tokens |
| A domain is reported as not found in Cloudflare | The zone is outside every saved token's scope, or the domain lives in a Cloudflare account with no token added | That job now waits for the TXT record to be added by hand: add the record it shows, or fix the token (its zones, or a token of that account) and run the domain again |
| DNS record cannot be created | Token lacks DNS Edit | Edit the token: DNS → Edit |
| Domain jobs stop at the DNS step, blocked on a named Cloudflare connection | That token was deleted, rolled or expired at Cloudflare | Create a new token in that account and add it; remove the dead connection |

Account-owned tokens (dashboard → Manage account → Account API tokens, prefix `cfat_`) also work:
give them the same two permissions; pasting one makes the panel show an "Account ID" field — fill it in. This path is not yet
walked through live.
