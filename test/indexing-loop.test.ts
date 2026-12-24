// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { REFUSED_PAUSE_MS } from '@shared/indexing';
import type { ContentRequest } from '@shared/messaging';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  HEARTBEAT_MS,
  type LoopDeps,
  type Page,
  runLoop,
  SETTLE_MS,
  type Send,
  type Session,
  startSession,
  WAIT_MS,
} from '@/providers/google/automation/indexing-loop';
import { pressControl, typeUrl } from '@/providers/google/automation/page';

/**
 * ADR-0009: the page half of the loop on a simulated GSC page (synthetic markup with the structure of
 * the snapshots in test/fixtures/gsc/, labelled so) and mocked background messages. The clock moves
 * only when the loop sleeps; page events are scheduled on that clock with the live timings
 * (docs/research/gsc-ui.md).
 */

const RES = 'https://example.com/';
const BASE = 'https://search.google.com/search-console';
const overview = (resource = RES) => `${BASE}?resource_id=${encodeURIComponent(resource)}`;
const inspect = (id: string, resource = RES) => `${BASE}/inspect?resource_id=${encodeURIComponent(resource)}&id=${id}`;
const SESSION: Session = { sessionId: 's1', resource: RES, pauseMinSec: 20, pauseMaxSec: 60 };

// Synthetic markup, the structure of the snapshots (selectors.ts).
const SEARCH = '<div role="search"><input role="combobox"></div>';
const header = (url: string) =>
  `<div jscontroller="S73FSb"><span>${url}</span><div jsname="us8Fnf" hidden>${url}</div></div>`;
/** The request block of the inspection shown (its id in `jsdata`, as on the live page). */
const block = (id = new URL(page.url).searchParams.get('id') ?? '') =>
  `<c-wiz jscontroller="a2cK7e"><c-data jsdata="aHdXIe;${id};0"></c-data><div role="button" aria-disabled="false">Request indexing</div></c-wiz>`;
const BUSY = '<div role="dialog" aria-modal="true"><div role="progressbar"></div>Retrieving data</div>';
const SUCCESS =
  '<div role="dialog" aria-modal="true"><h2><i aria-hidden="true">check_circle</i><span>Indexing requested</span></h2><button>Dismiss</button></div>';
const OTHER_DIALOG =
  '<div role="dialog" aria-modal="true"><h2><i aria-hidden="true">error</i><span>Something went wrong</span></h2><button>Dismiss</button></div>';
const ALERT = '<div role="alertdialog" aria-modal="true">URL not in property<button>Dismiss</button></div>';
/** The quota alert (structure of request-indexing-quota.html), with another title when asked. */
const quotaAlert = (title = 'Quota exceeded') =>
  `<div role="alertdialog" aria-modal="true" aria-label="${title}"><h2><i aria-hidden="true">error_outline</i><span>${title}</span></h2><div>Try again tomorrow.</div><button>Dismiss</button></div>`;

let clock: number;
let events: { at: number; fn: () => void }[];
/** What happened, in order: messages sent, controls pressed, URLs typed. */
let log: string[];
let msgs: ContentRequest[];
let queue: { offerId: string; url: string }[];
let refuse: Partial<Record<ContentRequest['type'], string>>;
let onSend: Partial<Record<ContentRequest['type'], () => void>>;
/** When set, the answer to IDX_RESULT waits for it (a slow write). */
let resultGate: Promise<void> | null;
/** The background ends the session on the outcome (the job paused) though URLs are queued. */
let stopOnResult: boolean;
let page: Page & { url: string };
let ids: number;

const at = (delay: number, fn: () => void) => events.push({ at: clock + delay, fn });
const run = () => {
  for (;;) {
    events.sort((a, b) => a.at - b.at);
    const e = events[0];
    if (!e || e.at > clock) return;
    events.shift();
    e.fn();
  }
};
const area = () => document.getElementById('main') as HTMLElement;
const dialogs = () => document.getElementById('dialogs') as HTMLElement;
const show = (html: string) => {
  dialogs().innerHTML = html;
};

/** GSC as measured live: an inspection after 3.5 s (a busy dialog meanwhile), the answer 11.4 s after the click. */
function behaveLikeGsc(opts: { answer?: string | null; result?: (url: string) => string; id?: string } = {}) {
  const answer = opts.answer === undefined ? SUCCESS : opts.answer;
  page.type = (_input, url) => {
    log.push(`type ${url}`);
    at(300, () => show(BUSY));
    at(3500, () => {
      show('');
      page.url = inspect(opts.id ?? `ID${++ids}`);
      area().innerHTML = opts.result ? opts.result(url) : header(url) + block();
    });
  };
  page.press = (el) => {
    log.push(`press ${el.textContent}`);
    if (el.textContent === 'Dismiss') return show('');
    if (el.textContent !== 'Request indexing') return;
    at(2600, () => show(BUSY));
    if (answer !== null) at(11_400, () => show(answer));
  };
}

const send: Send = async (message) => {
  msgs.push(message);
  log.push(message.type === 'IDX_RESULT' ? `IDX_RESULT ${message.outcome}` : message.type);
  onSend[message.type]?.();
  if (message.type === 'IDX_RESULT' && resultGate) await resultGate;
  const why = refuse[message.type];
  if (why) throw new Error(why);
  if (message.type === 'IDX_NEXT') return (queue.shift() ?? null) as never;
  if (message.type === 'IDX_RESULT') return { ok: true, more: !stopOnResult && queue.length > 0 } as never;
  return { ok: true } as never;
};

const deps = (): LoopDeps => ({
  page,
  send,
  now: () => clock,
  sleep: async (ms) => {
    clock += ms;
    run();
  },
  random: () => 0.5,
});

