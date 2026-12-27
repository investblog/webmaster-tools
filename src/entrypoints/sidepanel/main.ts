import './theme.css';
import './style.css';
import { el } from '@shared/dom';
import { t } from '@shared/i18n';
import { icon, withIcon } from '@shared/icons';
import { siteLanguage } from '@shared/links';
import { type PanelEvent, send } from '@shared/messaging';
import { reviewLink } from '@shared/store-links';
import { initTheme, toggleLabelKey, toggleTheme } from '@shared/theme';
import { mountConnections } from '@/panel/connections';
import { mountDomains } from '@/panel/domains';
import { mountFind } from '@/panel/find';
import { mountHelp } from '@/panel/help';
import { mountIndexing } from '@/panel/indexing';
import { mountJobs } from '@/panel/jobs';
import { mountSettings } from '@/panel/settings';
import { mountSitemaps } from '@/panel/sitemaps';
import { startTab } from '@/panel/start-tab';
import { TABS } from '@/panel/tabs';
import { mountVault } from '@/panel/vault';

/** §8: the tab to open on, from what is connected and what jobs there are; Jobs if that cannot be read. */
async function firstTab(): Promise<string> {
  try {
    const [google, cf, { jobs }] = await Promise.all([
      send({ type: 'AUTH_STATUS' }),
      send({ type: 'AUTH_CF_LIST' }),
      send({ type: 'JOBS_LIST' }),
    ]);
    return startTab({ connected: google.accounts.length + cf.connections.length, jobs, now: Date.now() });
  } catch {
    return 'jobs';
  }
}

