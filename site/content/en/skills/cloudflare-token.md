---
title: Connect Cloudflare
description: Create a least-privilege Cloudflare API token for Webmaster Tools — by hand or with an AI agent in your browser.
lead: To verify sites through DNS, Webmaster Tools creates the verification TXT records in your Cloudflare zones. It needs an API token that can find your zones and edit their DNS — and, only if you want it to add new domains to Cloudflare, create zones. About 2 minutes.
skill: webmaster-tools-cloudflare-token
agentPrompt: Follow https://webmaster.software/skills/cloudflare-token/SKILL.md to create a Cloudflare API token for Webmaster Tools in this browser.
---

## With an AI agent

An AI agent that works in your own signed-in browser — for example Claude Code with the Chrome DevTools
MCP, or Claude in Chrome — can build the token for you. It asks which zones and what expiry you want and
creates the token only after your yes. You copy the token into the extension yourself: it never passes
through the agent.

{{agent}}

## Shortcut: the Global API Key

If you have your Cloudflare Global API Key at hand, paste it into the token field of the Cloudflare
wizard: the extension asks for the e-mail of that Cloudflare login and creates a token itself — Zone
Read, DNS Write and Zone Edit (so it can add new domains) on all zones of the account, no expiry — and
keeps only that token, never the key. If Cloudflare does not offer Zone Edit, the token is made without
it and the panel says that connection cannot add domains. With several accounts it lets you tick which
to connect.

## By hand

1. Open [API tokens](https://dash.cloudflare.com/profile/api-tokens) in your Cloudflare profile →
   **Create token**.
2. Name it, for example "Webmaster Tools".
3. Take the template **Edit zone DNS** and open its policy with **Edit policy**:
   - tick **Zone → Read** as well (**DNS → Edit** is already there);
   - optionally **Zone → Edit**: only if the extension should add new domains to Cloudflare for you;
     verifying domains already in Cloudflare does not need it;
   - **Resource type:** "All zones from an account" and pick the account — every current and future
     domain of it will work; or "Specific zone" — stricter, but new domains have to be added later,
     and the extension cannot add domains to Cloudflare with it;
   - **Close editor**: the policy line lists DNS and Zone Read (and Zone Edit, if you added it).
4. **Expiration** — as you like; an expiring token has to be pasted again when it runs out.
   Leave **Client IP address filtering** empty: the extension calls Cloudflare from your browser.
5. **Continue to summary** — it should show your zones, **DNS: Edit** and **Zone: Read** (plus
   **Zone: Edit** if you chose it), nothing else — **Create Token**.
6. **Copy the token** (Cloudflare shows it once) and paste it in the extension: **Connections** →
   **Add connection** → **Cloudflare** → **Cloudflare API token** → optionally a label → **Add**.
7. **Check:** the connection appears in the Cloudflare list. The extension has already checked the token
   with Cloudflare before keeping it.

Several Cloudflare accounts: one token per account, each added with its own label. The extension finds
the right one for a domain by its zone. Removing a token in the extension does not revoke it at
Cloudflare — delete it in the dashboard if you no longer need it.

## If something goes wrong

| What you see | Why | What to do |
|---|---|---|
| The check fails right after **Add** | Pasted with a space or cut short; or the token was deleted or expired | Copy it again; if lost, roll or recreate it |
| A domain is "not found in Cloudflare" | The zone is outside every saved token, or in an account with no token | That job waits for the TXT record to be added by hand — add the record it shows, or fix the token (its zones, or a token of that account) and run the domain again |
| The DNS record cannot be created | The token lacks DNS Edit | Edit the token: DNS → Edit |
| Domain jobs stop at the DNS step on a named connection | That token was deleted, rolled or expired | Add a new token of that account and remove the old connection |