const sent = (type: ContentRequest['type']) => msgs.filter((m) => m.type === type);
const results = () => sent('IDX_RESULT').map((m) => (m.type === 'IDX_RESULT' ? [m.outcome, m.detail] : []));

beforeEach(() => {
  clock = 0;
  events = [];
  log = [];
  msgs = [];
  ids = 0;
  refuse = {};
  onSend = {};
  resultGate = null;
  stopOnResult = false;
  queue = [{ offerId: 'o1', url: 'https://example.com/a' }];
  document.documentElement.lang = 'en';
  document.body.innerHTML = `${SEARCH}<div id="main"></div><div id="dialogs"></div>`;
  page = {
    url: overview(),
    href: () => page.url,
    doc: document,
    visible: (el) => !el.closest('[hidden]'),
    type: () => {},
    press: () => {},
  };
  behaveLikeGsc();
});

describe('FR-IDX-12: the last outcome made the validation due', () => {
  it('the caller is told the reason once the session ended; a session going on is not', async () => {
    const told: string[] = [];
    const base = send;
    const withValidate: Send = async (m) => {
      const answer = await base(m);
      if (m.type !== 'IDX_RESULT') return answer;
      // The background says `validate` only with `more: false`; a stray one with `more` is ignored.
      return { ...(answer as object), validate: 'CAMYFyAC' } as never;
    };
    queue = [
      { offerId: 'o1', url: 'https://example.com/a' },
      { offerId: 'o2', url: 'https://example.com/b' },
    ];
    expect(await runLoop(SESSION, { ...deps(), send: withValidate, validate: (r) => told.push(r) })).toBe('done');
    expect(sent('IDX_RESULT')).toHaveLength(2);
    expect(told).toEqual(['CAMYFyAC']);
  });
});

describe('ADR-0009: one URL, FR-IDX-5', () => {
  it('types, waits for its inspection, writes requesting, clicks, closes the success dialog, writes requested', async () => {
    expect(await runLoop(SESSION, deps())).toBe('done');
    expect(log).toEqual([
      'IDX_NEXT',
      'type https://example.com/a',
      'IDX_REQUESTING',
      'press Request indexing',
      'press Dismiss',
      // The last URL: the background says none is left (`more: false`) — no pause, no further message.
      'IDX_RESULT requested',
    ]);
    expect(msgs[1]).toEqual({ type: 'IDX_REQUESTING', sessionId: 's1', offerId: 'o1' });
  });

  it('pauses between requests within the settings (FR-SET-4), with a pulse at least every 15 s', async () => {
    queue.push({ offerId: 'o2', url: 'https://example.com/b' });
    const times: number[] = [];
    const timed: Send = async (m) => {
      times.push(clock);
      return send(m);
    };
    expect(await runLoop(SESSION, { ...deps(), send: timed })).toBe('done');
    expect(results()).toEqual([
      ['requested', undefined],
      ['requested', undefined],
    ]);
    const firstDone = times[msgs.findIndex((m) => m.type === 'IDX_RESULT')] ?? 0;
    const secondNext = times[msgs.findIndex((m, i) => m.type === 'IDX_NEXT' && i > 0)] ?? 0;
    expect(secondNext - firstDone).toBeGreaterThanOrEqual(40_000); // random 0.5 of 20–60 s
    expect(secondNext - firstDone).toBeLessThan(40_000 + 1_000);
    expect(sent('IDX_HEARTBEAT').length).toBeGreaterThanOrEqual(2);
    for (let i = 1; i < times.length; i++)
      expect((times[i] ?? 0) - (times[i - 1] ?? 0)).toBeLessThan(HEARTBEAT_MS + 1_000);
  });

  it('no URL from the background: done at once, nothing typed', async () => {
    queue = [];
    expect(await runLoop(SESSION, deps())).toBe('done');
    expect(log).toEqual(['IDX_NEXT']);
  });
});

