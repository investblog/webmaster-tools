/**
 * The project site (site/build.mjs → webmaster.software and ru.webmaster.software, ADR-0012): both languages carry the same strings, the colours
 * stay the extension's, every internal link lands on a built file, the paths the extension links to
 * exist, and nothing personal is published.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  ABOUT_GUIDES,
  ARTICLE_GUIDES,
  build,
  GUIDES,
  LOCALES,
  linkHeader,
  MD_HEADERS,
  mirrorPath,
  ORIGINS,
  PAGES,
  policySection,
  SECURITY_HEADERS,
  SKILLS,
  scriptJson,
} from '../site/build.mjs';
import { TABS } from '../src/panel/tabs';
import { helpPage, privacyPage, SKILL_PAGE, skillPage, uninstallPage } from '../src/shared/links';

const root = new URL('..', import.meta.url);
const read = (p: string) => readFileSync(new URL(p, root), 'utf8');

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? files(join(dir, e.name)) : [join(dir, e.name)],
  );
}

describe('strings', () => {
  it('en and ru have the same keys, none empty', () => {
    const [en, ru] = ['en', 'ru'].map((l) => JSON.parse(read(`site/i18n/${l}.json`)) as Record<string, string>);
    expect(Object.keys(ru ?? {}).sort()).toEqual(Object.keys(en ?? {}).sort());
    for (const [k, v] of [...Object.entries(en ?? {}), ...Object.entries(ru ?? {})]) {
      expect(typeof v, k).toBe('string');
      expect(v.trim(), k).not.toBe('');
    }
  });
});

describe('colours', () => {
  const tokens = (css: string, light: boolean) => {
    const at = css.indexOf(':root[data-theme="light"] {');
    const block = light ? css.slice(at, css.indexOf('\n}\n', at)) : css.slice(0, at);
    return Object.fromEntries([...block.matchAll(/--([\w-]+):\s*(#[0-9a-f]{6})\b/gi)].map((m) => [m[1], m[2]]));
  };
  const ext = read('src/entrypoints/sidepanel/theme.css');
  const site = read('site/static/css/theme.css');
  for (const light of [false, true])
    it(`the site's ${light ? 'light' : 'dark'} colours are the extension's`, () => {
      const mine = tokens(site, light);
      const theirs = tokens(ext, light);
      // Every colour pair theme-contrast.test.ts checks for the panel must be on the site, as a plain hex.
      const required = ['bg', 'bg-elevated', 'bg-soft', 'text', 'text-muted', 'border', 'border-subtle'];
      for (const k of [...required, 'primary', 'primary-hover', 'on-primary', 'accent'])
        expect(mine[k], `--${k}`).toBeDefined();
      for (const [k, v] of Object.entries(mine)) expect(v, `--${k}`).toBe(theirs[k]);
    });
});

describe('policy', () => {
  const policy = read('docs/privacy-policy.md');
  it('each language gets only its own section', () => {
    const en = policySection(policy, 'en');
    const ru = policySection(policy, 'ru');
    expect(en).toContain('## What it stores');
    expect(en).not.toMatch(/[а-яё]/i);
    expect(ru).toContain('## Что хранится');
    expect(ru).not.toContain('What it stores');
    for (const s of [en, ru]) {
      expect(s).not.toMatch(/^#{1}\s|^###/m); // the page's h1 is its own; ### became ##
      expect(s).not.toContain('`webmaster.software`');
    }
  });

  it('a policy without a language section fails the build instead of publishing nothing', () => {
    expect(() => policySection('# Policy\n\n## English\nText.\n', 'ru')).toThrow(/expected/);
    expect(() => policySection('## English\n\n## Русский\nДва.\n', 'en')).toThrow(/empty/);
    expect(() => policySection('## English\nOne.\n## English\nAgain.\n## Русский\nДва.\n', 'en')).toThrow(/expected/);
    // A stray "## " would end the section early.
    expect(() => policySection('## English\nOne.\n## Notes\nTwo.\n## Русский\nДва.\n', 'en')).toThrow(/expected/);
    expect(policySection('---\na: b\n---\n## English\r\nOne.\n\n## Русский\nДва.\n', 'en')).toBe('One.');
  });
});

it('JSON for a <script> block cannot close it early, and stays the same JSON', () => {
  const value = { description: 'a </script><script>alert(1)</script> b' };
  const out = scriptJson(value);
  expect(out).not.toContain('<');
  expect(JSON.parse(out)).toEqual(value);
});

describe('build', () => {
  let out = '';
  let all: string[] = [];
  const html = () => all.filter((f) => f.endsWith('.html'));
  const at = (p: string) => readFileSync(join(out, p), 'utf8');
  type Locale = keyof typeof ORIGINS;
  /** A site path on a language's host → the file its server sends (each host has its own tree). */
  const fileFor = (l: Locale, p: string) => join(out, l, decodeURI(p).replace(/\/$/, '/index.html'));
  /** The tree a built file belongs to. */
  const treeOf = (f: string) => relative(out, f).split(/[\\/]/)[0] as Locale;

  beforeAll(() => {
    out = mkdtempSync(join(tmpdir(), 'wmt-site-'));
    build(out, { telegram: '' });
    all = files(out);
  });
  afterAll(() => rmSync(out, { recursive: true, force: true }));

  it('builds every page on both hosts, and a 404 for each', () => {
    for (const l of LOCALES as Locale[])
      for (const p of [...PAGES, '/404.html']) expect(existsSync(fileFor(l, p)), `${l} ${p}`).toBe(true);
    // Each tree is a whole site of one language; the Pages-only files are in the Pages tree alone.
    expect(existsSync(join(out, 'en', 'ru'))).toBe(false);
    expect(existsSync(join(out, 'ru', 'ru'))).toBe(false);
    for (const f of ['_headers', '_redirects']) {
      expect(existsSync(join(out, 'en', f)), f).toBe(true);
      expect(existsSync(join(out, 'ru', f)), f).toBe(false);
    }
  });

  it('serves /favicon.ico on both hosts — an ICO of the 16, 32 and 48 px PNG icons — and every page links it', () => {
    for (const l of LOCALES as Locale[]) {
      const ico = readFileSync(join(out, l, 'favicon.ico'));
      expect([ico.readUInt16LE(0), ico.readUInt16LE(2), ico.readUInt16LE(4)], l).toEqual([0, 1, 3]);
      for (let i = 0; i < 3; i++) {
        const e = 6 + 16 * i;
        expect(ico[e], `${l} #${i}`).toBe([16, 32, 48][i]);
        const png = ico.subarray(ico.readUInt32LE(e + 12), ico.readUInt32LE(e + 12) + ico.readUInt32LE(e + 8));
        expect(png.subarray(1, 4).toString(), `${l} #${i}`).toBe('PNG');
      }
    }
    for (const f of html())
      expect(readFileSync(f, 'utf8'), f).toContain('<link rel="icon" href="/favicon.ico" sizes="32x32">');
  });

  it('serves the guide pages the extension links to, on the host of their language', () => {
    const redirects = at('en/_redirects');
    for (const l of LOCALES as Locale[])
      for (const url of Object.values(SKILL_PAGE[l])) {
        expect(url.startsWith(`${ORIGINS[l]}/`), url).toBe(true);
        const p = url.slice(ORIGINS[l].length);
        if (l === 'en') {
          // Pages adds the slash with a 301.
          expect(redirects).toContain(`${p} ${p}/ 301`);
          expect(existsSync(fileFor(l, `${p}/`)), p).toBe(true);
        } else {
          // bunny would serve the slashless path as is: the link carries the slash.
          expect(p.endsWith('/'), p).toBe(true);
          expect(existsSync(fileFor(l, p)), p).toBe(true);
        }
      }
  });

  it('§8 Help: every tab leads to a built page on its language host, with the anchor it names', () => {
    for (const tab of TABS)
      for (const [l, ui] of [
        ['en', 'en-US'],
        ['ru', 'ru'],
      ] as const) {
        const url = new URL(helpPage(tab.id, ui));
        expect(url.origin, `${tab.id} ${l}`).toBe(ORIGINS[l]);
        expect(url.pathname.endsWith('/'), `${tab.id} ${l}`).toBe(true); // bunny does not add the slash
        const page = at(join(l, decodeURI(url.pathname), 'index.html'));
        if (url.hash) expect(page, `${tab.id} ${l}`).toContain(`id="${url.hash.slice(1)}"`);
      }
  });

  it('moves the old /ru/ addresses of the main host to the Russian host, path kept', () => {
    const redirects = at('en/_redirects');
    expect(redirects).toContain(`/ru ${ORIGINS.ru}/ 301\n`);
    expect(redirects).toContain(`/ru/* ${ORIGINS.ru}/:splat 301\n`);
  });

  it('the panel sends Russian to the Russian guide and any other language to the English one', () => {
    expect(skillPage('google', 'ru')).toBe(SKILL_PAGE.ru.google);
    expect(skillPage('cloudflare', 'ru-RU')).toBe(SKILL_PAGE.ru.cloudflare);
    for (const lang of ['en', 'en-US', 'de', 'uk', 'rue', ''])
      expect(skillPage('google', lang), lang).toBe(SKILL_PAGE.en.google);
  });

  it('the welcome page links to a privacy policy the site builds, in the same language rule', () => {
    for (const [lang, l] of [
      ['ru-RU', 'ru'],
      ['de', 'en'],
    ] as const) {
      expect(privacyPage(lang)).toBe(`${ORIGINS[l]}/privacy/`);
      expect(existsSync(fileFor(l, '/privacy/')), lang).toBe(true);
    }
  });

  it('the uninstall page exists on both hosts, is not for search, and says what outlives the extension', () => {
    for (const [lang, l] of [
      ['ru', 'ru'],
      ['en-GB', 'en'],
    ] as const) {
      expect(uninstallPage(lang)).toBe(`${ORIGINS[l]}/uninstall/`);
      const page = readFileSync(fileFor(l, '/uninstall/'), 'utf8');
      expect(page).toContain('<meta name="robots" content="noindex">');
      expect(page).not.toContain('rel="canonical"');
      expect(at(`${l}/sitemap.xml`)).not.toContain('/uninstall/');
      // Facts from docs/research/uninstall-facts.md: Google access is revoked by the user, at linked apps.
      expect(page).toContain('href="https://myaccount.google.com/linkedapps"');
      expect(page).toContain('/issues/new?template=bug.yml');
      expect(page).not.toContain('id="reinstall"'); // no store set in this build: no "Changed your mind?"
      // The language switch leads to the same page on the other host.
      expect(page).toContain(`href="${ORIGINS[l === 'en' ? 'ru' : 'en']}/uninstall/"`);
    }
  });

  it('every link and asset lands on a built file of its host, and its #fragment on an element', () => {
    const isFile = (p: string) => existsSync(p) && statSync(p).isFile();
    let checked = 0;
    let across = 0;
    for (const f of html()) {
      const name = relative(out, f);
      const page = at(name);
      for (const [, ref] of page.matchAll(/(?:href|src)="([^"]*)"/g)) {
        let [path = '', fragment] = (ref ?? '').split('#');
        // A static file carries its content hash (`?v=`) so browsers drop an old copy; the file is the same.
        if (/^\/(css|js|video)\//.test(path)) path = path.replace(/\?v=[0-9a-f]{10}$/, '');
        let tree = treeOf(f);
        // A link to either host of the site is checked against that host's tree.
        const host = (Object.entries(ORIGINS) as [Locale, string][]).find(([, o]) => path.startsWith(`${o}/`));
        if (host) {
          [tree, path] = [host[0], path.slice(host[1].length)];
          across++;
        } else if (/^[a-z]+:/i.test(path)) continue; // https:, mailto: — outside
        expect(path === '' || path.startsWith('/'), `${name}: relative link ${ref}`).toBe(true);
        const target = path === '' ? f : path.endsWith('/') ? fileFor(tree, path) : join(out, tree, path);
        expect(isFile(target), `${name} → ${ref}`).toBe(true);
        if (fragment) expect(readFileSync(target, 'utf8'), `${name} → ${ref}`).toContain(`id="${fragment}"`);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(50);
    expect(across).toBeGreaterThan(20); // canonical, hreflang and the language switch of every page
  });

  it('runs no inline script or style; the CSP denies by default and allows its own files only', () => {
    const csp = at('en/_headers').match(/Content-Security-Policy: (.*)/)?.[1] ?? '';
    // The whole policy, directive by directive: a dropped one or a widened source fails here.
    expect(csp.split(/;\s*/).sort()).toEqual(
      [
        "default-src 'none'",
        "script-src 'self'",
        "style-src 'self'",
        "img-src 'self'",
        // A guide's video player, put in by a click on its cover (js/site.js), and nothing else.
        'frame-src https://www.youtube-nocookie.com',
        "worker-src 'none'",
        "base-uri 'none'",
        "form-action 'none'",
        "frame-ancestors 'none'",
      ].sort(),
    );
    // The Russian host gets the same headers from the same list (site/bunny.mjs, Edge Rules).
    for (const [k, v] of Object.entries(SECURITY_HEADERS)) expect(at('en/_headers')).toContain(`  ${k}: ${v}\n`);
    for (const f of html()) {
      const page = at(relative(out, f));
      for (const [tag] of page.matchAll(/<script\b[^>]*>/g))
        expect(tag, relative(out, f)).toMatch(/src="\/js\/|application\/ld\+json/);
      expect(page, relative(out, f)).not.toMatch(/<style\b|\sstyle=["']|\son\w+=["']/i);
      // Every <script> is closed by its own </script>, and each JSON-LD block is whole JSON with no raw "<".
      expect(page.match(/<\/script>/g)?.length, relative(out, f)).toBe(page.match(/<script\b/g)?.length);
      for (const [, json = ''] of page.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) {
        expect(json).not.toContain('<');
        expect(() => JSON.parse(json)).not.toThrow();
      }
    }
  });

  it('canonical names the page on its own host, hreflang both hosts; each host has its own sitemap', () => {
    for (const l of LOCALES as Locale[])
      for (const p of PAGES) {
        const page = readFileSync(fileFor(l, p), 'utf8');
        expect(page).toContain(`<link rel="canonical" href="${ORIGINS[l]}${p}">`);
        expect(page).toContain(`hreflang="en" href="${ORIGINS.en}${p}"`);
        expect(page).toContain(`hreflang="ru" href="${ORIGINS.ru}${p}"`);
        expect(page).toContain(`hreflang="x-default" href="${ORIGINS.en}${p}"`);
      }
    for (const notFound of ['en/404.html', 'ru/404.html']) {
      expect(at(notFound)).toContain('<meta name="robots" content="noindex">');
      expect(at(notFound)).not.toContain('rel="canonical"');
    }
    for (const l of LOCALES as Locale[]) {
      const sitemap = at(`${l}/sitemap.xml`);
      expect(sitemap).not.toContain('404');
      expect(sitemap.match(/<loc>/g)).toHaveLength(PAGES.length);
      for (const p of PAGES) expect(sitemap).toContain(`<loc>${ORIGINS[l]}${p}</loc>`);
      expect(at(`${l}/robots.txt`)).toContain(`Sitemap: ${ORIGINS[l]}/sitemap.xml`);
    }
  });

  it('every indexed page shares a 1200x630 image of its own host and language', () => {
    for (const l of LOCALES as Locale[]) {
      const png = readFileSync(join(out, l, 'og', `og-${l}.png`));
      // PNG header: width and height are the big-endian words at bytes 16 and 20.
      expect([png.readUInt32BE(16), png.readUInt32BE(20)], l).toEqual([1200, 630]);
      for (const p of PAGES) {
        const page = readFileSync(fileFor(l, p), 'utf8');
        expect(page, `${l}${p}`).toContain(`<meta property="og:image" content="${ORIGINS[l]}/og/og-${l}.png">`);
        expect(page, `${l}${p}`).toContain('<meta name="twitter:card" content="summary_large_image">');
      }
    }
  });

  it('each sitemap draws itself for a person: one script at the end of the last <url>, by its content hash', () => {
    for (const l of LOCALES as Locale[]) {
      const sitemap = at(`${l}/sitemap.xml`);
      expect(sitemap.match(/<lastmod>\d{4}-\d{2}-\d{2}<\/lastmod>/g)).toHaveLength(PAGES.length);
      // No stylesheet instruction: Chrome 159 has no XSLT and would show the file as one block of text.
      expect(sitemap).not.toContain('<?xml-stylesheet');
      // Only inside <url> (the schema admits a foreign element nowhere else), once, last.
      const scripts = [...sitemap.matchAll(/<xhtml:script src="([^"]+)"\/>/g)];
      expect(scripts).toHaveLength(1);
      expect(sitemap.trimEnd()).toMatch(/<xhtml:script src="[^"]+"\/>\n {2}<\/url>\n<\/urlset>$/);
      const [file, hash] = (scripts[0]?.[1] ?? '').split('?v=');
      const view = at(`${l}${file}`);
      expect(createHash('sha256').update(view).digest('hex').slice(0, 10)).toBe(hash);
      // The CSP has style-src 'self': the view links the site's stylesheets, never an inline style.
      expect(view).not.toMatch(/h\('style'|style:/);
      expect(view).toContain('/css/site.css?v=');
      expect(view).toContain(`"lang":"${l}"`);
    }
  });

  it('gives every page a 110–160 character description and the structured data audits ask for', () => {
    const ld = (page: string) =>
      JSON.parse(page.match(/<script type="application\/ld\+json">(.*?)<\/script>/)?.[1] ?? 'null');
    for (const l of LOCALES as Locale[]) {
      for (const p of PAGES) {
        const page = readFileSync(fileFor(l, p), 'utf8');
        const description = page.match(/<meta name="description" content="([^"]*)">/)?.[1] ?? '';
        expect([...description].length, `${l} ${p}`).toBeGreaterThanOrEqual(110);
        expect([...description].length, `${l} ${p}`).toBeLessThanOrEqual(160);
      }
      // Google's SoftwareApplication docs: a free app says so with offers.price 0.
      const app = ld(at(`${l}/index.html`))['@graph'].find(
        (n: { '@type': string }) => n['@type'] === 'SoftwareApplication',
      );
      expect(app.offers).toEqual({ '@type': 'Offer', price: 0, priceCurrency: 'USD' });
      for (const p of [...Object.keys(SKILLS).map((s) => `/skills/${s}/`), ...GUIDES.map((g) => `/guides/${g}/`)]) {
        const article = ld(readFileSync(fileFor(l, p), 'utf8'));
        expect(article['@type'], `${l} ${p}`).toBe('TechArticle');
        // Google reads a date without a timezone as invalid (Rich Results Test): ISO 8601 with an offset.
        const iso = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}([+-]\d{2}:\d{2}|Z)$/;
        expect(article.datePublished, `${l} ${p}`).toMatch(iso);
        expect(article.dateModified, `${l} ${p}`).toMatch(iso);
        expect(Date.parse(article.datePublished) <= Date.parse(article.dateModified)).toBe(true);
        expect(article.image).toBe(`${ORIGINS[l]}/og/og-${l}.png`);
        expect(article.author).toEqual(article.publisher);
      }
    }
  });

  it('the request-indexing guide shows its video as a cover that links YouTube, with nothing from YouTube in the page', () => {
    const id = 'A0bOuKL0HC4';
    for (const l of LOCALES as Locale[]) {
      const page = readFileSync(fileFor(l, '/guides/request-indexing/'), 'utf8');
      // The cover leads to the video at the guide's part even without script, in the page's language.
      expect(page).toContain(`<a class="video__cover" href="https://www.youtube.com/watch?v=${id}&amp;t=64s"`);
      expect(page).toContain(`data-video="${id}" data-start="64" data-lang="${l}"`);
      const poster = page.match(
        /<img src="(\/video\/[\w-]+\.jpg)\?v=[0-9a-f]{10}" alt="" width="1280" height="720"/,
      )?.[1];
      expect(poster).toBe(`/video/${id}.jpg`);
      expect(existsSync(join(out, l, `video/${id}.jpg`))).toBe(true);
      // No player, frame or YouTube image until a click (js/site.js puts the player in).
      expect(page).not.toMatch(/<iframe|src="https:\/\/[^"]*(youtube|ytimg)/);
      expect(page.match(/<figure class="video">[\s\S]*?<figcaption>(.*?)<\/figcaption>/)?.[1]).toMatch(/2:07.*1:04/);
      // Google's video structured data, in the TechArticle; the title is the YouTube one of this language.
      const article = JSON.parse(page.match(/<script type="application\/ld\+json">(.*?)<\/script>/)?.[1] ?? 'null');
      expect(article.video).toMatchObject({
        '@type': 'VideoObject',
        name: read(`docs/store/youtube/${l}.txt`).split(/\r?\n/)[0],
        thumbnailUrl: `${ORIGINS[l]}/video/${id}.jpg`,
        // As the YouTube watch page gives them: uploadDate with its offset, lengthSeconds 127.
        uploadDate: '2026-12-25T04:24:24-08:00',
        duration: 'PT2M7S',
        embedUrl: `https://www.youtube-nocookie.com/embed/${id}`,
      });
      expect(article.video.description.length).toBeGreaterThan(50);
      expect(at(`${l}/guides/request-indexing.md`)).toContain(`](https://www.youtube.com/watch?v=${id}&t=64s)`);
      // The other guides have none.
      for (const g of GUIDES.filter((x) => x !== 'request-indexing'))
        expect(readFileSync(fileFor(l, `/guides/${g}/`), 'utf8'), g).not.toContain('video__cover');
    }
  });

  it('the menu leads to /guides/, which links every guide; each guide leads back through its breadcrumb', () => {
    for (const l of LOCALES as Locale[]) {
      const hub = at(`${l}/guides/index.html`);
      const all = [...Object.keys(SKILLS).map((s) => `/skills/${s}/`), ...GUIDES.map((g) => `/guides/${g}/`)];
      for (const p of all) {
        expect(hub, `${l} ${p}`).toContain(`href="${p}"`);
        const page = readFileSync(fileFor(l, p), 'utf8');
        const crumbs = page.slice(
          page.indexOf('class="docs-nav"'),
          page.indexOf('</nav>', page.indexOf('class="docs-nav"')),
        );
        expect(crumbs, `${l} ${p}`).toContain('<a href="/guides/">');
        // Home is a named glyph; the current page, cut short on a phone, carries its full name.
        expect(crumbs, `${l} ${p}`).toMatch(
          /<a class="docs-nav__home" href="\/" aria-label="[^"]+" title="[^"]+"><svg/,
        );
        const current = crumbs.match(/<span class="docs-nav__current" aria-current="page" title="([^"]+)">([^<]+)</);
        expect(current?.[1], `${l} ${p}`).toBe(current?.[2]);
      }
      for (const p of PAGES) {
        const page = readFileSync(fileFor(l, p), 'utf8');
        const menu = page.slice(
          page.indexOf('class="nav__links"'),
          page.indexOf('</ul>', page.indexOf('class="nav__links"')),
        );
        expect(menu, `${l} ${p}`).toContain('<a href="/guides/">');
        // The footer links the hub, not each guide (owner 2026-12-21: guides from the menu).
        const footer = page.slice(page.indexOf('<footer'));
        expect(footer, `${l} ${p}`).toContain('href="/guides/"');
        for (const g of GUIDES) expect(footer, `${l} ${p}`).not.toContain(`/guides/${g}/`);
      }
    }
  });

  it('links each guide from the home "What it does" section, with a short title for search', () => {
    for (const l of LOCALES as Locale[]) {
      const home = at(`${l}/index.html`);
      const card = home.slice(home.indexOf('id="features"'), home.indexOf('id="setup"'));
      expect(card).not.toContain('](guide:'); // every link marker became a link
      // The reason's name in the card text is the link.
      for (const g of ARTICLE_GUIDES)
        expect(card, `${l} ${g}`).toMatch(
          new RegExp(`<p class="card__text">[^<]*(<a [^>]*>[^<]*</a>[^<]*)*<a href="/guides/${g}/">`),
        );
      // A guide about the extension itself is linked from the section's lead.
      for (const g of ABOUT_GUIDES)
        expect(card, `${l} ${g}`).toMatch(
          new RegExp(`<p class="text-lead">[^<]*(<a [^>]*>[^<]*</a>[^<]*)*<a href="/guides/${g}/">`),
        );
      for (const g of GUIDES) {
        const title = at(`${l}/guides/${g}/index.html`).match(/<title>([^<]*)<\/title>/)?.[1] ?? '';
        expect([...title].length, `${l} ${g}`).toBeLessThanOrEqual(60);
      }
    }
  });

  it("each guide's agent prompt sends the agent to the SKILL.md on the guide's own host", () => {
    for (const l of LOCALES as Locale[])
      for (const slug of Object.keys(SKILLS)) {
        const prompt = readFileSync(fileFor(l, `/skills/${slug}/`), 'utf8').match(
          /<code id="agent-prompt">([^<]*)/,
        )?.[1];
        expect(prompt, `${l} ${slug}`).toContain(`${ORIGINS[l]}/skills/${slug}/SKILL.md`);
      }
  });

  it('keeps *.pages.dev and its preview hosts out of search', () => {
    const headers = at('en/_headers');
    expect(headers).toMatch(/^https:\/\/:project\.pages\.dev\/\*\n {2}X-Robots-Tag: noindex$/m);
    expect(headers).toMatch(/^https:\/\/:version\.:project\.pages\.dev\/\*\n {2}X-Robots-Tag: noindex$/m);
  });

  it('publishes each SKILL.md byte for byte on both hosts', () => {
    for (const l of LOCALES)
      for (const [slug, skill] of Object.entries(SKILLS))
        expect(
          readFileSync(join(out, l, 'skills', slug, 'SKILL.md')).equals(
            readFileSync(new URL(`skills/${skill}/SKILL.md`, root)),
          ),
          `${l} ${slug}`,
        ).toBe(true);
  });

  it('gives agents a Markdown mirror of every page, the Agent Skills index and Content Signals (ADR-0015)', () => {
    for (const l of LOCALES as Locale[]) {
      for (const p of PAGES) {
        const mirror = at(`${l}${mirrorPath(p)}`);
        expect(mirror, `${l} ${p}`).toMatch(/^# \S/);
        // No page markup and no build marker left (`<extension-id>` in a guide is text, not a tag).
        expect(mirror, `${l} ${p}`).not.toMatch(
          /<\/?(?:p|a|div|h[1-6]|ul|li|section|article|svg|br)\b|\]\(guide:|\{\{agent\}\}/,
        );
      }
      // The index names each SKILL.md and the digest of the very bytes the host serves.
      const index = JSON.parse(at(`${l}/.well-known/agent-skills/index.json`));
      expect(index.$schema).toBe('https://schemas.agentskills.io/discovery/0.2.0/schema.json');
      expect(index.skills.map((s: { name: string }) => s.name)).toEqual(Object.values(SKILLS));
      for (const s of index.skills) {
        expect(s.name).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
        expect(s.description.length).toBeLessThanOrEqual(1024);
        const served = readFileSync(join(out, l, s.url));
        expect(s.digest).toBe(`sha256:${createHash('sha256').update(served).digest('hex')}`);
      }
      const robots = at(`${l}/robots.txt`);
      expect(robots).toMatch(/^User-agent: \*\nContent-Signal: search=yes, ai-input=yes, ai-train=yes\nAllow: \/$/m);
      expect(robots).toContain(`Sitemap: ${ORIGINS[l]}/sitemap.xml\n`);
    }
    // Pages: one rule for every .md (two rules setting one header would concatenate), a Link per page,
    // and only the pages reach the negotiating Function.
    const headers = at('en/_headers');
    expect(headers.match(/Content-Type:/g)).toHaveLength(1);
    expect(headers).toContain(`/*.md\n  Content-Type: ${MD_HEADERS['Content-Type']}\n  X-Robots-Tag: noindex\n`);
    for (const p of PAGES) {
      expect(headers, p).toContain(`\n${p}\n  Link: ${linkHeader('en', p)}\n`);
      expect(linkHeader('en', p)).toContain(`<${ORIGINS.en}${mirrorPath(p)}>; rel="alternate"; type="text/markdown"`);
    }
    expect(JSON.parse(at('en/_routes.json'))).toEqual({ version: 1, include: [...PAGES], exclude: [] });
    expect(existsSync(join(out, 'ru', '_routes.json'))).toBe(false);
  });

  it('publishes no e-mail address', () => {
    const text = all.filter((x) => /\.(html|md|xml|txt|json|js|css|svg)$/.test(x));
    expect(text.length).toBeGreaterThan(20);
    for (const f of text) expect(readFileSync(f, 'utf8'), relative(out, f)).not.toMatch(/[\w.+-]+@[\w-]+\.[a-z]{2,}/i);
  });

  it('leaves the contact out without a Telegram link, and shows it with one', () => {
    expect(at('en/index.html')).not.toContain('id="contact"');
    const withTg = mkdtempSync(join(tmpdir(), 'wmt-site-'));
    const again = mkdtempSync(join(tmpdir(), 'wmt-site-'));
    try {
      build(withTg, { telegram: 'https://t.me/example' });
      const home = readFileSync(join(withTg, 'ru', 'index.html'), 'utf8');
      expect(home).toContain('id="contact"');
      expect(home).toContain('href="https://t.me/example"');
      expect(readFileSync(join(withTg, 'ru', 'privacy', 'index.html'), 'utf8')).toContain('href="/#contact"');
      // A build without settings reads site.json again — the override does not stick.
      build(again);
      const fromFile = Boolean((JSON.parse(read('site/site.json')) as { telegram?: string }).telegram);
      expect(readFileSync(join(again, 'en', 'index.html'), 'utf8').includes('id="contact"')).toBe(fromFile);
    } finally {
      rmSync(withTg, { recursive: true, force: true });
      rmSync(again, { recursive: true, force: true });
    }
  });

  describe('store, source and video links (site.json)', () => {
    const STORES = {
      chrome: 'https://chromewebstore.google.com/detail/webmaster-tools/iddcaknmbnpcnjoabjkpfjngfjghhgao',
      edge: 'https://microsoftedge.microsoft.com/addons/detail/ohafcgkbcdhohnlaolbahlbbemenhblk',
      firefox: 'https://addons.mozilla.org/firefox/addon/webmaster-tools/',
    };
    const GITHUB = 'https://github.com/investblog/webmaster-tools';
    const VIDEO = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';
    const withLinks = (settings: Parameters<typeof build>[1], check: (home: (l: Locale) => string) => void) => {
      const dir = mkdtempSync(join(tmpdir(), 'wmt-site-'));
      try {
        build(dir, settings);
        check((l) => readFileSync(join(dir, l, 'index.html'), 'utf8'));
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    };

    it('shows no store, source or video link while none is set, and keeps the "in development" badge', () => {
      for (const l of LOCALES as Locale[]) {
        const home = at(`${l}/index.html`);
        for (const host of ['chromewebstore', 'microsoftedge', 'addons.mozilla', 'github.com', 'youtube'])
          expect(home, `${l} ${host}`).not.toContain(host);
        expect(home).toContain('class="badge"');
      }
    });

    it('shows each link that is set, on both hosts, and drops the badge once a store is there', () => {
      withLinks({ telegram: '', stores: STORES, github: GITHUB, video: VIDEO }, (home) => {
        for (const l of LOCALES as Locale[]) {
          const page = home(l);
          for (const href of [STORES.chrome, STORES.edge, GITHUB, VIDEO])
            expect(page, `${l} ${href}`).toContain(`href="${href}" rel="noopener"`);
          // The hero's badge; a roadmap card's "In development" badge is further down.
          expect(page.slice(0, page.indexOf('id="features"'))).not.toContain('class="badge"');
          // The store buttons are in the hero, before the features.
          expect(page.indexOf(STORES.chrome)).toBeLessThan(page.indexOf('id="features"'));
          // Each button carries its own store's mark (as in the sibling extensions), not a generic glyph;
          // the first store (Chrome) is the one primary button, the others are outlined.
          for (const store of ['chrome', 'edge', 'firefox']) {
            const look = store === 'chrome' ? 'primary' : 'ghost';
            const button = page.match(
              new RegExp(
                `<a class="btn btn--${look}" href="[^"]*${store === 'chrome' ? 'chromewebstore' : store === 'edge' ? 'microsoftedge' : 'addons\\.mozilla'}[^"]*" rel="noopener">([\\s\\S]*?)</a>`,
              ),
            )?.[1];
            expect(button, `${l} ${store}`).toContain(`/icons-sprite.svg#i-brand-${store}`);
          }
        }
      });
      // The uninstall page ends with them, under "Changed your mind?".
      const dir = mkdtempSync(join(tmpdir(), 'wmt-site-'));
      try {
        build(dir, { telegram: '', stores: STORES });
        for (const l of LOCALES as Locale[]) {
          const page = readFileSync(join(dir, l, 'uninstall', 'index.html'), 'utf8');
          expect(page.indexOf(STORES.chrome), l).toBeGreaterThan(page.indexOf('id="reinstall"'));
          expect(page.indexOf('id="reinstall"'), l).toBeGreaterThan(0);
        }
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });

    it("shows what's next on both hosts; feedback goes to the repository's issue forms only with GitHub set", () => {
      for (const l of LOCALES as Locale[]) {
        const page = at(`${l}/index.html`);
        expect(page).toContain('id="roadmap"');
        expect(page).toContain('href="/#roadmap"');
        expect(page).not.toContain('id="feedback"'); // no GitHub in the main fixture
      }
      const dir = mkdtempSync(join(tmpdir(), 'wmt-site-'));
      try {
        build(dir, { telegram: '', github: GITHUB });
        for (const l of LOCALES as Locale[]) {
          const page = readFileSync(join(dir, l, 'index.html'), 'utf8');
          expect(page.indexOf('id="feedback"')).toBeGreaterThan(page.indexOf('id="roadmap"'));
          for (const form of ['feature', 'bug']) {
            expect(page).toContain(`href="${GITHUB}/issues/new?template=${form}.yml" rel="noopener"`);
            expect(existsSync(join(process.cwd(), '.github', 'ISSUE_TEMPLATE', `${form}.yml`)), form).toBe(true);
          }
          expect(page).toContain(`href="${GITHUB}/blob/main/ROADMAP.md"`);
          // The privacy policy's contact points at the feedback block.
          expect(readFileSync(join(dir, l, 'privacy', 'index.html'), 'utf8')).toContain('href="/#feedback"');
        }
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });

    it('links AMO in the page language, whatever locale site.json gives', () => {
      for (const firefox of [STORES.firefox, 'https://addons.mozilla.org/en-US/firefox/addon/webmaster-tools/'])
        withLinks({ telegram: '', stores: { firefox } }, (home) => {
          expect(home('en')).toContain('href="https://addons.mozilla.org/en-US/firefox/addon/webmaster-tools/"');
          expect(home('ru')).toContain('href="https://addons.mozilla.org/ru/firefox/addon/webmaster-tools/"');
          expect(home('ru')).not.toContain('addons.mozilla.org/en-US/');
        });
    });

    it('shows only the stores that are set', () => {
      withLinks({ telegram: '', stores: { chrome: STORES.chrome } }, (home) => {
        const page = home('en');
        expect(page).toContain(STORES.chrome);
        expect(page).not.toContain('microsoftedge');
        expect(page).not.toContain('addons.mozilla');
        expect(page).not.toContain('github.com');
      });
    });

    it('refuses a link to anywhere but its own store, GitHub or YouTube', () => {
      const dir = mkdtempSync(join(tmpdir(), 'wmt-site-'));
      try {
        for (const bad of [
          { stores: { chrome: 'https://chromewebstore.google.com.evil.example/detail/x' } },
          { stores: { chrome: STORES.edge } },
          { stores: { edge: 'javascript:alert(1)' } },
          { stores: { firefox: 'http://addons.mozilla.org/firefox/addon/webmaster-tools/' } },
          { stores: { opera: 'https://addons.opera.com/x' } },
          { github: 'https://gitlab.com/investblog/webmaster-tools' },
          { video: 'https://vimeo.com/1' },
        ])
          expect(
            () => build(dir, { telegram: '', ...bad } as Parameters<typeof build>[1]),
            JSON.stringify(bad),
          ).toThrow(/site\.json/);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });
  });

  it('refuses a contact that is not a t.me link, and a non-empty folder other than site/dist', () => {
    const dir = mkdtempSync(join(tmpdir(), 'wmt-site-'));
    try {
      expect(() => build(dir, { telegram: 'javascript:alert(1)' })).toThrow(/t\.me/);
      writeFileSync(join(dir, 'keep.txt'), 'mine');
      expect(() => build(dir, { telegram: '' })).toThrow(/refusing/);
      expect(readFileSync(join(dir, 'keep.txt'), 'utf8')).toBe('mine');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('the theme choice survives the language switch (docs/site.md)', () => {
  const js = (name: string) => readFileSync(new URL(`site/static/js/${name}`, root), 'utf8');
  // The two scripts on a fake page of a host; the cookie jar keeps the last write, as a browser would.
  const page = (hostname: string, cookie = '', stored: string | null = null) => {
    const writes: string[] = [];
    let click = () => {};
    const document = {
      documentElement: { dataset: {} as Record<string, string> },
      get cookie() {
        return cookie;
      },
      set cookie(v: string) {
        writes.push(v);
        cookie = v.split(';')[0] ?? '';
      },
      getElementById: (id: string) =>
        id === 'theme-toggle'
          ? {
              dataset: {},
              setAttribute() {},
              addEventListener: (_: string, f: () => void) => {
                click = f;
              },
            }
          : null,
      querySelectorAll: () => [],
    };
    const localStorage = { getItem: () => stored, setItem() {} };
    const location = { hostname, protocol: 'https:' };
    const matchMedia = () => ({ matches: false });
    const run = (name: string) =>
      new Function('document', 'localStorage', 'location', 'matchMedia', js(name))(
        document,
        localStorage,
        location,
        matchMedia,
      );
    run('theme-init.js');
    run('site.js');
    return { theme: () => document.documentElement.dataset.theme, click: () => click(), writes };
  };

  it('a choice on one host is read on the other: a cookie of the parent domain', () => {
    const en = page('webmaster.software');
    expect(en.theme()).toBe('dark');
    en.click();
    expect(en.writes).toEqual([
      'wmt-site-theme=light; Path=/; Max-Age=31536000; SameSite=Lax; Domain=webmaster.software; Secure',
    ]);
    expect(page('ru.webmaster.software', 'wmt-site-theme=light').theme()).toBe('light');
  });

  it('the cookie wins over an older localStorage choice, which is still read alone', () => {
    expect(page('ru.webmaster.software', 'wmt-site-theme=dark', 'light').theme()).toBe('dark');
    expect(page('ru.webmaster.software', '', 'light').theme()).toBe('light');
    expect(page('ru.webmaster.software', 'wmt-site-theme=blue').theme()).toBe('dark');
  });

  it('a host-only cookie off the site domain (pages.dev)', () => {
    const p = page('webmaster-tg.pages.dev');
    p.click();
    expect(p.writes[0]).not.toContain('Domain=');
  });
});

describe("a guide's video: the player comes only with a click on the cover (js/site.js)", () => {
  const cover = (lang: string) => {
    let onClick = (_: unknown) => {};
    const replaced: Record<string, unknown>[] = [];
    const a = {
      dataset: { video: 'A0bOuKL0HC4', start: '64', lang, title: 'The title' },
      addEventListener: (_: string, f: (e: unknown) => void) => {
        onClick = f;
      },
      replaceWith: (el: Record<string, unknown>) => replaced.push(el),
    };
    const document = {
      documentElement: { dataset: {} },
      getElementById: () => null,
      querySelectorAll: (q: string) => (q === 'a[data-video]' ? [a] : []),
      createElement: () => ({ focus() {} }) as Record<string, unknown>,
    };
    const js = readFileSync(new URL('site/static/js/site.js', root), 'utf8');
    new Function('document', 'localStorage', 'location', js)(document, {}, { hostname: 'webmaster.software' });
    const click = (e: Record<string, unknown> = {}) => {
      let prevented = false;
      onClick({ button: 0, ...e, preventDefault: () => (prevented = true) });
      return prevented;
    };
    return { click, replaced };
  };

  it('a click puts the youtube-nocookie player in its place, at the start, with subtitles off English', () => {
    const ru = cover('ru');
    expect(ru.click()).toBe(true);
    const frame = ru.replaced[0] ?? {};
    const src = new URL(String(frame.src));
    expect(src.origin + src.pathname).toBe('https://www.youtube-nocookie.com/embed/A0bOuKL0HC4');
    expect(Object.fromEntries(src.searchParams)).toEqual({
      autoplay: '1',
      rel: '0',
      hl: 'ru',
      start: '64',
      cc_load_policy: '1',
      cc_lang_pref: 'ru',
    });
    expect(frame).toMatchObject({ title: 'The title', allowFullscreen: true, className: 'video__frame' });
    expect(frame.referrerPolicy).toBe('strict-origin-when-cross-origin');
    const en = cover('en');
    en.click();
    expect(new URL(String(en.replaced[0]?.src)).searchParams.has('cc_lang_pref')).toBe(false);
  });

  it('a Ctrl, Cmd, Shift or middle click leaves the link alone: YouTube opens as a link would', () => {
    for (const e of [{ ctrlKey: true }, { metaKey: true }, { shiftKey: true }, { button: 1 }]) {
      const c = cover('en');
      expect(c.click(e)).toBe(false);
      expect(c.replaced).toEqual([]);
    }
  });
});
