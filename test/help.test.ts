// @vitest-environment happy-dom
// §8 Help button: the link follows the selected tab and the panel's language; it blinks once per profile.
import { readFileSync } from 'node:fs';
import { HELP_PATH, helpPage } from '@shared/links';
import { describe, expect, it, vi } from 'vitest';
import { HELP_HINTED_KEY, mountHelp } from '@/panel/help';
import { TABS } from '@/panel/tabs';

vi.mock('@shared/i18n', () => ({ t: (key: string, ...subs: string[]) => [key, ...subs].join(':') }));

const area = (stored: Record<string, unknown> = {}) => ({
  stored,
  get: async (key: string) => (key in stored ? { [key]: stored[key] } : {}),
  set: vi.fn(async (items: Record<string, unknown>) => {
    Object.assign(stored, items);
  }),
});

describe('§8 Help button', () => {
  it('every tab has a help page; the link and its name follow the selected tab', () => {
    expect(Object.keys(HELP_PATH).sort()).toEqual(TABS.map((x) => x.id).sort());
    const help = mountHelp(area(), 'ru', () => false);
    for (const tab of TABS) {
      help.show(tab.id);
      expect(help.root.href).toBe(helpPage(tab.id, 'ru'));
      expect(help.root.getAttribute('aria-label')).toBe(`helpFor:${tab.label}`);
      expect(help.root.title).toBe(`helpFor:${tab.label}`);
    }
    expect(help.root.target).toBe('_blank');
    expect(help.root.rel).toBe('noopener');
  });

  it('Russian to the Russian host, any other language to the English one', () => {
    expect(helpPage('indexing', 'ru-RU')).toBe('https://ru.webmaster.software/guides/request-indexing/');
    expect(helpPage('jobs', 'de')).toBe('https://webmaster.software/guides/how-it-works/#jobs');
  });

  it('blinks once per profile: the mark is written first', async () => {
    const a = area();
    const help = mountHelp(a, 'en', () => false);
    expect(await help.hint()).toBe(true);
    expect(a.stored[HELP_HINTED_KEY]).toBe(true);
    expect(help.root.classList.contains('help--hint')).toBe(true);
    help.root.dispatchEvent(new Event('animationend'));
    expect(help.root.classList.contains('help--hint')).toBe(false);
    // The next panel of the same profile does not blink.
    const again = mountHelp(a, 'en', () => false);
    expect(await again.hint()).toBe(false);
    expect(again.root.classList.contains('help--hint')).toBe(false);
  });

  it('reduced motion: no blink, the mark is written all the same; a failed write blinks nothing', async () => {
    const a = area();
    const calm = mountHelp(a, 'en', () => true);
    expect(await calm.hint()).toBe(false);
    expect(a.stored[HELP_HINTED_KEY]).toBe(true);
    expect(calm.root.classList.contains('help--hint')).toBe(false);
    const broken = area();
    broken.set.mockRejectedValueOnce(new Error('quota'));
    const help = mountHelp(broken, 'en', () => false);
    await expect(help.hint()).rejects.toThrow('quota');
    expect(help.root.classList.contains('help--hint')).toBe(false);
  });

  it('the blink is three times and switched off for reduced motion (style.css)', () => {
    const css = readFileSync('src/entrypoints/sidepanel/style.css', 'utf8');
    expect(css).toMatch(/\.help--hint\s*\{\s*animation: help-hint [\d.]+s ease-in-out 3;/);
    const start = css.indexOf('@media (prefers-reduced-motion: reduce)');
    const block = css.slice(start, css.indexOf('\n}', start));
    expect(block).toMatch(/\.help--hint\s*\{\s*animation: none;/);
  });
});
