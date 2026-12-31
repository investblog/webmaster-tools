// webmaster.software — the project site, pre-rendered in two trees, one per host (ADR-0012): English at
// webmaster.software (Cloudflare Pages, <out>/en), Russian at ru.webmaster.software (bunny.net, <out>/ru).
// No bundler: pages are HTML strings, Markdown goes through `marked`. Sources of truth stay where they are:
//   docs/privacy-policy.md                 → /privacy/ (both languages, split by its "## English" /
//                                            "## Русский" sections)
//   skills/<skill>/SKILL.md                 → /skills/<slug>/SKILL.md (served as is, for agents)
//   site/content/<locale>/skills/<slug>.md  → /skills/<slug>/ (the guide for people)
//   site/i18n/<locale>.json                 → every interface string (same keys in both: test/site.test.ts)
//   public/logo*.svg, public/icons-sprite.svg → the extension's logo and icons
// The paths /skills/google-setup and /skills/cloudflare-token are fixed: the extension links to them on
// both hosts (src/shared/links.ts); so are the guides its help links reach, with their `{#id}` anchors. Run: pnpm site:build [outDir]. Output: site/dist/{en,ru} (gitignored).
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Marked } from 'marked';
import { DIAGRAMS, hashOf } from './diagrams.mjs';

const SITE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(SITE, '..');
export const ORIGIN = 'https://webmaster.software';
/** Each language at the root of its own host (ADR-0012). */
export const ORIGINS = { en: ORIGIN, ru: `https://ru.${new URL(ORIGIN).hostname}` };
export const LOCALES = ['en', 'ru'];
const HTML_LANG = { en: 'en', ru: 'ru' };
const OG_LOCALE = { en: 'en_US', ru: 'ru_RU' };

/** The guides: URL slug → the skill whose SKILL.md agents get. */
export const SKILLS = {
  'google-setup': 'webmaster-tools-google-setup',
  'cloudflare-token': 'webmaster-tools-cloudflare-token',
};

/**
 * "What's next" on the home page: [glyph, key of home.roadmap.<key>.*, 'dev' — the card is marked "In
 * development"]. Mirrors the Later list of ROADMAP.md (the welcome page's link to "How it works" is left out —
 * not a feature); change them together.
 */
const ROADMAP = [
  ['refresh', 'indexnow', 'dev'],
  ['magnify', 'inspection'],
  ['brand-bing-webmaster', 'bing'],
  ['brand-yandex-webmaster', 'yandex'],
  ['trash', 'removal'],
  ['directions-fork', 'registrars'],
  ['brand-bunny', 'bunny'],
  ['upload', 'csv'],
  ['web', 'locales'],
  ['dashboard', 'dashboard'],
];

/**
 * The guides, site/content/<locale>/guides/<slug>.md → /guides/<slug>/, in the order of the /guides/ page:
 * slug → its card's glyph. ABOUT: the extension itself, listed with the setup guides and linked from the
 * home "What it does" lead. ARTICLES: Search Console and the domains' DNS, each linked from a home feature
 * card and carrying the glyph of the panel tab (or the service) that does the work.
 */
const ABOUT = { 'how-it-works': 'cog', 'request-indexing': 'web-scan' };
const ARTICLES = {
  'search-console-domain-verification': 'check-status',
  'submit-sitemap-to-google': 'web',
  'crawled-currently-not-indexed': 'web-scan',
  'discovered-currently-not-indexed': 'web-scan',
  'namecheap-to-cloudflare': 'brand-namecheap',
};
export const ABOUT_GUIDES = Object.keys(ABOUT);
export const ARTICLE_GUIDES = Object.keys(ARTICLES);
export const GUIDES = [...ABOUT_GUIDES, ...ARTICLE_GUIDES];

const read = (...p) => fs.readFileSync(path.join(...p), 'utf8');

/**
 * A static file's address with its content hash: a page that changes with its CSS or JS cannot meet a
 * copy of the old file a browser kept (seen 2026-12-21: new markup, old site.css, a bare list).
 */
const asset = (rel) =>
  `/${rel}?v=${createHash('sha256')
    .update(fs.readFileSync(path.join(SITE, 'static', rel)))
    .digest('hex')
    .slice(0, 10)}`;
/**
 * site/site.json: { telegram, github, video, stores: { chrome, edge, firefox } } — outbound links; an
 * empty one leaves its button out. Set by each build().
 */
const readConfig = () => JSON.parse(read(SITE, 'site.json'));

/** /favicon.ico for what asks for it by that name (old browsers, crawlers): the extension's own icon PNGs in
 *  an ICO container — a 6-byte header, a 16-byte entry per image, then the PNG files as they are. */
function favicon(sizes = [16, 32, 48]) {
  const pngs = sizes.map((n) => fs.readFileSync(path.join(ROOT, 'public', 'icons', `icon-${n}.png`)));
  const head = Buffer.alloc(6 + 16 * pngs.length);
  head.writeUInt16LE(1, 2); // type: icon
  head.writeUInt16LE(pngs.length, 4);
  let offset = head.length;
  pngs.forEach((png, i) => {
    const e = 6 + 16 * i;
    head.writeUInt8(sizes[i], e); // width
    head.writeUInt8(sizes[i], e + 1); // height
    head.writeUInt16LE(1, e + 4); // planes
    head.writeUInt16LE(32, e + 6); // bits per pixel
    head.writeUInt32LE(png.length, e + 8);
    head.writeUInt32LE(offset, e + 12);
    offset += png.length;
  });
  return Buffer.concat([head, ...pngs]);
}
let config = {};
const strings = Object.fromEntries(LOCALES.map((l) => [l, JSON.parse(read(SITE, 'i18n', `${l}.json`))]));

/** Text for HTML: text nodes and attribute values alike. */
const esc = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** JSON for a <script> data block: a "<" (as in "</script>") is escaped so the block cannot end early. */
export const scriptJson = (value) => JSON.stringify(value).replaceAll('<', '\\u003c');

function t(locale, key) {
  const value = strings[locale][key];
  if (value === undefined) throw new Error(`i18n: no "${key}" in ${locale}`);
  return value;
}

/** A page's address on its language's host: links across languages are absolute. */
const url = (locale, p) => `${ORIGINS[locale]}${p}`;
const other = (locale) => (locale === 'en' ? 'ru' : 'en');
const icon = (name) => `<svg class="icon" aria-hidden="true"><use href="/icons-sprite.svg#i-${name}"></use></svg>`;

/** `---\nkey: value\n---\nbody` — flat string keys only, all this site needs. */
function frontmatter(text) {
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/);
  if (!m) return { meta: {}, body: text };
  const meta = {};
  for (const line of m[1].split(/\r?\n/)) {
    const at = line.indexOf(':');
    if (at > 0) meta[line.slice(0, at).trim()] = line.slice(at + 1).trim();
  }
  return { meta, body: m[2] };
}