describe('ADR-0009: nothing is clicked without the confirmed write and the same inspection', () => {
  it('IDX_REQUESTING refused: no click, nothing more is sent', async () => {
    refuse.IDX_REQUESTING = 'item_not_queued';
    expect(await runLoop(SESSION, deps())).toBe('lost');
    expect(log).toEqual(['IDX_NEXT', 'type https://example.com/a', 'IDX_REQUESTING']);
  });

  it('the page moved to another inspection while requesting was written: no click, error ui_changed', async () => {
    onSend.IDX_REQUESTING = () => {
      page.url = inspect('ANOTHER');
    };
    expect(await runLoop(SESSION, deps())).toBe('paused');
    expect(log).not.toContain('press Request indexing');
    expect(results()).toEqual([['error', 'ui_changed: inspection']]);
  });

  it('the result shows another URL after the write: no click', async () => {
    onSend.IDX_REQUESTING = () => {
      area().innerHTML = header('https://example.com/other') + block();
    };
    expect(await runLoop(SESSION, deps())).toBe('paused');
    expect(log).not.toContain('press Request indexing');
  });

  it('a dialog opened while requesting was written: no click', async () => {
    onSend.IDX_REQUESTING = () => show(BUSY);
    expect(await runLoop(SESSION, deps())).toBe('paused');
    expect(log).not.toContain('press Request indexing');
  });

  it('the only visible block is still the previous inspection: no click until it is this one', async () => {
    page.url = inspect('OLD');
    area().innerHTML = header('https://example.com/zzz') + block('OLD');
    page.type = (_i, url) => {
      log.push(`type ${url}`);
      at(3500, () => {
        page.url = inspect('NEW');
        area().innerHTML = header(url) + block('OLD'); // the header switched, the block not yet
      });
      at(5000, () => {
        area().innerHTML = header(url) + block('NEW');
      });
    };
    const times: Record<string, number> = {};
    expect(
      await runLoop(SESSION, {
        ...deps(),
        send: async (m) => {
          times[m.type] ??= clock;
          return send(m);
        },
      }),
    ).toBe('done');
    expect(times.IDX_REQUESTING).toBeGreaterThanOrEqual(5000);
    expect(results()).toEqual([['requested', undefined]]);
  });

  it('the block is swapped for the previous inspection while requesting is written: no click', async () => {
    onSend.IDX_REQUESTING = () => {
      area().innerHTML = header('https://example.com/a') + block('PREVIOUS');
    };
    expect(await runLoop(SESSION, deps())).toBe('paused');
    expect(log).not.toContain('press Request indexing');
    expect(results()).toEqual([['error', 'ui_changed: requestBlock']]);
  });

  it('a late confirmation (frozen tab): the pulse proves the session first; refused — no click', async () => {
    onSend.IDX_REQUESTING = () => {
      clock += 200_000;
    };
    refuse.IDX_HEARTBEAT = 'session_lost';
    expect(await runLoop(SESSION, deps())).toBe('lost');
    expect(log.slice(-2)).toEqual(['IDX_REQUESTING', 'IDX_HEARTBEAT']);
    expect(log).not.toContain('press Request indexing');
  });

  it('the pulse itself comes back late: another pulse before the click', async () => {
    onSend.IDX_REQUESTING = () => {
      clock += 20_000;
    };
    let late = true;
    onSend.IDX_HEARTBEAT = () => {
      if (late) clock += 200_000;
      late = false;
    };
    expect(await runLoop(SESSION, deps())).toBe('done');
    expect(log.slice(2, 6)).toEqual(['IDX_REQUESTING', 'IDX_HEARTBEAT', 'IDX_HEARTBEAT', 'press Request indexing']);
  });

  it('a late confirmation with the session alive: the pulse, then the click', async () => {
    onSend.IDX_REQUESTING = () => {
      clock += 200_000;
    };
    expect(await runLoop(SESSION, deps())).toBe('done');
    expect(log.slice(2, 5)).toEqual(['IDX_REQUESTING', 'IDX_HEARTBEAT', 'press Request indexing']);
  });

  it('a confirmation that is not ok is no confirmation: no click', async () => {
    const notOk: Send = async (m) => {
      if (m.type !== 'IDX_REQUESTING') return send(m);
      msgs.push(m);
      return { ok: false } as never;
    };
    expect(await runLoop(SESSION, { ...deps(), send: notOk })).toBe('lost');
    expect(log).not.toContain('press Request indexing');
  });

  it('the button is disabled: no click, error ui_changed', async () => {
    behaveLikeGsc({ result: (url) => header(url) + block().replace('aria-disabled="false"', 'aria-disabled="true"') });
    expect(await runLoop(SESSION, deps())).toBe('paused');
    expect(log).not.toContain('press Request indexing');
    expect(results()).toEqual([['error', 'ui_changed: requestButton']]);
  });

  it('the inspection shown under the old id is not taken for the new one (re-inspecting the same URL)', async () => {
    page.url = inspect('OLD');
    area().innerHTML = header('https://example.com/a') + block();
    page.type = (_i, url) => log.push(`type ${url}`); // GSC never answers
    expect(await runLoop(SESSION, deps())).toBe('paused');
    expect(log).not.toContain('press Request indexing');
    expect(results()).toEqual([['error', 'timeout']]);
  });

  it('a new inspection of another URL is not this one: the loop waits, then times out', async () => {
    behaveLikeGsc({ result: () => header('https://example.com/zzz') + block() });
    expect(await runLoop(SESSION, deps())).toBe('paused');
    expect(log).not.toContain('press Request indexing');
    expect(results()).toEqual([['error', 'timeout']]);
    expect(clock).toBeGreaterThanOrEqual(WAIT_MS);
  });

  it('the same URL written another way in the header is the same (default port)', async () => {
    behaveLikeGsc({ result: () => header('https://example.com:443/a') + block() });
    expect(await runLoop(SESSION, deps())).toBe('done');
    expect(results()).toEqual([['requested', undefined]]);
  });
});

