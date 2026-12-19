import { readFileSync } from 'node:fs';
import { NEEDS } from '@shared/jobs/attention';
import { describe, expect, it } from 'vitest';
import {
  BADGE_COLOR,
  badgeColor,
  badgeText,
  badgeTitle,
  indexingProgress,
  paintBadge,
  RUNNING_COLOR,
  toolbarAction,
} from '@/background/badge';

/** The catalog's own words, so the tooltip is checked as the user reads it. */
const catalog = (lang: string) =>
  JSON.parse(readFileSync(`public/_locales/${lang}/messages.json`, 'utf8')) as Record<
    string,
    { message: string; placeholders?: Record<string, { content: string }> }
  >;
const en = catalog('en');
/** chrome.i18n's rule: $NAME$ → its placeholder's content → $1…. */
const t = (key: string, ...subs: string[]) => {
  const m = en[key];
  if (!m) return key;
  return m.message.replace(/\$(\w+)\$/g, (_, name: string) => {
    const content = m.placeholders?.[name.toLowerCase()]?.content ?? '';
    return content.replace(/\$(\d)/g, (__, n: string) => subs[Number(n) - 1] ?? '');
  });
};

describe('badgeText — §8: only what waits for the user', () => {
  it('nothing to do — no badge', () => {
    expect(badgeText({}, false)).toBe('');
  });
  // `!1` read as «11» on the small icon (owner, Firefox, 2026-12-19): the count stands alone.
  it('the total alone, capped at 99+', () => {
    expect(badgeText({ dns_record: 1 }, false)).toBe('1');
    expect(badgeText({ dns_record: 90, google: 9 }, false)).toBe('99');
    expect(badgeText({ dns_record: 100 }, false)).toBe('99+');
  });
  it('a full storage alone is a bare !', () => {
    expect(badgeText({}, true)).toBe('!');
    expect(badgeText({ resume: 2 }, true)).toBe('2');
  });
});

// Owner, 2026-12-19: «если боковая вкладка закрыта, стоит показывать, что идёт работа» — for indexing,
// above what waits (a session lasts minutes, a TXT record waits for days).
describe('§8: indexing that goes', () => {
  const job = (over: Partial<Parameters<typeof indexingProgress>[0]> = {}) => ({
    kind: 'indexing' as const,
    control: 'active' as const,
    live: true as const,
    counts: { requested: 2, outcome_unknown: 1, not_in_property: 1, requesting: 1, queued: 5 },
    ...over,
  });
  it('a live, unpaused indexing job: its URLs with an outcome of all of them', () => {
    expect(indexingProgress(job())).toEqual({ done: 4, total: 10 });
  });
  it('the "Validate fix" click goes too; a paused job, one without a session and other kinds do not', () => {
    const progress = indexingProgress(job({ live: undefined, validation: { state: 'requesting' } }));
    expect(progress).toEqual({ done: 4, total: 10 });
    expect(indexingProgress(job({ live: undefined, validation: { state: 'due' } }))).toBeNull();
    expect(indexingProgress(job({ live: undefined }))).toBeNull();
    expect(indexingProgress(job({ control: 'paused' }))).toBeNull();
    expect(indexingProgress(job({ control: 'interrupted' }))).toBeNull();
    expect(indexingProgress(job({ kind: 'domains' }))).toBeNull();
  });
  it('… above the count; the brand orange, not the warning tone', () => {
    const going = [{ done: 4, total: 10 }];
    expect(badgeText({}, false, going)).toBe('…');
    expect(badgeText({ dns_record: 3 }, false, going)).toBe('…');
    expect(badgeColor(going)).toBe(RUNNING_COLOR);
    expect(badgeColor([])).toBe(BADGE_COLOR);
    expect(RUNNING_COLOR).not.toBe(BADGE_COLOR);
  });
  // Codex 01a28d9d: a full storage stops all work (FR-JOB-6), yet the session record may stay — its
  // removal is a write that fails too.
  it('a full storage: nothing goes, whatever session record is left', async () => {
    const going = [{ done: 4, total: 10 }];
    expect(badgeText({}, true, going)).toBe('!');
    expect(badgeText({ resume: 1 }, true, going)).toBe('1');
    expect(badgeTitle({}, true, t, going)).toBe([t('badgeTitleNeeds'), t('needStorageFull')].join('\n'));
    const calls: unknown[] = [];
    await paintBadge(
      {
        setBadgeText: (d) => void calls.push(d),
        setBadgeBackgroundColor: (d) => void calls.push(d),
        setTitle: () => {},
      },
      {},
      true,
      t,
      going,
    );
    expect(calls).toEqual([{ color: BADGE_COLOR }, { text: '!' }]);
  });
  it('the tooltip: the progress first, then what waits', () => {
    const going = [{ done: 4, total: 10 }];
    expect(badgeTitle({}, false, t, going)).toBe(t('badgeTitleIndexing', '4', '10'));
    expect(badgeTitle({ google: 1 }, false, t, going).split('\n')).toEqual([
      t('badgeTitleIndexing', '4', '10'),
      t('badgeNeedsMore'),
      t('need_google', '1'),
    ]);
    expect(t('badgeTitleIndexing', '4', '10')).toMatch(/4\D+10/);
  });
});

