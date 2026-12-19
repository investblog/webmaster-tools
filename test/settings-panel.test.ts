// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mountSettings } from '@/panel/settings';

let stored: Record<string, unknown>;

beforeEach(() => {
  stored = {};
  vi.stubGlobal('browser', {
    i18n: { getMessage: (key: string) => key, getUILanguage: () => 'en' },
    storage: {
      local: {
        get: async (key: string) => (key in stored ? { [key]: stored[key] } : {}),
        set: async (items: Record<string, unknown>) => {
          Object.assign(stored, items);
        },
      },
    },
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

const settle = () => new Promise((r) => setTimeout(r, 0));

describe('Settings tab (FR-SET-4, §8)', () => {
  it('shows the stored settings, refuses a bad one, saves a good one', async () => {
    stored.jobSettings = {
      sitemapTemplate: 'https://{domain}/map.xml',
      indexPauseMinSec: 5,
      indexPauseMaxSec: 9,
      dnsWaitHours: 10,
    };
    const root = document.createElement('div');
    document.body.append(root);
    await mountSettings(root)();
    const input = (id: string) => root.querySelector(`#${id}`) as HTMLInputElement;
    expect(input('set-sitemap').value).toBe('https://{domain}/map.xml');
    expect(input('set-pause-min').value).toBe('5');

    const save = root.querySelector('button') as HTMLButtonElement;
    input('set-sitemap').value = 'no domain';
    save.click();
    await settle();
    expect(root.querySelector('.error:not([hidden])')?.textContent).toBe('settingsError_sitemapTemplate');

    input('set-sitemap').value = 'https://{domain}/sitemap_index.xml';
    save.click();
    await settle();
    expect(stored.jobSettings).toMatchObject({
      sitemapTemplate: 'https://{domain}/sitemap_index.xml',
      dnsWaitHours: 10,
    });
    expect(root.querySelector('[role="status"]')?.textContent).toBe('settingsSaved');

    // A refused save after a good one: the error alone, no "Saved" beside it.
    input('set-sitemap').value = 'still no domain';
    save.click();
    await settle();
    expect(root.querySelector('.error:not([hidden])')?.textContent).toBe('settingsError_sitemapTemplate');
    expect(root.querySelector('[role="status"]')?.textContent).toBe('');
  });
});
