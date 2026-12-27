/**
 * §8 Help button: a "?" in the header that leads to the site page for the selected tab, in the panel's
 * language (helpPage). Once per profile it blinks three times as the panel opens, so it is noticed.
 */

import { el } from '@shared/dom';
import { t } from '@shared/i18n';
import { icon } from '@shared/icons';
import { helpPage } from '@shared/links';
import type { Area } from '@shared/settings';
import { TABS, type TabId } from './tabs';

export const HELP_HINTED_KEY = 'helpHinted';

export interface HelpButton {
  root: HTMLAnchorElement;
  /** The tab now selected: the link and its name follow it. */
  show(tab: TabId): void;
  /** The blink, once per profile; resolves true when it blinked. */
  hint(): Promise<boolean>;
}

export function mountHelp(area: Area, uiLanguage: string, reduceMotion: () => boolean): HelpButton {
  const root = el(
    'a',
    { class: 'btn-icon help', target: '_blank', rel: 'noopener' },
    icon('help-circle'),
  ) as HTMLAnchorElement;
  root.addEventListener('animationend', () => root.classList.remove('help--hint'));
  return {
    root,
    show(tab) {
      root.href = helpPage(tab, uiLanguage);
      const label = t('helpFor', t(TABS.find((x) => x.id === tab)?.label ?? 'tabIndexing'));
      root.setAttribute('aria-label', label);
      root.title = label;
    },
    async hint() {
      // The mark first: a panel closed at once does not blink again; a failed write blinks nothing.
      if ((await area.get(HELP_HINTED_KEY))[HELP_HINTED_KEY]) return false;
      await area.set({ [HELP_HINTED_KEY]: true });
      if (reduceMotion()) return false;
      root.classList.add('help--hint');
      return true;
    },
  };
}
