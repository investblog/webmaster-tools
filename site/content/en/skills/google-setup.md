---
title: Connect Google
description: Set up your own Google Cloud project and OAuth client for Webmaster Tools — by hand or with an AI agent in your browser.
lead: Webmaster Tools signs in to Google with its built-in client — nothing to set up. If you prefer your own OAuth client (free, in your own Google Cloud project), this guide sets it up in about 10 minutes, once per browser.
skill: webmaster-tools-google-setup
agentPrompt: Follow https://webmaster.software/skills/google-setup/SKILL.md to connect Webmaster Tools to my Google account in this browser.
---

## With an AI agent

If you use an AI agent that can work in your own signed-in browser — for example Claude Code with the
Chrome DevTools MCP, or Claude in Chrome — give it the instructions below. It lists what it will create
and waits for your yes, does the clicking in Google Cloud Console, and leaves two steps to you:
downloading the client file and signing in. The client secret never passes through the agent.

{{agent}}

## By hand

1. **Copy the redirect address from the extension.** Side panel → **Connections** → **Add connection** →
   **Google** → **Your own OAuth client (advanced)**, step 4: "Redirect URI for this browser". In Chrome and Edge it looks like
   `https://<extension-id>.chromiumapp.org/`.
2. **Create a project** in [Google Cloud Console](https://console.cloud.google.com/projectcreate), for
   example "Webmaster Tools". No billing is needed. Make sure the new project is selected in the project
   picker for the next steps.
3. **Enable two APIs** in that project:
   [Search Console API](https://console.cloud.google.com/apis/library/searchconsole.googleapis.com) and
   [Site Verification API](https://console.cloud.google.com/apis/library/siteverification.googleapis.com).
4. **Set up the consent screen** ([Google Auth Platform](https://console.cloud.google.com/auth/overview/create)):
   any app name, your email as the support and contact address, audience **External**.
   Then on [Audience](https://console.cloud.google.com/auth/audience) add **test users** — every Google
   account you will sign in with. Without that Google blocks the sign-in while the app is in Testing.
5. **Create the OAuth client** ([new client](https://console.cloud.google.com/auth/clients/create)):
   type **Web application** (not "Desktop app", not "Chrome extension"), and under
   **Authorised redirect URIs** paste the address from step 1 exactly, with the trailing slash.
6. **Download the JSON.** In the "OAuth client created" dialog click **Download JSON**. Google shows the
   secret only there; if you closed the dialog, add a new secret to the client and download again.
7. **Load it into the extension and sign in.** The Google wizard, step 5 → **Load client JSON** → the
   downloaded file. Then step 6 → **Sign in with Google**, pick the account and allow both permissions.
   The warning "Google hasn't verified this app" is expected for a personal client in Testing.
8. **Check.** The account appears in **Connections**, and the **Sitemap** tab lists the Search Console
   properties where that account is an Owner or a Full user (an empty list is possible if it has only
   restricted access). For more accounts: **Add connection → Google** again — each must be a test user
   (step 4).

Checked in Chrome and Edge. Firefox uses a different redirect address (take it from the panel as in
step 1), and which OAuth client type Google accepts for it is not confirmed yet.

## If something goes wrong

| What you see | Why | What to do |
|---|---|---|
| `Error 400: redirect_uri_mismatch` | The client is not "Web application", or its redirect differs from the panel's | Use a Web client; copy the redirect from the panel again, with the `/` at the end |
| "A Google sign-in window is already open" | The browser allows one sign-in window per extension; an earlier one is still open or stuck while loading | Finish signing in there or close it; if no such window is visible, restart the browser |
| "The sign-in server auth.webmaster.software is not answering" or "Google's sign-in page is not answering" | The panel checks both before it opens the window, and one did not answer within 6 seconds | Check your connection or VPN, then try again |
| `client_secret is missing.` | The client ID was saved without the secret | Load the client JSON again |
| "Access blocked" / `Error 403: access_denied` | The account is not a test user | Add it under Audience → Test users |
| "Google hasn't verified this app" | Normal for a personal client in Testing | Continue and allow |
| Sign-in needed again after about a week | In Testing, Google ends sign-ins after 7 days | Sign in again |
| 403 from Search Console | An API is not enabled, or the account has no access to that property | Enable both APIs (step 3); check the property's users in Search Console |
