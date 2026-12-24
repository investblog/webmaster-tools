/** §8, the panel footer: "Rate ★" goes to the reviews page of the build's own store. */
import { readFileSync } from 'node:fs';
import { ICONS } from '@shared/icons';
import { reviewLink } from '@shared/store-links';
import { describe, expect, it } from 'vitest';

describe('reviewLink', () => {
  it('Chrome and Firefox builds: their store, its reviews page and its mark in the sprite', () => {
    expect(reviewLink('chrome')).toEqual({
      store: 'chrome',
      url: 'https://chromewebstore.google.com/detail/webmaster-tools/iddcaknmbnpcnjoabjkpfjngfjghhgao/reviews',
    });
    expect(reviewLink('firefox')).toEqual({
      store: 'firefox',
      url: 'https://addons.mozilla.org/firefox/addon/webmaster-tools/reviews/',
    });
    for (const store of ['chrome', 'firefox']) expect(ICONS).toContain(`brand-${store}`);
  });

  it('Edge (no listing yet) and anything else: no link', () => {
    expect(reviewLink('edge')).toBeNull();
    expect(reviewLink('safari')).toBeNull();
  });

  it('the panel footer asks for the link of the build it runs in, after the 301.st credit', () => {
    const main = readFileSync(new URL('../src/entrypoints/sidepanel/main.ts', import.meta.url), 'utf8');
    expect(main).toContain('reviewLink(import.meta.env.BROWSER)');
    expect(main).toContain("t('footerPoweredBy'), ' ', credit, ...rate");
  });
});
