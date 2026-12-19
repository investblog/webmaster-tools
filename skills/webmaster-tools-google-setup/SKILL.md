---
name: webmaster-tools-google-setup
description: Set up the user's own Google Cloud project and OAuth client for the Webmaster Tools browser extension, by driving Google Cloud Console in the user's signed-in browser — project, Search Console API and Site Verification API, consent screen with a test user, a "Web application" client with the extension's redirect URI — then hand the client JSON to the extension and verify sign-in. Use whenever someone wants to connect Webmaster Tools to Google, sees "Not signed in to Google" in its Connections tab, asks how to get a client ID / client secret for it, or hits redirect_uri_mismatch, "client_secret is missing" or "access blocked" while signing in to it.
---

# Webmaster Tools: connect Google (own OAuth client)

Webmaster Tools signs in to Google with its built-in client by default — nothing to set up. This
skill is for users who want their own client instead (or whose build has no built-in client). It
talks to the Search Console API and the Site Verification API with the user's own
OAuth client: Google gives each user a free client in their own Cloud project, and the extension never
ships anyone's secret. Setting it up is ~10 minutes of clicking in Google Cloud Console. This skill
does the clicking for the user, in their browser, and leaves them signed in.

Works for Chrome, Edge and Firefox (verified): the same Web client type in all three. Firefox uses its
own redirect URI — read it from the extension (wizard step 4) and add it to the client as well.

## What you need
- A browser-driving tool that acts in the user's **own, signed-in** browser (for example the
  chrome-devtools MCP attached to their Chrome, or Claude in Chrome). The user signs in to
  <https://console.cloud.google.com/> themselves — never ask for a password.
- Webmaster Tools installed in that browser.
- The Google account that owns (or has full access to) the user's Search Console properties. Ask
  which account it is if the Cloud Console shows a different one: the consent screen's test user must
  be that account.

## Ground rules (why they matter)
- **This is the user's real Google account.** Before the first change, list what you will create
  (project name, two APIs, consent screen, OAuth client, test user) and get an explicit yes. Reading
  pages needs no permission; creating things does. Do not touch other projects or credentials you see
  there — they belong to the user's other work.
- **The client secret never passes through you.** Google shows it once, in the "OAuth client created"
  dialog. The user clicks **Download JSON** there and loads that file into the extension. Do not read,
  copy, screenshot or paste the secret, and do not open the downloaded file: whatever you see ends up
  in a transcript. If you inspect that dialog with a script, redact anything that looks like
  `GOCSPX-…` first.
- **Close the tabs you opened, never the browser.** The browser is the user's, with their own tabs.

## Steps

### 1. Read the extension's redirect URI
Open the extension's side panel → **Connections** → **Add connection** → **Google** → unfold **Your own
OAuth client (advanced)** (absent when an own client is already saved): the wizard's
step 4 shows "Redirect URI for this browser" (unfold the step if it is folded). Copy that value. For Chrome/Edge it looks like `https://<extension-id>.chromiumapp.org/`. Take it from the
panel, not from memory: it depends on the build the user installed, and an older install of the same
extension has a different ID. (If two copies of Webmaster Tools are installed, use the one whose panel
you will sign in from, and suggest removing the other.)

### 2. Create a project
Console → **New project** (`https://console.cloud.google.com/projectcreate`), name it e.g.
"Webmaster Tools", no organisation, **Create**. No billing is needed.

The project ID shown in the form is a preview and may change on submit. Get the real ID from the
notification ("Create project … → Navigate to <id> project") or the project picker, and use it in the
`?project=<id>` of every URL below.

### 3. Enable the two APIs
- `https://console.cloud.google.com/apis/library/searchconsole.googleapis.com?project=<id>` → **Enable**
- `https://console.cloud.google.com/apis/library/siteverification.googleapis.com?project=<id>` → **Enable**

Clicking Enable navigates to the API's metrics page; "Disable API" there means it worked. Scripts
running in the page lose their context on that navigation — check the result after it.

