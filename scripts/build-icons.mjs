// Builds the panel's icon files from src/assets (glyphs and brand marks from the 301-ui icon set,
// brand/bunny.svg — bunny.net's own mark (dash.bunny.net logo-bunny-dark.svg) with its gradients flattened to
// one tone per piece, as the sprite allows no ids, masks or defs; the
// logo is the extension's own). Run: pnpm run build:icons. test/icons.test.ts keeps outputs and sources
// in step.
//   public/icons-sprite.svg   — <symbol id="i-<name>"> per src/assets/icons/*.svg and
//                               <symbol id="i-brand-<name>"> per src/assets/icons/brand/*.svg;
//                               the panel points <use> at the file, no inline injection.
// Two logo sources: logo.svg (as drawn) and logo-dark.svg (the same drawing over an orange hatch that
// fills the cloud — the navy cloud alone vanishes on a dark browser toolbar).
//   public/icons/icon-<n>.png       — the extension icon (toolbar, extensions page, store), from
//                                     logo-dark.svg: the background there is unknown, the hatch reads on both.
//   public/icons/icon-plain-<n>.png — logo.svg at 16/32: Firefox theme_icons, for light toolbars.
//   public/logo.svg, logo-dark.svg  — the panel header, swapped with the panel theme (copies).
import fs from 'node:fs';
import path from 'node:path';

const ICONS_DIR = path.resolve('src/assets/icons');
const LOGO = path.resolve('src/assets/logo.svg');
const LOGO_DARK = path.resolve('src/assets/logo-dark.svg');
export const PNG_SIZES = [16, 32, 48, 96, 128];
export const PLAIN_SIZES = [16, 32];

function symbol(file, id) {
  const raw = fs.readFileSync(file, 'utf8');
  const viewBox = raw.match(/viewBox="([^"]+)"/)?.[1];
  const inner = raw.match(/<svg[^>]*>([\s\S]*)<\/svg>/)?.[1]?.trim();
  const name = path.basename(file);
  if (!viewBox || !inner) throw new Error(`${name}: no viewBox or no content`);
  if (/\sid=|<mask|<defs/.test(inner)) throw new Error(`${name}: ids, masks or defs would collide in one sprite`);
  return `<symbol id="${id}" viewBox="${viewBox}">${inner}</symbol>`;
}

const svgs = (dir) =>
  fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.svg'))
    .sort();

export function buildSprite(srcDir = ICONS_DIR) {
  const brandDir = path.join(srcDir, 'brand');
  const mono = svgs(srcDir).map((f) => symbol(path.join(srcDir, f), `i-${path.basename(f, '.svg')}`));
  const brand = fs.existsSync(brandDir)
    ? svgs(brandDir).map((f) => symbol(path.join(brandDir, f), `i-brand-${path.basename(f, '.svg')}`))
    : [];
  return `<svg xmlns="http://www.w3.org/2000/svg">${[...mono, ...brand].join('')}</svg>\n`;
}

const NAVY = '#0a0745';
const WHITE = new Set(['#fff', '#ffffff', 'white']);
/** Elements a logo source may use; anything else (groups, transforms, gradients) the small master
 *  would not know how to thicken, so it is refused instead of shipped half-converted. */
const KNOWN = new Set(['svg', 'path', 'defs', 'pattern', 'rect', 'polygon']);
/** A <path …/> or <path …></path>, attributes in any order. */
const PATH = /<path(?=[\s/>])([^>]*?)\s*(?:\/>|><\/path>)/g;
const ATTR = /([\w:-]+)="([^"]*)"/g;
const attrsOf = (s) => Object.fromEntries([...s.matchAll(ATTR)].map((m) => [m[1], m[2]]));
/** Every attribute parsed (double-quoted name="value"): one we cannot read must not vanish silently. */
const parsedWhole = (s) => !s.replace(ATTR, '').trim();
const tag = (name, a, close = '/>') => `<${name} ${Object.entries(a).map(([k, v]) => `${k}="${v}"`).join(' ')}${close}`;
/** Sizes drawn from the small master: the toolbar icon. */
export const SMALL_MAX = 32;
/** The hatch of logo-dark.svg in the small master: fewer, thicker stripes (a fine one is a blur at 16 px). */
const SMALL_HATCH = { gap: 26, line: 10 };

