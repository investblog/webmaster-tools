// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Page } from '@/providers/google/automation/indexing-loop';
import {
  ANSWER_MS,
  checkValidatePage,
  MOVE_MS,
  markedJob,
  markOf,
  type Nav,
  openReasonPage,
  READY_MS,
  reasonPageHref,
  runValidateStep,
} from '@/providers/google/automation/validate-step';
import { REASON_KEYS } from '@/shared/indexing';
import type { ContentRequest } from '@/shared/messaging';

// The snapshot has no stylesheet and happy-dom no layout: `hidden` marks what the page would not render.
const visible = (el: Element) => !el.closest('[hidden]');
const RES = 'https://example.com/';
const KEY = REASON_KEYS.crawled;
const PAGE = `https://search.google.com/u/1/search-console/index/drilldown?resource_id=${encodeURIComponent(RES)}&item_key=${KEY}`;
const SNAPSHOT = readFileSync(resolve(import.meta.dirname, 'fixtures/gsc/drilldown-ru.html'), 'utf8');
const button = () => document.querySelector<HTMLElement>('[jsname="xvvmAb"]');
const block = () => document.querySelector('c-wiz[jscontroller="ePAqBe"]');

beforeEach(() => {
  document.body.innerHTML = SNAPSHOT;
  document.documentElement.lang = 'ru';
});

describe('the move to the reason page (ADR-0010 p. 3)', () => {
  it("keeps the tab's Google account and names the property and the reason", () => {
    expect(reasonPageHref('https://search.google.com/u/2/search-console/inspect?resource_id=x&id=y', RES, KEY)).toBe(
      `https://search.google.com/u/2/search-console/index/drilldown?resource_id=https%3A%2F%2Fexample.com%2F&item_key=${KEY}`,
    );
    expect(reasonPageHref('https://search.google.com/search-console?resource_id=x', 'sc-domain:example.com', KEY)).toBe(
      `https://search.google.com/search-console/index/drilldown?resource_id=sc-domain%3Aexample.com&item_key=${KEY}`,
    );
  });

  it('marks the tab for the job, then loads the page', () => {
    const log: string[] = [];
    const nav: Nav = {
      href: () => `https://search.google.com/u/1/search-console/inspect?resource_id=${encodeURIComponent(RES)}`,
      mark: (j) => log.push(`mark ${j}`),
      unmark: () => log.push('unmark'),
      assign: (u) => log.push(`assign ${u}`),
      later: (_fn, ms) => log.push(`later ${ms}`),
    };
    openReasonPage(nav, 'job1', RES, KEY);
    log.pop(); // the stopped-load timer: its own test below
    expect(log).toEqual([
      'mark job1',
      `assign ${PAGE.replace(encodeURIComponent(RES), 'https%3A%2F%2Fexample.com%2F')}`,
    ]);
    // A move that fails takes the mark back.
    log.length = 0;
    nav.assign = () => {
      throw new Error('blocked');
    };
    expect(() => openReasonPage(nav, 'job1', RES, KEY)).toThrow('blocked');
    expect(log).toEqual(['mark job1', 'unmark']);
    // The tab left the job's property meanwhile (FR-IDX-9): nothing is marked, nothing moves.
    log.length = 0;
    nav.assign = (u) => log.push(`assign ${u}`);
    expect(openReasonPage(nav, 'job1', 'https://other.com/', KEY)).toBe(false);
    expect(log).toEqual([]);
    expect(openReasonPage(nav, 'job1', RES, KEY)).toBe(true);
  });

  it('Codex 01a2714d: a load stopped by the user takes the mark back and frees the tab after MOVE_MS', () => {
    const log: string[] = [];
    const timers: { fn: () => void; ms: number }[] = [];
    const nav: Nav = {
      href: () => `https://search.google.com/search-console?resource_id=${encodeURIComponent(RES)}`,
      mark: (j) => log.push(`mark ${j}`),
      unmark: () => log.push('unmark'),
      assign: () => log.push('assign'),
      later: (fn, ms) => timers.push({ fn, ms }),
    };
    expect(openReasonPage(nav, 'job1', RES, KEY, () => log.push('stuck'))).toBe(true);
    expect(log).toEqual(['mark job1', 'assign']);
    expect(timers.map((x) => x.ms)).toEqual([MOVE_MS]);
    timers[0]?.fn(); // this document is still here: the load did not happen
    expect(log).toEqual(['mark job1', 'assign', 'unmark', 'stuck']);
    // No timer for a move that never started.
    expect(openReasonPage(nav, 'job1', 'https://other.com/', KEY)).toBe(false);
    expect(timers).toHaveLength(1);
  });
});

