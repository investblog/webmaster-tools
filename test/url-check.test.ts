// @vitest-environment happy-dom
import {
  checkHost,
  checkPatterns,
  checkUrl,
  checkUrls,
  headerNoindex,
  NOT_WORTH,
  pageVerdict,
  URL_CHECK_LIMITS,
  URL_VERDICTS,
} from '@shared/url-check';
import { afterEach, describe, expect, it, vi } from 'vitest';

/** A response as an extension's fetch gives it: `type`, `url` and `redirected` set by hand. */
function answer(
  body: BodyInit | null,
  init: ResponseInit & { type?: ResponseType; url?: string; redirected?: boolean } = {},
): Response {
  const res = new Response(body, init);
  if (init.type) Object.defineProperty(res, 'type', { value: init.type });
  if (init.url) Object.defineProperty(res, 'url', { value: init.url });
  if (init.redirected) Object.defineProperty(res, 'redirected', { value: true });
  return res;
}
const html = (head: string, headers: Record<string, string> = {}) =>
  answer(`<!doctype html><html><head>${head}</head><body>x</body></html>`, {
    headers: { 'content-type': 'text/html; charset=utf-8', ...headers },
  });
const opaque = () => answer(null, { status: 200, type: 'opaqueredirect' });

afterEach(() => {
  vi.useRealTimers();
});

describe('FR-IDX-2b: which URLs can be checked, and the access asked', () => {
  it('http(s), a plain host, no port or login', () => {
    expect(checkHost('https://a.com/x')).toBe('a.com');
    expect(checkHost('http://www.a.com/x?q=1')).toBe('www.a.com');
    expect(checkHost('https://a.com:8443/x')).toBeNull(); // Firefox match patterns take no port
    expect(checkHost('https://u:p@a.com/x')).toBeNull();
    expect(checkHost('ftp://a.com/x')).toBeNull();
    expect(checkHost('not a url')).toBeNull();
  });

  it('both schemes of each host, once', () => {
    expect(checkPatterns(['https://a.com/1', 'http://a.com/2', 'http://ww16.a.com/', 'https://a.com:1/'])).toEqual([
      'http://a.com/*',
      'https://a.com/*',
      'http://ww16.a.com/*',
      'https://ww16.a.com/*',
    ]);
  });

  it('every verdict but ok, timeout and http_status is not worth requesting', () => {
    expect(URL_VERDICTS.filter((v) => !NOT_WORTH.has(v))).toEqual(['ok', 'timeout', 'http_status']);
  });
});

describe('FR-IDX-2b: noindex and canonical', () => {
  it('X-Robots-Tag: for every crawler or for Googlebot only', () => {
    expect(headerNoindex('noindex')).toBe(true);
    expect(headerNoindex('NONE')).toBe(true);
    expect(headerNoindex('googlebot: noindex')).toBe(true);
    expect(headerNoindex('max-snippet: 20, noindex')).toBe(true); // a valued directive is no user agent
    expect(headerNoindex('otherbot: noindex, nofollow')).toBe(false);
    expect(headerNoindex('googlebot: nofollow, otherbot: noindex')).toBe(false);
    expect(headerNoindex('unavailable_after: 25 Jun 2010 15:00:00 PST')).toBe(false);
    expect(headerNoindex('nofollow')).toBe(false);
    expect(headerNoindex(null)).toBe(false);
  });

  it('meta robots or googlebot with noindex or none; another crawler does not count', () => {
    const page = (meta: string) => `<head>${meta}</head>`;
    expect(pageVerdict(page('<meta name="robots" content="index, noindex">'), 'https://a.com/')).toEqual({
      verdict: 'noindex',
    });
    expect(pageVerdict(page('<meta name="GoogleBot" content="NONE">'), 'https://a.com/')).toEqual({
      verdict: 'noindex',
    });
    expect(pageVerdict(page('<meta name="bingbot" content="noindex">'), 'https://a.com/')).toBeNull();
    expect(pageVerdict(page('<meta name="robots" content="nofollow">'), 'https://a.com/')).toBeNull();
  });

  it('the canonical resolved against the URL (or <base>); a fragment does not count', () => {
    const url = 'https://a.com/lat/page/';
    const canon = (href: string, extra = '') => `<head>${extra}<link rel="canonical" href="${href}"></head>`;
    expect(pageVerdict(canon('/lat/page/'), url)).toBeNull();
    expect(pageVerdict(canon('https://a.com/lat/page/#top'), url)).toBeNull();
    expect(pageVerdict(canon('/'), url)).toEqual({ verdict: 'canonical_elsewhere', detail: 'https://a.com/' });
    expect(pageVerdict(canon('page/', '<base href="https://a.com/lat/">'), url)).toBeNull();
    expect(pageVerdict(canon('https://a.com/x'), 'https://a.com/x?wmc-currency=eur')).toEqual({
      verdict: 'canonical_elsewhere',
      detail: 'https://a.com/x',
    });
    // rel is a token list, in any case.
    expect(pageVerdict('<link rel="alternate Canonical" href="/b">', 'https://a.com/a')).toEqual({
      verdict: 'canonical_elsewhere',
      detail: 'https://a.com/b',
    });
    expect(pageVerdict('<link rel="alternate" href="/b">', 'https://a.com/a')).toBeNull();
  });
});

