// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { howItWorksPage, privacyPage, SKILL_PAGE } from '@shared/links';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openWelcomeOnce, WELCOME_SEEN_KEY } from '@/background/welcome';
import { TABS } from '@/panel/tabs';
import { renderWelcome } from '@/panel/welcome';

const area = (stored: Record<string, unknown> = {}) => ({
  stored,
  get: async (key: string) => (key in stored ? { [key]: stored[key] } : {}),
  set: async (items: Record<string, unknown>) => {
    Object.assign(stored, items);
  },
});

describe('the welcome page opens once per profile (§8)', () => {
  it('on install, and on the first update of an older install; never again', async () => {
    for (const reason of ['install', 'update']) {
      const a = area();
      const open = vi.fn(async () => {});
      expect(await openWelcomeOnce(reason, { area: a, open }), reason).toBe(true);
      expect(await openWelcomeOnce(reason, { area: a, open }), reason).toBe(false);
      expect(open).toHaveBeenCalledTimes(1);
      expect(a.stored[WELCOME_SEEN_KEY]).toBe(true);
    }
  });

  it('not on a browser update or a shared-module install', async () => {
    for (const reason of ['browser_update', 'chrome_update', 'shared_module_update']) {
      const open = vi.fn(async () => {});
      expect(await openWelcomeOnce(reason, { area: area(), open })).toBe(false);
      expect(open).not.toHaveBeenCalled();
    }
  });

  it('a page that failed to open is not retried: the flag is written first', async () => {
    const a = area();
    const open = vi.fn(async () => {
      throw new Error('no tab');
    });
    await expect(openWelcomeOnce('install', { area: a, open })).rejects.toThrow('no tab');
    expect(await openWelcomeOnce('update', { area: a, open })).toBe(false);
    expect(open).toHaveBeenCalledTimes(1);
  });

  it('the background registers it before anything else, and the page is an entrypoint', () => {
    const bg = readFileSync('src/entrypoints/background.ts', 'utf8');
    const body = bg.slice(bg.indexOf('defineBackground(() => {'));
    expect(body.indexOf('onInstalled')).toBeGreaterThan(0);
    expect(body.indexOf('onInstalled')).toBeLessThan(body.indexOf('setPanelBehavior'));
    expect(readFileSync('src/entrypoints/welcome/index.html', 'utf8')).toContain('src="./main.ts"');
    // Firefox would open its sidebar at install too (MDN sidebar_action.open_at_install, default true);
    // WXT turns this meta into the manifest key (checked in the built manifest, 2026-12-16).
    expect(readFileSync('src/entrypoints/sidepanel/index.html', 'utf8')).toContain(
      '<meta name="manifest.open_at_install" content="false" />',
    );
  });
});

describe('the welcome page content (§8)', () => {
  beforeEach(() => {
    vi.stubGlobal('browser', { i18n: { getMessage: (key: string) => key, getUILanguage: () => 'ru' } });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    document.body.replaceChildren();
  });

  const mount = (uiLanguage: string, openPanel: () => Promise<unknown>) => {
    const root = document.createElement('main');
    document.body.append(root);
    renderWelcome(root, { uiLanguage, openPanel });
    return root;
  };
  const settle = () => new Promise((r) => setTimeout(r, 0));

  it('the steps are the panel tabs, in their order, with their icons', () => {
    const root = mount('en', async () => {});
    const steps = [...root.querySelectorAll('.welcome__step')];
    expect(steps.map((s) => s.querySelector('strong')?.textContent)).toEqual(TABS.map((tab) => tab.label));
    expect(steps.map((s) => s.querySelector('use')?.getAttribute('href'))).toEqual(
      TABS.map((tab) => `/icons-sprite.svg#i-${tab.glyph}`),
    );
    for (const s of steps) expect(s.textContent).toMatch(/ — welStep[A-Z]/);
  });

  it('guides and the privacy policy in the browser language, each in a new tab', () => {
    for (const [lang, site] of [
      ['ru-RU', SKILL_PAGE.ru],
      ['de', SKILL_PAGE.en],
    ] as const) {
      const root = mount(lang, async () => {});
      const hrefs = [...root.querySelectorAll('a')].map((a) => a.getAttribute('href'));
      expect(hrefs).toEqual(
        expect.arrayContaining([site.google, site.cloudflare, privacyPage(lang), howItWorksPage(lang)]),
      );
      for (const a of root.querySelectorAll('a')) expect(a.target, a.href).toBe('_blank');
      root.remove();
    }
  });

  it('"Open the panel" calls the browser right in the click; a refusal says to use the toolbar icon', async () => {
    let refuse = true;
    const openPanel = vi.fn(() => (refuse ? Promise.reject(new Error('gesture')) : Promise.resolve()));
    const root = mount('en', openPanel);
    const button = root.querySelector('.btn--primary') as HTMLButtonElement;
    const status = root.querySelector('[role="status"]') as HTMLElement;

    button.click();
    expect(openPanel).toHaveBeenCalledTimes(1); // synchronously, inside the click
    await settle();
    expect(status.textContent).toBe('welOpenFailed');
    expect(status.classList.contains('panel--warning')).toBe(true);

    refuse = false;
    button.click();
    await settle();
    expect(status.textContent).toBe('');
  });

  it('a synchronous throw is a refusal too', async () => {
    const root = mount('en', () => {
      throw new Error('no sidePanel');
    });
    (root.querySelector('.btn--primary') as HTMLButtonElement).click();
    await settle();
    expect(root.querySelector('[role="status"]')?.textContent).toBe('welOpenFailed');
  });
});
