// @vitest-environment happy-dom

import {
  csvUrlColumn,
  inProperty,
  loadSitemap,
  MAX_INDEXING_URLS,
  parseSitemapXml,
  parseUrlList,
  SITEMAP_LIMITS,
  sitemapOrigin,
  takeUrls,
} from '@shared/indexing';
import { describe, expect, it, vi } from 'vitest';

const NS = 'http://www.sitemaps.org/schemas/sitemap/0.9';
const urlset = (...locs: string[]) =>
  `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="${NS}">${locs.map((l) => `<url><loc>${l}</loc></url>`).join('')}</urlset>`;
const index = (...locs: string[]) =>
  `<?xml version="1.0" encoding="UTF-8"?><sitemapindex xmlns="${NS}">${locs.map((l) => `<sitemap><loc>${l}</loc></sitemap>`).join('')}</sitemapindex>`;

type Answer =
  | string
  | Uint8Array
  | { status?: number; body?: string | Uint8Array; url?: string; headers?: Record<string, string> };

/** A fetch over a map of addresses; `url` sets where a redirect ended. Unknown addresses fail as network errors. */
function site(pages: Record<string, Answer>) {
  return vi.fn(async (input: RequestInfo | URL) => {
    const address = String(input);
    const page = pages[address];
    if (page === undefined) throw new TypeError('Failed to fetch');
    const a = typeof page === 'string' || page instanceof Uint8Array ? { body: page } : page;
    const res = new Response((a.body ?? '') as BodyInit, { status: a.status ?? 200, headers: a.headers });
    Object.defineProperty(res, 'url', { value: a.url ?? address });
    return res;
  }) as unknown as typeof fetch & ReturnType<typeof vi.fn>;
}

describe('FR-IDX-1: the URL list', () => {
  it('keeps absolute http(s) URLs once, in order; the rest is invalid', () => {
    expect(parseUrlList('https://a.com/x\nhttps://a.com/x  http://a.com/y\n\nfoo a.com/z ftp://a.com/')).toEqual({
      urls: ['https://a.com/x', 'http://a.com/y'],
      invalid: ['foo', 'a.com/z', 'ftp://a.com/'],
    });
  });

  it('counts the same address written two ways as one', () => {
    expect(parseUrlList('https://A.com/x\nhttps://a.com:443/x').urls).toEqual(['https://a.com/x']);
  });

  it('drops a #fragment: the same page for Google (the inspection header shows none)', () => {
    expect(parseUrlList('https://a.com/x#top https://a.com/x https://a.com/y?q=1#z').urls).toEqual([
      'https://a.com/x',
      'https://a.com/y?q=1',
    ]);
  });

  it('takes 100, marks the rest, and estimates the days at ~10 a day', () => {
    const urls = Array.from({ length: 105 }, (_, i) => `https://a.com/${i}`);
    const { take, over, days } = takeUrls(urls);
    expect(take).toHaveLength(MAX_INDEXING_URLS);
    expect(over).toEqual(urls.slice(100));
    expect(days).toBe(10);
    expect(takeUrls(urls.slice(0, 11)).days).toBe(2);
    expect(takeUrls([]).days).toBe(0);
  });
});

describe('FR-IDX-3: in the property or not', () => {
  it('a domain property: its host and subdomains', () => {
    expect(inProperty('sc-domain:a.com', 'https://a.com/x')).toBe(true);
    expect(inProperty('sc-domain:a.com', 'http://blog.a.com/x')).toBe(true);
    expect(inProperty('sc-domain:a.com', 'https://ba.com/x')).toBe(false);
  });

  it('a URL prefix: the URL starts with it', () => {
    expect(inProperty('https://a.com/blog/', 'https://a.com/blog/post')).toBe(true);
    expect(inProperty('https://a.com/blog/', 'https://a.com/shop/')).toBe(false);
    expect(inProperty('https://a.com/', 'http://a.com/x')).toBe(false);
  });
});

