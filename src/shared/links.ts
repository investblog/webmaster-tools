/**
 * Outside pages the panel links to (FR-SET-2). Opened by the user's click only; nothing about the user
 * goes into an address. Console pages carry no project ID (the panel does not know it): the step texts
 * ask the user to check the project picker — that the console then uses it is not verified live.
 * Sources: skills/webmaster-tools-google-setup and webmaster-tools-cloudflare-token.
 */

/** The project site (`site/`, docs/site.md): each language on its own host (ADR-0012). */
const SITE = { en: 'https://webmaster.software', ru: 'https://ru.webmaster.software' } as const;

/**
 * The setup guides for people, in the panel's language (Russian on its own host, any other language
 * English). The SKILL.md each guide hands to an agent stays English in both. The Russian host (bunny)
 * serves a slashless path without redirecting, so those links carry the slash themselves.
 */
export const SKILL_PAGE = {
  en: { google: `${SITE.en}/skills/google-setup`, cloudflare: `${SITE.en}/skills/cloudflare-token` },
  ru: { google: `${SITE.ru}/skills/google-setup/`, cloudflare: `${SITE.ru}/skills/cloudflare-token/` },
} as const;

/**
 * The site's language for `uiLanguage` (`i18n.getUILanguage()`), which is also the language the panel's text is in:
 * only en and ru are full catalogs; the other `_locales` carry the store name and description alone, so the
 * browser shows English for every other key (NFR-I18N).
 */
export const siteLanguage = (uiLanguage: string) => (/^ru(-|$)/i.test(uiLanguage) ? 'ru' : 'en');

export function skillPage(kind: keyof typeof SKILL_PAGE.en, uiLanguage: string): string {
  return SKILL_PAGE[siteLanguage(uiLanguage)][kind];
}

/** The "How it works" guide: every tab of the panel in order (welcome page, §8). */
export function howItWorksPage(uiLanguage: string): string {
  return `${SITE[siteLanguage(uiLanguage)]}/guides/how-it-works/`;
}

/**
 * §8 Help button: the site page for each panel tab (its paths and `{#id}` anchors are fixed on both
 * hosts — a shipped version links to them; site/build.mjs, docs/site.md "Diagrams").
 */
export const HELP_PATH = {
  connections: '/guides/how-it-works/#apis',
  domains: '/guides/search-console-domain-verification/',
  sitemaps: '/guides/submit-sitemap-to-google/',
  indexing: '/guides/request-indexing/',
  jobs: '/guides/how-it-works/#jobs',
  find: '/guides/how-it-works/#accounts',
  settings: '/guides/how-it-works/#panel',
} as const;

export function helpPage(tab: keyof typeof HELP_PATH, uiLanguage: string): string {
  return `${SITE[siteLanguage(uiLanguage)]}${HELP_PATH[tab]}`;
}

/** The site's privacy policy (docs/privacy-policy.md, rendered by site/build.mjs), welcome page (§8). */
export function privacyPage(uiLanguage: string): string {
  return `${SITE[siteLanguage(uiLanguage)]}/privacy/`;
}

/**
 * The page the browser opens after the extension is removed (`runtime.setUninstallURL`, §8): what stays
 * outside the browser and how to report a problem. Nothing about the user goes into the address.
 */
export function uninstallPage(uiLanguage: string): string {
  return `${SITE[siteLanguage(uiLanguage)]}/uninstall/`;
}

const CLOUD = 'https://console.cloud.google.com';

export const GOOGLE_CONSOLE = {
  newProject: `${CLOUD}/projectcreate`,
  searchConsoleApi: `${CLOUD}/apis/library/searchconsole.googleapis.com`,
  siteVerificationApi: `${CLOUD}/apis/library/siteverification.googleapis.com`,
  consent: `${CLOUD}/auth/overview/create`,
  audience: `${CLOUD}/auth/audience`,
  newClient: `${CLOUD}/auth/clients/create`,
} as const;

export const CLOUDFLARE_DASH = {
  apiTokens: 'https://dash.cloudflare.com/profile/api-tokens',
} as const;

/** FR-SET-3c, ADR-0016: Profile → Tools → Namecheap API Access (behind sign-in), and the optional host. */
export const NAMECHEAP = {
  apiAccess: 'https://ap.www.namecheap.com/settings/tools/apiaccess/',
  origin: 'https://api.namecheap.com/*',
} as const;
