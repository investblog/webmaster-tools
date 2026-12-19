/** The icon outputs (sprite, PNGs) match their sources, and the typed ICONS list names the same glyphs. */
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { ICONS } from '@shared/icons';
import { describe, expect, it } from 'vitest';
// @ts-expect-error — plain .mjs build script, no types
import { buildSprite, PLAIN_SIZES, PNG_SIZES, renderPng, smallMaster } from '../scripts/build-icons.mjs';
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

describe('the hatched logo (logo-dark.svg) and the small master', () => {
  const plain = read('src/assets/logo.svg').toString();
  const dark = read('src/assets/logo-dark.svg').toString();
  const HATCH =
    /<defs><pattern id="hatch"[\s\S]*?<\/defs><polygon data-cloud="[0-9a-f]+" points="[^"]+" fill="url\(#hatch\)"\/>/;

  it('is the plain logo plus one hatch layer painted under the drawing — the two never drift apart', () => {
    expect(dark.match(HATCH)?.index, 'hatch right after <svg>').toBe(dark.indexOf('>') + 1);
    expect(dark.replace(HATCH, '')).toBe(plain);
  });

  it('the silhouette was traced from the current cloud outline (redraw it when the cloud changes)', () => {
    const cloud = plain.match(/<path d="([^"]+)" fill="#0a0745">/)?.[1] ?? '';
    const fingerprint = createHash('sha256').update(cloud).digest('hex').slice(0, 16);
    expect(dark.match(/<polygon data-cloud="([0-9a-f]+)"/)?.[1]).toBe(fingerprint);
  });

  it('the hatch is orange stripes clipped to a closed cloud silhouette inside the canvas', () => {
    expect(dark).toMatch(/<rect width="4" height="12" fill="#ff8a5c"\/>/);
    const points = (dark.match(/<polygon [^>]*points="([^"]+)"/)?.[1] ?? '')
      .split(' ')
      .map((p) => p.split(',').map(Number));
    expect(points.length).toBeGreaterThan(100);
    for (const [x = -1, y = -1] of points) expect(x >= 0 && x <= 250 && y >= 0 && y <= 250, `${x},${y}`).toBe(true);
  });

  it('thickens every coloured line and coarsens the hatch; white fills stay as drawn', () => {
    const small = smallMaster(dark);
    expect(small).toContain('stroke="#0a0745" stroke-width="9"');
    expect(small).toContain('stroke="#f75622" stroke-width="6"');
    expect(small).not.toContain('stroke="#fff"');
    expect(small).toContain(
      '<pattern id="hatch" width="26" height="26" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">' +
        '<rect width="10" height="26" fill="#ff8a5c"/></pattern>',
    );
    expect(smallMaster(plain)).toContain('stroke="#0a0745" stroke-width="9"');
  });

  it('reads paths regardless of attribute order and closing form (a re-exported logo)', () => {
    const reexported = plain.replace(/<path d="([^"]+)" fill="([^"]+)"><\/path>/g, '<path fill="$2" d="$1" />');
    expect(reexported).not.toBe(plain);
    expect(smallMaster(reexported)).toContain('stroke="#0a0745" stroke-width="9"');
  });

  it('refuses a source it does not understand instead of shipping it half-converted', () => {
    expect(() => smallMaster(plain.replace('</svg>', '<circle r="3"/></svg>'))).toThrow(/only <path/);
    expect(() => smallMaster(plain.replace('</svg>', '<g transform="scale(2)"></g></svg>'))).toThrow(/only <path/);
    expect(() => smallMaster(plain.replace('</svg>', '<path-extra d="M0 0" fill="#fff"/></svg>'))).toThrow(
      /only <path/,
    );
    // A single-quoted attribute (here a transform) would be dropped from the thickened path.
    expect(() => smallMaster(plain.replace('<path d=', "<path transform='scale(2)' d="))).toThrow(/only <path/);
  });

  it('coarsens a hatch written with attributes in another order; refuses one it cannot coarsen', () => {
    const reordered = dark
      .replace('<pattern id="hatch" width="12"', '<pattern width="12" id="hatch"')
      .replace('<rect width="4" height="12" fill="#ff8a5c"/>', '<rect fill="#ff8a5c" height="12" width="4"></rect>');
    expect(reordered).not.toBe(dark);
    expect(smallMaster(reordered)).toMatch(/<pattern width="26" id="hatch" height="26"/);
    expect(smallMaster(reordered)).toContain('<rect fill="#ff8a5c" height="26" width="10"/>');
    // A stripe drawn with a path, a second pattern, or a pattern by another id stays fine: refused.
    const stripe = '<rect width="4" height="12" fill="#ff8a5c"/>';
    expect(() => smallMaster(dark.replace(stripe, '<path d="M0 0h4v12H0z" fill="#ff8a5c"/>'))).toThrow(/one <pattern/);
    expect(() => smallMaster(dark.replace('</defs>', `<pattern id="x">${stripe}</pattern></defs>`))).toThrow(
      /one <pattern/,
    );
    expect(() => smallMaster(dark.replace('id="hatch"', 'id="stripes"'))).toThrow(/one <pattern/);
  });
});

it('the panel header shows the plain logo on light and the hatched one on dark', () => {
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
        light: `icons/icon-${size}.png`, // light text = dark toolbar: the hatched logo
        dark: `icons/icon-plain-${size}.png`, // dark text = light toolbar: the plain logo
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