describe('ADR-0009: outcomes before the click', () => {
  it('a URL outside the property: not_in_property, nothing typed, no pause', async () => {
    queue = [
      { offerId: 'o1', url: 'https://other.com/a' },
      { offerId: 'o2', url: 'ftp://example.com/a' },
    ];
    expect(await runLoop(SESSION, deps())).toBe('done');
    expect(results()).toEqual([
      ['not_in_property', undefined],
      ['invalid_url', undefined],
    ]);
    expect(log.some((l) => l.startsWith('type'))).toBe(false);
    expect(clock).toBe(0);
    expect(sent('IDX_NEXT')).toHaveLength(2); // the last outcome said none is left: no third IDX_NEXT
  });

  it('the last URL outside the property: done with its outcome, no further IDX_NEXT', async () => {
    queue = [{ offerId: 'o1', url: 'https://other.com/a' }];
    expect(await runLoop(SESSION, deps())).toBe('done');
    expect(log).toEqual(['IDX_NEXT', 'IDX_RESULT not_in_property']);
  });

  it('the tab is on another property: the session breaks, nothing typed (FR-IDX-9)', async () => {
    page.url = overview('https://other.com/');
    expect(await runLoop(SESSION, deps())).toBe('left');
    expect(msgs.at(-1)).toEqual({ type: 'IDX_END', sessionId: 's1', broken: true, cause: 'left_page' });
    expect(log.some((l) => l.startsWith('type'))).toBe(false);
  });

  it('an alert after typing: left open (no button is pressed before the click), error with its text', async () => {
    behaveLikeGsc();
    page.type = (_i, url) => {
      log.push(`type ${url}`);
      at(500, () => show(ALERT));
    };
    expect(await runLoop(SESSION, deps())).toBe('paused');
    expect(log.filter((l) => l.startsWith('press'))).toEqual([]);
    expect(results()).toEqual([['error', 'google_error: URL not in property']]);
  });

  it('a dialog already open before typing: nothing typed or pressed, the URL stays queued, the session breaks', async () => {
    show(OTHER_DIALOG);
    expect(await runLoop(SESSION, deps())).toBe('failed');
    expect(sent('IDX_RESULT')).toEqual([]);
    expect(msgs.at(-1)).toEqual({ type: 'IDX_END', sessionId: 's1', broken: true, cause: 'dialog_open' });
    expect(log.filter((l) => l.startsWith('type') || l.startsWith('press'))).toEqual([]);
  });

  it('the tab leaves the property during the pause: the session breaks at the next wake (FR-IDX-9)', async () => {
    queue.push({ offerId: 'o2', url: 'https://example.com/b' });
    let left = 0;
    onSend.IDX_RESULT = () =>
      at(20_000, () => {
        left = clock;
        page.url = overview('https://other.com/');
      });
    expect(await runLoop(SESSION, deps())).toBe('left');
    expect(msgs.at(-1)).toEqual({ type: 'IDX_END', sessionId: 's1', broken: true, cause: 'left_page' });
    expect(sent('IDX_NEXT')).toHaveLength(1);
    expect(clock - left).toBeLessThanOrEqual(1_000); // not at the end of the 40 s pause
  });

  it('an unknown dialog (not an alert) after typing is not pressed, even with one button', async () => {
    page.type = (_i, url) => {
      log.push(`type ${url}`);
      at(500, () => show(OTHER_DIALOG));
    };
    expect(await runLoop(SESSION, deps())).toBe('paused');
    expect(results()).toEqual([['error', 'google_error: Something went wrong']]);
    expect(log.filter((l) => l.startsWith('press'))).toEqual([]);
  });

  it('an alert with more than one button is not closed (only the recognised one-button alert is)', async () => {
    page.type = (_i, url) => {
      log.push(`type ${url}`);
      at(500, () => show(ALERT.replace('<button>Dismiss</button>', '<button>Dismiss</button><button>Add</button>')));
    };
    expect(await runLoop(SESSION, deps())).toBe('paused');
    expect(log.filter((l) => l.startsWith('press'))).toEqual([]);
  });

  it('a request block that renders after the header is waited for, not taken for a changed UI', async () => {
    page.type = (_i, url) => {
      log.push(`type ${url}`);
      at(3500, () => {
        page.url = inspect('NEW');
        area().innerHTML = header(url);
      });
      at(6000, () => {
        area().innerHTML = header(url) + block('NEW');
      });
    };
    expect(await runLoop(SESSION, deps())).toBe('done');
    expect(results()).toEqual([['requested', undefined]]);
  });

  it('no request block in the result (3 min): error ui_changed, no click (FR-IDX-4)', async () => {
    behaveLikeGsc({ result: (url) => header(url) });
    expect(await runLoop(SESSION, deps())).toBe('paused');
    expect(results()).toEqual([['error', 'ui_changed: requestBlock']]);
  });

  it('another interface language: the loop goes by the structure — the request is made', async () => {
    document.documentElement.lang = 'de';
    behaveLikeGsc();
    expect(await runLoop(SESSION, deps())).toBe('done');
    expect(results()).toEqual([['requested', undefined]]);
  });

  it('another interface language: its quota alert is not recognised — outcome unknown, its words in the log', async () => {
    document.documentElement.lang = 'de';
    behaveLikeGsc({ answer: quotaAlert('Kontingent überschritten') });
    expect(await runLoop(SESSION, deps())).toBe('unknown');
    expect(sent('IDX_RESULT')).toEqual([]);
    expect(JSON.stringify(msgs.at(-1))).toContain('Kontingent überschritten');
    expect(log).not.toContain('press Dismiss');
  });
});