describe('badgeTitle', () => {
  it('names the extension when nothing waits', () => {
    expect(badgeTitle({}, false, t)).toBe('Webmaster Tools');
  });
  it('lists each category with its number, in a fixed order', () => {
    const title = badgeTitle({ google: 1, dns_record: 3 }, true, t);
    const lines = title.split('\n');
    expect(lines[0]).toBe(t('badgeTitleNeeds'));
    expect(lines.slice(1)).toEqual([t('need_dns_record', '3'), t('need_google', '1'), t('needStorageFull')]);
  });
  it('every category has words in both catalogs', () => {
    for (const lang of ['en', 'ru']) {
      const c = catalog(lang);
      for (const k of [
        ...NEEDS.map((n) => `need_${n}`),
        'needStorageFull',
        'badgeTitleNeeds',
        'badgeTitleIndexing',
        'badgeNeedsMore',
      ])
        expect(c[k]?.message, `${lang}: ${k}`).toBeTruthy();
    }
  });
});

describe('paintBadge', () => {
  const fake = () => {
    const calls: unknown[] = [];
    return {
      calls,
      action: {
        setBadgeText: (d: unknown) => void calls.push(['text', d]),
        setBadgeBackgroundColor: (d: unknown) => void calls.push(['color', d]),
        setTitle: (d: unknown) => void calls.push(['title', d]),
      },
    };
  };
  it('paints text, colour and tooltip for the whole browser (no tabId)', async () => {
    const { calls, action } = fake();
    await paintBadge(action, { dns_record: 1 }, false, t);
    expect(calls).toEqual([
      ['color', { color: BADGE_COLOR }],
      ['text', { text: '1' }],
      ['title', { title: badgeTitle({ dns_record: 1 }, false, t) }],
    ]);
  });
  it('paints the running colour and … while indexing goes', async () => {
    const { calls, action } = fake();
    const going = [{ done: 1, total: 2 }];
    await paintBadge(action, { dns_record: 1 }, false, t, going);
    expect(calls).toEqual([
      ['color', { color: RUNNING_COLOR }],
      ['text', { text: '…' }],
      ['title', { title: badgeTitle({ dns_record: 1 }, false, t, going) }],
    ]);
  });
  it('clears the text when nothing waits', async () => {
    const { calls, action } = fake();
    await paintBadge(action, {}, false, t);
    expect(calls).toContainEqual(['text', { text: '' }]);
  });
});

describe('toolbarAction', () => {
  it('Chromium: action; Firefox MV2: browserAction', () => {
    const action = { setBadgeText() {} };
    const browserAction = { setBadgeText() {} };
    expect(toolbarAction({ action, browserAction })).toBe(action);
    expect(toolbarAction({ browserAction })).toBe(browserAction);
    expect(toolbarAction({})).toBeUndefined();
  });
});