// The Markdown is the repo's own (policy, guides): trusted, so `marked` passes its HTML through unsanitised.
const marked = new Marked({ gfm: true });
marked.use({
  renderer: {
    /** ```mermaid Caption → the SVG site/diagrams.mjs rendered (docs/site.md, Diagrams). */
    code({ text, lang }) {
      const [kind, ...caption] = (lang ?? '').trim().split(/\s+/);
      if (kind !== 'mermaid') return false;
      const id = hashOf(text);
      const file = path.join(DIAGRAMS, `${id}.svg`);
      if (!fs.existsSync(file)) throw new Error(`a mermaid block has no SVG (${id}): run pnpm site:diagrams`);
      const label = caption.join(' ');
      return `<figure class="diagram"${label ? ` aria-label="${esc(label)}"` : ''}><div class="diagram__canvas" tabindex="0">${fs.readFileSync(file, 'utf8').trim()}</div>${label ? `<figcaption>${esc(label)}</figcaption>` : ''}</figure>\n`;
    },
    /**
     * `## Heading {#id}` → an anchor the extension's help links reach (src/shared/links.ts): fixed and the
     * same on both hosts, not derived from the words, which differ by language and get reworded.
     */
    heading({ tokens, depth }) {
      const last = tokens.at(-1);
      const m = last?.type === 'text' ? /\s*\{#([a-z0-9-]+)\}\s*$/.exec(last.text) : null;
      if (!m) return false;
      const words = [
        ...tokens.slice(0, -1),
        { ...last, text: last.text.slice(0, m.index), raw: last.raw.slice(0, m.index) },
      ];
      return `<h${depth} id="${m[1]}">${this.parser.parseInline(words)}</h${depth}>\n`;
    },
  },
});
/** Markdown → HTML; a wide table scrolls inside its own box on a phone, reachable by keyboard. */
const md = (text) =>
  marked
    .parse(text)
    .replaceAll('<table>', '<div class="table-wrap" tabindex="0"><table>')
    .replaceAll('</table>', '</table></div>');

function themeButton(locale) {
  return `<button class="btn btn--ghost btn--icon" id="theme-toggle" type="button"
        data-label-light="${esc(t(locale, 'nav.themeLight'))}" data-label-dark="${esc(t(locale, 'nav.themeDark'))}"
        aria-label="${esc(t(locale, 'nav.themeLight'))}">${icon('theme-light-dark')}</button>`;
}

function nav(locale, alternate) {
  const home = '/';
  const links = [
    [`${home}#features`, 'nav.features'],
    [`${home}#setup`, 'nav.setup'],
    ['/guides/', 'nav.guides'],
    [`${home}#roadmap`, 'nav.roadmap'],
  ];
  if (config.telegram) links.push([`${home}#contact`, 'nav.contact']);
  return `<a class="skip-link" href="#main">${esc(t(locale, 'nav.skip'))}</a>
  <header class="nav">
    <div class="container nav__inner">
      <a class="nav__logo" href="${home}">
        <img class="logo logo--dark" src="/logo-dark.svg" alt="" width="32" height="32">
        <img class="logo logo--light" src="/logo.svg" alt="" width="32" height="32">
        <span>${esc(t(locale, 'meta.siteName'))}</span>
      </a>
      <nav aria-label="${esc(t(locale, 'meta.siteName'))}">
        <ul class="nav__links">
          ${links.map(([to, key]) => `<li><a href="${to}">${esc(t(locale, key))}</a></li>`).join('\n          ')}
        </ul>
      </nav>
      <div class="nav__actions">
        <a class="btn btn--ghost btn--sm" href="${alternate}" hreflang="${other(locale)}" lang="${other(locale)}"
          title="${esc(t(locale, 'nav.languageLabel'))}">${esc(t(locale, 'nav.language'))}</a>
        ${themeButton(locale)}
      </div>
    </div>
  </header>`;
}

function footer(locale) {
  const links = [
    `<li><a href="/guides/">${esc(t(locale, 'footer.guides'))}</a></li>`,
    `<li><a href="${'/privacy/'}">${esc(t(locale, 'footer.privacy'))}</a></li>`,
  ];
  if (config.telegram)
    links.push(`<li><a href="${esc(config.telegram)}" rel="noopener">${esc(t(locale, 'footer.telegram'))}</a></li>`);
  if (config.github)
    links.push(`<li><a href="${esc(config.github)}" rel="noopener">${esc(t(locale, 'footer.github'))}</a></li>`);
  return `<footer class="footer">
    <div class="container footer__inner">
      <p>© ${new Date().getUTCFullYear()} Webmaster Tools · ${esc(t(locale, 'footer.poweredBy'))} <a href="https://301.st" rel="noopener">301.st</a></p>
      <ul class="footer__links">${links.join('')}</ul>
    </div>
  </footer>`;
}

/**
 * A whole page. `page`: the path without the locale prefix ("/", "/privacy/"); null for the 404 page,
 * which has no canonical address and is not indexed. `noindex`: a page with an address that is not for
 * search either (/uninstall/); its language switch still leads to the same page on the other host.
 */
function layout(locale, { page, title, description, body, jsonLd, noindex = false }) {
  const alt = (l) => url(l, page ?? '/');
  const seo =
    page === null || noindex
      ? '<meta name="robots" content="noindex">'
      : `<link rel="canonical" href="${alt(locale)}">
  ${LOCALES.map((l) => `<link rel="alternate" hreflang="${l}" href="${alt(l)}">`).join('\n  ')}
  <link rel="alternate" hreflang="x-default" href="${alt('en')}">
  <meta property="og:type" content="website">
  <meta property="og:url" content="${alt(locale)}">
  <meta property="og:title" content="${esc(title)}">
  <meta property="og:description" content="${esc(description)}">
  <meta property="og:site_name" content="Webmaster Tools">
  <meta property="og:locale" content="${OG_LOCALE[locale]}">
  <meta property="og:image" content="${url(locale, `/og/og-${locale}.png`)}">
  <meta property="og:image:width" content="1200">
  <meta property="og:image:height" content="630">
  <meta property="og:image:alt" content="${esc(t(locale, 'home.hero.title'))}">
  <meta name="twitter:card" content="summary_large_image">`;
  return `<!DOCTYPE html>
<html lang="${HTML_LANG[locale]}" data-theme="dark">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${esc(title)}</title>
  <meta name="description" content="${esc(description)}">
  ${seo}
  <link rel="icon" href="/favicon.ico" sizes="32x32">
  <link rel="icon" href="/logo-dark.svg" type="image/svg+xml">
  <link rel="stylesheet" href="${asset('css/theme.css')}">
  <link rel="stylesheet" href="${asset('css/site.css')}">${body.includes('class="diagram"') ? `\n  <link rel="stylesheet" href="${asset('css/diagrams.css')}">` : ''}
  <script src="${asset('js/theme-init.js')}"></script>
  <script src="${asset('js/site.js')}" defer></script>${jsonLd ? `\n  <script type="application/ld+json">${scriptJson(jsonLd)}</script>` : ''}
</head>
<body>
  ${nav(locale, url(other(locale), page ?? '/'))}
  <main id="main">
${body}
  </main>
  ${footer(locale)}
</body>
</html>
`;
}

/**
 * Card text, escaped, with `[words](guide:<slug>)` made a link to that guide: the reason's name in the
 * text is the link. A slug that is not a guide fails the build.
 */
const cardText = (text) =>
  esc(text).replace(/\[([^\]]+)\]\(guide:([a-z-]+)\)/g, (_, words, slug) => {
    if (!GUIDES.includes(slug)) throw new Error(`card text links an unknown guide: ${slug}`);
    return `<a href="/guides/${slug}/">${words}</a>`;
  });

/** A card's glyph: a faded background on the right, the copy on top (spintax.net's docs hub; owner 2026-12-21: every card). */
const glyph = (name) =>
  `<svg class="card__glyph" aria-hidden="true"><use href="/icons-sprite.svg#i-${name}"></use></svg>`;

const card = (name, title, text, badge = '') => `<article class="card">
          ${glyph(name)}${badge ? `\n          <span class="badge">${esc(badge)}</span>` : ''}
          <h3 class="card__title">${esc(title)}</h3>
          <p class="card__text">${cardText(text)}</p>
        </article>`;