describe('Codex 01a27169: the mark holds only for the move it was set for', () => {
  const A1 = 'https://search.google.com/u/1/search-console/inspect?resource_id=x';
  const A1_PAGE = 'https://search.google.com/u/1/search-console/index/drilldown?resource_id=x&item_key=y';
  const A2_PAGE = 'https://search.google.com/u/2/search-console/index/drilldown?resource_id=x&item_key=y';
  const A0_PAGE = 'https://search.google.com/search-console/index/drilldown?resource_id=x&item_key=y';

  it('read back within MOVE_MS: the job; older, from the future, or not ours: nothing', () => {
    const job = '5b0c1f2e-0000-4000-8000-000000000001';
    expect(markedJob(markOf(job, 1_000, A1), 1_000, A1_PAGE)).toBe(job);
    expect(markedJob(markOf(job, 1_000, A1), 1_000 + MOVE_MS, A1_PAGE)).toBe(job);
    expect(markedJob(markOf(job, 1_000, A1), 1_001 + MOVE_MS, A1_PAGE)).toBeNull(); // a stopped load, a later visit
    expect(markedJob(markOf(job, 2_000, A1), 1_000, A1_PAGE)).toBeNull();
    for (const raw of [null, '', job, `x ${job}`, `1000 ${job}`, `1000 /u/1/ ${job} extra`, '1000 /u/1/ '])
      expect(markedJob(raw, 1_000, A1_PAGE)).toBeNull();
  });

  it('read under another Google account: nothing — the step would click for that account', () => {
    const job = 'j1';
    expect(markedJob(markOf(job, 1_000, A1), 1_000, A2_PAGE)).toBeNull();
    expect(markedJob(markOf(job, 1_000, A1), 1_000, A0_PAGE)).toBeNull();
    expect(markedJob(markOf(job, 1_000, A0_PAGE), 1_000, A0_PAGE)).toBe(job);
    expect(markedJob(markOf(job, 1_000, A0_PAGE), 1_000, A1_PAGE)).toBeNull();
  });
});

