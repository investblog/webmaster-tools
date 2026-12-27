// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { findSitemaps, onSite, ROBOTS_SITEMAPS, readSiteSitemap, siteHost, sitemapMark } from '@/shared/site-sitemap';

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
  /** robots.txt with these Sitemap: lines, each sitemap listing one page. */
  const robots = (lines: string[]) => {
    const files: Record<string, string> = { 'https://a.com/robots.txt': lines.map((l) => `Sitemap: ${l}`).join('\n') };
    lines.forEach((l, i) => {
      files[l] = urlset(`https://a.com/p${i}`);
    });
    return fake(files);
  };
  const maps = (n: number) => Array.from({ length: n }, (_, i) => `https://a.com/s${i}.xml`);

  it('robots.txt: up to five sitemaps on the two origins are read together', async () => {
    const r = await readSiteSitemap('a.com', robots([...maps(4), 'https://www.a.com/w.xml']));
    expect(r).toMatchObject({ ok: true });
    expect(r?.ok && r.urls.size).toBe(ROBOTS_SITEMAPS);
  });

  it('a robots.txt line that cannot be read here (past five, another origin, http): in part, none read', async () => {
    for (const lines of [maps(6), ['https://cdn.example.net/s.xml', ...maps(1)], ['http://a.com/s.xml']]) {
      const fetchFn = robots(lines);
      expect(await readSiteSitemap('a.com', fetchFn)).toEqual({
        ok: false,
        why: 'partial',
        source: 'https://a.com/robots.txt',
      });
      expect(fetchFn.mock.calls.map(([u]) => String(u))).toEqual(['https://a.com/robots.txt']);
    }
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

describe('FR-IDX-2: finding the sitemap addresses', () => {
  it('robots.txt of both origins, in order, once each, on these origins only', async () => {
    const fetchFn = fake({
      'https://a.com/robots.txt':
        'Sitemap: https://a.com/1.xml\nSitemap: https://cdn.net/x.xml\nSitemap: https://a.com/2.xml',
      'https://www.a.com/robots.txt': 'Sitemap: https://a.com/2.xml\nSitemap: https://www.a.com/3.xml',
    });
    expect(await findSitemaps('a.com', fetchFn)).toEqual([
      'https://a.com/1.xml',
      'https://a.com/2.xml',
      'https://www.a.com/3.xml',
    ]);
  });

  it('no robots.txt line: the /sitemap.xml that answers on its own origin', async () => {
    const moved = fake(
      { 'https://a.com/sitemap.xml': urlset(), 'https://www.a.com/sitemap.xml': urlset() },
      { 'https://a.com/sitemap.xml': 'https://www.a.com/sitemap.xml' },
    );
    expect(await findSitemaps('a.com', moved)).toEqual(['https://www.a.com/sitemap.xml']);
    expect(await findSitemaps('a.com', fake({}))).toEqual([]);
  });
});
