// Diagrams on the site (docs/site.md, Diagrams): the committed SVGs match the fences, are themeable and
// carry nothing the site's CSP (style-src 'self') would drop.
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { build, LOCALES } from '../site/build.mjs';
import {
  contentBlocks,
  DIAGRAMS,
  DIAGRAMS_CSS,
  diagramsCss,
  fixedColours,
  hashOf,
  mermaidBlocks,
} from '../site/diagrams.mjs';

const blocks = contentBlocks();
const hashes = [...new Set(blocks.map((b) => hashOf(b.source)))];

describe('site diagrams', () => {
  it('the guide has its diagram in both languages, with a caption', () => {
    for (const l of LOCALES) {
      const own = blocks.filter((b) => b.file.includes(join(l, 'guides', 'request-indexing.md')));
      expect(own, l).toHaveLength(1);
      expect(own[0]?.caption, l).not.toBe('');
    }
  });

  it('every fence has its rendered SVG and CSS, and no file is left from an old fence', () => {
    for (const h of hashes) {
      expect(existsSync(join(DIAGRAMS, `${h}.svg`)), `${h}.svg: run pnpm site:diagrams`).toBe(true);
      expect(existsSync(join(DIAGRAMS, `${h}.css`)), `${h}.css: run pnpm site:diagrams`).toBe(true);
    }
    const files = readdirSync(DIAGRAMS).filter((f) => /\.(svg|css)$/.test(f));
    expect(files.map((f) => f.replace(/\.\w+$/, '')).filter((h) => !hashes.includes(h))).toEqual([]);
  });

  it('diagrams.css is the rules of exactly these diagrams', () => {
    const css = readFileSync(DIAGRAMS_CSS, 'utf8').replace(/^\/\*.*\*\/\n/, '');
    expect(css.trim()).toBe(diagramsCss(hashes));
  });

  it('top to bottom only, and every colour follows the theme', () => {
    for (const b of blocks) expect(b.source, b.caption).toMatch(/^\s*flowchart\s+TB\b/);
    for (const h of hashes) {
      const svg = readFileSync(join(DIAGRAMS, `${h}.svg`), 'utf8');
      const css = readFileSync(join(DIAGRAMS, `${h}.css`), 'utf8');
      expect(fixedColours(svg + css), h).toEqual([]);
      expect(css, h).toContain('var(--text, #eceaf7)'); // the text follows the theme
      // CSP style-src 'self': no <style> and no style="" in the page itself.
      expect(svg, h).not.toMatch(/<style|\sstyle="/);
    }
  });

  it('the caption is the words after "mermaid"; CRLF does not change the key', () => {
    expect(mermaidBlocks('```mermaid How it goes\nflowchart TB\n  A --> B\n```\n')).toEqual([
      { caption: 'How it goes', source: 'flowchart TB\n  A --> B' },
    ]);
    expect(hashOf('flowchart TB\r\n  A --> B\r\n')).toBe(hashOf('flowchart TB\n  A --> B'));
  });
});

describe('site diagrams, built', () => {
  let out = '';
  beforeAll(() => {
    out = mkdtempSync(join(tmpdir(), 'wmt-diagrams-'));
    build(out, { telegram: '' });
  });
  afterAll(() => rmSync(out, { recursive: true, force: true }));

  it('the fence becomes a figure with the inline SVG and the caption; the page links diagrams.css', () => {
    for (const l of LOCALES) {
      const html = readFileSync(join(out, l, 'guides', 'request-indexing', 'index.html'), 'utf8');
      const [b] = blocks.filter((x) => x.file.includes(join(l, 'guides', 'request-indexing.md')));
      expect(html).toContain(`<svg id="d-${hashOf(b?.source ?? '')}"`);
      expect(html).toContain(`<figcaption>${b?.caption}</figcaption>`);
      expect(html).toMatch(/<link rel="stylesheet" href="\/css\/diagrams\.css\?v=\w+">/);
      expect(html).not.toContain('```mermaid');
      expect(html).not.toMatch(/<style|\sstyle="/);
      // A page without a diagram does not load its CSS.
      expect(readFileSync(join(out, l, 'privacy', 'index.html'), 'utf8')).not.toContain('diagrams.css');
    }
  });

  it('"## Heading {#id}" gives a fixed anchor, the same on both hosts, and the braces are not shown', () => {
    for (const l of LOCALES) {
      const html = readFileSync(join(out, l, 'guides', 'request-indexing', 'index.html'), 'utf8');
      for (const id of ['list', 'loop', 'stops', 'validate', 'never'])
        expect(html, `${l} #${id}`).toContain(`<h2 id="${id}">`);
      expect(html).not.toContain('{#');
    }
  });
});
