import { resolve } from 'node:path';
import { defineConfig } from 'wxt';

/**
 * Manifest `key` (base64 DER public key) of the Chrome build; gives the ID {@link CHROME_ID}. The
 * Chrome Web Store item's own key (Developer Dashboard → Package → View public key; draft uploaded
 * 2026-12-16, ADR-0002), so an unpacked build has the store's ID.
 */
export const CHROME_KEY =
  'MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAvfrCgIl2LQCgHZVJLra7B73v0NvyAR+0+oHEu0OZgX3sRArEeMzJE3mrAoKqkgRh9H4AhQaYJek3cPezyrdaXwxz/gL6mVBcD+Q4YAHtigDldJ8D+VQ97ScXgPhB8TjZbKdgy4/ULv/6haq957FGbd+Ampppplk0mBqEKad3m29/OiSzwwOKtSCatbG/1vV/XFKtrw7XfhXHtTHPJDr41cS15wBlldvTBrnT53C4MGniNeQf0zs3kjGmGeTJFrgNDFfeGx/YVv1mMn0BGW+foMmY4VXlki3JQgQiNgCh7g6cahfuzAw8zOlrJUCgFHu05ML1H5nHtDEU42+qPim5/wIDAQAB';
/** The extension ID Chromium derives from {@link CHROME_KEY} — the Web Store item ID; checked by test/manifest-key.test.ts. */
export const CHROME_ID = 'iddcaknmbnpcnjoabjkpfjngfjghhgao';

/**
 * Manifest `key` of the Edge build: the Edge Add-ons item's own key (Partner Center, draft uploaded
 * 2026-12-17, ADR-0002) — an unpacked Edge build has the Edge store's ID {@link EDGE_ID}.
 */
export const EDGE_KEY =
  'MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEA1hyv1EJEAj1ufNfLAwp0FplaqmO6YqVvyDtcMmAouJH0PdzJ8D+cTJXvb0hujxS8RM5NaZzSoluAkmVwFFuMqYXtHlcvraebE/EBRcJLTqqV/jwBnjYxOXJ6o35ZO0XS/Jkt6C0FYFdTcFV5sj7j1fDxGLPmQW7ScLLOG/b8T4QBXnmvfEVY8zrgtjQjQ+YrStoMegzqCXBVgkl5k8opjB0OoVQhqh2K5zdFS7nBeFWXHA32V3/3z/Hpq6Akf4bMMXU0W7DRQw0I9L8GpkHOQ642DAWA3qyM9r/vxn2DDOojv9tEAvl3V/asG5XsLe7/645IppdOztCzei3UBM+x5wIDAQAB';
/** The Edge Add-ons CRX ID, from {@link EDGE_KEY} (Partner Center shows it; store ID 0RDCKFGJ73N8). */
export const EDGE_ID = 'ohafcgkbcdhohnlaolbahlbbemenhblk';