/** A guide's frontmatter and body, with its required fields checked. */
function guide(locale, slug) {
  const { meta, body } = frontmatter(read(SITE, 'content', locale, 'guides', `${slug}.md`));
  // `title` is the h1; `metaTitle`, shorter, is the <title> search results show (they cut at ~60).
  for (const key of ['title', 'metaTitle', 'name', 'description', 'lead'])
    if (!meta[key]) throw new Error(`${locale}/guides/${slug}.md: no "${key}" in its frontmatter`);
  return { meta, body };
}

/** "What it does" on the home page: [glyph, key]. The main case first: pages Google has not indexed. */
const FEATURES = [
  ['web-scan', 'indexing'],
  ['web', 'sitemaps'],
  ['check-status', 'verify'],
  ['dns', 'zones'],
  ['brand-namecheap', 'namecheap'],
  ['magnify', 'find'],
  ['key', 'vault'],
  ['user', 'accounts'],
  ['eye-off', 'keys'],
];
/** "How to connect" on the home page: [glyph, key, guide address] — a skill page, or a guide. */
const SETUP = [
  ['brand-google', 'google', '/skills/google-setup/'],
  ['brand-cloudflare', 'cloudflare', '/skills/cloudflare-token/'],
  ['brand-namecheap', 'namecheap', '/guides/namecheap-to-cloudflare/'],
];

function home(locale) {
  const k = (key) => esc(t(locale, key));
  const contact = config.telegram
    ? `
    <section class="section section--alt" id="contact">
      <div class="container narrow">
        <h2 class="text-title">${k('home.contact.title')}</h2>
        <p>${k('home.contact.text')}</p>
        <a class="btn btn--primary" href="${esc(config.telegram)}" rel="noopener">${k('home.contact.button')}</a>
      </div>
    </section>`
    : '';
  // Once a store has the extension, the hero offers it there; until then it says "in development".
  const stores = storeLinks();
  const cta = stores.length
    ? [
        ...stores.map(([s, href], i) => storeButton(s, href, i, locale)),
        `<a class="btn btn--ghost" href="#setup">${k('home.hero.ctaSetup')}</a>`,
      ]
    : [
        `<a class="btn btn--primary" href="#setup">${k('home.hero.ctaSetup')}</a>`,
        `<a class="btn btn--ghost" href="${'/privacy/'}">${k('home.hero.ctaPrivacy')}</a>`,
      ];
  const badge = stores.length ? '' : `\n        <div><span class="badge">${k('home.hero.badge')}</span></div>`;
  const video = config.video
    ? `\n        <div class="cta">${outLink('btn btn--ghost', config.video, 'play', t(locale, 'home.setup.video'))}</div>`
    : '';
  const source = config.github
    ? `\n        ${outLink('btn btn--ghost', config.github, '', t(locale, 'home.privacy.source'))}`
    : '';
  // The contact is GitHub Issues (owner, 2026-12-21): the repository's issue forms, no form or server here.
  const feedback = config.github
    ? `
        <div class="feedback" id="feedback">
          <h3 class="feedback__title">${k('home.roadmap.feedbackTitle')}</h3>
          <p>${k('home.roadmap.feedbackText')}</p>
          <div class="cta">
            ${outLink('btn btn--primary', `${config.github}/issues/new?template=feature.yml`, 'plus', t(locale, 'home.roadmap.suggest'))}
            ${outLink('btn btn--ghost', `${config.github}/issues/new?template=bug.yml`, 'warning', t(locale, 'home.roadmap.bug'))}
            ${outLink('btn btn--ghost', `${config.github}/blob/main/ROADMAP.md`, 'open-in-new', t(locale, 'home.roadmap.full'))}
          </div>
        </div>`
    : '';
  // The consoles the product is for: the one it works in today, the ones planned (ROADMAP.md).
  const consoles = [
    ['brand-google', 'google', false],
    ['brand-bing-webmaster', 'bing', true],
    ['brand-yandex-webmaster', 'yandex', true],
  ];
  const consoleList = `<ul class="consoles" aria-label="${k('home.hero.consoles')}">
          ${consoles
            .map(
              ([g, c, soon]) =>
                `<li class="console${soon ? ' console--soon' : ''}">${icon(g)}${k(`home.hero.console.${c}`)}${
                  soon ? ` <span class="console__soon">${k('home.hero.soon')}</span>` : ''
                }</li>`,
            )
            .join('\n          ')}
        </ul>`;
  const body = `
    <section class="hero">
      <div class="container">${badge}
        <h1 class="text-display hero__title">${k('home.hero.title')}</h1>
        <p class="hero__subtitle">${k('home.hero.subtitle')}</p>
        ${consoleList}
        <div class="cta">
          ${cta.join('\n          ')}
        </div>
      </div>
    </section>

    <section class="section section--alt" id="features">
      <div class="container">
        <div class="section__header">
          <h2 class="text-title">${k('home.features.title')}</h2>
          <p class="text-lead">${cardText(t(locale, 'home.features.lead'))}</p>
        </div>
        <div class="grid grid--3">
        ${FEATURES.map(([g, f]) => card(g, t(locale, `home.features.${f}.title`), t(locale, `home.features.${f}.text`))).join('\n        ')}
        </div>
      </div>
    </section>

    <section class="section" id="setup">
      <div class="container">
        <div class="section__header">
          <h2 class="text-title">${k('home.setup.title')}</h2>
          <p class="text-lead">${k('home.setup.lead')}</p>${video}
        </div>
        <div class="grid grid--3">
        ${SETUP.map(
          ([g, s, href]) => `<article class="card">
          ${glyph(g)}
          <h3 class="card__title">${k(`home.setup.${s}.title`)}</h3>
          <p class="card__text">${k(`home.setup.${s}.text`)}</p>
          <a class="btn btn--ghost btn--sm" href="${href}">${k('home.setup.open')}</a>
        </article>`,
        ).join('\n        ')}
        </div>
      </div>
    </section>

    <section class="section section--alt" id="privacy">
      <div class="container narrow">
        <h2 class="text-title">${k('home.privacy.title')}</h2>
        <p>${k('home.privacy.text')}</p>
        <div class="cta">
          <a class="btn btn--ghost" href="${'/privacy/'}">${k('home.privacy.link')}</a>${source}
        </div>
      </div>
    </section>

    <section class="section" id="roadmap">
      <div class="container">
        <div class="section__header">
          <h2 class="text-title">${k('home.roadmap.title')}</h2>
          <p class="text-lead">${k('home.roadmap.lead')}</p>
        </div>
        <div class="grid grid--3">
        ${ROADMAP.map(([g, r, s]) => card(g, t(locale, `home.roadmap.${r}.title`), t(locale, `home.roadmap.${r}.text`), s === 'dev' ? t(locale, 'home.roadmap.inDev') : '')).join('\n        ')}
        </div>${feedback}
      </div>
    </section>${contact}`;
  // Free (offers.price 0, as Google's SoftwareApplication docs ask); installable from the stores that list it.
  const installs = stores.map(([s, href]) => localStoreLink(s, href, locale));
  const jsonLd = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'SoftwareApplication',
        name: 'Webmaster Tools',
        applicationCategory: 'BrowserApplication',
        operatingSystem: 'Chrome, Edge, Firefox',
        description: t(locale, 'meta.home.description'),
        url: url(locale, '/'),
        inLanguage: locale,
        offers: { '@type': 'Offer', price: 0, priceCurrency: 'USD' },
        ...(installs.length ? { installUrl: installs } : {}),
        license: 'https://opensource.org/licenses/MIT',
        ...(config.github ? { sameAs: [config.github] } : {}),
        publisher: { '@id': PUBLISHER['@id'] },
      },
      PUBLISHER,
    ],
  };
  return layout(locale, {
    page: '/',
    title: t(locale, 'meta.home.title'),
    description: t(locale, 'meta.home.description'),
    body,
    jsonLd,
  });
}

