/**
 * Sitemap targets — docs/spec.md FR-MAP-1/2. Pure: the panel previews with these, the background
 * stores the result as job items.
 */

export type PermissionLevel = 'siteOwner' | 'siteFullUser' | 'siteRestrictedUser' | 'siteUnverifiedUser';

export interface Site {
  siteUrl: string;
  permissionLevel: PermissionLevel;
}

/** FR-MAP-1: Owner and Full user may submit sitemaps (docs/research/google-api-facts.md, U-7). */
export function canSubmitSitemaps(site: Site): boolean {
  return site.permissionLevel === 'siteOwner' || site.permissionLevel === 'siteFullUser';
}

const DOMAIN_PREFIX = 'sc-domain:';

export function isDomainProperty(siteUrl: string): boolean {
  return siteUrl.startsWith(DOMAIN_PREFIX);
}

/** The host a property covers: the domain of `sc-domain:` or the host of a URL prefix. */
export function propertyHost(siteUrl: string): string {
  return isDomainProperty(siteUrl) ? siteUrl.slice(DOMAIN_PREFIX.length) : new URL(siteUrl).host;
}

/**
 * FR-MAP-2 template: `{domain}` is the domain of a domain property; for a URL-prefix property the
 * sitemap sits under the prefix — prefix + the template's path.
 */
export function sitemapFromTemplate(siteUrl: string, template: string): string {
  const expanded = new URL(template.replaceAll('{domain}', propertyHost(siteUrl)));
  if (isDomainProperty(siteUrl)) return expanded.href;
  const prefix = siteUrl.endsWith('/') ? siteUrl : `${siteUrl}/`;
  return new URL(`${expanded.pathname.replace(/^\//, '')}${expanded.search}`, prefix).href;
}

/** A sitemap address the job accepts: an absolute http(s) URL (panel preview and background check). */
export function isHttpUrl(s: string): boolean {
  return URL.canParse(s) && /^https?:$/.test(new URL(s).protocol);
}

/**
 * FR-MAP-2 list: the longest URL-prefix property the sitemap URL starts with; otherwise the domain
 * property of its host or the nearest parent domain; otherwise null (`failed: no_property`).
 */
export function propertyForUrl(url: string, sites: readonly Site[]): string | null {
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
  const prefixes = sites
    .map((s) => s.siteUrl)
    .filter((p) => !isDomainProperty(p) && url.startsWith(p.endsWith('/') ? p : `${p}/`))
    .sort((a, b) => b.length - a.length);
  if (prefixes[0]) return prefixes[0];
  const domains = sites
    .map((s) => s.siteUrl)
    .filter((p) => {
      const d = propertyHost(p).toLowerCase();
      return isDomainProperty(p) && (host === d || host.endsWith(`.${d}`));
    })
    .sort((a, b) => b.length - a.length);
  return domains[0] ?? null;
}

/** Item input for a sitemap job: property and sitemap URL; neither contains a space. */
export function encodePair(siteUrl: string | null, feedpath: string): string {
  return `${siteUrl ?? '-'} ${feedpath}`;
}

export function decodePair(input: string): { siteUrl: string | null; feedpath: string } {
  const space = input.indexOf(' ');
  const siteUrl = input.slice(0, space);
  return { siteUrl: siteUrl === '-' ? null : siteUrl, feedpath: input.slice(space + 1) };
}
