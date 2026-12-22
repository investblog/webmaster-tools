/**
 * The welcome page (docs/spec.md §8): what the extension does, "Open the panel", the panel's tabs as the
 * steps of the work, the setup guides and the privacy line. It reads no connections and sends the
 * background nothing.
 */

import { el } from '@shared/dom';
import { t } from '@shared/i18n';
import { icon, withIcon } from '@shared/icons';
import { howItWorksPage, privacyPage, skillPage } from '@shared/links';
import { say } from './note';
import { TABS, type TabId } from './tabs';

/** What each tab is for — one line per step. */
const STEP: Record<TabId, () => string> = {
  connections: () => t('welStepConnections'),
  domains: () => t('welStepDomains'),
  sitemaps: () => t('welStepSitemaps'),
  indexing: () => t('welStepIndexing'),
  jobs: () => t('welStepJobs'),
  find: () => t('welStepFind'),
  settings: () => t('welStepSettings'),
};

export interface WelcomeOptions {
  /** `i18n.getUILanguage()`: picks the site's language for the links. */
  uiLanguage: string;
  /** Opens the side panel (sidebar in Firefox). Called right in the click: browsers want the gesture. */
  openPanel: () => Promise<unknown>;
}

const outLink = (href: string, text: string) => el('a', { href, target: '_blank', rel: 'noopener' }, text);

export function renderWelcome(root: HTMLElement, { uiLanguage, openPanel }: WelcomeOptions): void {
  const openStatus = el('p', { role: 'status' });
  const openButton = el('button', { type: 'button', class: 'btn btn--primary' }, t('welOpenPanel'));
  openButton.addEventListener('click', () => {
    let opened: Promise<unknown>;
    try {
      opened = openPanel();
    } catch (e) {
      opened = Promise.reject(e);
    }
    opened.then(
      () => say(openStatus, ''),
      () => say(openStatus, t('welOpenFailed'), 'warning'),
    );
  });

  const steps = el(
    'ol',
    { class: 'welcome__steps' },
    ...TABS.map((tab) => {
      const item = el(
        'li',
        { class: 'welcome__step' },
        icon(tab.glyph, 'welcome__step-icon'),
        el('div', {}, el('strong', {}, t(tab.label)), ` — ${STEP[tab.id]()}`),
      );
      if (tab.id === 'connections') {
        item.lastElementChild?.append(
          el(
            'p',
            { class: 'welcome__guides' },
            t('welGuides'),
            ' ',
            outLink(skillPage('google', uiLanguage), 'Google'),
            ' · ',
            outLink(skillPage('cloudflare', uiLanguage), 'Cloudflare'),
          ),
        );
      }
      return item;
    }),
  );

  const credit = el(
    'a',
    { class: 'app__credit', href: 'https://301.st', target: '_blank', rel: 'noopener' },
    icon('brand-301', 'brand-301'),
    '301.st',
  );

  root.append(
    el(
      'header',
      { class: 'welcome__header' },
      el(
        'h1',
        {},
        el('img', { class: 'app__logo app__logo--plain', src: '/logo.svg', alt: '' }),
        el('img', { class: 'app__logo app__logo--dark', src: '/logo-dark.svg', alt: '' }),
        t('extName'),
      ),
      el('p', { class: 'welcome__tagline' }, t('welTagline')),
    ),
    el(
      'section',
      { class: 'welcome__card' },
      el('h2', {}, t('welOpenTitle')),
      el('p', {}, t('welOpenText')),
      openButton,
      openStatus,
      el('p', { class: 'muted' }, t('welPinHint')),
    ),
    el(
      'section',
      { class: 'welcome__card' },
      el('h2', {}, t('welStepsTitle')),
      el('p', { class: 'muted' }, t('welStepsLead'), ' ', outLink(howItWorksPage(uiLanguage), t('welHowItWorks'))),
      steps,
    ),
    el(
      'section',
      { class: 'welcome__card' },
      el('h2', {}, ...withIcon('check', t('welPrivacyTitle'))),
      el('p', {}, t('welPrivacyText')),
      outLink(privacyPage(uiLanguage), t('welPrivacyLink')),
    ),
    el('footer', { class: 'welcome__footer' }, t('footerPoweredBy'), ' ', credit),
  );
}