/** A page of text under the header. `inGuides`: its breadcrumb goes through /guides/ (Home / Guides / crumb). */
function docsPage(locale, { page, crumb, title, description, article, jsonLd, noindex, inGuides = false }) {
  const guides = inGuides
    ? `
        <a href="/guides/">${esc(t(locale, 'guides.breadcrumb'))}</a>
        <span aria-hidden="true">/</span>`
    : '';
  // Home is a glyph, and the current page shortens to one line with its full name on hover (owner,
  // 2026-12-21: the breadcrumb wrapped on phones). The house is inline: the extension's sprite has none.
  const home = esc(t(locale, 'nav.home'));
  const body = `
    <div class="container">
      <nav class="docs-nav" aria-label="${esc(t(locale, 'nav.breadcrumb'))}">
        <a class="docs-nav__home" href="${'/'}" aria-label="${home}" title="${home}"><svg class="icon" aria-hidden="true" viewBox="0 0 20 20"><path d="M8 18H4v-7H1l9-9 9 9h-3v7h-4v-5H8z"/></svg></a>
        <span aria-hidden="true">/</span>${guides}
        <span class="docs-nav__current" aria-current="page" title="${esc(crumb)}">${esc(crumb)}</span>
      </nav>
      <article class="docs-article">
${article}
      </article>
    </div>`;
  return layout(locale, { page, title, description, body, jsonLd, noindex });
}