describe('the page check (ADR-0010 p. 5, snapshot drilldown-ru)', () => {
  const check = (href = PAGE) => checkValidatePage(document, href, visible, RES, KEY);

  it('ready: the tied block with its one enabled button of the known text', () => {
    expect(check()).toEqual({ kind: 'ready', button: button() });
    // The button counted is the block's own: a like control elsewhere on the page is not it.
    const own = button();
    if (own) document.body.append(own.cloneNode(true));
    expect(check()).toEqual({ kind: 'ready', button: own });
    document.documentElement.lang = 'en';
    if (button()) (button() as HTMLElement).innerHTML = '<span>Validate Fix</span>';
    expect(check().kind).toBe('ready');
  });

  it('not ready (stays due): another address, language, no block, two blocks, a block of another reason or property', () => {
    expect(check(PAGE.replace(KEY, REASON_KEYS.discovered))).toEqual({ kind: 'not_ready', detail: 'address' });
    expect(check(PAGE.replace('example.com', 'other.com'))).toEqual({ kind: 'not_ready', detail: 'address' });
    document.documentElement.lang = 'de';
    expect(check()).toEqual({ kind: 'not_ready', detail: 'language: de' });
    document.documentElement.lang = 'ru';
    const b = block();
    b?.setAttribute('hidden', '');
    expect(check()).toEqual({ kind: 'not_ready', detail: 'ui_changed: validateBlock' });
    b?.removeAttribute('hidden');
    b?.parentElement?.append(b.cloneNode(true));
    expect(check().kind).toBe('not_ready');
    document.body.innerHTML = SNAPSHOT;
    block()?.setAttribute('data-p', (block()?.getAttribute('data-p') ?? '').replace(KEY, REASON_KEYS.discovered));
    expect(check().kind).toBe('not_ready');
    document.body.innerHTML = SNAPSHOT;
    block()?.setAttribute('data-p', (block()?.getAttribute('data-p') ?? '').replace('example.com', 'other.com'));
    expect(check().kind).toBe('not_ready');
  });

  it('Codex 01a2714d: a dialog over the page, or a data-p not tied exactly, is not ready', () => {
    document.body.insertAdjacentHTML('beforeend', '<div role="dialog" aria-modal="true">Something</div>');
    expect(check()).toEqual({ kind: 'not_ready', detail: 'dialog' });
    document.body.innerHTML = SNAPSHOT;
    const data = block()?.getAttribute('data-p') ?? '';
    // The property must be the first field: elsewhere in the data it does not tie the block.
    block()?.setAttribute(
      'data-p',
      `${data.replace('"https://example.com/"', '"https://other.com/"')},"https://example.com/"`,
    );
    expect(check().kind).toBe('not_ready');
    // Two reason keys: ambiguous, even if one is the job's.
    block()?.setAttribute('data-p', data.replace(']],', `],[13,"${REASON_KEYS.discovered}"]],`));
    expect(check().kind).toBe('not_ready');
    block()?.setAttribute('data-p', data);
    expect(check().kind).toBe('ready');
    // A hidden block of another reason (an earlier page of the single-page app) does not count.
    const other = block()?.cloneNode(true) as Element;
    other.setAttribute('hidden', '');
    other.setAttribute('data-p', data.replace(KEY, REASON_KEYS.discovered));
    document.body.prepend(other);
    expect(check()).toEqual({
      kind: 'ready',
      button: document.querySelector('c-wiz:not([hidden]) [jsname="xvvmAb"]'),
    });
  });

  it("skipped (the block is the job's, its button is not one to press): none, two, other text, disabled", () => {
    button()?.setAttribute('hidden', '');
    expect(check()).toMatchObject({ kind: 'skipped', detail: expect.stringMatching(/^buttons: 0; /) });
    document.body.innerHTML = SNAPSHOT;
    const b = button();
    b?.parentElement?.append(b.cloneNode(true));
    expect(check()).toMatchObject({ kind: 'skipped', detail: expect.stringMatching(/^buttons: 2; /) });
    document.body.innerHTML = SNAPSHOT;
    if (button()) (button() as HTMLElement).textContent = 'Просмотреть подробности';
    expect(check()).toMatchObject({
      kind: 'skipped',
      detail: expect.stringMatching(/^button: Просмотреть подробности; /),
    });
    document.body.innerHTML = SNAPSHOT;
    button()?.setAttribute('aria-disabled', 'true');
    expect(check()).toMatchObject({ kind: 'skipped', detail: expect.stringMatching(/^disabled; /) });
    button()?.removeAttribute('aria-disabled');
    expect(check().kind).toBe('skipped');
    // English text on a Russian page is not the button either.
    document.body.innerHTML = SNAPSHOT;
    if (button()) (button() as HTMLElement).textContent = 'Validate fix';
    expect(check().kind).toBe('skipped');
  });
});