export default defineConfig({
  srcDir: 'src',
  outDir: 'dist',

  // The Firefox sources ZIP goes to AMO reviewers: what rebuilds the add-on, not the agents' files, the
  // gitignored scratch folder (dashboard screenshots), the project notes or the project site (site/, its test).
  zip: {
    excludeSources: [
      'AGENTS.md',
      'CLAUDE.md',
      'ROADMAP.md',
      'scratch/**',
      'docs/**',
      'site/**',
      'skills/**',
      'test/site.test.ts',
    ],
  },

  alias: {
    '@': resolve('src'),
    '@shared': resolve('src/shared'),
  },

  manifest: ({ browser }) => ({
    name: '__MSG_extName__',
    description: '__MSG_extDescription__',
    default_locale: 'en',

    // sidePanel is Chromium-only; WXT adds sidebar_action for Firefox.
    // Host permissions for the consoles and APIs are added with the features that need them.
    // `alarms` — the job engine pulse (docs/spec.md §5, NFR-PERM); `identity` — Google login (FR-AUTH-1).
    permissions:
      browser === 'firefox' ? ['storage', 'alarms', 'identity'] : ['storage', 'alarms', 'identity', 'sidePanel'],
    // Google APIs, the OAuth token/revoke endpoints and Cloudflare (NFR-PERM). WXT moves these into `permissions`
    // for Firefox MV2.
    host_permissions: [
      'https://www.googleapis.com/*',
      'https://oauth2.googleapis.com/*',
      'https://api.cloudflare.com/*',
      // FR-AUTH-1b: the code-exchange server of the publisher's client (ADR-0014).
      'https://auth.webmaster.software/*',
    ],
    // FR-IDX-2: the site of a sitemap, asked for by the "Load" button, one origin at a time (NFR-PERM);
    // FR-IDX-2b: the hosts of the listed URLs, http and https, asked for by "Check URLs".
    // WXT drops `optional_host_permissions` from Firefox MV2, where hosts go into `optional_permissions`
    // (MDN, manifest.json/optional_permissions; docs/research/sitemap-loading.md).
    // FR-IDX-8a: `notifications` only ever optional — a required one would disable the installed extension
    // on update until the user accepts it (developer.chrome.com, permission warnings).
    ...(browser === 'firefox'
      ? { optional_permissions: ['https://*/*', 'http://*/*', 'notifications'] }
      : { optional_host_permissions: ['https://*/*', 'http://*/*'], optional_permissions: ['notifications'] }),

    // Toolbar button without a popup (WXT emits browser_action for Firefox MV2). The icon is the white-
    // faced logo: Chromium cannot tell a dark toolbar from a light one. Firefox can (theme_icons, Firefox-
    // only): `light` is its icon for themes with light text — dark toolbars; `dark` for light toolbars,
    // where the orange-faced logo is shown (MDN, manifest.json/browser_action).
    action: {
      default_title: 'Webmaster Tools',
      default_icon: { 16: 'icons/icon-16.png', 32: 'icons/icon-32.png' },
      ...(browser === 'firefox' && {
        theme_icons: [16, 32].map((size) => ({
          light: `icons/icon-${size}.png`,
          dark: `icons/icon-plain-${size}.png`,
          size,
        })),
      }),
    },

    // Rendered from src/assets/logo-dark.svg by `pnpm run build:icons` (scripts/build-icons.mjs).
    icons: {
      16: 'icons/icon-16.png',
      32: 'icons/icon-32.png',
      48: 'icons/icon-48.png',
      96: 'icons/icon-96.png',
      128: 'icons/icon-128.png',
    },
    homepage_url: 'https://webmaster.software',

    // Chromium: a fixed extension ID wherever the unpacked build is loaded from, so the OAuth redirect
    // `https://<id>.chromiumapp.org/` stays put (plan M0.2, ADR-0002), and is the ID that browser's store
    // gives. Public halves only: the private keys are the stores'. Firefox keeps its ID through gecko.id.
    // Store packages (`pnpm zip*`) go without it: Edge Add-ons refuses a manifest with `key` ("The
    // manifest shouldn't contain the key field", 2026-12-17); each store item keeps its ID by itself.
    ...(!process.env.npm_lifecycle_event?.startsWith('zip') &&
      ((browser === 'chrome' && { key: CHROME_KEY }) || (browser === 'edge' && { key: EDGE_KEY }))),

    ...(browser === 'firefox' && {
      browser_specific_settings: {
        gecko: {
          id: 'webmaster-tools@301.st',
          // Google sign-in codes and tokens pass through auth.webmaster.software (ADR-0014).
          // 140 is the first Firefox that shows this consent itself.
          strict_min_version: '140.0',
          data_collection_permissions: { required: ['authenticationInfo'], optional: [] },
        },
        // Android got that consent in 142 (web-ext lint KEY_FIREFOX_ANDROID_UNSUPPORTED_BY_MIN_VERSION).
        gecko_android: { strict_min_version: '142.0' },
      },
    }),
  }),
});