/** The policy's language section: its "### …" become this page's h2; frontmatter and the draft note go. */
export function policySection(text, locale) {
  const { body } = frontmatter(text);
  // Exactly the two language sections: another "## " would cut a section short without a sound.
  const sections = [...body.matchAll(/^## (.*?)\s*$/gm)].map((m) => m[1]);
  if (sections.join('|') !== 'English|Русский')
    throw new Error(`privacy-policy.md: expected "## English" then "## Русский", got ${sections.join(', ') || 'none'}`);
  const heading = { en: /^## English\s*$/m, ru: /^## Русский\s*$/m }[locale];
  const start = body.search(heading);
  if (start < 0) throw new Error(`privacy-policy.md: no ${locale} section`);
  const rest = body.slice(start).replace(heading, '');
  const end = rest.search(/^## /m);
  const section = (end < 0 ? rest : rest.slice(0, end)).trim();
  if (!section) throw new Error(`privacy-policy.md: the ${locale} section is empty`);
  const anchor = config.telegram ? '#contact' : config.github ? '#feedback' : '';
  const contact = `[webmaster.software](${'/'}${anchor})`;
  return section.replace(/^### /gm, '## ').replaceAll('`webmaster.software`', contact);
}

/**
 * The date a file last changed in git (YYYY-MM-DD), or with `first` the date it came in; today when git
 * cannot tell (a fresh file). With `time`, the commit's date and time with its offset (ISO 8601): Google
 * reads a structured-data date without a timezone as invalid (Rich Results Test, 2026-12-30).
 */
function gitDate(file, first = false, time = false) {
  const format = time ? '%cI' : '%cs';
  try {
    const args = first ? ['log', `--format=${format}`, '--', file] : ['log', '-1', `--format=${format}`, '--', file];
    const out = execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' }).trim().split('\n').at(-1);
    if (/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}:\d{2}([+-]\d{2}:\d{2}|Z))?$/.test(out)) return out;
  } catch {}
  const now = new Date().toISOString();
  return time ? now.replace(/\.\d{3}Z$/, 'Z') : now.slice(0, 10);
}

const policyDate = () => gitDate('docs/privacy-policy.md');

/** The publisher, as the footer credits it (LICENSE: © 301.st). */
const PUBLISHER = {
  '@type': 'Organization',
  '@id': 'https://301.st/#org',
  name: '301.st',
  url: 'https://301.st',
  // From the 301.st press kit (https://301.st/press), as is: the mark for light backgrounds, 512×512.
  logo: 'https://301.st/brand/301st-mark-for-light-bg.png',
};

function privacy(locale, policy, updated) {
  const date = new Intl.DateTimeFormat(locale, {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${updated}T00:00:00Z`));
  const title = t(locale, 'privacy.breadcrumb');
  return docsPage(locale, {
    page: '/privacy/',
    crumb: title,
    title: t(locale, 'meta.privacy.title'),
    description: t(locale, 'meta.privacy.description'),
    article: `        <h1>${esc(title)}</h1>
        <p class="docs-updated">${esc(t(locale, 'privacy.updated'))} <time datetime="${updated}">${esc(date)}</time></p>
${md(policySection(policy, locale))}`,
  });
}

function agentBox(locale, slug, prompt) {
  return `<div class="agent-box">
          <div class="agent-box__prompt">
            <code id="agent-prompt">${esc(prompt)}</code>
            <button class="btn btn--ghost btn--sm" type="button" data-copy="agent-prompt"
              data-copied="${esc(t(locale, 'skills.agent.copied'))}">${esc(t(locale, 'skills.agent.copy'))}</button>
          </div>
          <a href="/skills/${slug}/SKILL.md">${esc(t(locale, 'skills.agent.file'))}</a>
        </div>`;
}

/**
 * A guide's video: frontmatter `video: <YouTube id>` and, to start past the opening, `videoStart: <s>`.
 * Here, what YouTube knows of each video. Its title and description are the YouTube ones in the page's
 * language (docs/store/youtube/<locale>.txt: line 1, paragraph 2); its cover is static/video/<id>.jpg, a
 * frame of the video without its caption.
 */
const VIDEOS = {
  // uploaded: the watch page's uploadDate, with its offset (Google recommends a timezone); seconds: its lengthSeconds.
  A0bOuKL0HC4: { uploaded: '2026-12-25T04:24:24-08:00', seconds: 127 },
};
const clock = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
function youtubeText(locale) {
  const [title = '', , description = ''] = read(ROOT, 'docs', 'store', 'youtube', `${locale}.txt`)
    .split(/\r?\n/)
    .map((l) => l.trim());
  return { title, description };
}
function videoOf(meta, where) {
  if (!meta.video) return null;
  const v = VIDEOS[meta.video];
  if (!v) throw new Error(`${where}: video "${meta.video}" is not in VIDEOS (site/build.mjs)`);
  const start = Number(meta.videoStart ?? 0);
  if (!Number.isInteger(start) || start < 0 || start >= v.seconds) throw new Error(`${where}: bad videoStart`);
  return { id: meta.video, start, ...v };
}
const watchUrl = (v) => `https://www.youtube.com/watch?v=${v.id}${v.start ? `&t=${v.start}s` : ''}`;

/**
 * The cover: a link to the video on YouTube, so it works without script. A plain click puts the player
 * in its place (static/js/site.js), so nothing is fetched from YouTube before it (docs/site.md).
 */
function guideVideo(locale, v) {
  const { title } = youtubeText(locale);
  const note = [
    t(locale, 'guide.video.length').replace('{length}', clock(v.seconds)),
    v.start ? t(locale, 'guide.video.start').replace('{start}', clock(v.start)) : '',
    t(locale, 'guide.video.player'),
  ]
    .filter(Boolean)
    .join(' ');
  return `
        <figure class="video">
          <a class="video__cover" href="${esc(watchUrl(v))}" rel="noopener" aria-label="${esc(`${t(locale, 'guide.video.play')}: ${title}`)}"
            data-video="${v.id}" data-start="${v.start}" data-lang="${locale}" data-title="${esc(title)}">
            <img src="${asset(`video/${v.id}.jpg`)}" alt="" width="1280" height="720" decoding="async">
            <span class="video__play" aria-hidden="true">${icon('play')}</span>
          </a>
          <figcaption>${esc(note)}</figcaption>
        </figure>`;
}

/** The video as a schema.org VideoObject (Google's video structured data: name, thumbnailUrl, uploadDate). */
function videoLd(locale, v) {
  const { title, description } = youtubeText(locale);
  return {
    '@type': 'VideoObject',
    name: title,
    description,
    thumbnailUrl: url(locale, `/video/${v.id}.jpg`),
    uploadDate: v.uploaded,
    duration: `PT${Math.floor(v.seconds / 60)}M${v.seconds % 60}S`,
    embedUrl: `https://www.youtube-nocookie.com/embed/${v.id}`,
    inLanguage: 'en',
  };
}

/** A content page as a TechArticle; its dates are the source file's in git. */
const articleLd = (locale, page, meta, source) => ({
  '@context': 'https://schema.org',
  '@type': 'TechArticle',
  headline: meta.title,
  description: meta.description,
  url: url(locale, page),
  inLanguage: locale,
  // The page's og:image; Google's Article fields: image, author (an Organization is allowed), dates with a timezone.
  image: url(locale, `/og/og-${locale}.png`),
  datePublished: gitDate(source, true, true),
  dateModified: gitDate(source, false, true),
  author: PUBLISHER,
  publisher: PUBLISHER,
});

function guidePage(locale, slug) {
  const { meta, body } = guide(locale, slug);
  const page = `/guides/${slug}/`;
  const source = `site/content/${locale}/guides/${slug}.md`;
  const video = videoOf(meta, source);
  const jsonLd = articleLd(locale, page, meta, source);
  if (video) jsonLd.video = videoLd(locale, video);
  return docsPage(locale, {
    jsonLd,
    page,
    inGuides: true,
    crumb: meta.name,
    title: meta.metaTitle,
    description: meta.description,
    article: `        <h1>${esc(meta.title)}</h1>
        <p class="docs-lead">${esc(meta.lead)}</p>${video ? guideVideo(locale, video) : ''}
${md(body)}${storeButtons(locale)}`,
  });
}

/**
 * The page the browser opens when the extension is removed (`runtime.setUninstallURL`, src/shared/links.ts):
 * what stays outside the browser, where to report, the store buttons. Not indexed, not in the sitemap.
 */
function uninstallPage(locale) {
  const { meta, body } = frontmatter(read(SITE, 'content', locale, 'uninstall.md'));
  for (const key of ['title', 'crumb', 'reinstall', 'description', 'lead'])
    if (!meta[key]) throw new Error(`${locale}/uninstall.md: no "${key}" in its frontmatter`);
  // "Changed your mind?" only with a store to go back to.
  const stores = storeButtons(locale);
  return docsPage(locale, {
    page: '/uninstall/',
    noindex: true,
    crumb: meta.crumb,
    title: meta.title,
    description: meta.description,
    article: `        <h1>${esc(meta.title)}</h1>
        <p class="docs-lead">${esc(meta.lead)}</p>
${md(body)}${stores ? `\n        <h2 id="reinstall">${esc(meta.reinstall)}</h2>${stores}` : ''}`,
  });
}

/** The store buttons of the hero, closing a guide: the reader has just read what the extension does. */
// One primary per block (docs/design/palette.md): the first store is the orange button, the others are
// outlined, as on debloat.click; each carries its own store's mark.
function storeButton(s, href, i, locale) {
  const look = i === 0 ? 'btn btn--primary' : 'btn btn--ghost';
  return outLink(look, localStoreLink(s, href, locale), `brand-${s}`, t(locale, `home.hero.store.${s}`));
}

function storeButtons(locale) {
  const stores = storeLinks();
  if (!stores.length) return '';
  const buttons = stores.map(([s, href], i) => storeButton(s, href, i, locale));
  return `\n        <div class="cta docs-cta">\n          ${buttons.join('\n          ')}\n        </div>`;
}

function skillPage(locale, slug) {
  const { meta, body } = frontmatter(read(SITE, 'content', locale, 'skills', `${slug}.md`));
  for (const key of ['title', 'description', 'lead', 'skill', 'agentPrompt'])
    if (!meta[key]) throw new Error(`${locale}/skills/${slug}.md: no "${key}" in its frontmatter`);
  if (meta.skill !== SKILLS[slug])
    throw new Error(`${locale}/skills/${slug}.md: skill ${meta.skill}, expected ${SKILLS[slug]}`);
  const html = md(body);
  if (!html.includes('<p>{{agent}}</p>')) throw new Error(`${locale}/skills/${slug}.md: no {{agent}} line`);
  return docsPage(locale, {
    jsonLd: articleLd(locale, `/skills/${slug}/`, meta, `site/content/${locale}/skills/${slug}.md`),
    page: `/skills/${slug}/`,
    inGuides: true,
    crumb: meta.title,
    title: `${meta.title} — Webmaster Tools`,
    description: meta.description,
    article: `        <h1>${esc(meta.title)}</h1>
        <p class="docs-lead">${esc(meta.lead)}</p>
${html.replace('<p>{{agent}}</p>', () => agentBox(locale, slug, meta.agentPrompt))}`,
  });
}

/**
 * /guides/: every guide as a card, in two groups — the extension (how it works, how to connect it), and
 * the Search Console articles. The menu's "Guides" leads here (owner 2026-12-21: guides from the menu, not
 * the footer; the spintax.net pattern of one menu item and a page of cards).
 */
function guidesPage(locale) {
  const k = (key) => esc(t(locale, key));
  const linkCard = (name, title, text, href) => `<article class="card">
            ${glyph(name)}
            <h3 class="card__title">${esc(title)}</h3>
            <p class="card__text">${esc(text)}</p>
            <a class="btn btn--ghost btn--sm" href="${href}">${k('home.setup.open')}</a>
          </article>`;
  const group = (titleKey, cards) => `        <h2>${k(titleKey)}</h2>
        <div class="grid guides-grid">
          ${cards.join('\n          ')}
        </div>`;
  const guideCard = (glyphs) => (slug) => {
    const { meta } = guide(locale, slug);
    return linkCard(glyphs[slug], meta.name, meta.description, `/guides/${slug}/`);
  };
  const extension = ABOUT_GUIDES.map(guideCard(ABOUT)).concat(
    Object.keys(SKILLS).map((slug) => {
      const { meta } = frontmatter(read(SITE, 'content', locale, 'skills', `${slug}.md`));
      return linkCard(`brand-${slug.split('-')[0]}`, meta.title, meta.description, `/skills/${slug}/`);
    }),
  );
  const articles = ARTICLE_GUIDES.map(guideCard(ARTICLES));
  return docsPage(locale, {
    page: '/guides/',
    crumb: t(locale, 'guides.breadcrumb'),
    title: t(locale, 'meta.guides.title'),
    description: t(locale, 'meta.guides.description'),
    article: `        <h1>${k('guides.title')}</h1>
        <p class="docs-lead">${k('guides.lead')}</p>
${group('guides.extension', extension)}
${group('guides.console', articles)}`,
  });
}

function notFound(locale) {
  const body = `
    <div class="container not-found">
      <h1 class="text-display">${esc(t(locale, 'notFound.title'))}</h1>
      <p>${esc(t(locale, 'notFound.text'))}</p>
      <a class="btn btn--primary" href="${'/'}">${esc(t(locale, 'notFound.home'))}</a>
    </div>`;
  return layout(locale, {
    page: null,
    title: t(locale, 'meta.notFound.title'),
    description: t(locale, 'notFound.text'),
    body,
  });
}

/** Every indexed page: the same paths on both hosts. */
export const PAGES = [
  '/',
  '/privacy/',
  '/guides/',
  ...Object.keys(SKILLS).map((s) => `/skills/${s}/`),
  ...GUIDES.map((g) => `/guides/${g}/`),
];

/** The file a page is written from: its last commit is the page's `<lastmod>`. */
const pageSource = (locale, p) =>
  p === '/' || p === '/guides/'
    ? `site/i18n/${locale}.json`
    : p === '/privacy/'
      ? 'docs/privacy-policy.md'
      : `site/content/${locale}${p.slice(0, -1)}.md`;

/**
 * A host's sitemap: its own pages, each with both languages as alternates. The last `<url>` ends with
 * `<xhtml:script src="…/js/sitemap.js">`, which draws the file for a person in the site's look (the
 * casino-platform recipe, owner 2026-12-21): Chrome 159 has no XSLT, so a stylesheet would show a block of
 * text. A browser runs an XHTML script in any XML document; the sitemap schema admits an element of
 * another namespace only inside `<url>`.
 */
function sitemap(locale, view) {
  const urls = PAGES.map(
    (p, i) => `  <url>
    <loc>${url(locale, p)}</loc>
    <lastmod>${gitDate(pageSource(locale, p))}</lastmod>
${LOCALES.map((a) => `    <xhtml:link rel="alternate" hreflang="${a}" href="${url(a, p)}"/>`).join('\n')}${
  i === PAGES.length - 1 ? `\n    <xhtml:script src="${view}"/>` : ''
}
  </url>`,
  );
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">
${urls.join('\n')}
</urlset>
`;
}

/**
 * The sitemap's view for a person: a script that replaces the XML with a page in the site's style — one
 * row per URL, its languages as links (this host's marked), the last change. Texts come in as JSON and
 * reach the page only as text; styles only from the site's stylesheets (the CSP has no inline style). The
 * theme is set by theme-init.js, appended as it is.
 */
function sitemapJs(locale) {
  const k = (key) => t(locale, key);
  const cfg = {
    lang: HTML_LANG[locale],
    title: `${k('sitemap.title')} — ${new URL(ORIGINS[locale]).hostname}`,
    badge: k('sitemap.badge'),
    lead: k('sitemap.lead'),
    cols: [k('sitemap.url'), k('sitemap.languages'), k('sitemap.updated')],
    siteName: k('meta.siteName'),
    css: [asset('css/theme.css'), asset('css/site.css')],
    other: { lang: other(locale), label: t(locale, 'nav.language'), href: url(other(locale), '/sitemap.xml') },
  };
  return `// Generated by site/build.mjs: the view of /sitemap.xml for a person.
(() => {
  'use strict';
  const CFG = ${JSON.stringify(cfg)};
  const XH = 'http://www.w3.org/1999/xhtml';
  const SM = 'http://www.sitemaps.org/schemas/sitemap/0.9';
  const h = (tag, attrs, kids) => {
    const el = document.createElementNS(XH, tag);
    for (const [k, v] of Object.entries(attrs || {})) el.setAttribute(k, v);
    for (const kid of kids || []) el.append(kid);
    return el;
  };
  const text = (parent, name) => parent.getElementsByTagNameNS(SM, name)[0]?.textContent.trim() ?? '';

  function render() {
    const root = document.documentElement;
    if (!root || root.namespaceURI !== SM || root.localName !== 'urlset') return;
    const urls = [...root.getElementsByTagNameNS(SM, 'url')];
    const langs = new Set();
    const rows = urls.map((u, i) => {
      const loc = text(u, 'loc');
      const chips = [...u.getElementsByTagNameNS(XH, 'link')]
        .filter((l) => l.getAttribute('rel') === 'alternate' && l.getAttribute('hreflang') !== 'x-default')
        .map((l) => {
          const lang = l.getAttribute('hreflang');
          langs.add(lang);
          const here = l.getAttribute('href') === loc;
          return h('a', { class: here ? 'sitemap__lang sitemap__lang--here' : 'sitemap__lang', href: l.getAttribute('href'), hreflang: lang }, [lang.toUpperCase()]);
        });
      return h('tr', {}, [
        h('td', { class: 'sitemap__num' }, [String(i + 1)]),
        h('td', {}, [h('a', { class: 'sitemap__link', href: loc }, [loc])]),
        h('td', {}, [h('div', { class: 'sitemap__langs' }, chips)]),
        h('td', { class: 'sitemap__date' }, [text(u, 'lastmod')]),
      ]);
    });
    const lead = CFG.lead.replace('{pages}', String(urls.length)).replace('{languages}', String(langs.size));
    const page = h('html', { lang: CFG.lang, 'data-theme': 'dark' }, [
      h('head', {}, [
        h('meta', { name: 'viewport', content: 'width=device-width, initial-scale=1' }),
        h('title', {}, [CFG.title]),
        h('link', { rel: 'icon', href: '/favicon.ico', sizes: '32x32' }),
        h('link', { rel: 'icon', href: '/logo-dark.svg', type: 'image/svg+xml' }),
        ...CFG.css.map((href) => h('link', { rel: 'stylesheet', href })),
      ]),
      h('body', {}, [
        h('header', { class: 'nav' }, [
          h('div', { class: 'container nav__inner' }, [
            h('a', { class: 'nav__logo', href: '/' }, [
              h('img', { class: 'logo logo--dark', src: '/logo-dark.svg', alt: '', width: '32', height: '32' }),
              h('img', { class: 'logo logo--light', src: '/logo.svg', alt: '', width: '32', height: '32' }),
              h('span', {}, [CFG.siteName]),
            ]),
            h('div', { class: 'nav__actions' }, [
              h('a', { class: 'btn btn--ghost btn--sm', href: CFG.other.href, hreflang: CFG.other.lang, lang: CFG.other.lang }, [CFG.other.label]),
            ]),
          ]),
        ]),
        h('main', { id: 'main', class: 'section' }, [
          h('div', { class: 'container' }, [
            h('span', { class: 'badge' }, [CFG.badge]),
            h('h1', { class: 'text-title' }, [CFG.title]),
            h('p', { class: 'text-lead' }, [lead]),
            h('div', { class: 'table-wrap' }, [
              h('table', { class: 'sitemap' }, [
                h('thead', {}, [h('tr', {}, [h('th', { class: 'sitemap__num' }, ['#']), ...CFG.cols.map((c) => h('th', {}, [c]))])]),
                h('tbody', {}, rows),
              ]),
            ]),
          ]),
        ]),
      ]),
    ]);
    document.replaceChild(page, root);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', setUp);
  else setUp();
  function setUp() {
    render();
    theme();
  }
  function theme() {
${read(SITE, 'static', 'js', 'theme-init.js')
  .trimEnd()
  .split('\n')
  .filter((l) => !l.startsWith('//'))
  .map((l) => (l ? `    ${l}` : l))
  .join('\n')}
  }
})();
`;
}

// ---- For agents (ADR-0015): a Markdown mirror of every page, the Agent Skills index, Content Signals ----

/** A page's Markdown mirror: `/` → `/index.md`, `/guides/x/` → `/guides/x.md` (site/functions serves it). */
export const mirrorPath = (p) => (p === '/' ? '/index.md' : `${p.slice(0, -1)}.md`);

/** Card text as Markdown: `[words](guide:<slug>)` points at the guide. */
const mdLinks = (text) => text.replace(/\]\(guide:([a-z-]+)\)/g, (_, slug) => `](/guides/${slug}/)`);

const mdDoc = (title, lead, body) => `# ${title}\n\n${lead}\n\n${body.trim()}\n`;

function homeMd(locale) {
  const tt = (key) => t(locale, key);
  const stores = storeLinks().map(([s, href]) => `[${tt(`home.hero.store.${s}`)}](${localStoreLink(s, href, locale)})`);
  const consoles = ['google', 'bing', 'yandex']
    .map((c) => tt(`home.hero.console.${c}`) + (c === 'google' ? '' : ` (${tt('home.hero.soon')})`))
    .join(', ');
  return mdDoc(
    tt('home.hero.title'),
    tt('home.hero.subtitle'),
    `${tt('home.hero.consoles')}: ${consoles}.${stores.length ? `\n\n${stores.join(' · ')}` : ''}

## ${tt('home.features.title')}

${mdLinks(tt('home.features.lead'))}

${FEATURES.map(([, f]) => `### ${tt(`home.features.${f}.title`)}\n\n${mdLinks(tt(`home.features.${f}.text`))}`).join('\n\n')}

## ${tt('home.setup.title')}

${tt('home.setup.lead')}

${SETUP.map(([, s, href]) => `- [${tt(`home.setup.${s}.title`)}](${href}): ${tt(`home.setup.${s}.text`)}`).join('\n')}

[${tt('guides.title')}](/guides/)

## ${tt('home.privacy.title')}

${tt('home.privacy.text')}

[${tt('home.privacy.link')}](/privacy/)${config.github ? ` · [${tt('home.privacy.source')}](${config.github})` : ''}

## ${tt('home.roadmap.title')}

${tt('home.roadmap.lead')}

${ROADMAP.map(([, r, s]) => `- **${tt(`home.roadmap.${r}.title`)}**${s === 'dev' ? ` (${tt('home.roadmap.inDev')})` : ''}: ${tt(`home.roadmap.${r}.text`)}`).join('\n')}`,
  );
}

function guidesMd(locale) {
  const item = (title, text, href) => `- [${title}](${href}): ${text}`;
  const guideItem = (slug) => {
    const { meta } = guide(locale, slug);
    return item(meta.name, meta.description, `/guides/${slug}/`);
  };
  const skills = Object.keys(SKILLS).map((slug) => {
    const { meta } = frontmatter(read(SITE, 'content', locale, 'skills', `${slug}.md`));
    return item(meta.title, meta.description, `/skills/${slug}/`);
  });
  return mdDoc(
    t(locale, 'guides.title'),
    t(locale, 'guides.lead'),
    `## ${t(locale, 'guides.extension')}

${[...ABOUT_GUIDES.map(guideItem), ...skills].join('\n')}

## ${t(locale, 'guides.console')}

${ARTICLE_GUIDES.map(guideItem).join('\n')}`,
  );
}

function skillMd(locale, slug) {
  const { meta, body } = frontmatter(read(SITE, 'content', locale, 'skills', `${slug}.md`));
  const agent = `\`\`\`\n${meta.agentPrompt}\n\`\`\`\n\n[${t(locale, 'skills.agent.file')}](/skills/${slug}/SKILL.md)`;
  return mdDoc(
    meta.title,
    meta.lead,
    body.replace('{{agent}}', () => agent),
  );
}

/** The Markdown mirror of a page of PAGES. */
function mirror(locale, p, policy) {
  if (p === '/') return homeMd(locale);
  if (p === '/guides/') return guidesMd(locale);
  if (p === '/privacy/') return `# ${t(locale, 'privacy.breadcrumb')}\n\n${policySection(policy, locale).trim()}\n`;
  const [, kind, slug] = p.split('/');
  if (kind === 'skills') return skillMd(locale, slug);
  const { meta, body } = guide(locale, slug);
  const video = videoOf(meta, slug);
  const lead = video
    ? `${meta.lead}\n\n[${t(locale, 'guide.video.play')}: ${youtubeText(locale).title}](${watchUrl(video)})`
    : meta.lead;
  return mdDoc(meta.title, lead, body);
}

/**
 * /.well-known/agent-skills/index.json — the Agent Skills Discovery RFC v0.2.0 (name and description
 * from the SKILL.md frontmatter, digest of the bytes served). The files stay at /skills/<slug>/SKILL.md:
 * the guides' agent prompts and other sites already point there, and the RFC lets `url` point anywhere.
 */
function skillsIndex() {
  const skills = Object.entries(SKILLS).map(([slug, skill]) => {
    const text = read(ROOT, 'skills', skill, 'SKILL.md');
    const { meta } = frontmatter(text);
    if (meta.name !== skill) throw new Error(`skills/${skill}/SKILL.md: name ${meta.name}, expected ${skill}`);
    return {
      name: meta.name,
      type: 'skill-md',
      description: meta.description,
      url: `/skills/${slug}/SKILL.md`,
      digest: `sha256:${createHash('sha256').update(text).digest('hex')}`,
    };
  });
  return `${JSON.stringify({ $schema: 'https://schemas.agentskills.io/discovery/0.2.0/schema.json', skills }, null, 2)}\n`;
}

/**
 * robots.txt: everything open, with the Content Signals policy's preamble (contentsignals.org) and the
 * owner's signals (2026-12-21: search, AI answers and training all yes, as on spintax.net).
 */
const robots = (locale) => `# As a condition of accessing this website, you agree to
# abide by the following content signals:

# (a)  If a content-signal = yes, you may collect content
# for the corresponding use.
# (b)  If a content-signal = no, you may not collect content
# for the corresponding use.
# (c)  If the website operator does not include a content
# signal for a corresponding use, the website operator
# neither grants nor restricts permission via content signal
# with respect to the corresponding use.

# The content signals and their meanings are:

# search: building a search index and providing search
# results (e.g., returning hyperlinks and short excerpts
# from your website's contents).  Search does not include
# providing AI-generated search summaries.
# ai-input: inputting content into one or more AI models
# (e.g., retrieval augmented generation, grounding, or other
# real-time taking of content for generative AI search
# answers).
# ai-train: training or fine-tuning AI models.

# ANY RESTRICTIONS EXPRESSED VIA CONTENT SIGNALS ARE EXPRESS
# RESERVATIONS OF RIGHTS UNDER ARTICLE 4 OF THE EUROPEAN
# UNION DIRECTIVE 2019/790 ON COPYRIGHT AND RELATED RIGHTS
# IN THE DIGITAL SINGLE MARKET.

User-agent: *
Content-Signal: search=yes, ai-input=yes, ai-train=yes
Allow: /

Sitemap: ${url(locale, '/sitemap.xml')}

# Agent Skills index: ${url(locale, '/.well-known/agent-skills/index.json')}
# Every page has a Markdown mirror: / → /index.md, /guides/<slug>/ → /guides/<slug>.md
`;

/** A page's Link header (RFC 8288): its Markdown mirror, the Agent Skills index, the guides. */
export const linkHeader = (locale, p) =>
  [
    `<${url(locale, mirrorPath(p))}>; rel="alternate"; type="text/markdown"`,
    `<${url(locale, '/.well-known/agent-skills/index.json')}>; rel="describedby"; type="application/json"`,
    `<${url(locale, '/guides/')}>; rel="service-doc"; type="text/html"`,
  ].join(', ');

/** Response headers on every path of both hosts: Pages `_headers` here, bunny Edge Rules in site/bunny.mjs. */
export const SECURITY_HEADERS = {
  'Content-Security-Policy':
    "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; frame-src https://www.youtube-nocookie.com; worker-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Strict-Transport-Security': 'max-age=31536000',
};
/** The .md files — the SKILL.md files and the pages' mirrors — for agents, kept out of search. */
export const MD_HEADERS = { 'Content-Type': 'text/markdown; charset=utf-8', 'X-Robots-Tag': 'noindex' };

// Cloudflare Pages: _headers (100 rules, 2,000 chars a line) and _redirects —
// https://developers.cloudflare.com/pages/platform/limits/ (checked 2026-12-14). One rule for every .md:
// overlapping rules that set one header concatenate the values (spintax.net ADR 0001).
const HEADERS = `/*
${Object.entries(SECURITY_HEADERS)
  .map(([k, v]) => `  ${k}: ${v}`)
  .join('\n')}

/*.md
${Object.entries(MD_HEADERS)
  .map(([k, v]) => `  ${k}: ${v}`)
  .join('\n')}

${PAGES.map((p) => `${p}\n  Link: ${linkHeader('en', p)}`).join('\n\n')}

https://:project.pages.dev/*
  X-Robots-Tag: noindex

https://:version.:project.pages.dev/*
  X-Robots-Tag: noindex
`;

/**
 * The extension links to the English guides without the trailing slash; the Russian pages live on their
 * own host now (ADR-0012), so the old /ru/ addresses move there, path kept.
 */
const REDIRECTS = `${Object.keys(SKILLS)
  .map((s) => `/skills/${s} /skills/${s}/ 301`)
  .join('\n')}
/ru ${ORIGINS.ru}/ 301
/ru/* ${ORIGINS.ru}/:splat 301
`;

const DIST = path.join(SITE, 'dist');

/**
 * The link fields of site.json, each pinned to its own host: a typo or a foreign link fails the build
 * instead of sending visitors elsewhere. Store links are filled in as each store approves the listing.
 */
const LINKS = {
  github: /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+$/,
  video: /^https:\/\/(?:www\.youtube\.com\/watch\?v=|youtu\.be\/)[\w-]{11}$/,
};
export const STORE_LINKS = {
  chrome: /^https:\/\/chromewebstore\.google\.com\/detail\/(?:[\w-]+\/)?[a-p]{32}$/,
  edge: /^https:\/\/microsoftedge\.microsoft\.com\/addons\/detail\/(?:[\w-]+\/)?[a-p]{32}$/,
  firefox: /^https:\/\/addons\.mozilla\.org\/(?:[a-z]{2}(?:-[A-Z]{2})?\/)?firefox\/addon\/[\w-]+\/?$/,
};

function checkLinks(settings) {
  const bad = (field, value) => new Error(`site.json: ${field} is not a link this site accepts: ${value}`);
  for (const [field, pattern] of Object.entries(LINKS))
    if (settings[field] && !pattern.test(settings[field])) throw bad(field, settings[field]);
  for (const [store, value] of Object.entries(settings.stores ?? {})) {
    if (!(store in STORE_LINKS)) throw new Error(`site.json: unknown store "${store}"`);
    if (value && !STORE_LINKS[store].test(value)) throw bad(`stores.${store}`, value);
  }
}

/** The stores that have a link, in a fixed order: [store, url]. */
const storeLinks = () =>
  Object.keys(STORE_LINKS)
    .map((s) => [s, config.stores?.[s]])
    .filter(([, href]) => href);

/**
 * A store link in the page's language. AMO takes it in the path (`/en-US/`, `/ru/`), so site.json may
 * hold the link with any locale or none; Chrome and Edge pick the language themselves.
 */
const AMO_LOCALES = { en: 'en-US', ru: 'ru' };
const localStoreLink = (store, href, locale) =>
  store === 'firefox'
    ? href.replace(/^(https:\/\/addons\.mozilla\.org\/)(?:[a-z]{2}(?:-[A-Z]{2})?\/)?/, `$1${AMO_LOCALES[locale]}/`)
    : href;

/** An outbound link button: rel="noopener" like every link that leaves the site. */
const outLink = (cls, href, glyph, text) =>
  `<a class="${cls}" href="${esc(href)}" rel="noopener">${glyph ? icon(glyph) : ''}${esc(text)}</a>`;

/**
 * Builds into `out`, emptied first: `out/en` for webmaster.software, `out/ru` for ru.webmaster.software,
 * each a whole site root. Only site/dist or an empty (or absent) folder is emptied: a mistyped argument
 * (`pnpm site:build .`) must not wipe the project.
 */
export function build(out = DIST, settings = readConfig()) {
  if (settings.telegram && !/^https:\/\/t\.me\/[\w+/-]+$/.test(settings.telegram))
    throw new Error(`site.json: telegram must be a https://t.me/… link, got ${settings.telegram}`);
  checkLinks(settings);
  if (path.resolve(out) !== DIST && fs.existsSync(out) && fs.readdirSync(out).length > 0)
    throw new Error(`refusing to empty ${out}: build into site/dist or an empty folder`);
  config = settings;
  fs.rmSync(out, { recursive: true, force: true });
  const policy = read(ROOT, 'docs', 'privacy-policy.md');
  const updated = policyDate();
  for (const l of LOCALES) {
    const root = path.join(out, l);
    const write = (rel, content) => {
      const file = path.join(root, rel);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, content);
    };
    fs.cpSync(path.join(SITE, 'static'), root, { recursive: true });
    for (const f of ['logo.svg', 'logo-dark.svg', 'icons-sprite.svg'])
      fs.copyFileSync(path.join(ROOT, 'public', f), path.join(root, f));
    write('favicon.ico', favicon());
    write('index.html', home(l));
    write(path.join('privacy', 'index.html'), privacy(l, policy, updated));
    for (const [slug, skill] of Object.entries(SKILLS)) {
      write(path.join('skills', slug, 'index.html'), skillPage(l, slug));
      write(path.join('skills', slug, 'SKILL.md'), read(ROOT, 'skills', skill, 'SKILL.md'));
    }
    write(path.join('guides', 'index.html'), guidesPage(l));
    for (const slug of GUIDES) write(path.join('guides', slug, 'index.html'), guidePage(l, slug));
    write(path.join('uninstall', 'index.html'), uninstallPage(l));
    write('404.html', notFound(l));
    const view = sitemapJs(l);
    write(path.join('js', 'sitemap.js'), view);
    write(
      'sitemap.xml',
      sitemap(l, `/js/sitemap.js?v=${createHash('sha256').update(view).digest('hex').slice(0, 10)}`),
    );
    write('robots.txt', robots(l));
    for (const p of PAGES) write(mirrorPath(p).slice(1), mirror(l, p, policy));
    write(path.join('.well-known', 'agent-skills', 'index.json'), skillsIndex());
  }
  fs.writeFileSync(path.join(out, 'en', '_headers'), HEADERS);
  // Only the pages reach site/functions (Markdown negotiation): assets and the 404 stay static.
  fs.writeFileSync(
    path.join(out, 'en', '_routes.json'),
    `${JSON.stringify({ version: 1, include: PAGES, exclude: [] })}\n`,
  );
  fs.writeFileSync(path.join(out, 'en', '_redirects'), REDIRECTS);
  return { out, telegram: Boolean(config.telegram) };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { out, telegram } = build(process.argv[2] ? path.resolve(process.argv[2]) : undefined);
  console.log(`site built: ${path.relative(ROOT, out) || out}`);
  if (!telegram) console.warn('warning: site/site.json has no "telegram" link — the contact section is left out');
}
