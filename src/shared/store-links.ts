/**
 * The reviews page of each store that lists the extension (spec §8, the panel footer). The addresses
 * were opened live on 2026-12-24; Edge on 2026-12-29, when its listing went live. Edge Add-ons has no
 * reviews page of its own (`…/reviews` answers 404): the link is the listing, which holds the ratings.
 */
const REVIEW_URLS: Readonly<Record<string, string>> = {
  chrome: 'https://chromewebstore.google.com/detail/webmaster-tools/iddcaknmbnpcnjoabjkpfjngfjghhgao/reviews',
  edge: 'https://microsoftedge.microsoft.com/addons/detail/ohafcgkbcdhohnlaolbahlbbemenhblk',
  firefox: 'https://addons.mozilla.org/firefox/addon/webmaster-tools/reviews/',
};

type Store = 'chrome' | 'edge' | 'firefox';
const isStore = (build: string): build is Store => build === 'chrome' || build === 'edge' || build === 'firefox';

/** The store whose mark the footer shows, and its reviews page; null for a build with no listing. */
export function reviewLink(build: string): { store: Store; url: string } | null {
  if (!isStore(build)) return null;
  const url = REVIEW_URLS[build];
  return url ? { store: build, url } : null;
}