describe('ADR-0009: after the click', () => {
  it('Google says nothing for 3 min: IDX_END (the background makes it outcome_unknown), never an error', async () => {
    behaveLikeGsc({ answer: null });
    expect(await runLoop(SESSION, deps())).toBe('unknown');
    expect(msgs.at(-1)).toEqual({ type: 'IDX_END', sessionId: 's1', cause: 'no_outcome' });
    expect(sent('IDX_RESULT')).toEqual([]);
  });

  it('the quota alert after the click: quota written, then the alert closed; the job pauses, no next URL (FR-IDX-8)', async () => {
    queue.push({ offerId: 'o2', url: 'https://example.com/b' });
    behaveLikeGsc({ answer: quotaAlert() });
    expect(await runLoop(SESSION, deps())).toBe('paused');
    expect(results()).toEqual([['quota', undefined]]);
    expect(sent('IDX_RESULT')[0]).not.toHaveProperty('refused');
    expect(log.slice(-2)).toEqual(['IDX_RESULT quota', 'press Dismiss']);
    expect(sent('IDX_END')).toEqual([]);
    expect(sent('IDX_NEXT')).toHaveLength(1);
    expect(dialogs().innerHTML).toBe('');
  });

  it('the "try again later" alert: error written as a refusal, closed; the next URL after 3 min (FR-IDX-8)', async () => {
    queue.push({ offerId: 'o2', url: 'https://example.com/b' });
    behaveLikeGsc({ answer: quotaAlert('Oops! Something went wrong') });
    let closedAt = 0;
    let typedAt = 0;
    const type = page.type;
    page.type = (input, url) => {
      if (url.endsWith('/b')) typedAt = clock;
      type(input, url);
    };
    const press = page.press;
    page.press = (el) => {
      if (el.textContent === 'Dismiss' && !closedAt) closedAt = clock;
      press(el);
    };
    const pulses: number[] = [];
    onSend.IDX_HEARTBEAT = () => pulses.push(clock);
    // The second URL is refused too; then the queue is empty and the background gives nothing more.
    expect(await runLoop(SESSION, deps())).toBe('paused');
    // The session is kept alive through the long pause (ABANDONED_MS is 3 min): a pulse every 15 s.
    const during = [closedAt, ...pulses.filter((p) => p > closedAt && p < typedAt), typedAt];
    expect(during.length).toBeGreaterThan(10);
    for (let i = 1; i < during.length; i++)
      expect((during[i] ?? 0) - (during[i - 1] ?? 0)).toBeLessThan(HEARTBEAT_MS + 1_000);
    const refusal = 'google_refused: Oops! Something went wrong — Try again tomorrow.';
    expect(results()).toEqual([
      ['error', refusal],
      ['error', refusal],
    ]);
    expect(sent('IDX_RESULT').every((m) => m.type === 'IDX_RESULT' && m.refused === true)).toBe(true);
    expect(sent('IDX_NEXT')).toHaveLength(2);
    expect(sent('IDX_END')).toEqual([]);
    expect(typedAt - closedAt).toBeGreaterThanOrEqual(REFUSED_PAUSE_MS);
    expect(typedAt - closedAt).toBeLessThan(REFUSED_PAUSE_MS + 2_000); // not the usual 40 s on top
    expect(dialogs().innerHTML).toBe('');
  });

  it('"Indexing request rejected" (two buttons): error written as a rejection, closed with ok, the usual pause', async () => {
    queue.push({ offerId: 'o2', url: 'https://example.com/b' });
    // The structure of request-indexing-rejected.html: "Dismiss" is the ok action, "View live test" is not.
    const rejected =
      '<div role="alertdialog" aria-modal="true" aria-label="Indexing request rejected"><h2><i aria-hidden="true">error_outline</i><span>Indexing request rejected</span></h2><div>During live testing, indexing issues were detected with the URL</div><button data-mdc-dialog-action="ok">Dismiss</button><button data-mdc-dialog-action="BLycXd">View live test</button></div>';
    behaveLikeGsc({ answer: rejected });
    let closedAt = 0;
    let typedAt = 0;
    const type = page.type;
    page.type = (input, url) => {
      if (url.endsWith('/b')) typedAt = clock;
      type(input, url);
    };
    const press = page.press;
    page.press = (el) => {
      if (el.textContent === 'Dismiss' && !closedAt) closedAt = clock;
      press(el);
    };
    // Both URLs rejected; then the queue is empty and the background gives nothing more.
    expect(await runLoop(SESSION, deps())).toBe('paused');
    const rejection =
      'google_rejected: Indexing request rejected — During live testing, indexing issues were detected with the URL';
    expect(results()).toEqual([
      ['error', rejection],
      ['error', rejection],
    ]);
    for (const m of sent('IDX_RESULT')) {
      expect(m).toMatchObject({ rejected: true });
      expect(m).not.toHaveProperty('refused');
    }
    expect(log).not.toContain('press View live test');
    expect(sent('IDX_NEXT')).toHaveLength(2);
    expect(sent('IDX_END')).toEqual([]);
    // The usual pause (20–60 s, random 0.5 → 40 s), not the 3 min after "try again later".
    expect(typedAt - closedAt).toBeGreaterThanOrEqual(40_000);
    expect(typedAt - closedAt).toBeLessThan(REFUSED_PAUSE_MS);
    expect(dialogs().innerHTML).toBe('');
  });

  it('the refusal that makes the limit: the background pauses the job — closed, no next URL', async () => {
    queue.push({ offerId: 'o2', url: 'https://example.com/b' });
    stopOnResult = true;
    behaveLikeGsc({ answer: quotaAlert('Oops! Something went wrong') });
    expect(await runLoop(SESSION, deps())).toBe('paused');
    expect(log.slice(-2)).toEqual(['IDX_RESULT error', 'press Dismiss']);
    expect(sent('IDX_NEXT')).toHaveLength(1);
    expect(sent('IDX_END')).toEqual([]);
  });

  it('a refusal alert that would not close: the session breaks before the next URL, the queue kept', async () => {
    queue.push({ offerId: 'o2', url: 'https://example.com/b' });
    behaveLikeGsc({ answer: quotaAlert('Oops! Something went wrong') });
    const press = page.press;
    page.press = (el) => (el.textContent === 'Dismiss' ? void log.push('press Dismiss (ignored)') : press(el));
    expect(await runLoop(SESSION, deps())).toBe('failed');
    expect(msgs.at(-1)).toEqual({ type: 'IDX_END', sessionId: 's1', broken: true, cause: 'dialog_open' });
    expect(sent('IDX_NEXT')).toHaveLength(1);
  });

  it('a refusal alert changed during the write while URLs are left: not pressed, the session breaks', async () => {
    queue.push({ offerId: 'o2', url: 'https://example.com/b' });
    onSend.IDX_RESULT = () => show(quotaAlert('Oops! Something went wrong'));
    behaveLikeGsc({ answer: quotaAlert('Oops! Something went wrong') });
    expect(await runLoop(SESSION, deps())).toBe('failed');
    expect(log).not.toContain('press Dismiss');
    expect(msgs.at(-1)).toEqual({ type: 'IDX_END', sessionId: 's1', broken: true, cause: 'dialog_open' });
    expect(sent('IDX_NEXT')).toHaveLength(1);
  });

  it('the page leaves the inspection during the refusal write: the cause is left_page, not a dialog', async () => {
    queue.push({ offerId: 'o2', url: 'https://example.com/b' });
    onSend.IDX_RESULT = () => {
      page.url = inspect('ELSEWHERE');
    };
    behaveLikeGsc({ answer: quotaAlert('Oops! Something went wrong') });
    expect(await runLoop(SESSION, deps())).toBe('failed');
    expect(log).not.toContain('press Dismiss');
    expect(msgs.at(-1)).toEqual({ type: 'IDX_END', sessionId: 's1', broken: true, cause: 'left_page' });
  });

  it('the refusal alert gone by itself during the write: the session breaks with no known cause', async () => {
    queue.push({ offerId: 'o2', url: 'https://example.com/b' });
    onSend.IDX_RESULT = () => show('');
    behaveLikeGsc({ answer: quotaAlert('Oops! Something went wrong') });
    expect(await runLoop(SESSION, deps())).toBe('failed');
    expect(msgs.at(-1)).toEqual({ type: 'IDX_END', sessionId: 's1', broken: true });
  });

  it('the refusal retitled during the write (same element): not pressed — it is no longer that refusal', async () => {
    let open!: () => void;
    resultGate = new Promise((r) => {
      open = r;
    });
    behaveLikeGsc({ answer: quotaAlert('Oops! Something went wrong') });
    const done = runLoop(SESSION, deps());
    for (let i = 0; i < 1000 && !log.includes('IDX_RESULT error'); i++) await Promise.resolve();
    const title = dialogs().querySelector('h2 > span') as Element;
    title.textContent = 'Something else';
    dialogs().querySelector('[role=alertdialog]')?.setAttribute('aria-label', 'Something else');
    open();
    expect(await done).toBe('paused');
    expect(log).not.toContain('press Dismiss');
  });

  it('the quota alert is closed only after the write is confirmed', async () => {
    let open!: () => void;
    resultGate = new Promise((r) => {
      open = r;
    });
    behaveLikeGsc({ answer: quotaAlert() });
    const done = runLoop(SESSION, deps());
    for (let i = 0; i < 1000 && !log.includes('IDX_RESULT quota'); i++) await Promise.resolve();
    for (let i = 0; i < 20; i++) await Promise.resolve();
    expect(log.at(-1)).toBe('IDX_RESULT quota');
    expect(log).not.toContain('press Dismiss');
    open();
    expect(await done).toBe('paused');
    expect(log.at(-1)).toBe('press Dismiss');
  });

  it('the quota write refused: lost, the alert left open, nothing more sent or pressed', async () => {
    refuse.IDX_RESULT = 'session_lost';
    behaveLikeGsc({ answer: quotaAlert() });
    expect(await runLoop(SESSION, deps())).toBe('lost');
    expect(log.at(-1)).toBe('IDX_RESULT quota');
    expect(dialogs().innerHTML).toContain('Quota exceeded');
  });

  it.each([
    ['closed by the user', () => show('')],
    ['replaced by another alert element', () => show(quotaAlert())],
    [
      'replaced by another quota alert holding the old button',
      () => {
        const button = dialogs().querySelector('button') as HTMLElement;
        show(quotaAlert());
        dialogs().querySelector('button')?.replaceWith(button);
      },
    ],
    ['the tab moved to another inspection', () => (page.url = inspect('ELSEWHERE'))],
    [
      'retitled in place (the same element and button)',
      () => {
        const span = dialogs().querySelector('h2 > span') as Element;
        span.textContent = 'Something went wrong';
        dialogs().firstElementChild?.setAttribute('aria-label', 'Something went wrong');
      },
    ],
  ])('the quota alert %s during the write: no button pressed, the job paused', async (_case, change) => {
    onSend.IDX_RESULT = change;
    behaveLikeGsc({ answer: quotaAlert() });
    expect(await runLoop(SESSION, deps())).toBe('paused');
    expect(results()).toEqual([['quota', undefined]]);
    expect(log).not.toContain('press Dismiss');
  });

  it('a quota alert that would not close: the next run in that tab types nothing under it, the queue kept', async () => {
    behaveLikeGsc({ answer: quotaAlert() });
    page.press = ((press) => (el: HTMLElement) => {
      if (el.textContent === 'Dismiss') return void log.push('press Dismiss (ignored)');
      return press(el);
    })(page.press);
    expect(await runLoop(SESSION, deps())).toBe('paused');
    queue = [{ offerId: 'o2', url: 'https://example.com/b' }];
    const typed = log.filter((l) => l.startsWith('type')).length;
    expect(await runLoop(SESSION, deps())).toBe('failed');
    expect(log.filter((l) => l.startsWith('type'))).toHaveLength(typed);
    expect(msgs.at(-1)).toEqual({ type: 'IDX_END', sessionId: 's1', broken: true, cause: 'dialog_open' });
  });

  it.each(['Something went wrong', 'Quota exceeded for now'])(
    'an alert with the quota icon and the title "%s": not the quota — left open, outcome unknown',
    async (title) => {
      behaveLikeGsc({ answer: quotaAlert(title) });
      expect(await runLoop(SESSION, deps())).toBe('unknown');
      expect(sent('IDX_RESULT')).toEqual([]);
      expect(log).not.toContain('press Dismiss');
    },
  );

  it('an unknown dialog after the click: left open, outcome unknown with its text, the loop stops', async () => {
    queue.push({ offerId: 'o2', url: 'https://example.com/b' });
    behaveLikeGsc({ answer: OTHER_DIALOG });
    expect(await runLoop(SESSION, deps())).toBe('unknown');
    expect(sent('IDX_RESULT')).toEqual([]);
    expect(msgs.at(-1)).toEqual({
      type: 'IDX_END',
      sessionId: 's1',
      detail: 'Something went wrong',
      cause: 'unknown_dialog',
    });
    expect(log).not.toContain('press Dismiss');
    expect(sent('IDX_NEXT')).toHaveLength(1);
  });

  it('a dialog that was busy in between settles anew: its first quiet second does not count', async () => {
    page.press = (el) => {
      log.push(`press ${el.textContent}`);
      if (el.textContent === 'Dismiss') return show('');
      at(100, () => show('<div role="dialog" aria-modal="true" id="d">Testing</div>'));
      // The same element, the same text: busy from 600 to 1100 ms (a progress bar has no text).
      at(600, () => {
        const bar = document.createElement('div');
        bar.setAttribute('role', 'progressbar');
        document.getElementById('d')?.append(bar);
      });
      at(1100, () => document.querySelector('#d > [role=progressbar]')?.remove());
      at(1600, () => show(SUCCESS));
    };
    expect(await runLoop(SESSION, deps())).toBe('done');
    expect(results()).toEqual([['requested', undefined]]);
  });

  it('the tab moved to another inspection after the click: outcome unknown, the dialog there is not touched', async () => {
    page.press = (el) => {
      log.push(`press ${el.textContent}`);
      at(2000, () => {
        page.url = inspect('ELSEWHERE');
      });
      at(5000, () => show(SUCCESS));
    };
    expect(await runLoop(SESSION, deps())).toBe('unknown');
    expect(sent('IDX_RESULT')).toEqual([]);
    expect(msgs.at(-1)).toMatchObject({ type: 'IDX_END', sessionId: 's1', cause: 'left_page' });
    expect(log).not.toContain('press Dismiss');
  });

  it('a success dialog with several buttons: requested, no button guessed; still open — the session breaks', async () => {
    queue.push({ offerId: 'o2', url: 'https://example.com/b' });
    behaveLikeGsc({
      answer: SUCCESS.replace('<button>Dismiss</button>', '<button>Dismiss</button><button>Go</button>'),
    });
    expect(await runLoop(SESSION, deps())).toBe('failed');
    expect(results()).toEqual([['requested', undefined]]);
    expect(log.filter((l) => l.startsWith('press'))).toEqual(['press Request indexing']);
    expect(msgs.at(-1)).toEqual({ type: 'IDX_END', sessionId: 's1', broken: true, cause: 'dialog_open' });
    expect(sent('IDX_NEXT')).toHaveLength(1); // the next URL is not touched, not made an error
  });

  it('the success dialog that will not close: requested, then the session breaks (queue kept)', async () => {
    queue.push({ offerId: 'o2', url: 'https://example.com/b' });
    const press = page.press;
    page.press = (el) => (el.textContent === 'Dismiss' ? log.push('press Dismiss') : press(el)) && undefined;
    expect(await runLoop(SESSION, deps())).toBe('failed');
    expect(results()).toEqual([['requested', undefined]]);
    expect(msgs.at(-1)).toEqual({ type: 'IDX_END', sessionId: 's1', broken: true, cause: 'dialog_open' });
  });

  it('a dialog caught before its progress bar renders is not the answer', async () => {
    page.press = (el) => {
      log.push(`press ${el.textContent}`);
      if (el.textContent === 'Dismiss') return show('');
      at(100, () => show('<div role="dialog" aria-modal="true">Testing if live URL can be indexed</div>'));
      at(100 + SETTLE_MS / 2, () => show(BUSY));
      at(11_400, () => show(SUCCESS));
    };
    expect(await runLoop(SESSION, deps())).toBe('done');
    expect(results()).toEqual([['requested', undefined]]);
  });

  it('two dialogs at once are not read: the loop waits (here to the time-out — outcome unknown)', async () => {
    behaveLikeGsc({ answer: SUCCESS + OTHER_DIALOG });
    expect(await runLoop(SESSION, deps())).toBe('unknown');
    expect(sent('IDX_RESULT')).toEqual([]);
  });

  it('a page error after the click ends the session (outcome unknown in the background)', async () => {
    behaveLikeGsc();
    const press = page.press;
    page.press = (el) => {
      press(el);
      if (el.textContent === 'Request indexing') throw new Error('boom');
    };
    expect(await runLoop(SESSION, deps())).toBe('failed');
    expect(msgs.at(-1)).toEqual({ type: 'IDX_END', sessionId: 's1', broken: true, cause: 'page_error' });
  });

  it.each(['IDX_RESULT', 'IDX_NEXT'] as const)('%s refused: the loop stops, nothing more is sent', async (type) => {
    refuse[type] = 'session_lost';
    expect(await runLoop(SESSION, deps())).toBe('lost');
    expect(msgs.at(-1)?.type).toBe(type);
  });

  it('a hidden tab (timers once a minute): the same outcome, a pulse on every wake that needs one', async () => {
    queue.push({ offerId: 'o2', url: 'https://example.com/b' });
    const times: number[] = [];
    const out = await runLoop(SESSION, {
      ...deps(),
      send: async (m) => {
        times.push(clock);
        return send(m);
      },
      sleep: async (ms) => {
        clock += Math.max(ms, 60_000);
        run();
      },
    });
    expect(out).toBe('done');
    expect(results()).toEqual([
      ['requested', undefined],
      ['requested', undefined],
    ]);
    for (let i = 1; i < times.length; i++) expect((times[i] ?? 0) - (times[i - 1] ?? 0)).toBeLessThanOrEqual(60_000);
  });

  it('the pulse refused during the pause (session lost): the loop stops, nothing more is sent', async () => {
    queue.push({ offerId: 'o2', url: 'https://example.com/b' });
    refuse.IDX_HEARTBEAT = 'session_lost';
    expect(await runLoop(SESSION, deps())).toBe('lost');
    expect(msgs.at(-1)?.type).toBe('IDX_HEARTBEAT');
    expect(sent('IDX_NEXT')).toHaveLength(1);
  });
});

