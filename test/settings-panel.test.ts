// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mountSettings } from '@/panel/settings';

let stored: Record<string, unknown>;
/** The `notifications` grant; `asked` — the permission calls, in order. */
let granted: boolean;
let answer: boolean;
let asked: string[];

beforeEach(() => {
  stored = {};
  granted = false;
  answer = true;
  asked = [];
  vi.stubGlobal('browser', {
    i18n: { getMessage: (key: string) => key, getUILanguage: () => 'en' },
    permissions: {
      contains: async () => granted,
      // Synchronous part first: a browser grants only inside the click itself.
      request: (p: { permissions: string[] }) => {
        asked.push(`request ${p.permissions}`);
        granted = answer;
        return Promise.resolve(answer);
      },
      remove: (p: { permissions: string[] }) => {
        asked.push(`remove ${p.permissions}`);
        granted = false;
        return Promise.resolve(true);
      },
    },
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

  it('the quota reminder switch is the notifications permission itself (FR-IDX-8a)', async () => {
    const root = document.createElement('div');
    document.body.append(root);
    const refresh = mountSettings(root);
    await refresh();
    const box = root.querySelector('#set-quota-remind') as HTMLInputElement;
    expect(box.checked).toBe(false);

    // Refused in the browser's prompt: the switch goes back off.
    answer = false;
    box.click();
    expect(asked).toEqual(['request notifications']); // within the click, before any await
    await settle();
    expect(box.checked).toBe(false);

    answer = true;
    box.click();
    await settle();
    expect(box.checked).toBe(true);
    expect(stored).toEqual({}); // not a stored setting

    box.click();
    await settle();
    expect(asked.at(-1)).toBe('remove notifications');
    expect(box.checked).toBe(false);

    // Granted or revoked elsewhere: the next refresh shows it.
    granted = true;
    await refresh();
    expect(box.checked).toBe(true);
  });
});
