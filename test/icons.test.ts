/** The icon outputs (sprite, PNGs) match their sources, and the typed ICONS list names the same glyphs. */
import { readdirSync, readFileSync } from 'node:fs';
import { Resvg } from '@resvg/resvg-js';
import { ICONS } from '@shared/icons';
import { describe, expect, it } from 'vitest';
// @ts-expect-error — plain .mjs build script, no types
import { buildSprite, PLAIN_SIZES, PNG_SIZES, renderPng } from '../scripts/build-icons.mjs';
import config from '../wxt.config';

const read = (rel: string) => readFileSync(new URL(`../${rel}`, import.meta.url));
const sprite = read('public/icons-sprite.svg').toString('utf8');
const svgNames = (dir: string) =>
  readdirSync(new URL(`../${dir}/`, import.meta.url))
    .filter((f) => f.endsWith('.svg'))
    .map((f) => f.slice(0, -4));
const mono = svgNames('src/assets/icons');
const brand = svgNames('src/assets/icons/brand');

it('the committed sprite is the build of the current sources', () => {
  expect(sprite).toBe(buildSprite('src/assets/icons'));
});

it('ICONS lists exactly the glyphs in the sprite (brand marks as brand-<name>)', () => {
  const symbols = [...sprite.matchAll(/<symbol id="i-([\w-]+)"/g)].map((m) => m[1]).sort();
  expect(symbols).toEqual([...mono, ...brand.map((b) => `brand-${b}`)].sort());
  expect([...ICONS].sort()).toEqual(symbols);
});

it('glyphs paint with currentColor (themes colour them); brand marks keep their own colours', () => {
  for (const name of mono) expect(read(`src/assets/icons/${name}.svg`).toString(), name).toContain('currentColor');
  // 301.st: blue on dark, ink on light (301-ui "301.st brand") — so our copy is recoloured by CSS.
  expect(read('src/assets/icons/brand/301.svg').toString()).toContain('currentColor');
  // Yandex.Webmaster's and Bing Webmaster's marks are one colour: painted by the theme, never a fixed
  // black on a dark panel.
  for (const name of ['yandex-webmaster', 'bing-webmaster']) {
    const svg = read(`src/assets/icons/brand/${name}.svg`).toString();
    expect(svg, name).toContain('currentColor');
    expect(svg, name).not.toMatch(/fill="(?!none|currentColor)/);
  }
});

it('extension icons: each committed PNG is the current render of its logo source, of its size', async () => {
  const check = async (file: string, size: number, source: string) => {
    const png = read(file);
    expect([png.readUInt32BE(16), png.readUInt32BE(20)], file).toEqual([size, size]);
    expect(png.equals(await renderPng(size, source)), `${file} is stale`).toBe(true);
  };
  for (const size of PNG_SIZES as number[])
    await check(`public/icons/icon-${size}.png`, size, 'src/assets/logo-dark.svg');
  for (const size of PLAIN_SIZES as number[])
    await check(`public/icons/icon-plain-${size}.png`, size, 'src/assets/logo.svg');
  // The panel header shows the sources themselves.
  expect(read('public/logo.svg').equals(read('src/assets/logo.svg'))).toBe(true);
  expect(read('public/logo-dark.svg').equals(read('src/assets/logo-dark.svg'))).toBe(true);
});

describe('the two logo sources: one drawing over two under-layers', () => {
  const light = read('src/assets/logo.svg').toString();
  const dark = read('src/assets/logo-dark.svg').toString();
  const NAVY = '#0a0745';
  const paths = (svg: string) =>
    [...svg.matchAll(/<path d="([^"]+)" fill="(#[0-9a-f]+)"([^>]*)\/>/g)].map(([, d, fill, rest]) => ({
      d,
      fill,
      rest,
    }));
  const subpaths = (d: string) => d.split(/(?=M)/);
  const drawing = (svg: string) => paths(svg).filter((p) => p.fill === NAVY);

  it('both hold only paths, and end with the same navy drawing — the two never drift apart', () => {
    for (const svg of [light, dark]) {
      const tags = [...svg.matchAll(/<(\w+)/g)].map((m) => m[1]);
      expect(tags).toEqual(['svg', ...paths(svg).map(() => 'path')]);
      expect(paths(svg).slice(-3), 'the drawing is painted last').toEqual(drawing(svg));
    }
    expect(drawing(light)).toHaveLength(3); // fur, brow band, nose and mouth
    expect(drawing(dark)).toEqual(drawing(light));
    expect(dark.slice(0, dark.indexOf('>'))).toBe(light.slice(0, light.indexOf('>')));
  });

  it('logo.svg: an orange face in the fur’s face opening, white in the brow band’s eye openings', () => {
    const [face, eyes, fur, band] = paths(light);
    expect(paths(light)).toHaveLength(5);
    expect(face).toEqual({ d: subpaths(fur?.d ?? '')[1], fill: '#f75622', rest: '' });
    expect(eyes).toEqual({
      d: subpaths(band?.d ?? '')
        .slice(1)
        .join(''),
      fill: '#fff',
      rest: '',
    });
  });

  it('logo-dark.svg: a white silhouette with a white rim — it reads on a toolbar of any colour', () => {
    const [rim, fur] = paths(dark);
    expect(paths(dark)).toHaveLength(4);
    expect(rim).toEqual({
      d: subpaths(fur?.d ?? '')[0],
      fill: '#fff',
      rest: ' stroke="#fff" stroke-width="18" stroke-linejoin="round"',
    });
  });

  it('a square canvas that holds the whole mark, the rim included', () => {
    const [x, y, w, h] = (dark.match(/viewBox="([^"]+)"/)?.[1] ?? '').split(' ').map(Number) as number[];
    expect(w).toBe(h);
    for (const svg of [light, dark]) {
      // Measured on a far larger canvas: resvg clips the box to the canvas, which would hide an overflow.
      const roomy = svg.replace(
        /<svg[^>]*>/,
        '<svg width="2000" height="2000" viewBox="-1000 -1000 2000 2000" xmlns="http://www.w3.org/2000/svg">',
      );
      const box = new Resvg(roomy).innerBBox(); // with strokes
      expect(box).toBeDefined();
      if (!box) continue;
      expect(box.x).toBeGreaterThanOrEqual(x ?? 0);
      expect(box.y).toBeGreaterThanOrEqual(y ?? 0);
      expect(box.x + box.width).toBeLessThanOrEqual((x ?? 0) + (w ?? 0));
      expect(box.y + box.height).toBeLessThanOrEqual((y ?? 0) + (h ?? 0));
    }
  });
});

