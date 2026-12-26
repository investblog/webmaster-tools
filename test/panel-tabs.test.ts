import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { TABS } from '@/panel/tabs';

/**
 * In the narrow panel (style.css, `max-width: 30rem`) only the chosen tab shows its name. The row never
 * wraps; a name that is too long is cut with an ellipsis. This test keeps every interface language's tab
 * names whole at a 360 px panel.
 *
 * ROOM: the width the chosen name gets at 360 px with seven tabs, measured in Chrome on Windows
 * (13 px / 500 system-ui = Segoe UI), 2026-12-26: 108.9 px. To re-measure (after a tab is added or the
 * tab padding changes): open sidepanel.html at a 360 px viewport, put a long text in the chosen tab's
 * name and read the name's width.
 *
 * The estimate is deliberately high, so wider system fonts (macOS, Linux, Firefox) still fit: 13 px for
 * an East Asian wide character, 8.5 px for any other code point (the widest measured was 7.9 px, in
 * "Подключения"). It is only an estimate: a new interface language still needs one look in the real panel.
 */
const ROOM = 108;
const WIDE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\u3000-\u303f\uff01-\uff60]/u;
const estimate = (name: string): number => [...name].reduce((sum, ch) => sum + (WIDE.test(ch) ? 13 : 8.5), 0);

const dir = resolve(import.meta.dirname, '../public/_locales');
const catalogs = readdirSync(dir).map((locale) => ({
  locale,
  messages: JSON.parse(readFileSync(resolve(dir, locale, 'messages.json'), 'utf8')) as Record<
    string,
    { message: string }
  >,
}));
// The interface languages: the catalogs that name the tabs (the others carry only the store texts).
const ui = catalogs.filter(({ messages }) => TABS.every((tab) => tab.label in messages));

describe('panel tabs fit a 360 px panel in every interface language', () => {
  it('ROOM was measured with these seven tabs', () => {
    expect(TABS).toHaveLength(7);
  });

  it('the estimate is never under a width measured in Chrome', () => {
    const measured: [string, number][] = [
      ['Connections', 73.1],
      ['Подключения', 87],
      ['Settings', 47.8],
      ['Настройки', 66.1],
      ['Indexing', 51.4],
      ['Индексация', 74.5],
      ['インデックス登録', 104],
      ['색인 생성', 55.6],
    ];
    for (const [name, px] of measured) expect(estimate(name), name).toBeGreaterThanOrEqual(px);
  });

  it('the interface languages include en and ru', () => {
    expect(ui.map((c) => c.locale)).toEqual(expect.arrayContaining(['en', 'ru']));
  });

  it.each(ui)('$locale: every tab name fits', ({ messages }) => {
    for (const tab of TABS) {
      const name = messages[tab.label]?.message ?? '';
      expect(estimate(name), `${tab.label} "${name}"`).toBeLessThanOrEqual(ROOM);
    }
  });
});
