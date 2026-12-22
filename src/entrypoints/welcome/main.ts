/** Welcome page (docs/spec.md §8), opened once per profile by the background (src/background/welcome.ts). */

import '../sidepanel/theme.css';
import '../sidepanel/style.css';
import './style.css';
import { t } from '@shared/i18n';
import { siteLanguage } from '@shared/links';
import { initTheme } from '@shared/theme';
import { renderWelcome } from '@/panel/welcome';

// Firefox-only API, absent from WXT's Chromium-based `browser` typings.
type FirefoxSidebar = { sidebarAction: { open(): Promise<void> } };

// Read before any click: sidePanel.open must run inside the click, with nothing awaited first.
let windowId: number | undefined;
if (!import.meta.env.FIREFOX) {
  browser.tabs
    .getCurrent()
    .then((tab) => {
      windowId = tab?.windowId;
    })
    .catch(() => {});
}

function openPanel(): Promise<unknown> {
  if (import.meta.env.FIREFOX) return (browser as unknown as FirefoxSidebar).sidebarAction.open();
  if (windowId === undefined) return Promise.reject(new Error('no window'));
  return browser.sidePanel.open({ windowId });
}

const app = document.querySelector<HTMLElement>('#app');
if (app) {
  initTheme();
  document.documentElement.lang = siteLanguage(browser.i18n.getUILanguage());
  document.title = t('welTitle');
  renderWelcome(app, { uiLanguage: browser.i18n.getUILanguage(), openPanel });
}