describe('ADR-0009: the start', () => {
  it('checks the page, then IDX_START with the property of the tab', async () => {
    const out = await startSession('j1', {
      page,
      send: async (m) => {
        msgs.push(m);
        return { sessionId: 's9', pauseMinSec: 5, pauseMaxSec: 9 } as never;
      },
    });
    expect(msgs).toEqual([{ type: 'IDX_START', jobId: 'j1', resource: RES }]);
    expect(out).toEqual({ session: { sessionId: 's9', resource: RES, pauseMinSec: 5, pauseMaxSec: 9 } });
  });

  it('a failed self-check or a refusal is the answer; nothing is sent on a failed check', async () => {
    page.url = BASE;
    expect(await startSession('j1', { page, send })).toEqual({ error: 'no_resource' });
    page.url = overview();
    document.body.innerHTML = '';
    expect(await startSession('j1', { page, send })).toEqual({ error: 'ui_changed: searchInput' });
    expect(msgs).toEqual([]);
    document.body.innerHTML = SEARCH;
    refuse.IDX_START = 'resource_mismatch';
    expect(await startSession('j1', { page, send })).toEqual({ error: 'resource_mismatch' });
  });
});

describe('ADR-0009: on the captured GSC markup (test/fixtures/gsc)', () => {
  const part = (name: string, which: 'search' | 'panel') => {
    const html = readFileSync(resolve(import.meta.dirname, 'fixtures/gsc', `${name}.html`), 'utf8');
    const start = html.indexOf(`<!-- part: ${which} -->`);
    const end = html.indexOf('<!-- part:', start + 1);
    return html.slice(start, end < 0 ? undefined : end);
  };

  it('a request on snapshot markup: search field, result header and block, success dialog', async () => {
    document.body.innerHTML = `${part('inspect-on-google', 'search')}<div id="main"></div><div id="dialogs"></div>`;
    queue = [{ offerId: 'o1', url: 'https://example.com/' }];
    behaveLikeGsc({
      id: 'SYNTHETIC_ID',
      answer: part('request-indexing-requested', 'panel'),
      result: () => part('inspect-url-header', 'panel') + part('inspect-on-google', 'panel'),
    });
    page.press = ((press) => (el: HTMLElement) => {
      // The snapshot's button text is its two states glued; the dialog's close button is "Dismiss".
      if (el.closest('c-wiz[jscontroller="a2cK7e"]'))
        return press(Object.assign(el, { textContent: 'Request indexing' }));
      return press(Object.assign(el, { textContent: 'Dismiss' }));
    })(page.press);
    expect(await runLoop(SESSION, deps())).toBe('done');
    expect(results()).toEqual([['requested', undefined]]);
  });

  it.each([
    ['request-indexing-quota', 'Dismiss'],
    ['request-indexing-quota-ru', 'Закрыть'],
  ])('the quota on snapshot markup (%s, live 2026-12-13): quota, then its button', async (name, button) => {
    document.body.innerHTML = `${part('inspect-on-google', 'search')}<div id="main"></div><div id="dialogs"></div>`;
    queue = [
      { offerId: 'o1', url: 'https://example.com/' },
      { offerId: 'o2', url: 'https://example.com/b' },
    ];
    behaveLikeGsc({
      id: 'SYNTHETIC_ID',
      answer: part(name, 'panel'),
      result: () => part('inspect-url-header', 'panel') + part('inspect-on-google', 'panel'),
    });
    page.press = ((press) => (el: HTMLElement) => {
      if (el.closest('c-wiz[jscontroller="a2cK7e"]'))
        return press(Object.assign(el, { textContent: 'Request indexing' }));
      log.push(`pressed ${el.textContent}`);
      return press(Object.assign(el, { textContent: 'Dismiss' }));
    })(page.press);
    expect(await runLoop(SESSION, deps())).toBe('paused');
    expect(results()).toEqual([['quota', undefined]]);
    expect(log.slice(-3)).toEqual(['IDX_RESULT quota', `pressed ${button}`, 'press Dismiss']);
  });
});

describe('page.ts: typing and clicking', () => {
  it('typeUrl sets the value, fires input and Enter', () => {
    document.body.innerHTML = SEARCH;
    const input = document.querySelector('input') as HTMLInputElement;
    const seen: string[] = [];
    for (const type of ['input', 'keydown', 'keypress', 'keyup'])
      input.addEventListener(type, (e) => seen.push(`${type}:${(e as KeyboardEvent).key ?? input.value}`));
    typeUrl(input, 'https://example.com/a');
    expect(input.value).toBe('https://example.com/a');
    expect(seen).toEqual(['input:https://example.com/a', 'keydown:Enter', 'keypress:Enter', 'keyup:Enter']);
  });

  it('pressControl sends the pointer and mouse sequence, then click', () => {
    document.body.innerHTML = block();
    const button = document.querySelector('[role=button]') as HTMLElement;
    const seen: string[] = [];
    for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'])
      button.addEventListener(type, () => seen.push(type));
    pressControl(button);
    expect(seen).toEqual(['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']);
  });
});