describe('the step (ADR-0010 p. 4–5)', () => {
  let t: number;
  let log: string[];
  let answers: Partial<Record<ContentRequest['type'], (m: ContentRequest) => unknown>>;
  let onSleep: () => void;
  let page: Page & { url: string };

  beforeEach(() => {
    t = 0;
    log = [];
    onSleep = () => {};
    answers = {
      IDX_VAL_ASK: () => ({ offerId: 'o1' }),
      IDX_VAL_REQUESTING: () => ({ ok: true }),
      IDX_VAL_RESULT: () => ({ ok: true }),
    };
    page = {
      url: PAGE,
      href: () => page.url,
      doc: document,
      visible,
      type: () => {},
      press: (el) => log.push(`press ${el.textContent?.trim()}`),
    };
  });

  const run = () =>
    runValidateStep('job1', {
      page,
      now: () => t,
      sleep: async (ms) => {
        t += ms;
        onSleep();
      },
      send: (async (m: ContentRequest) => {
        const detail = 'detail' in m && m.detail ? ` ${m.detail}` : '';
        const outcome = 'outcome' in m ? ` ${m.outcome}` : '';
        log.push(`${m.type}${outcome}${detail}`);
        const answer = answers[m.type];
        if (!answer) throw new Error('unexpected');
        return answer(m);
      }) as never,
    });

  it("asks, writes requesting, checks again, clicks once; Google's answer unknown — the dialog's text kept", async () => {
    let shown = false;
    onSleep = () => {
      if (shown || !log.includes('press Проверить исправление')) return;
      shown = true;
      document.body.insertAdjacentHTML(
        'beforeend',
        '<div role="dialog" aria-modal="true"><h2>Проверка начата</h2></div>',
      );
    };
    expect(await run()).toBe('clicked');
    expect(log).toEqual([
      'IDX_VAL_ASK',
      'IDX_VAL_REQUESTING',
      'press Проверить исправление',
      'IDX_VAL_RESULT outcome_unknown dialog: Проверка начата',
    ]);
  });

  it('the dialog is logged as read: title — body, without its icon name and button', async () => {
    let shown = false;
    onSleep = () => {
      if (shown || !log.includes('press Проверить исправление')) return;
      shown = true;
      document.body.insertAdjacentHTML(
        'beforeend',
        '<div role="dialog" aria-modal="true"><h2><i aria-hidden="true">check_circle</i><span>Проверка начата</span></h2><div>Мы сообщим о результатах.</div><button>Закрыть</button></div>',
      );
    };
    expect(await run()).toBe('clicked');
    expect(log.at(-1)).toBe('IDX_VAL_RESULT outcome_unknown dialog: Проверка начата — Мы сообщим о результатах.');
  });

  it('no dialog in ANSWER_MS: outcome_unknown no_dialog', async () => {
    expect(await run()).toBe('clicked');
    expect(log.at(-1)).toBe('IDX_VAL_RESULT outcome_unknown no_dialog');
    expect(t).toBeGreaterThanOrEqual(ANSWER_MS);
  });

  it('nothing asked: not a reason page, or the background has no step for this tab', async () => {
    page.url = PAGE.replace('/index/drilldown', '/index');
    expect(await run()).toBe('none');
    expect(log).toEqual([]);
    page.url = PAGE;
    answers.IDX_VAL_ASK = () => null;
    expect(await run()).toBe('none');
    expect(log).toEqual(['IDX_VAL_ASK']);
    answers.IDX_VAL_ASK = () => {
      throw new Error('x');
    };
    expect(await run()).toBe('lost');
    expect(log).not.toContain('IDX_VAL_REQUESTING');
  });

  it('the block renders late: waited for, then clicked', async () => {
    const saved = block()?.outerHTML ?? '';
    block()?.remove();
    onSleep = () => {
      if (t === 5_000) document.body.insertAdjacentHTML('beforeend', saved);
    };
    expect(await run()).toBe('clicked');
    expect(log).toContain('press Проверить исправление');
  });

  it('never ready in READY_MS: not_ready (stays due) or skipped — no requesting, no click', async () => {
    block()?.remove();
    expect(await run()).toBe('not_ready');
    expect(log).toEqual(['IDX_VAL_ASK', 'IDX_VAL_RESULT not_ready ui_changed: validateBlock']);
    expect(t).toBeGreaterThanOrEqual(READY_MS);

    document.body.innerHTML = SNAPSHOT;
    log = [];
    button()?.setAttribute('aria-disabled', 'true');
    expect(await run()).toBe('skipped');
    expect(log[0]).toBe('IDX_VAL_ASK');
    expect(log[1]).toMatch(/^IDX_VAL_RESULT skipped disabled; /);
    expect(log).toHaveLength(2);
  });

  it('a button that turns ready within the wait is pressed, not skipped at the first look', async () => {
    button()?.setAttribute('aria-disabled', 'true');
    onSleep = () => {
      if (t === 1_000) button()?.setAttribute('aria-disabled', 'false');
    };
    expect(await run()).toBe('clicked');
  });

  it('requesting refused (a pair validated lately, storage full, the offer gone): no click', async () => {
    answers.IDX_VAL_REQUESTING = () => {
      throw new Error('validation_recent');
    };
    expect(await run()).toBe('lost');
    expect(log).toEqual(['IDX_VAL_ASK', 'IDX_VAL_REQUESTING']);
  });

  it('the page changed while requesting was written: no click, the outcome unknown with why', async () => {
    answers.IDX_VAL_REQUESTING = () => {
      button()?.setAttribute('aria-disabled', 'true');
      return { ok: true };
    };
    expect(await run()).toBe('lost');
    expect(log).not.toContain('press Проверить исправление');
    expect(log.at(-1)).toMatch(/^IDX_VAL_RESULT outcome_unknown not_clicked: disabled; /);
  });

  it('Codex 01a2714d: a tab woken after the wait does not take the page as ready — stays due', async () => {
    const saved = block()?.outerHTML ?? '';
    block()?.remove();
    onSleep = () => {
      t += 5 * 60_000; // frozen for minutes
      if (!block()) document.body.insertAdjacentHTML('beforeend', saved);
    };
    expect(await run()).toBe('not_ready');
    expect(log).toEqual(['IDX_VAL_ASK', 'IDX_VAL_RESULT not_ready late']);
  });

  it('Codex 01a2714d: a requesting answer that came late, or not ok, gives no click', async () => {
    answers.IDX_VAL_REQUESTING = () => {
      t += 61_000;
      return { ok: true };
    };
    expect(await run()).toBe('lost');
    expect(log).toEqual(['IDX_VAL_ASK', 'IDX_VAL_REQUESTING', 'IDX_VAL_RESULT outcome_unknown not_clicked: late']);
    for (const ack of [undefined, {}, { ok: false }]) {
      log = [];
      answers.IDX_VAL_REQUESTING = () => ack;
      expect(await run()).toBe('lost');
      expect(log).toEqual(['IDX_VAL_ASK', 'IDX_VAL_REQUESTING']);
    }
    for (const offer of [{}, { offerId: '' }, { offerId: 3 }]) {
      log = [];
      answers.IDX_VAL_ASK = () => offer;
      expect(await run()).toBe('none');
      expect(log).toEqual(['IDX_VAL_ASK']);
    }
  });

  it('Codex 01a2714d: the wait counts from before the ask — a tab frozen during it gets no fresh wait', async () => {
    answers.IDX_VAL_ASK = () => {
      t += 5 * 60_000;
      return { offerId: 'o1' };
    };
    expect(await run()).toBe('not_ready');
    expect(log).toEqual(['IDX_VAL_ASK', 'IDX_VAL_RESULT not_ready late']);
  });

  it('a dialog that stayed for two looks is kept, even if it closes before ANSWER_MS', async () => {
    let looks = 0;
    onSleep = () => {
      if (!log.includes('press Проверить исправление')) return;
      looks += 1;
      if (looks === 1)
        document.body.insertAdjacentHTML('beforeend', '<div role="dialog" aria-modal="true">Started</div>');
      if (looks === 3) document.querySelector('[role="dialog"]')?.remove();
    };
    expect(await run()).toBe('clicked');
    expect(log.at(-1)).toBe('IDX_VAL_RESULT outcome_unknown dialog: Started');
    expect(t).toBeLessThan(ANSWER_MS); // taken at the second look, not at the end of the wait
  });

  it('Codex 01a27169: the user left the page after the click — a dialog there is not the answer', async () => {
    onSleep = () => {
      if (!log.includes('press Проверить исправление') || page.url !== PAGE) return;
      page.url = PAGE.replace(encodeURIComponent(RES), encodeURIComponent('https://other.com/'));
      document.body.insertAdjacentHTML('beforeend', '<div role="dialog" aria-modal="true">Elsewhere</div>');
    };
    expect(await run()).toBe('clicked');
    expect(log.at(-1)).toBe('IDX_VAL_RESULT outcome_unknown left_page'); // not "Search Console showed nothing"
  });

  it('Codex 01a2714d: a dialog seen once that closed before the second look is still kept', async () => {
    let looks = 0;
    onSleep = () => {
      if (!log.includes('press Проверить исправление')) return;
      looks += 1;
      if (looks === 1)
        document.body.insertAdjacentHTML('beforeend', '<div role="dialog" aria-modal="true">Brief</div>');
      if (looks === 2) document.querySelector('[role="dialog"]')?.remove();
    };
    expect(await run()).toBe('clicked');
    expect(log.at(-1)).toBe('IDX_VAL_RESULT outcome_unknown dialog: Brief');
  });

  it('Codex 01a2714d: a dialog seen once before ANSWER_MS ran out (rare timers) is still kept', async () => {
    onSleep = () => {
      if (!log.includes('press Проверить исправление') || document.querySelector('[role="dialog"]')) return;
      t += ANSWER_MS;
      document.body.insertAdjacentHTML('beforeend', '<div role="dialog" aria-modal="true">Hi</div>');
    };
    expect(await run()).toBe('clicked');
    expect(log.at(-1)).toBe('IDX_VAL_RESULT outcome_unknown dialog: Hi');
  });

  it('a dialog opened while requesting was written: no click', async () => {
    answers.IDX_VAL_REQUESTING = () => {
      document.body.insertAdjacentHTML('beforeend', '<div role="dialog" aria-modal="true">Hi</div>');
      return { ok: true };
    };
    expect(await run()).toBe('lost');
    expect(log.at(-1)).toBe('IDX_VAL_RESULT outcome_unknown not_clicked: dialog');
  });

  it('a refused result before the click is reported as lost', async () => {
    block()?.remove();
    answers.IDX_VAL_RESULT = () => {
      throw new Error('validation_not_offered');
    };
    expect(await run()).toBe('lost');
  });

  describe('GSC\'s answer recognised: the block turns into "Validation Started" (snapshot validation-started)', () => {
    const STARTED = readFileSync(resolve(import.meta.dirname, 'fixtures/gsc/validation-started.html'), 'utf8')
      .split('\n')
      .filter((l) => !l.startsWith('<!--'))
      .join('\n');
    /** An English console: the button says "Validate fix"; after the press the block is the captured one. */
    const english = (after: () => void) => {
      document.documentElement.lang = 'en';
      const b = button();
      if (b) b.textContent = 'Validate fix';
      onSleep = () => {
        if (log.some((l) => l.startsWith('press')) && button()) after();
      };
    };

    it('the block without its button, "Validation Started": requested, with what it says', async () => {
      english(() => block()?.replaceWith(document.createRange().createContextualFragment(STARTED)));
      expect(await run()).toBe('clicked');
      expect(log.at(-1)).toBe('IDX_VAL_RESULT requested started: Validation Started Started: 12/25/26 see details');
      expect(t).toBeLessThan(ANSWER_MS); // no waiting out the answer time
    });

    it('not recognised — outcome_unknown as before: Russian (not captured), another text, another property', async () => {
      // Russian: the same block is not taken.
      onSleep = () => {
        if (log.some((l) => l.startsWith('press')) && button())
          block()?.replaceWith(document.createRange().createContextualFragment(STARTED));
      };
      expect(await run()).toBe('clicked');
      expect(log.at(-1)).toBe('IDX_VAL_RESULT outcome_unknown no_dialog');

      for (const changed of [
        STARTED.replace('Validation <span class="D743Oe">Started</span>', 'Validation <span>Failed</span>'),
        STARTED.replace('https://example.com/', 'https://other.example/'),
      ]) {
        document.body.innerHTML = SNAPSHOT;
        log = [];
        t = 0;
        english(() => block()?.replaceWith(document.createRange().createContextualFragment(changed)));
        expect(await run()).toBe('clicked');
        expect(log.at(-1)).toBe('IDX_VAL_RESULT outcome_unknown no_dialog');
      }
    });

    it('the button still in the block: not an answer yet', async () => {
      english(() => {
        const b = button();
        block()?.replaceWith(document.createRange().createContextualFragment(STARTED));
        if (b) block()?.append(b);
      });
      expect(await run()).toBe('clicked');
      expect(log.at(-1)).toBe('IDX_VAL_RESULT outcome_unknown no_dialog');
    });
  });
});
