/**
 * Icon glyphs from the sprite file public/icons-sprite.svg (built from src/assets/icons by
 * `pnpm run build:icons`; glyphs from the 301-ui icon set). `<use>` points at the file — no inline
 * injection, no innerHTML. Icons are decorative: the text beside them, or an aria-label, names things.
 * `brand-*` are third-party marks in their own colours; brand-301 and the one-colour Yandex and Bing
 * webmaster marks take currentColor (.brand-301; the webmaster marks take the text colour around them).
 * brand-chrome / -edge / -firefox are the store marks of the footer's review link and the site's store
 * buttons, the same as in the sibling extensions (debloat.click's sprite).
 */

export const ICONS = [
  'cancel',
  'check',
  'check-status',
  'chevron-down',
  'close',
  'copy',
  'dashboard',
  'cog',
  'eye',
  'eye-off',
  'help-circle',
  'directions-fork',
  'dns',
  'download',
  'key',
  'log-out',
  'magnify',
  'open-in-new',
  'pause',
  'play',
  'plus',
  'progress-wrench',
  'refresh',
  'target',
  'theme-light-dark',
  'trash',
  'upload',
  'warning',
  'user',
  'web',
  'web-scan',
  'web-link',
  'brand-301',
  'brand-bunny',
  'brand-cloudflare',
  'brand-bing-webmaster',
  'brand-chrome',
  'brand-edge',
  'brand-firefox',
  'brand-google',
  'brand-namecheap',
  'brand-yandex-webmaster',
] as const;

export type IconName = (typeof ICONS)[number];

const SVG = 'http://www.w3.org/2000/svg';

export function icon(name: IconName, extraClass = ''): HTMLSpanElement {
  const span = document.createElement('span');
  span.className = extraClass ? `icon ${extraClass}` : 'icon';
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  const use = document.createElementNS(SVG, 'use');
  use.setAttribute('href', `/icons-sprite.svg#i-${name}`);
  svg.append(use);
  span.append(svg);
  return span;
}

/** Icon + text; the text sits in its own span so later `textContent` writes cannot wipe the icon. */
export function withIcon(name: IconName, text: string): (HTMLSpanElement | Node)[] {
  const label = document.createElement('span');
  label.textContent = text;
  return [icon(name), label];
}
