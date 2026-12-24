// Builds the panel's icon files from src/assets (glyphs and brand marks from the 301-ui icon set,
// brand/bunny.svg — bunny.net's own mark (dash.bunny.net logo-bunny-dark.svg) with its gradients flattened to
// one tone per piece, as the sprite allows no ids, masks or defs; brand/chrome|edge|firefox.svg — the store
// marks of the sibling extensions (debloat.click's sprite), Chrome's inner gradient as one tone; the
// logo is the extension's own). Run: pnpm run build:icons. test/icons.test.ts keeps outputs and sources
// in step.
//   public/icons-sprite.svg   — <symbol id="i-<name>"> per src/assets/icons/*.svg and
//                               <symbol id="i-brand-<name>"> per src/assets/icons/brand/*.svg;
//                               the panel points <use> at the file, no inline injection.
// Two logo sources, one drawing (the monkey: navy fur, brow band, nose and mouth) over different under-
// layers: logo.svg — an orange face, white eyes; logo-dark.svg — a white face and a white rim round the
// silhouette (navy fur alone vanishes on a dark browser toolbar).
//   public/icons/icon-<n>.png       — the extension icon (toolbar, extensions page, store), from
//                                     logo-dark.svg: the background there is unknown, the white reads on both.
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

/**
 * One PNG of a logo source, `size` px square (the committed files are checked against this). Every size
 * is the source as drawn: the mark is filled shapes, and thickening them for 16/32 px (as the earlier
 * line logo needed) shrinks the face and closes the eyes; docs/design/palette.md.
 */
export async function renderPng(size, logo = LOGO_DARK) {
  const { Resvg } = await import('@resvg/resvg-js');
  return new Resvg(fs.readFileSync(logo, 'utf8'), { fitTo: { mode: 'width', value: size } }).render().asPng();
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