describe('FR-IDX-2: reading a sitemap', () => {
  it('a urlset and an index, by the local name in the sitemap namespace', () => {
    expect(parseSitemapXml(urlset('https://a.com/1', ' https://a.com/2 '))).toEqual({
      kind: 'urlset',
      locs: ['https://a.com/1', 'https://a.com/2'],
    });
    expect(parseSitemapXml(index('https://a.com/s1.xml'))).toEqual({ kind: 'index', locs: ['https://a.com/s1.xml'] });
  });

  it('entities are decoded', () => {
    expect(parseSitemapXml(urlset('https://a.com/?a=1&amp;b=2'))?.locs).toEqual(['https://a.com/?a=1&b=2']);
  });

  it('not XML, or XML of another kind: null', () => {
    expect(parseSitemapXml('<html><body>hi</body></html>')).toBeNull();
    expect(parseSitemapXml('<urlset><url><loc>x</loc>')).toBeNull();
    expect(parseSitemapXml('<rss><channel/></rss>')).toBeNull();
  });

  it('only https addresses give an origin', () => {
    expect(sitemapOrigin('https://a.com/sitemap.xml')).toBe('https://a.com');
    expect(sitemapOrigin('http://a.com/sitemap.xml')).toBeNull();
    expect(sitemapOrigin('a.com/sitemap.xml')).toBeNull();
  });
});

