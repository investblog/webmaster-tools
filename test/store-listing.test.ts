import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The store texts (docs/store/listing.md, "Texts by store and language"): every language in every
 * store's folder, within the stores' limits, and a `_locales` catalog for each language. en and ru are
 * the full interface catalogs; the others carry the store name and description only (NFR-I18N).
 */
const LANGS = [
  'en',
  'ru',
  'de',
  'fr',
  'es',
  'es_419',
  'pt_BR',
  'pt_PT',
  'it',
  'nl',
  'pl',
  'tr',
  'uk',
  'ja',
  'ko',
  'zh_CN',
  'zh_TW',
  'id',
  'vi',
  'hi',
  'ar',
];
const FULL = ['en', 'ru'];

const root = resolve(import.meta.dirname, '..');
const store = (file: string) => resolve(root, 'docs/store', file);
const read = (file: string) => readFileSync(store(file), 'utf8');
const catalog = (lang: string): Record<string, { message: string }> =>
  JSON.parse(readFileSync(resolve(root, 'public/_locales', lang, 'messages.json'), 'utf8'));
const chars = (s: string) => [...s].length;

describe('store listings — 21 languages', () => {
  it('has a catalog for each language and no other', () => {
    expect(readdirSync(resolve(root, 'public/_locales')).sort()).toEqual([...LANGS].sort());
  });

  it.each(LANGS)('%s: every store file is there', (lang) => {
    for (const file of [
      `chrome/${lang}.txt`,
      `edge/${lang}.txt`,
      `edge/${lang}-search-terms.txt`,
      `firefox/${lang}.md`,
      `firefox/${lang}-summary.txt`,
    ])
      expect(existsSync(store(file)), file).toBe(true);
  });

  it.each(LANGS)('%s: Edge gets the Chrome text', (lang) => {
    expect(read(`edge/${lang}.txt`)).toBe(read(`chrome/${lang}.txt`));
  });

  it.each(LANGS)('%s: name and short description within the limits', (lang) => {
    const messages = catalog(lang);
    expect(messages.extName?.message).toBe('Webmaster Tools');
    expect(chars(messages.extDescription?.message ?? '')).toBeGreaterThan(40);
    expect(chars(messages.extDescription?.message ?? '')).toBeLessThanOrEqual(132);
    if (!FULL.includes(lang)) expect(Object.keys(messages).sort()).toEqual(['extDescription', 'extName']);
  });

  it.each(LANGS)('%s: Edge search terms — 7, each ≤ 30 characters, ≤ 21 words', (lang) => {
    const terms = read(`edge/${lang}-search-terms.txt`)
      .trim()
      .split('\n')
      .map((s) => s.trim());
    expect(terms).toHaveLength(7);
    for (const term of terms) expect(chars(term), term).toBeLessThanOrEqual(30);
    expect(terms.join(' ').split(/\s+/).length).toBeLessThanOrEqual(21);
  });

  it.each(LANGS)('%s: Firefox summary — one line, ≤ 250 characters', (lang) => {
    const summary = read(`firefox/${lang}-summary.txt`).trim();
    expect(summary).not.toContain('\n');
    expect(chars(summary)).toBeLessThanOrEqual(250);
  });

  it.each(LANGS)('%s: the descriptions link the right site and the source', (lang) => {
    const site = lang === 'ru' ? 'https://ru.webmaster.software' : 'https://webmaster.software';
    for (const file of [`chrome/${lang}.txt`, `firefox/${lang}.md`]) {
      const text = read(file);
      expect(text, file).toContain(`${site}/privacy/`);
      expect(text, file).toContain(`${site}/guides/`);
      expect(text, file).toContain('https://github.com/investblog/webmaster-tools');
      if (lang !== 'ru') expect(text, file).not.toContain('ru.webmaster.software');
      expect(chars(text), file).toBeLessThanOrEqual(10_000);
    }
  });

  it.each(LANGS)('%s: the Chrome and Firefox texts have the same bullets', (lang) => {
    const bullets = (text: string, mark: string) => text.split('\n').filter((l) => l.startsWith(mark)).length;
    expect(bullets(read(`firefox/${lang}.md`), '- ')).toBe(bullets(read(`chrome/${lang}.txt`), '• '));
    expect(bullets(read(`chrome/${lang}.txt`), '• ')).toBe(bullets(read('chrome/en.txt'), '• '));
  });
});

/**
 * Languages only the AMO listing has (docs/research/store-localization.md): AMO's listing languages are
 * entered in the Developer Hub, not taken from the package, so these get a Firefox text and nothing else.
 */
const AMO_ONLY = ['fa', 'cs', 'ro', 'hu', 'el', 'he', 'sv_SE', 'fi', 'nb_NO'];

describe('AMO-only listings', () => {
  it.each(AMO_ONLY)('%s: a Firefox text and summary, no catalog', (lang) => {
    expect(existsSync(store(`firefox/${lang}.md`))).toBe(true);
    expect(existsSync(resolve(root, 'public/_locales', lang))).toBe(false);
    const summary = read(`firefox/${lang}-summary.txt`).trim();
    expect(summary).not.toContain('\n');
    expect(chars(summary)).toBeLessThanOrEqual(250);
  });

  it.each(AMO_ONLY)('%s: the links and bullets of en', (lang) => {
    const text = read(`firefox/${lang}.md`);
    for (const link of [
      'https://webmaster.software/privacy/',
      'https://webmaster.software/guides/',
      'https://github.com/investblog/webmaster-tools',
    ])
      expect(text).toContain(link);
    expect(text).not.toContain('ru.webmaster.software');
    expect(chars(text)).toBeLessThanOrEqual(10_000);
    const bullets = (t: string) => t.split('\n').filter((l) => l.startsWith('- ')).length;
    expect(bullets(text)).toBe(bullets(read('firefox/en.md')));
  });
});

/** docs/store/youtube.md: the promo video's title and description per language, line 1 the title. */
describe('YouTube texts', () => {
  const chapters = (text: string) =>
    text
      .split('\n')
      .filter((l) => /^\d+:\d\d /.test(l))
      .map((l) => l.split(' ')[0]);

  it.each(LANGS)('%s: title ≤ 100, description ≤ 5000, no angle brackets, the chapters and links of en', (lang) => {
    const [title = '', blank, ...rest] = read(`youtube/${lang}.txt`).split('\n');
    const description = rest.join('\n').trim();
    expect(blank).toBe('');
    expect(chars(title)).toBeLessThanOrEqual(100);
    expect(chars(description)).toBeLessThanOrEqual(5000);
    expect(`${title}${description}`).not.toMatch(/[<>]/);
    expect(chapters(description)).toEqual(chapters(read('youtube/en.txt')));
    expect(chapters(description)[0]).toBe('0:00');
    const site = lang === 'ru' ? 'https://ru.webmaster.software' : 'https://webmaster.software';
    for (const link of [
      'https://chromewebstore.google.com/detail/webmaster-tools/iddcaknmbnpcnjoabjkpfjngfjghhgao',
      'https://addons.mozilla.org/firefox/addon/webmaster-tools/',
      'https://github.com/investblog/webmaster-tools',
      site,
    ])
      expect(description).toContain(link);
    if (lang !== 'ru') expect(description).not.toContain('ru.webmaster.software');
  });
});
