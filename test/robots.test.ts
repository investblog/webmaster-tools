// @vitest-environment happy-dom
// FR-IDX-2b, robots.txt: Googlebot's rules, as Google reads the file (docs/research/robots-txt.md).
import { blockingRule, normalisePattern, parseRobots, ROBOTS_BYTES } from '@shared/robots';
import { checkUrls, readRobots, type UrlCheck } from '@shared/url-check';
import { describe, expect, it, vi } from 'vitest';

const blocked = (robots: string, path: string) => blockingRule(parseRobots(robots), `https://a.com${path}`);
const rules = (lines: string) => `User-agent: *\n${lines}\n`;

describe('robots.txt: matching a path (Google’s table “URL matching based on path values”)', () => {
  const cases: [string, string[], string[]][] = [
    ['/', ['/', '/any/page.html'], []],
    ['/*', ['/', '/any/page.html'], []],
    ['/$', ['/'], ['/page.htm', '/?q=1']],
    [
      '/fish',
      ['/fish', '/fish.html', '/fish/salmon.html', '/fishheads', '/fishheads/yummy.html', '/fish.php?id=anything'],
      ['/Fish.asp', '/catfish', '/?id=fish', '/desert/fish'],
    ],
    ['/fish*', ['/fish', '/fish.html', '/fishheads', '/fish.php?id=anything'], ['/Fish.asp', '/catfish']],
    [
      '/fish/',
      ['/fish/', '/fish/?id=anything', '/fish/salmon.htm'],
      ['/fish', '/fish.html', '/animals/fish/', '/Fish/Salmon.asp'],
    ],
    [
      '/*.php',
      [
        '/index.php',
        '/filename.php',
        '/folder/filename.php',
        '/folder/filename.php?parameters',
        '/folder/any.php.file.html',
        '/filename.php/',
      ],
      ['/', '/windows.PHP'],
    ],
    [
      '/*.php$',
      ['/filename.php', '/folder/filename.php'],
      ['/filename.php?parameters', '/filename.php/', '/filename.php5', '/windows.PHP'],
    ],
    ['/fish*.php', ['/fish.php', '/fishheads/catfish.php?parameters'], ['/Fish.PHP']],
  ];
  for (const [pattern, yes, no] of cases)
    it(pattern, () => {
      for (const p of yes) expect(blocked(rules(`Disallow: ${pattern}`), p), `${pattern} ${p}`).not.toBeNull();
      for (const p of no) expect(blocked(rules(`Disallow: ${pattern}`), p), `${pattern} ${p}`).toBeNull();
    });
});

describe('robots.txt: precedence (Google’s table “Order of precedence for rules”)', () => {
  const cases: [string, string, boolean][] = [
    ['/page', 'Allow: /p\nDisallow: /', false],
    ['/folder/page', 'Allow: /folder\nDisallow: /folder', false],
    ['/page.htm', 'Allow: /page\nDisallow: /*.htm', true],
    ['/page.php5', 'Allow: /page\nDisallow: /*.ph', false],
    ['/', 'Allow: /$\nDisallow: /', false],
    ['/page.htm', 'Allow: /$\nDisallow: /', true],
  ];
  for (const [path, lines, closed] of cases)
    it(`${path} — ${lines.replace('\n', ', ')}`, () => {
      expect(blocked(rules(lines), path) !== null).toBe(closed);
    });

  it('the note names the winning rule as the site wrote it', () => {
    expect(blocked(rules('Disallow: /t\nDisallow: /tag/'), '/tag/x')?.line).toBe('Disallow: /tag/');
  });
});

describe('robots.txt: the group Googlebot follows', () => {
  it('its own group, combined; the * group then does not count, even with no rules in Googlebot’s', () => {
    const file =
      'User-agent: *\nDisallow: /a\n\nUser-agent: Googlebot\nDisallow: /b\n\nUser-agent: googlebot\nDisallow: /c\n';
    expect(blocked(file, '/a')).toBeNull();
    expect(blocked(file, '/b')).not.toBeNull();
    expect(blocked(file, '/c')).not.toBeNull();
    expect(blocked('User-agent: *\nDisallow: /\n\nUser-agent: Googlebot\nAllow:\n', '/x')).toBeNull();
  });

  it('googlebot-news, -image and other bots are not Googlebot: the * group applies', () => {
    const file =
      'User-agent: Googlebot-News\nUser-agent: Googlebot-Image\nDisallow: /\n\nUser-agent: *\nDisallow: /x\n';
    expect(blocked(file, '/y')).toBeNull();
    expect(blocked(file, '/x')).not.toBeNull();
    expect(blocked('User-agent: Bingbot\nDisallow: /\n', '/x')).toBeNull(); // no group: nothing applies
  });

  it('the token is the leading name: googlebot/2.1 and googlebot* are googlebot; case does not matter', () => {
    expect(blocked('User-agent: GOOGLEBOT/2.1\nDisallow: /\n', '/x')).not.toBeNull();
    expect(blocked('User-agent: googlebot*\nDisallow: /\n', '/x')).not.toBeNull();
  });

  it('agent lines share a group; a Sitemap line does not end it; the order of groups does not matter', () => {
    expect(
      blocked('User-agent: a\nSitemap: https://a.com/s.xml\nUser-agent: googlebot\nDisallow: /\n', '/x'),
    ).not.toBeNull();
    expect(blocked('User-agent: googlebot\nDisallow: /g\nUser-agent: other\nDisallow: /o\n', '/o')).toBeNull();
  });

  it('a rule outside any group, an empty value and unknown fields close nothing', () => {
    expect(blocked('Disallow: /\nUser-agent: *\nCrawl-delay: 5\n', '/x')).toBeNull();
    expect(blocked(rules('Disallow:'), '/x')).toBeNull();
  });
});