it('the panel header shows the orange-faced logo on light and the white-faced one on dark', () => {
  const main = read('src/entrypoints/sidepanel/main.ts').toString();
  expect(main).toContain("class: 'app__logo app__logo--plain', src: '/logo.svg'");
  expect(main).toContain("class: 'app__logo app__logo--dark', src: '/logo-dark.svg'");
  const css = read('src/entrypoints/sidepanel/style.css').toString();
  expect(css).toMatch(
    /:root\[data-theme="light"\] \.app__logo--dark,\s*:root:not\(\[data-theme="light"\]\) \.app__logo--plain \{\s*display: none;/,
  );
});

describe('manifest wiring of the icons, per browser', () => {
  const icons = Object.fromEntries((PNG_SIZES as number[]).map((s) => [s, `icons/icon-${s}.png`]));
  const toolbar = { 16: 'icons/icon-16.png', 32: 'icons/icon-32.png' };
  // biome-ignore lint/suspicious/noExplicitAny: the WXT manifest function's own types are not needed here
  const manifest = (browser: string) => (config.manifest as any)({ browser, manifestVersion: 3, mode: 'production' });

  it.each(['chrome', 'edge', 'firefox'])('%s: icons, toolbar icon, the product site as homepage', (browser) => {
    const m = manifest(browser);
    expect(m.icons).toEqual(icons);
    expect(m.action.default_icon).toEqual(toolbar); // WXT turns it into browser_action for MV2
    expect(m.homepage_url).toBe('https://webmaster.software');
  });

  it('Firefox picks the icon by toolbar theme (theme_icons); Chromium has no such key', () => {
    expect(manifest('firefox').action.theme_icons).toEqual(
      (PLAIN_SIZES as number[]).map((size) => ({
        light: `icons/icon-${size}.png`, // light text = dark toolbar: the white-faced logo
        dark: `icons/icon-plain-${size}.png`, // dark text = light toolbar: the orange-faced logo
        size,
      })),
    );
    expect(manifest('chrome').action.theme_icons).toBeUndefined();
    expect(manifest('edge').action.theme_icons).toBeUndefined();
  });

  it('Firefox sidebar icon: the manifest.default_icon meta parses to the toolbar icon', () => {
    const html = read('src/entrypoints/sidepanel/index.html').toString();
    const content = html.match(/<meta name="manifest\.default_icon" content='([^']+)'/)?.[1] ?? '';
    expect(JSON.parse(content)).toEqual(toolbar);
  });
});