describe('FR-IDX-2: loading', () => {
  it('a urlset: its URLs once; non-URLs are listed apart', async () => {
    const fetchFn = site({
      'https://a.com/sitemap.xml': urlset(
        'https://a.com/1',
        'https://a.com/1',
        '/rel',
        'ftp://a.com/f',
        'https://a.com/2',
      ),
    });
    expect(await loadSitemap('https://a.com/sitemap.xml', fetchFn)).toEqual({
      urls: ['https://a.com/1', 'https://a.com/2'],
      errors: [],
      invalid: ['/rel', 'ftp://a.com/f'],
      truncated: false,
    });
  });

  it('http is refused without a request', async () => {
    const fetchFn = site({});
    expect((await loadSitemap('http://a.com/sitemap.xml', fetchFn)).errors).toEqual([
      { url: 'http://a.com/sitemap.xml', error: 'not_https' },
    ]);
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('an index, one level: files of another origin or not https are refused before any request; the rest is read', async () => {
    const fetchFn = site({
      'https://a.com/index.xml': index(
        'https://a.com/s1.xml',
        'https://b.com/s2.xml',
        'http://a.com/s3.xml',
        'https://a.com/s4.xml',
        'https://a.com/s1.xml',
      ),
      'https://a.com/s1.xml': urlset('https://a.com/1'),
      'https://a.com/s4.xml': urlset('https://a.com/4', 'https://a.com/1'),
    });
    const r = await loadSitemap('https://a.com/index.xml', fetchFn);
    expect(r.urls).toEqual(['https://a.com/1', 'https://a.com/4']);
    expect(r.errors).toEqual([
      { url: 'https://b.com/s2.xml', error: 'other_origin' },
      { url: 'http://a.com/s3.xml', error: 'not_https' },
    ]);
    expect(fetchFn.mock.calls.map((c) => String(c[0]))).toEqual([
      'https://a.com/index.xml',
      'https://a.com/s1.xml',
      'https://a.com/s4.xml',
    ]);
  });

  it('an index inside an index is an error of that file', async () => {
    const fetchFn = site({
      'https://a.com/index.xml': index('https://a.com/inner.xml', 'https://a.com/s.xml'),
      'https://a.com/inner.xml': index('https://a.com/deep.xml'),
      'https://a.com/s.xml': urlset('https://a.com/1'),
    });
    const r = await loadSitemap('https://a.com/index.xml', fetchFn);
    expect(r.urls).toEqual(['https://a.com/1']);
    expect(r.errors).toEqual([{ url: 'https://a.com/inner.xml', error: 'nested_index' }]);
    expect(fetchFn).toHaveBeenCalledTimes(3);
  });

  it('at most 50 nested files (51 requests); the rest is one error line with their count', async () => {
    const files = Array.from({ length: 53 }, (_, i) => `https://a.com/s${i}.xml`);
    const pages: Record<string, Answer> = { 'https://a.com/index.xml': index(...files) };
    for (const [i, f] of files.entries()) pages[f] = urlset(`https://a.com/${i}`);
    const fetchFn = site(pages);
    const r = await loadSitemap('https://a.com/index.xml', fetchFn);
    expect(fetchFn).toHaveBeenCalledTimes(51);
    expect(r.urls).toHaveLength(50);
    expect(r.errors).toEqual([{ url: 'https://a.com/index.xml', error: 'too_many_files', detail: '3' }]);
  });

  it('a redirect to another origin: the file is an error and its content is not used', async () => {
    const fetchFn = site({
      'https://a.com/index.xml': index('https://a.com/s1.xml', 'https://a.com/s2.xml'),
      'https://a.com/s1.xml': { body: urlset('https://evil.com/1'), url: 'https://evil.com/s1.xml' },
      'https://a.com/s2.xml': { body: urlset('https://a.com/2'), url: 'https://a.com/moved/s2.xml' },
    });
    const r = await loadSitemap('https://a.com/index.xml', fetchFn);
    expect(r.urls).toEqual(['https://a.com/2']); // a redirect within the origin is fine
    expect(r.errors).toEqual([
      { url: 'https://a.com/s1.xml', error: 'redirect_other_origin', detail: 'https://evil.com/s1.xml' },
    ]);
  });

  it('a redirect of the first file to http is refused too', async () => {
    const fetchFn = site({
      'https://a.com/sitemap.xml': { body: urlset('https://a.com/1'), url: 'http://a.com/sitemap.xml' },
    });
    const r = await loadSitemap('https://a.com/sitemap.xml', fetchFn);
    expect(r.urls).toEqual([]);
    expect(r.errors[0]).toMatchObject({ error: 'redirect_other_origin' });
  });

  it('the redirect mode asked is follow, with a timeout signal', async () => {
    const fetchFn = site({ 'https://a.com/sitemap.xml': urlset() });
    await loadSitemap('https://a.com/sitemap.xml', fetchFn);
    expect(fetchFn.mock.calls[0]?.[1]).toMatchObject({ redirect: 'follow', signal: expect.any(AbortSignal) });
  });

  it('per-file errors: HTTP status, network, not a sitemap — the other files still count', async () => {
    const fetchFn = site({
      'https://a.com/index.xml': index(
        'https://a.com/404.xml',
        'https://a.com/gone.xml',
        'https://a.com/page',
        'https://a.com/ok.xml',
      ),
      'https://a.com/404.xml': { status: 404 },
      'https://a.com/page': '<html><body>not a sitemap</body></html>',
      'https://a.com/ok.xml': urlset('https://a.com/ok'),
    });
    const r = await loadSitemap('https://a.com/index.xml', fetchFn);
    expect(r.urls).toEqual(['https://a.com/ok']);
    expect(r.errors).toEqual([
      { url: 'https://a.com/404.xml', error: 'http_status', detail: '404' },
      { url: 'https://a.com/gone.xml', error: 'network' },
      { url: 'https://a.com/page', error: 'not_sitemap' },
    ]);
  });

  it('a compressed file is refused: by its .gz name without a request, by the gzip bytes otherwise', async () => {
    const fetchFn = site({
      'https://a.com/index.xml': index('https://a.com/s1.xml.gz', 'https://a.com/s2.xml'),
      'https://a.com/s2.xml': new Uint8Array([0x1f, 0x8b, 8, 0, 0, 0]),
    });
    const r = await loadSitemap('https://a.com/index.xml', fetchFn);
    expect(r.errors).toEqual([
      { url: 'https://a.com/s1.xml.gz', error: 'gzip' },
      { url: 'https://a.com/s2.xml', error: 'gzip' },
    ]);
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it('a timeout is an error of that file', async () => {
    const fetchFn = vi.fn(async () => {
      throw new DOMException('The operation timed out.', 'TimeoutError');
    }) as unknown as typeof fetch;
    expect((await loadSitemap('https://a.com/sitemap.xml', fetchFn)).errors).toEqual([
      { url: 'https://a.com/sitemap.xml', error: 'timeout' },
    ]);
  });

  it('20 MB in all: a file that would pass it is refused and later files are not asked', async () => {
    const big = 'x'.repeat(SITEMAP_LIMITS.totalBytes - 1000);
    const fetchFn = site({
      'https://a.com/index.xml': index('https://a.com/big.xml', 'https://a.com/s1.xml', 'https://a.com/s2.xml'),
      'https://a.com/big.xml': `${urlset('https://a.com/big')}<!--${big}-->`,
      'https://a.com/s1.xml': urlset(
        ...Array.from({ length: 40 }, (_, i) => `https://a.com/page-${i}-${'p'.repeat(20)}`),
      ),
      'https://a.com/s2.xml': urlset('https://a.com/2'),
    });
    const r = await loadSitemap('https://a.com/index.xml', fetchFn);
    expect(r.urls).toEqual(['https://a.com/big']);
    expect(r.errors).toEqual([
      { url: 'https://a.com/s1.xml', error: 'too_big' },
      { url: 'https://a.com/s2.xml', error: 'too_big' },
    ]);
    expect(fetchFn).toHaveBeenCalledTimes(3);
  });

  it('a declared Content-Length over the limit is refused without reading the body', async () => {
    const fetchFn = site({
      'https://a.com/sitemap.xml': {
        body: urlset('https://a.com/1'),
        headers: { 'content-length': String(SITEMAP_LIMITS.totalBytes + 1) },
      },
    });
    const r = await loadSitemap('https://a.com/sitemap.xml', fetchFn);
    expect(r).toMatchObject({ urls: [], errors: [{ error: 'too_big' }] });
  });

  it('stops at 50,000 URLs and says so', async () => {
    const locs = Array.from({ length: SITEMAP_LIMITS.urls + 2 }, (_, i) => `https://a.com/${i}`);
    const fetchFn = site({ 'https://a.com/sitemap.xml': urlset(...locs) });
    const r = await loadSitemap('https://a.com/sitemap.xml', fetchFn);
    expect(r.urls).toHaveLength(SITEMAP_LIMITS.urls);
    expect(r.truncated).toBe(true);
  });

  it('a file that ends exactly at 50,000 URLs: the next file is not asked, the stop is said', async () => {
    const locs = Array.from({ length: SITEMAP_LIMITS.urls }, (_, i) => `https://a.com/${i}`);
    const fetchFn = site({
      'https://a.com/index.xml': index('https://a.com/s1.xml', 'https://a.com/s2.xml'),
      'https://a.com/s1.xml': urlset(...locs),
      'https://a.com/s2.xml': urlset('https://a.com/more'),
    });
    const r = await loadSitemap('https://a.com/index.xml', fetchFn);
    expect(r.urls).toHaveLength(SITEMAP_LIMITS.urls);
    expect(r.truncated).toBe(true);
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it.each([
    'https://*/sitemap.xml',
    'https://*.example.com/sitemap.xml',
    'https://%2A.example.com/sitemap.xml',
    'https://example.com:8443/sitemap.xml',
  ])('%s: refused without a request (a pattern for many sites, or a port)', async (address) => {
    expect(sitemapOrigin(address)).toBeNull();
    const fetchFn = site({ [address]: urlset('https://example.com/1') });
    expect((await loadSitemap(address, fetchFn)).errors).toEqual([{ url: address, error: 'not_https' }]);
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('an address with a user name and password is refused before any request', async () => {
    const address = 'https://user:secret@example.com/sitemap.xml';
    expect(sitemapOrigin(address)).toBeNull();
    const r = await loadSitemap(address, site({}));
    expect(r.errors).toEqual([{ url: 'https://example.com/sitemap.xml', error: 'not_https' }]);
    expect(JSON.stringify(r)).not.toContain('secret');
  });

  it('a nested file or a redirect with credentials: shown without them', async () => {
    const fetchFn = site({
      'https://a.com/index.xml': index('https://u:secret@b.com/s.xml', 'https://a.com/s1.xml'),
      'https://a.com/s1.xml': { body: urlset('https://a.com/1'), url: 'https://u:secret@c.com/s1.xml' },
    });
    const r = await loadSitemap('https://a.com/index.xml', fetchFn);
    expect(r.errors).toEqual([
      { url: 'https://b.com/s.xml', error: 'other_origin' },
      { url: 'https://a.com/s1.xml', error: 'redirect_other_origin', detail: 'https://c.com/s1.xml' },
    ]);
  });

  it('a page address of a sitemap shown as invalid loses its login too', async () => {
    const fetchFn = site({
      'https://a.com/sitemap.xml': urlset('https://a.com/1', 'https://u:secret@a.com:bad/2', 'ftp://u:secret@a.com/3'),
    });
    const r = await loadSitemap('https://a.com/sitemap.xml', fetchFn);
    expect(r.urls).toEqual(['https://a.com/1']);
    expect(r.invalid).toEqual(['https://a.com:bad/2', 'ftp://a.com/3']);
    expect(JSON.stringify(r)).not.toContain('secret');
  });

  it('a nested address the parser refuses still loses its credentials in the error', async () => {
    const fetchFn = site({ 'https://a.com/index.xml': index('https://u:secret@a.com:bad/s.xml') });
    const r = await loadSitemap('https://a.com/index.xml', fetchFn);
    expect(r.errors).toEqual([{ url: 'https://a.com:bad/s.xml', error: 'not_https' }]);
  });

  it.each([
    ['https:/u:secret@a.com:bad/s.xml', 'https:/a.com:bad/s.xml'],
    ['https:u:secret@a.com:bad/s.xml', 'https:a.com:bad/s.xml'],
    ['u:secret@a.com:bad/s.xml', 'u:a.com:bad/s.xml'],
    ['ftp://u:secret@a.com/s.xml', 'ftp://a.com/s.xml'],
    ['https://u:p@ss@a.com:bad/s.xml', 'https://a.com:bad/s.xml'],
  ])('a broken address %s loses everything up to its last @', async (child, shown) => {
    const fetchFn = site({ 'https://a.com/index.xml': index(child) });
    const r = await loadSitemap('https://a.com/index.xml', fetchFn);
    expect(r.errors).toEqual([{ url: shown, error: 'not_https' }]);
    expect(JSON.stringify(r)).not.toContain('secret');
  });

  it('a stop given before the load: nothing is asked', async () => {
    const stop = new AbortController();
    stop.abort();
    const fetchFn = site({ 'https://a.com/sitemap.xml': urlset('https://a.com/1') });
    expect(await loadSitemap('https://a.com/sitemap.xml', fetchFn, stop.signal)).toMatchObject({
      urls: [],
      errors: [],
    });
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it.each(['the answer', 'the body'])(
    '15 s without %s: the file is a timeout error, the next one is read',
    async (where) => {
      vi.useFakeTimers();
      try {
        const fetchFn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
          const url = String(input);
          const answer = (body: BodyInit) => {
            const res = new Response(body);
            Object.defineProperty(res, 'url', { value: url });
            return res;
          };
          const aborted = (fn: () => void) => init?.signal?.addEventListener('abort', fn);
          if (url === 'https://a.com/index.xml') return answer(index('https://a.com/slow.xml', 'https://a.com/s2.xml'));
          if (url === 'https://a.com/s2.xml') return answer(urlset('https://a.com/2'));
          if (where === 'the answer')
            return new Promise<Response>((_, reject) =>
              aborted(() => reject(new DOMException('aborted', 'AbortError'))),
            );
          // Headers came, the body hangs; a real fetch errors its body stream when its signal aborts.
          return answer(
            new ReadableStream<Uint8Array>({
              start(c) {
                aborted(() => c.error(new DOMException('aborted', 'AbortError')));
              },
            }),
          );
        }) as unknown as typeof fetch;
        const pending = loadSitemap('https://a.com/index.xml', fetchFn);
        await vi.advanceTimersByTimeAsync(SITEMAP_LIMITS.timeoutMs);
        const r = await pending;
        expect(r.errors).toEqual([{ url: 'https://a.com/slow.xml', error: 'timeout' }]);
        expect(r.urls).toEqual(['https://a.com/2']);
      } finally {
        vi.useRealTimers();
      }
    },
  );

  it('an IDN host passes in punycode', () => {
    expect(sitemapOrigin('https://пример.рф/sitemap.xml')).toBe('https://xn--e1afmkfd.xn--p1ai');
  });

  it('a redirect within the origin to a .gz address is refused', async () => {
    const fetchFn = site({
      'https://a.com/sitemap.xml': { body: urlset('https://a.com/1'), url: 'https://a.com/sitemap.xml.gz' },
    });
    expect((await loadSitemap('https://a.com/sitemap.xml', fetchFn)).errors).toEqual([
      { url: 'https://a.com/sitemap.xml', error: 'gzip' },
    ]);
  });

  it('bytes of a file that broke off still count against the 20 MB', async () => {
    const part = SITEMAP_LIMITS.totalBytes - 1000;
    let sent = false;
    const pages: Record<string, () => Response> = {
      'https://a.com/index.xml': () =>
        new Response(index('https://a.com/broken.xml', 'https://a.com/s1.xml', 'https://a.com/s2.xml')),
      'https://a.com/broken.xml': () =>
        new Response(
          new ReadableStream<Uint8Array>({
            // The bytes are read first, then the connection breaks (error() in start would drop them).
            pull(c) {
              if (sent) c.error(new TypeError('network error'));
              else {
                sent = true;
                c.enqueue(new Uint8Array(part));
              }
            },
          }),
        ),
      'https://a.com/s1.xml': () =>
        new Response(urlset(...Array.from({ length: 40 }, (_, i) => `https://a.com/page-${i}-${'p'.repeat(20)}`))),
      'https://a.com/s2.xml': () => new Response(urlset('https://a.com/2')),
    };
    const fetchFn = vi.fn(async (input: RequestInfo | URL) => {
      const res = pages[String(input)]?.();
      if (!res) throw new TypeError('Failed to fetch');
      Object.defineProperty(res, 'url', { value: String(input) });
      return res;
    }) as unknown as typeof fetch & ReturnType<typeof vi.fn>;
    const r = await loadSitemap('https://a.com/index.xml', fetchFn);
    expect(r.errors).toEqual([
      { url: 'https://a.com/broken.xml', error: 'network' },
      { url: 'https://a.com/s1.xml', error: 'too_big' },
      { url: 'https://a.com/s2.xml', error: 'too_big' },
    ]);
    expect(fetchFn).toHaveBeenCalledTimes(3);
  });

  it('a stop from outside: the request under way is aborted, no file is asked after, no error for it', async () => {
    const stop = new AbortController();
    const asked: string[] = [];
    const fetchFn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      asked.push(url);
      if (url === 'https://a.com/index.xml') {
        const res = new Response(index('https://a.com/s1.xml', 'https://a.com/s2.xml'));
        Object.defineProperty(res, 'url', { value: url });
        return res;
      }
      // s1 hangs until aborted.
      return new Promise<Response>((_, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
        stop.abort();
      });
    }) as unknown as typeof fetch;
    const r = await loadSitemap('https://a.com/index.xml', fetchFn, stop.signal);
    expect(asked).toEqual(['https://a.com/index.xml', 'https://a.com/s1.xml']);
    expect(r.errors).toEqual([]);
  });
});

describe('FR-IDX-1: the first column of a CSV of URLs', () => {
  it('a comma CSV: a URL with ; stays whole', () => {
    expect(csvUrlColumn('https://example.com/catalog;color=red,product')).toBe('https://example.com/catalog;color=red');
  });

  it('a ; CSV (Excel in many locales): a URL with commas stays whole', () => {
    expect(csvUrlColumn('URL;Status\nhttps://a.com/x,y;200\nhttps://a.com/z;404')).toBe(
      'URL\nhttps://a.com/x,y\nhttps://a.com/z',
    );
  });

  it('a quoted field may hold the delimiter and doubled quotes', () => {
    expect(csvUrlColumn('"https://a.com/?q=a,b",1\n"https://a.com/""x""",2')).toBe(
      'https://a.com/?q=a,b\nhttps://a.com/"x"',
    );
  });

  it('one quoted column: the quotes go, a comma inside stays', () => {
    expect(csvUrlColumn('"https://example.com/a"\n"https://example.com/b,c"')).toBe(
      'https://example.com/a\nhttps://example.com/b,c',
    );
  });

  it('a tab CSV, and a file with one column', () => {
    expect(csvUrlColumn('https://a.com/1\tok\nhttps://a.com/2\tok')).toBe('https://a.com/1\nhttps://a.com/2');
    expect(csvUrlColumn('https://a.com/1\nhttps://a.com/2,3')).toBe('https://a.com/1\nhttps://a.com/2,3');
  });
});

describe('FR-IDX-1: a quoted CSV field may hold a line break', () => {
  it('a comment over two lines in the second column does not become a URL', () => {
    const text = 'URL,Comment\nhttps://a.com/1,"line one\nhttps://evil.example/2"\nhttps://a.com/3,ok';
    expect(csvUrlColumn(text)).toBe('URL\nhttps://a.com/1\nhttps://a.com/3');
    expect(csvUrlColumn(text.replaceAll('\n', '\r\n'))).toBe('URL\nhttps://a.com/1\nhttps://a.com/3');
  });

  it('the same in a ; CSV with doubled quotes inside the multi-line field', () => {
    expect(csvUrlColumn('https://a.com/1;"say ""hi""\nthere"\nhttps://a.com/2;x')).toBe(
      'https://a.com/1\nhttps://a.com/2',
    );
  });

  it('a first field over two lines (a cell with a list) gives a URL per line; its other column does not', () => {
    expect(csvUrlColumn('URL,Comment\n"https://a.com/1\nhttps://a.com/2","x,\ny"\nhttps://a.com/3,ok')).toBe(
      'URL\nhttps://a.com/1\nhttps://a.com/2\nhttps://a.com/3',
    );
  });

  it('one quoted column over two lines: a URL per line, no stray quote', () => {
    expect(csvUrlColumn('"https://a.com/1\nhttps://a.com/2"\n"https://a.com/3"')).toBe(
      'https://a.com/1\nhttps://a.com/2\nhttps://a.com/3',
    );
  });

  it('a ; CSV with a quoted comma: the quote after ; joins no lines, so ; wins (with or without a header)', () => {
    const body = 'https://a.com/1;"Paris,"\nhttps://a.com/2;"Rome"';
    expect(csvUrlColumn(`URL;City, State\n${body}`)).toBe('URL\nhttps://a.com/1\nhttps://a.com/2');
    expect(csvUrlColumn(body)).toBe('https://a.com/1\nhttps://a.com/2');
  });

  it('the delimiter after a URL header wins: a comment holding the other kind adds no URL', () => {
    expect(csvUrlColumn('URL,Comment;tag\nhttps://a.com/1,"note;one\nhttps://a.com/2;two"')).toBe(
      'URL\nhttps://a.com/1',
    );
  });

  it('a quote never closed after the delimiter is chosen: every line still gives its URL', () => {
    expect(
      csvUrlColumn('URL,x\nhttps://a.com/1,ok\nhttps://a.com/2,"open\nhttps://a.com/3,ok\nhttps://a.com/4,ok'),
    ).toBe('URL\nhttps://a.com/1\nhttps://a.com/2\nhttps://a.com/3\nhttps://a.com/4');
  });

  it('inch marks inside a field join no lines', () => {
    expect(csvUrlColumn('https://a.com/1,12" wide\nhttps://a.com/2,10" tall\nhttps://a.com/3,ok')).toBe(
      'https://a.com/1\nhttps://a.com/2\nhttps://a.com/3',
    );
  });

  it('a tab after the URL header is the delimiter, even if the next header starts with a comma', () => {
    expect(csvUrlColumn('URL\t,Comment\nhttps://a.com/1\thttps://a.com/2,ok')).toBe('URL\nhttps://a.com/1');
  });

  it('an unclosed quote past the sample: lines, empty ones dropped', () => {
    const ok = [1, 2, 3, 4, 5].map((n) => `https://a.com/${n},ok`).join('\n');
    expect(csvUrlColumn(`${ok}\n\nhttps://a.com/6,"open\n\nhttps://a.com/7,ok\n`)).toBe(
      [1, 2, 3, 4, 5, 6, 7].map((n) => `https://a.com/${n}`).join('\n'),
    );
  });

  it('a URL holding "url;" is no header', () => {
    expect(csvUrlColumn('https://a.com/url;x,1\nhttps://b.com/p;y,2')).toBe('https://a.com/url;x\nhttps://b.com/p;y');
  });

  it('empty lines between records are dropped', () => {
    expect(csvUrlColumn('https://a.com/1,x\n\n\r\n\nhttps://a.com/2,y\n')).toBe('https://a.com/1\nhttps://a.com/2');
  });

  it('a long run of spaces is read in linear time', () => {
    const text = `https://a.com/1${' '.repeat(200_000)},x\nhttps://a.com/2,y`;
    const t0 = performance.now();
    expect(csvUrlColumn(text)).toBe('https://a.com/1\nhttps://a.com/2');
    expect(performance.now() - t0).toBeLessThan(1000);
  });

  it('a quote never closed does not swallow the rest of the file', () => {
    expect(csvUrlColumn('https://a.com/1,ok\n"https://a.com/2,ok\nhttps://a.com/3,ok').split('\n')).toHaveLength(3);
  });

  it('a quote inside a field opens nothing', () => {
    expect(csvUrlColumn('https://a.com/1,say "x\nhttps://a.com/2,y')).toBe('https://a.com/1\nhttps://a.com/2');
  });
});