### 4. Consent screen (Google Auth Platform)
`https://console.cloud.google.com/auth/overview/create?project=<id>`:
1. App name (e.g. "Webmaster Tools (personal)"), user support email = the user's address.
2. Audience: **External** (Internal is only for Google Workspace organisations).
3. Contact email: the user's address.
4. Agree to the Google API Services User Data Policy — tell the user you are ticking it on their
   behalf as part of the setup they approved. **Create**.

Then **Audience** (`/auth/audience?project=<id>`) → **Add users** → the account from "What you need"
→ **Save**. Check that the page now says "1 user (1 test, …)". Without a test user Google blocks the
sign-in ("access blocked") while the app is in Testing. The extension can hold several Google
accounts on one client: add **every** account the user will sign in with as a test user.

### 5. OAuth client — type "Web application"
`https://console.cloud.google.com/auth/clients/create?project=<id>`:
- Application type: **Web application** — not "Desktop app" and not "Chrome extension".
- Name: anything, e.g. "Webmaster Tools".
- **Authorised redirect URIs** → Add URI → the value from step 1, exactly, trailing slash included.
  Leave "Authorised JavaScript origins" empty.
- **Create**.

Why Web: Google accepts the `chromiumapp.org` redirect only on a Web client (a Desktop client
answers `redirect_uri_mismatch`), and a Web client needs its secret to exchange the sign-in code —
which is why the extension asks for the JSON with the secret.

### 6. Hand over the JSON — the user's step
Leave the "OAuth client created" dialog open and ask the user to click **Download JSON**, then
**OK**. The file is named `client_secret_<client-id>.json`. If the dialog was closed before that, the
secret can't be shown again: open the client under **Clients** and create a new secret there (or
create a new client), then download again.

### 7. Load it into the extension and sign in — the user's step
Accounts already signed in with the built-in client are signed out when the own client is saved
(their tokens belong to the other client) — say so to the user before this step.
In the extension: **Connections** → **Add connection** → **Google** → **Your own OAuth client
(advanced)** → step 5 → **Load client
JSON** → pick the downloaded file (or drop it on the wizard). The panel fills the client ID and keeps
the secret; it warns if the file lacks this browser's redirect URI or the secret, and refuses a
Desktop-client file. Then step 6, **Sign in with Google**:
the user picks the account, accepts the "Google hasn't verified this app" warning (expected for a
personal client in Testing) and allows both permissions. The sign-in window is a separate browser
window that browser-driving tools usually can't see — let the user do it.

### 8. Verify
- Connections lists the account (its email as the default label); the wizard closes on success.
  More accounts: **Add connection → Google** — with the client saved the wizard opens at sign-in,
  **Add Google account** — each must be a test user (step 4). Signing in again to a listed account that lands on
  another Google account is refused: pick the right one in Google's chooser.
- The **Sitemap** tab lists the user's Search Console properties where the account is an Owner or a
  Full user (a read-only call; nothing is submitted; an account with only restricted access shows an
  empty list); with several accounts, a picker above the list chooses whose.
Report both. Then close the Cloud Console tabs you opened.

## When something fails
| Symptom | Cause | Fix |
|---|---|---|
| `Error 400: redirect_uri_mismatch` | Client is not "Web application", or its redirect differs from the panel's (other extension ID, missing `/`) | Use a Web client; copy the redirect from the panel again |
| `client_secret is missing.` after sign-in | Client ID saved without the secret | Load the client JSON (or paste the secret and Save) |
| "Access blocked" / `Error 403: access_denied` on Google's page | Signed-in account is not a test user | Add it under Audience → Test users |
| "Google hasn't verified this app" | Normal for a personal client in Testing | Continue → allow |
| Sign-in needed again after about a week | In Testing, Google expires refresh tokens after 7 days | Sign in again |
| 403 from Search Console calls | API not enabled in this project, or the account lacks access to that property | Enable the API (step 3); check the property's users in Search Console |
