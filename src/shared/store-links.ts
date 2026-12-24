/**
 * The reviews page of each store that lists the extension (spec §8, the panel footer). The addresses
 * were opened live on 2026-12-24. Edge has none until its Edge Add-ons listing exists: a review belongs
 * where the Edge users install from.
 */
const REVIEW_URLS: Readonly<Record<string, string>> = {
  chrome: 'https://chromewebstore.google.com/detail/webmaster-tools/iddcaknmbnpcnjoabjkpfjngfjghhgao/reviews',
  firefox: 'https://addons.mozilla.org/firefox/addon/webmaster-tools/reviews/',
};

/** The store whose mark the footer shows, and its reviews page; null for a build with no listing. */
export function reviewLink(build: string): { store: 'chrome' | 'firefox'; url: string } | null {
  if (build === 'chrome' || build === 'firefox') {
    const url = REVIEW_URLS[build];
    return url ? { store: build, url } : null;
  }
  return null;
}