describe('robots.txt: the file', () => {
  it('BOM, CR / LF / CR LF, comments, field case, Google’s misspellings and a missing colon', () => {
    expect(blocked('\uFEFFuser-agent: *\rdisallow: /a # old\r\n', '/a')).not.toBeNull();
    expect(blocked('USER-AGENT: *\nDISALLOW: /a\n', '/a')).not.toBeNull();
    expect(blocked('useragent: *\ndisalow: /a\n', '/a')).not.toBeNull();
    expect(blocked('User-agent *\nDisallow /a\n', '/a')).not.toBeNull();
    expect(blocked(rules('# Disallow: /'), '/a')).toBeNull();
  });

  it('an HTML page in place of the file (a parked domain) closes nothing', () => {
    expect(parseRobots('<!doctype html><html><body><h1>This domain is for sale</h1></body></html>')).toEqual([]);
  });

  it('raw UTF-8 equals its escapes; escapes compare in upper case', () => {
    expect(normalisePattern('/foo/bar/ツ')).toBe('/foo/bar/%E3%83%84');
    expect(blocked(rules('Disallow: /foo/bar/ツ'), '/foo/bar/%E3%83%84')).not.toBeNull();
    expect(blocked(rules('Disallow: /foo/bar/%e3%83%84'), '/foo/bar/ツ')).not.toBeNull();
    expect(blocked(rules('Disallow: /a.b+c(d)'), '/a.b+c(d)')).not.toBeNull(); // regex characters are plain
    expect(blocked(rules('Disallow: /a.b'), '/axb')).toBeNull();
  });

  it('allowing /dir/index.html allows /dir/ itself (Google’s parser)', () => {
    expect(blocked(rules('Disallow: /\nAllow: /index.html'), '/')).toBeNull();
    expect(blocked(rules('Disallow: /\nAllow: /index.html'), '/other')).not.toBeNull();
  });
});

const res = (body: string | null, status = 200) => new Response(body, { status });

describe('robots.txt: reading it (FR-IDX-2b)', () => {
  it('a 200 gives its rules; a 4xx no limits; 429, 5xx, no answer — unknown', async () => {
    expect(await readRobots('https://a.com', async () => res(rules('Disallow: /x')))).toHaveLength(1);
    for (const status of [401, 403, 404, 410])
      expect(await readRobots('https://a.com', async () => res('', status))).toEqual([]);
    for (const status of [429, 500, 503, 204])
      expect(await readRobots('https://a.com', async () => res(null, status))).toBeNull();
    expect(await readRobots('https://a.com', async () => Promise.reject(new TypeError('Failed to fetch')))).toBeNull();
  });

  it('its own origin, without cookies, past the cache, following redirects', async () => {
    const fetchFn = vi.fn(async () => res(''));
    await readRobots('http://www.a.com', fetchFn);
    expect(fetchFn).toHaveBeenCalledWith(
      'http://www.a.com/robots.txt',
      expect.objectContaining({ credentials: 'omit', cache: 'no-store', redirect: 'follow' }),
    );
  });

  it('only the first 500 KiB is read', async () => {
    const pad = `# ${'x'.repeat(ROBOTS_BYTES)}\n`;
    expect(
      await readRobots('https://a.com', async () => res(`${rules('Disallow: /a')}${pad}Disallow: /b\n`)),
    ).toHaveLength(1);
  });
});

describe('robots.txt in Check URLs', () => {
  it('once per origin; a closed URL is marked and not asked itself; the others are checked as before', async () => {
    const fetchFn = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === 'https://a.com/robots.txt') return res(rules('Disallow: /tag/'));
      if (url === 'http://a.com/robots.txt') return res('', 404);
      return new Response('<html><head></head></html>', { headers: { 'content-type': 'text/html' } });
    });
    const got = new Map<string, UrlCheck>();
    await checkUrls(
      ['https://a.com/tag/1', 'https://a.com/tag/2', 'https://a.com/post', 'http://a.com/tag/3'],
      (u, c) => got.set(u, c),
      fetchFn,
    );
    expect(got.get('https://a.com/tag/1')).toEqual({ verdict: 'robots_blocked', detail: 'Disallow: /tag/' });
    expect(got.get('https://a.com/tag/2')?.verdict).toBe('robots_blocked');
    expect(got.get('https://a.com/post')?.verdict).toBe('ok');
    expect(got.get('http://a.com/tag/3')?.verdict).toBe('ok'); // http has its own file: a 404, no limits
    const asked = fetchFn.mock.calls.map((c) => String(c[0]));
    expect(asked.filter((u) => u === 'https://a.com/robots.txt')).toHaveLength(1);
    expect(asked).not.toContain('https://a.com/tag/1');
    expect(asked).not.toContain('https://a.com/tag/2');
  });

  it('an unknown robots.txt (5xx) marks nothing: the page is checked', async () => {
    const fetchFn = vi.fn(async (input: RequestInfo | URL) =>
      String(input).endsWith('/robots.txt') ? res(null, 503) : new Response('', { status: 404 }),
    );
    const got: UrlCheck[] = [];
    await checkUrls(['https://a.com/x'], (_, c) => got.push(c), fetchFn);
    expect(got).toEqual([{ verdict: 'not_found' }]);
  });
});
