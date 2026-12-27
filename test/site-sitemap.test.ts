// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { onSite, ROBOTS_SITEMAPS, readSiteSitemap, siteHost, sitemapMark } from '@/shared/site-sitemap';

const NS = 'http://www.sitemaps.org/schemas/sitemap/0.9';
const urlset = (...locs: string[]) =>
  `<urlset xmlns="${NS}">${locs.map((l) => `<url><loc>${l}</loc></url>`).join('')}</urlset>`;

/** A fetch over fixed answers; `moved` answers with another final URL (a followed redirect). */
function fake(files: Record<string, string>, moved: Record<string, string> = {}) {
  return vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    const body = files[url];
    if (body === undefined) return new Response('', { status: 404 });
    const res = new Response(body);
    Object.defineProperty(res, 'url', { value: moved[url] ?? url });
    return res;
  });
}

describe('FR-IDX-2b: the site of a property', () => {
  it('is the host without www., for a domain or a prefix; a port has none', () => {
    expect(siteHost('sc-domain:a.com')).toBe('a.com');
    expect(siteHost('https://www.a.com/blog/')).toBe('a.com');
    expect(siteHost('http://a.com/')).toBe('a.com');
    expect(siteHost('https://a.com:8443/')).toBeNull();
  });

  it('compares only URLs on the site or its www.', () => {
    expect(onSite('a.com', 'http://www.a.com/x')).toBe(true);
    expect(onSite('a.com', 'https://b.a.com/x')).toBe(false);
  });

  it('a URL listed — no note; the same page under another scheme or www — the listed one; else absent', () => {
    const urls = new Set(['https://a.com/p?q=1', 'https://www.a.com/w']);
    expect(sitemapMark('a.com', urls, 'https://a.com/p?q=1')).toBeNull();
    expect(sitemapMark('a.com', urls, 'http://www.a.com/p?q=1')).toEqual({
      mark: 'other',
      listed: 'https://a.com/p?q=1',
    });
    expect(sitemapMark('a.com', urls, 'https://a.com/w')).toEqual({ mark: 'other', listed: 'https://www.a.com/w' });
    expect(sitemapMark('a.com', urls, 'https://a.com/p')).toEqual({ mark: 'absent' });
    expect(sitemapMark('a.com', urls, 'https://b.a.com/p')).toBeNull();
  });
});

describe('FR-IDX-2b: finding and reading the sitemap', () => {
  it('robots.txt: its lines on the two origins only, at most five', async () => {
    const lines = Array.from({ length: 7 }, (_, i) => `Sitemap: https://a.com/s${i}.xml`);
    const files: Record<string, string> = {
      'https://a.com/robots.txt': ['sitemap: https://evil.com/s.xml', ...lines].join('\n'),
    };
    for (let i = 0; i < 7; i++) files[`https://a.com/s${i}.xml`] = urlset(`https://a.com/p${i}`);
    const fetchFn = fake(files);
    const r = await readSiteSitemap('a.com', fetchFn);
    expect(r).toMatchObject({ ok: true });
    expect(r?.ok && [...r.urls]).toEqual(Array.from({ length: ROBOTS_SITEMAPS }, (_, i) => `https://a.com/p${i}`));
    expect(fetchFn.mock.calls.map(([u]) => String(u))).not.toContain('https://evil.com/s.xml');
  });

  it('a sitemap robots.txt names that does not answer: read in part, no guess after it', async () => {
    const fetchFn = fake({
      'https://a.com/robots.txt': 'Sitemap: https://a.com/gone.xml',
      'https://a.com/sitemap.xml': urlset('https://a.com/x'),
    });
    expect(await readSiteSitemap('a.com', fetchFn)).toEqual({
      ok: false,
      why: 'partial',
      source: 'https://a.com/gone.xml',
    });
  });

  it('a robots.txt that redirects to the other origin is read in that origin’s turn', async () => {
    const fetchFn = fake(
      {
        'https://a.com/robots.txt': 'Sitemap: https://a.com/wrong.xml',
        'https://www.a.com/robots.txt': 'Sitemap: https://www.a.com/s.xml',
        'https://www.a.com/s.xml': urlset('https://www.a.com/x'),
      },
      { 'https://a.com/robots.txt': 'https://www.a.com/robots.txt' },
    );
    const r = await readSiteSitemap('a.com', fetchFn);
    expect(r).toMatchObject({ ok: true, source: 'https://www.a.com/s.xml' });
  });

  it('nothing anywhere: none', async () => {
    expect(await readSiteSitemap('a.com', fake({}))).toEqual({ ok: false, why: 'none' });
  });

  it('stopped: undefined, nothing more is asked', async () => {
    const ctrl = new AbortController();
    ctrl.abort();
    const fetchFn = fake({});
    expect(await readSiteSitemap('a.com', fetchFn, ctrl.signal)).toBeUndefined();
  });
});
