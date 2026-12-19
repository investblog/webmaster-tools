import {
  canSubmitSitemaps,
  decodePair,
  encodePair,
  propertyForUrl,
  type Site,
  sitemapFromTemplate,
} from '@shared/sitemaps';
import { describe, expect, it } from 'vitest';

const sites: Site[] = [
  { siteUrl: 'sc-domain:example.com', permissionLevel: 'siteOwner' },
  { siteUrl: 'https://example.com/', permissionLevel: 'siteFullUser' },
  { siteUrl: 'https://example.com/blog/', permissionLevel: 'siteOwner' },
  { siteUrl: 'sc-domain:other.org', permissionLevel: 'siteRestrictedUser' },
];

describe('FR-MAP-1 targets', () => {
  it('owners and full users may submit; restricted and unverified may not', () => {
    expect(sites.map(canSubmitSitemaps)).toEqual([true, true, true, false]);
    expect(canSubmitSitemaps({ siteUrl: 'x', permissionLevel: 'siteUnverifiedUser' })).toBe(false);
  });
});

describe('FR-MAP-2 template', () => {
  const tpl = 'https://{domain}/sitemap.xml';
  it('domain property: {domain} is the domain', () => {
    expect(sitemapFromTemplate('sc-domain:example.com', tpl)).toBe('https://example.com/sitemap.xml');
  });
  it('URL-prefix property: prefix + the template path', () => {
    expect(sitemapFromTemplate('https://example.com/', tpl)).toBe('https://example.com/sitemap.xml');
    expect(sitemapFromTemplate('https://example.com/blog/', tpl)).toBe('https://example.com/blog/sitemap.xml');
    expect(sitemapFromTemplate('http://www.example.com/', 'https://{domain}/maps/index.xml?v=1')).toBe(
      'http://www.example.com/maps/index.xml?v=1',
    );
  });
});

describe('FR-MAP-2 list mapping', () => {
  it('longest URL prefix wins, also over a domain property on the same host', () => {
    expect(propertyForUrl('https://example.com/blog/sitemap.xml', sites)).toBe('https://example.com/blog/');
    expect(propertyForUrl('https://example.com/sitemap.xml', sites)).toBe('https://example.com/');
  });
  it('otherwise the domain property of the host or a parent domain', () => {
    expect(propertyForUrl('http://example.com/sitemap.xml', sites)).toBe('sc-domain:example.com');
    expect(propertyForUrl('https://shop.example.com/sitemap.xml', sites)).toBe('sc-domain:example.com');
  });
  it('a prefix does not match a longer host that merely starts the same', () => {
    expect(propertyForUrl('https://example.com.evil.io/sitemap.xml', sites)).toBeNull();
  });
  it('no property or not a URL → null (no_property)', () => {
    expect(propertyForUrl('https://unknown.net/sitemap.xml', sites)).toBeNull();
    expect(propertyForUrl('not a url', sites)).toBeNull();
  });
});

describe('item input', () => {
  it('round-trips property and sitemap, including a missing property', () => {
    expect(decodePair(encodePair('sc-domain:a.com', 'https://a.com/s.xml'))).toEqual({
      siteUrl: 'sc-domain:a.com',
      feedpath: 'https://a.com/s.xml',
    });
    expect(decodePair(encodePair(null, 'https://b.com/s.xml'))).toEqual({
      siteUrl: null,
      feedpath: 'https://b.com/s.xml',
    });
  });
});