/**
 * The small master of a logo source, for 16/32 px: every coloured line thickened (navy 9, others 6
 * units of 250) and the hatch coarsened — thin lines turn to mush at toolbar size. The sources stay as
 * drawn; docs/design/palette.md.
 */
export function smallMaster(svg) {
  const open = svg.match(/^<svg[^>]*>/)?.[0];
  const end = svg.lastIndexOf('</svg>');
  if (!open || end < 0) throw new Error('logo: not an <svg> document');
  const body = svg.slice(open.length, end);
  const unknown = [...body.matchAll(/<([A-Za-z][\w:-]*)/g)].map((m) => m[1]).filter((n) => !KNOWN.has(n));
  const raws = [...body.matchAll(PATH)].map((m) => m[1]);
  if (unknown.length || !raws.every(parsedWhole) || raws.map(attrsOf).some((a) => !a.d || !a.fill)) {
    throw new Error(`logo: only <path d fill>, defs/pattern/rect/polygon are understood (${unknown.join(', ')})`);
  }
  // The hatch: one <pattern id="hatch"> holding one <rect> stripe, attributes in any order.
  const HATCH = /<pattern(?=[\s>])([^>]*)>\s*<rect(?=[\s/>])([^>]*?)\s*(?:\/>|><\/rect>)\s*<\/pattern>/g;
  const patterns = (body.match(/<pattern(?=[\s>])/g) ?? []).length;
  let coarsened = 0;
  const thick = body
    .replace(PATH, (whole, raw) => {
      const a = attrsOf(raw);
      const f = a.fill.toLowerCase();
      if (WHITE.has(f)) return whole;
      return tag('path', { ...a, stroke: a.fill, 'stroke-width': f === NAVY ? 9 : 6, 'stroke-linejoin': 'round' });
    })
    .replace(HATCH, (whole, p, r) => {
      if (!parsedWhole(p) || !parsedWhole(r) || attrsOf(p).id !== 'hatch') return whole;
      coarsened += 1;
      const { gap, line } = SMALL_HATCH;
      const pattern = tag('pattern', { ...attrsOf(p), width: gap, height: gap }, '>');
      return `${pattern}${tag('rect', { ...attrsOf(r), width: line, height: gap })}</pattern>`;
    });
  // Fail closed: a pattern written in another form would keep its fine hatch, a blur at 16 px.
  if (coarsened !== patterns || patterns > 1) {
    throw new Error('logo: the hatch must be one <pattern id="hatch"> with one <rect> stripe');
  }
  return `${open}${thick}</svg>\n`;
}

/** One PNG of a logo source, `size` px square (the committed files are checked against this). */
export async function renderPng(size, logo = LOGO_DARK) {
  const { Resvg } = await import('@resvg/resvg-js');
  const src = fs.readFileSync(logo, 'utf8');
  const svg = size <= SMALL_MAX ? smallMaster(src) : src;
  return new Resvg(svg, { fitTo: { mode: 'width', value: size } }).render().asPng();
}

async function buildPngs() {
  fs.mkdirSync(path.resolve('public/icons'), { recursive: true });
  for (const size of PNG_SIZES) fs.writeFileSync(path.resolve(`public/icons/icon-${size}.png`), await renderPng(size));
  for (const size of PLAIN_SIZES) {
    fs.writeFileSync(path.resolve(`public/icons/icon-plain-${size}.png`), await renderPng(size, LOGO));
  }
  fs.copyFileSync(LOGO, path.resolve('public/logo.svg'));
  fs.copyFileSync(LOGO_DARK, path.resolve('public/logo-dark.svg'));
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve('scripts/build-icons.mjs')) {
  fs.writeFileSync(path.resolve('public/icons-sprite.svg'), buildSprite());
  await buildPngs();
  console.log('[icons] public/icons-sprite.svg, public/icons/icon-*.png, public/logo*.svg');
}
