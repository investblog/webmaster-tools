/**
 * The welcome page (docs/spec.md §8): opened once per profile. Keyed on a storage flag rather than on
 * `reason === 'install'` alone: an install made before the page existed sees it at its first update,
 * and reloading a temporary build reports `update` too.
 */

import type { Area } from '@shared/settings';

export const WELCOME_SEEN_KEY = 'welcomeSeen';
export const WELCOME_PATH = '/welcome.html';

export interface WelcomeDeps {
  area: Area;
  /** Opens the page in a new tab. */
  open: () => Promise<unknown>;
}

/** True if the page was opened now. The flag goes first: a page that failed to open is not retried. */
export async function openWelcomeOnce(reason: string, deps: WelcomeDeps): Promise<boolean> {
  if (reason !== 'install' && reason !== 'update') return false;
  const stored = await deps.area.get(WELCOME_SEEN_KEY);
  if (stored[WELCOME_SEEN_KEY]) return false;
  await deps.area.set({ [WELCOME_SEEN_KEY]: true });
  await deps.open();
  return true;
}