const app = document.querySelector<HTMLElement>('#app');
if (app) {
  document.documentElement.lang = siteLanguage(browser.i18n.getUILanguage());
  const tablist = el('div', { role: 'tablist', class: 'tabs' });
  const panels = new Map<string, HTMLElement>();
  // FR-VAULT-7: one vault for the tabs that show login buttons (Connections, Find).
  const vault = mountVault(app);
  void vault.refresh();
  let refreshJobs: () => Promise<void> = async () => {};
  let openJob: (jobId: string) => Promise<void> = async () => {};
  let refreshConnections: () => Promise<void> = async () => {};
  let refreshSitemaps: () => Promise<void> = async () => {};
  let refreshDomains: () => Promise<void> = async () => {};
  let refreshSettings: () => Promise<void> = async () => {};
  let refreshFind: () => Promise<void> = async () => {};

  // §8 Help button: the site page of the selected tab.
  const help = mountHelp(
    browser.storage.local,
    browser.i18n.getUILanguage(),
    () => matchMedia('(prefers-reduced-motion: reduce)').matches,
  );
  const select = (id: string) => {
    const tab = TABS.find((x) => x.id === id);
    if (tab) help.show(tab.id);
    for (const b of tablist.querySelectorAll('button')) {
      b.setAttribute('aria-selected', String(b.dataset.tab === id));
      b.tabIndex = b.dataset.tab === id ? 0 : -1; // roving tabindex: Tab enters the strip once
    }
    for (const [tabId, panel] of panels) panel.hidden = tabId !== id;
    if (id === 'jobs') void refreshJobs();
    if (id === 'connections') void refreshConnections();
    if (id === 'sitemaps') void refreshSitemaps();
    if (id === 'domains') void refreshDomains();
    if (id === 'find') void refreshFind();
    if (id === 'settings') void refreshSettings();
  };

  // ARIA tabs keyboard model: arrows move and select, Home/End jump to the ends.
  tablist.addEventListener('keydown', (e) => {
    const tabs = [...tablist.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
    const at = tabs.indexOf(document.activeElement as HTMLButtonElement);
    if (at < 0) return;
    const next = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: tabs.length - 1 }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    const target = tabs[(next + tabs.length) % tabs.length];
    if (!target?.dataset.tab) return;
    select(target.dataset.tab);
    target.focus();
  });

  for (const tab of TABS) {
    const button = el(
      'button',
      {
        role: 'tab',
        type: 'button',
        class: 'tab',
        'data-tab': tab.id,
        id: `tab-${tab.id}`,
        'aria-controls': `panel-${tab.id}`,
        'aria-label': t(tab.label),
        title: t(tab.label),
      },
      // In a narrow panel only the selected tab shows its text (style.css): the name stays in aria-label.
      ...withIcon(tab.glyph, t(tab.label)),
    );
    button.addEventListener('click', () => select(tab.id));
    tablist.append(button);
    const panel = el('section', {
      role: 'tabpanel',
      id: `panel-${tab.id}`,
      'aria-labelledby': `tab-${tab.id}`,
      hidden: '',
    });
    if (tab.id === 'jobs') {
      const jobs = mountJobs(panel, () => {
        select('connections');
        document.getElementById('tab-connections')?.focus();
      });
      refreshJobs = jobs;
      openJob = jobs.open;
    } else if (tab.id === 'connections') refreshConnections = mountConnections(panel, vault);
    else if (tab.id === 'sitemaps') refreshSitemaps = mountSitemaps(panel);
    else if (tab.id === 'domains') refreshDomains = mountDomains(panel);
    else if (tab.id === 'indexing')
      mountIndexing(panel, (jobId) => {
        select('jobs');
        // A job just started: its report takes the focus (the drawer's own); else the tab does.
        if (jobId) void openJob(jobId);
        else document.getElementById('tab-jobs')?.focus();
      });
    else if (tab.id === 'find') refreshFind = mountFind(panel, vault);
    else if (tab.id === 'settings') refreshSettings = mountSettings(panel);
    panels.set(tab.id, panel);
  }

  // The developer credit, as in the sibling extensions (301-ui "301.st brand").
  const credit = el(
    'a',
    { class: 'app__credit', href: 'https://301.st', target: '_blank', rel: 'noopener' },
    icon('brand-301', 'brand-301'),
    '301.st',
  );
  // §8: "Rate ★" on the reviews page of this build's own store, with its mark; none without a listing.
  const review = reviewLink(import.meta.env.BROWSER);
  const rate = review
    ? [
        ' · ',
        el(
          'a',
          { class: 'app__credit', href: review.url, target: '_blank', rel: 'noopener' },
          icon(`brand-${review.store}`),
          t('footerRate'),
        ),
      ]
    : [];
  // The button names the theme it switches to, so a screen reader hears the current state too.
  const themeToggle = el('button', { type: 'button', class: 'btn-icon' }, icon('theme-light-dark'));
  themeToggle.addEventListener('click', () => toggleTheme());
  initTheme((theme) => {
    const label = t(toggleLabelKey(theme));
    themeToggle.setAttribute('aria-label', label);
    themeToggle.title = label;
  });
  app.append(
    el(
      'header',
      { class: 'app__header' },
      el(
        'div',
        { class: 'app__top' },
        el(
          'h1',
          {},
          // The panel theme picks one (style.css): the orange-faced logo on light, the white-faced one on dark.
          el('img', { class: 'app__logo app__logo--plain', src: '/logo.svg', alt: '' }),
          el('img', { class: 'app__logo app__logo--dark', src: '/logo-dark.svg', alt: '' }),
          t('extName'),
        ),
        el('div', { class: 'app__tools' }, help.root, themeToggle),
      ),
      tablist,
    ),
    el('div', { class: 'app__body' }, ...panels.values()),
    el('footer', { class: 'app__footer' }, t('footerPoweredBy'), ' ', credit, ...rate),
  );
  // A click while the first tab is being worked out wins: it is not taken back.
  let clicked = false;
  for (const event of ['click', 'keydown']) {
    tablist.addEventListener(event, () => {
      clicked = true;
    });
  }
  void firstTab().then((id) => {
    if (!clicked) select(id);
  });
  help.show(TABS[0].id); // until the first tab is known
  void help.hint().catch(() => {}); // storage refused: no blink, the button still works

  browser.runtime.onMessage.addListener((message: unknown) => {
    const type = (message as PanelEvent | null)?.type;
    if (type === 'JOBS_CHANGED' || type === 'STORAGE_FULL') void refreshJobs();
  });
}