describe('FR-IDX-2b: one URL', () => {
  it('asks without cookies, past the cache, without following a redirect', async () => {
    const fetchFn = vi.fn(async () => html(''));
    expect(await checkUrl('https://a.com/', fetchFn)).toEqual({ verdict: 'ok' });
    expect(fetchFn).toHaveBeenCalledWith(
      'https://a.com/',
      expect.objectContaining({ credentials: 'omit', cache: 'no-store', redirect: 'manual' }),
    );
  });

  it('an opaque redirect: a second request that follows it names the target', async () => {
    const fetchFn = vi.fn(async (_u: RequestInfo | URL, init?: RequestInit) =>
      init?.redirect === 'manual' ? opaque() : answer('x', { url: 'https://a.com/', redirected: true }),
    );
    expect(await checkUrl('http://a.com/', fetchFn)).toEqual({ verdict: 'redirect', detail: 'https://a.com/' });
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it('an opaque redirect whose target cannot be read: a redirect without one', async () => {
    const fetchFn = vi.fn(async (_u: RequestInfo | URL, init?: RequestInit) => {
      if (init?.redirect === 'manual') return opaque();
      throw new TypeError('Failed to fetch'); // a target on a host not granted
    });
    expect(await checkUrl('https://a.com/tr/', fetchFn)).toEqual({ verdict: 'redirect' });
  });

  it('a 3xx with Location: the target from it, no second request', async () => {
    const fetchFn = vi.fn(async () => answer(null, { status: 301, headers: { location: '/new/' } }));
    expect(await checkUrl('https://a.com/old/', fetchFn)).toEqual({
      verdict: 'redirect',
      detail: 'https://a.com/new/',
    });
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it('a network error (a host that does not resolve) is unreachable', async () => {
    const fetchFn = vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    });
    expect(await checkUrl('http://ww16.a.com/', fetchFn)).toEqual({ verdict: 'unreachable' });
  });

  it.each([
    [404, { verdict: 'not_found' }],
    [410, { verdict: 'not_found' }],
    [204, { verdict: 'no_content', detail: '204' }],
    [503, { verdict: 'server_error', detail: '503' }],
    [403, { verdict: 'http_status', detail: '403' }],
    [429, { verdict: 'http_status', detail: '429' }],
  ])('status %i', async (status, want) => {
    const fetchFn = vi.fn(async () => answer(status === 204 ? null : 'x', { status }));
    expect(await checkUrl('https://a.com/x', fetchFn)).toEqual(want);
  });

  it('X-Robots-Tag noindex: the body is not read', async () => {
    const res = html('', { 'x-robots-tag': 'noindex' });
    const text = vi.spyOn(res, 'text');
    const reader = vi.spyOn(res.body as ReadableStream, 'getReader');
    expect(
      await checkUrl(
        'https://a.com/x',
        vi.fn(async () => res),
      ),
    ).toEqual({ verdict: 'noindex' });
    expect(text).not.toHaveBeenCalled();
    expect(reader).not.toHaveBeenCalled();
  });

  it('a 200 that is not HTML is ok; an HTML page says its canonical', async () => {
    const pdf = answer('%PDF', { headers: { 'content-type': 'application/pdf' } });
    expect(
      await checkUrl(
        'https://a.com/f.pdf',
        vi.fn(async () => pdf),
      ),
    ).toEqual({ verdict: 'ok' });
    const dup = html('<link rel="canonical" href="https://a.com/">');
    expect(
      await checkUrl(
        'https://a.com/index.html',
        vi.fn(async () => dup),
      ),
    ).toEqual({
      verdict: 'canonical_elsewhere',
      detail: 'https://a.com/',
    });
  });

  it('a big page: only the first 2 MB are read — the head is in them', async () => {
    const chunk = new TextEncoder().encode('x'.repeat(256 * 1024));
    let pulls = 0;
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(new TextEncoder().encode('<head><meta name="robots" content="noindex"></head><body>'));
      },
      pull(c) {
        pulls++;
        c.enqueue(chunk);
      },
    });
    const res = answer(body, { headers: { 'content-type': 'text/html' } });
    expect(
      await checkUrl(
        'https://a.com/big',
        vi.fn(async () => res),
      ),
    ).toEqual({ verdict: 'noindex' });
    expect(pulls * chunk.byteLength).toBeLessThanOrEqual(URL_CHECK_LIMITS.bodyBytes + 2 * chunk.byteLength);
  });

  it('no answer in 15 s: timeout (unsure)', async () => {
    vi.useFakeTimers();
    const fetchFn = vi.fn(
      (_u: RequestInfo | URL, init?: RequestInit) =>
        new Promise<Response>((_, reject) =>
          init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))),
        ),
    );
    const pending = checkUrl('https://a.com/slow', fetchFn);
    await vi.advanceTimersByTimeAsync(URL_CHECK_LIMITS.timeoutMs);
    expect(await pending).toEqual({ verdict: 'timeout' });
  });

  it('stopped: no verdict', async () => {
    const stop = new AbortController();
    const fetchFn = vi.fn(
      (_u: RequestInfo | URL, init?: RequestInit) =>
        new Promise<Response>((_, reject) =>
          init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))),
        ),
    );
    const pending = checkUrl('https://a.com/x', fetchFn, stop.signal);
    stop.abort();
    expect(await pending).toBeUndefined();
    expect(await checkUrl('https://a.com/x', fetchFn, stop.signal)).toBeUndefined();
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });
});

describe('FR-IDX-2b: a list', () => {
  it('4 at a time; every answer as it comes', async () => {
    let now = 0;
    let most = 0;
    const fetchFn = vi.fn(async () => {
      most = Math.max(most, ++now);
      await new Promise((r) => setTimeout(r, 1));
      now--;
      return html('');
    });
    const urls = Array.from({ length: 10 }, (_, i) => `https://a.com/${i}`);
    const got: string[] = [];
    await checkUrls(urls, (u) => got.push(u), fetchFn);
    expect(most).toBe(URL_CHECK_LIMITS.parallel);
    expect(got.sort()).toEqual([...urls].sort());
  });

  it('stopped: nothing more is asked or said', async () => {
    const stop = new AbortController();
    const got: string[] = [];
    const fetchFn = vi.fn(async () => {
      stop.abort();
      return html('');
    });
    await checkUrls(
      ['https://a.com/1', 'https://a.com/2', 'https://a.com/3', 'https://a.com/4', 'https://a.com/5'],
      (u) => got.push(u),
      fetchFn,
      stop.signal,
    );
    expect(got).toEqual([]);
    expect(fetchFn.mock.calls.length).toBeLessThanOrEqual(URL_CHECK_LIMITS.parallel);
  });
});
