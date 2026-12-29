/**
 * "Indexing" tab — FR-IDX-1/2: a pasted list, a file (text, CSV, a GSC export) or URLs found in a sitemap → the
 * preview, where "Check URLs" (FR-IDX-2b) asks the sites which of them are worth a request
 * (100 per job, the days estimate); Start (FR-IDX-3, ADR-0009 p. 8) makes the job for the property of the
 * active GSC tab and starts it there.
 */

import { el } from '@shared/dom';
import { t } from '@shared/i18n';
import { withIcon } from '@shared/icons';
import {
  inProperty,
  loadSitemap,
  parseUrlList,
  type ReasonKey,
  type SitemapLoad,
  sitemapOrigin,
  takeUrls,
} from '@shared/indexing';
import { type PanelEvent, send } from '@shared/messaging';
import {
  findSitemaps,
  onSite,
  readSiteSitemap,
  type SitemapMark,
  siteHost,
  sitemapMark,
  siteOrigins,
} from '@shared/site-sitemap';
import { checkHost, checkPatterns, checkUrls, NOT_WORTH, type UrlCheck } from '@shared/url-check';
import { FILE_LIMITS, readUrlFile, UrlFileError } from '@shared/url-file';
import { chooseWarning } from './dialog';
import { type GscTab, NO_GSC, probeTab, readReason, runInTab, tabErrorText } from './gsc-tab';
import { say, setTone } from './note';

/** Per-file sitemap errors shown before "…and N more". */
const ERRORS_SHOWN = 20;

/** `openJobs`: the Jobs tab, from the note after Start; with a job id, that job's items drawer too (FR-IDX-3). */
export function mountIndexing(root: HTMLElement, openJobs: (jobId?: string) => void): void {
  const error = el('p', { class: 'error', role: 'alert', hidden: '' });
  const input = el('textarea', { id: 'idx-input', rows: '8', 'aria-label': t('idxInput') });
  // FR-IDX-1: the content tells the format; `accept` only narrows the picker.
  const file = el('input', {
    type: 'file',
    id: 'idx-file',
    accept: '.txt,.csv,.zip,.xlsx,text/plain,text/csv',
    hidden: '',
  });
  const fileButton = el(
    'button',
    { type: 'button', class: 'btn btn--sm btn--ghost' },
    ...withIcon('upload', t('domFile')),
  );
  // FR-IDX-2a: shown while the active tab is on the page of a known reason.
  const reasonButton = el(
    'button',
    { type: 'button', class: 'btn btn--sm btn--ghost', hidden: '' },
    ...withIcon('web-scan', t('idxTakeReason')),
  );
  const clearButton = el(
    'button',
    { type: 'button', class: 'btn btn--sm btn--ghost' },
    ...withIcon('cancel', t('actionClear')),
  );
  const parsed = el('p', { class: 'muted', role: 'status' });

  const sitemap = el('input', {
    type: 'text', // the theme styles text fields; the keyboard still gets the URL layout
    inputmode: 'url',
    id: 'idx-sitemap',
    autocomplete: 'off',
    spellcheck: 'false',
    placeholder: 'https://example.com/sitemap.xml',
    'aria-describedby': 'idx-sitemap-hint',
  });
  const loadButton = el(
    'button',
    { type: 'button', class: 'btn btn--sm btn--ghost' },
    ...withIcon('download', t('idxLoad')),
  );
  // FR-IDX-2: a long load (a sitemap index of many files) can be stopped; shown only while one runs.
  const stopButton = el(
    'button',
    { type: 'button', class: 'btn btn--sm btn--ghost', hidden: '' },
    ...withIcon('cancel', t('idxStop')),
  );
  // FR-IDX-2 «Finding the address»: shown while the active tab shows a property with an https site.
  const findButton = el(
    'button',
    { type: 'button', class: 'btn btn--sm btn--ghost', hidden: '' },
    ...withIcon('magnify', t('idxFindSitemap')),
  );
  /** The other sitemaps robots.txt names: one press loads that one. */
  const moreBox = el('div', { hidden: '' });
  const loadStatus = el('p', { class: 'muted', role: 'status' });
  const fileErrors = el('ul', { class: 'muted', hidden: '' });
  const filter = el('input', { type: 'text', id: 'idx-filter', autocomplete: 'off', spellcheck: 'false' });
  const exclude = el('input', {
    type: 'text',
    id: 'idx-exclude',
    autocomplete: 'off',
    spellcheck: 'false',
    placeholder: '/tag/ /page/',
  });
  // The outcome of a load, said even when it found nothing (a live region: a screen reader hears it).
  const found = el('p', { class: 'muted', role: 'status' });
  const addButton = el('button', { type: 'button', class: 'btn btn--sm btn--ghost' }, ...withIcon('plus', t('idxAdd')));
  const foundBox = el(
    'div',
    { hidden: '' },
    el('div', { class: 'field' }, el('label', { for: 'idx-filter', class: 'field-label' }, t('idxFilter')), filter),
    el('div', { class: 'field' }, el('label', { for: 'idx-exclude', class: 'field-label' }, t('idxExclude')), exclude),
    el('div', { class: 'actions' }, addButton),
  );

  // FR-IDX-2a / ADR-0010: the reason of the list (its page or its export); the user may leave it out.
  const reasonCheck = el('input', { type: 'checkbox', id: 'idx-reason' });
  const reasonText = el('label', { for: 'idx-reason' });
  const reasonBox = el('div', { class: 'choice', hidden: '' }, reasonCheck, reasonText);
  const summary = el('p', { class: 'panel panel--compact panel--info', role: 'status' });
  const over = el('p', { class: 'warning', hidden: '' });
  // FR-IDX-1 «Чистка списка»: URLs outside the tab's property and URLs already requested — each count
  // with its button; the button is described by its count (two buttons share one label).
  const cleanup = (id: string) => {
    const text = el('span', { id, role: 'status' });
    const button = el(
      'button',
      { type: 'button', class: 'btn btn--sm btn--ghost', 'aria-describedby': id },
      ...withIcon('trash', t('idxRemove')),
    );
    const box = el('div', { class: 'panel panel--compact panel--warning banner--action', hidden: '' }, text, button);
    return { text, button, box };
  };
  const outsideNote = cleanup('idx-outside');
  const recentNote = cleanup('idx-recent');
  // FR-IDX-2b: the URLs the site itself says are not worth a request — the same banner and button.
  const deadNote = cleanup('idx-dead');
  // FR-IDX-2b: the URLs the site's own sitemap does not list — a banner of their own (a softer sign).
  const unlistedNote = cleanup('idx-unlisted');
  const checkButton = el(
    'button',
    { type: 'button', class: 'btn btn--sm btn--ghost' },
    ...withIcon('check-status', t('idxCheck')),
  );
  const checkStop = el(
    'button',
    { type: 'button', class: 'btn btn--sm btn--ghost', hidden: '' },
    ...withIcon('cancel', t('idxStop')),
  );
  /** Why the check is worth it — shown for a list of a reason not checked yet. */
  const checkHint = el('p', { class: 'muted', hidden: '' }, t('idxCheckHint'));
  const checkStatus = el('p', { class: 'muted', role: 'status' });
  const table = el('table', { class: 'table' });
  const tableWrap = el('div', { class: 'table-wrap', hidden: '' }, table);
  const start = el(
    'button',
    { type: 'button', class: 'btn btn--primary', disabled: '', 'aria-describedby': 'idx-tab' },
    ...withIcon('play', t('actionStart')),
  );
  /** The property of the active GSC tab, or why there is none (the start check, FR-IDX-4). */
  const tabStatus = el('p', { class: 'muted', id: 'idx-tab', role: 'status' });
  // FR-IDX-3: a GSC tab opened before the extension was installed, updated or reloaded has no content script.
  const reloadButton = el(
    'button',
    { type: 'button', class: 'btn btn--sm btn--ghost', hidden: '' },
    ...withIcon('refresh', t('idxReloadTab')),
  );
  // FR-IDX-3: the outcome of Start, with the way to the Jobs tab where the job is followed.
  const startedText = el('span', { role: 'status' });
  const jobsButton = el(
    'button',
    { type: 'button', class: 'btn btn--sm btn--ghost' },
    ...withIcon('progress-wrench', t('tabJobs')),
  );
  const started = el('div', { class: 'banner--action', hidden: '' }, startedText, jobsButton);
  const showStarted = (text: string, tone: 'success' | 'warning') => {
    say(startedText, text);
    setTone(started, tone);
    started.hidden = false;
  };

  /** The property the panel showed — for the eyes only: Start checks the tab again (ADR-0009 p. 8). */
  let shown: string | null = null;
  /** The tab that property was read from: its reason page gives URLs (FR-IDX-2a). */
  let shownTab: GscTab | null = null;
  /** FR-IDX-2a: the reason of the list — set by its page or its export, dropped when the list empties. */
  let reason: ReasonKey | null = null;
  /** The property whose reason page gave the list (an export names none): the job must be for it. */
  let reasonFrom: string | null = null;
  /** A newer probe makes an older answer void. */
  let probeTicket = 0;
  /** Start is under way: the list is locked — what the job takes leaves it once the job exists. */
  let starting = false;
  /** A file is being read into the list: Start waits for it (it replaces the list). */
  let reading = false;
  /** URLs the list gives a job (FR-IDX-1), counted when the list changes — not on every probe. */
  let takeCount = 0;
  /** Sitemap URLs the filter lets through to Add. */
  let matchCount = 0;
  /** The list as last parsed (FR-IDX-1): the notes are redrawn from it without parsing again. */
  let list: { urls: string[]; invalid: string[] } = { urls: [], invalid: [] };
  /** FR-IDX-1: URLs requested in the last 7 days or still waiting in jobs (from the background). */
  let recent = new Set<string>();
  /** The URLs of the list each cleanup button takes out, as last drawn. */
  let outside: string[] = [];
  let already: string[] = [];
  let dead: string[] = [];
  let unlisted: string[] = [];
  /** FR-IDX-2b: what each URL's site answered, while the panel is open (an edited list keeps them). */
  const checks = new Map<string, UrlCheck>();
  /** FR-IDX-2b: the URLs the site's sitemap does not list (or lists under another address), as checks. */
  const marks = new Map<string, SitemapMark>();
  /** The check under way (its Stop). */
  let checking: AbortController | null = null;
  /** "Find the property's sitemap" is looking (its Stop is the load's). */
  let finding = false;

  const drawStart = () => {
    start.disabled = starting || reading || !shown || takeCount === 0;
    // While Start works or a file is read the list is locked: one file at a time, and nothing typed or
    // added from a sitemap meanwhile is overwritten when the read lands.
    input.readOnly = starting || reading;
    fileButton.disabled = starting || reading;
    clearButton.disabled = starting || reading || !input.value.trim();
    addButton.disabled = starting || reading || matchCount === 0;
    reasonButton.hidden = !shownTab?.reason;
    reasonButton.disabled = starting || reading;
    reasonCheck.disabled = starting || reading;
    outsideNote.button.disabled = starting || reading;
    recentNote.button.disabled = starting || reading;
    deadNote.button.disabled = starting || reading;
    unlistedNote.button.disabled = starting || reading;
    checkButton.disabled = starting || reading || !!checking || !shown || takeCount === 0;
    checkStop.hidden = !checking;
    findButton.hidden = !shown || !siteHost(shown);
    findButton.disabled = finding;
  };
  const showTab = (tab: GscTab | null, e?: unknown) => {
    const was = shown;
    shown = tab?.resource ?? null;
    shownTab = tab;
    // Another property (or none): "not in the property" follows it; a probe of the same one changes nothing.
    if (shown !== was) drawNotes();
    const text = tab ? t('idxTab', tab.resource) : tabErrorText(e);
    // §8: the property to work in is a note; no usable tab blocks Start — a warning. FR-IDX-4: a console
    // language without captured quota texts does not block it, but is said — a warning too; so is a reason
    // page under the report's filter (FR-IDX-2a), which gives no URLs.
    const warnings = [
      tab?.filtered && t('idxReasonFiltered', t(`reason_${tab.filtered}`)),
      tab?.otherLanguage && t('idxTabOtherLanguage', tab.otherLanguage),
    ].filter(Boolean);
    if (tab && warnings.length) say(tabStatus, [text, ...warnings].join(' '), 'warning');
    else say(tabStatus, text, tab ? 'info' : 'warning');
    reloadButton.hidden = !(e instanceof Error && e.message === NO_GSC);
    drawStart();
  };
  /** FR-IDX-4: asks the active tab again (shown, tab switched or loaded, panel focused). */
  const probe = () => {
    const mine = ++probeTicket;
    probeTab().then(
      (tab) => mine === probeTicket && showTab(tab),
      (e: unknown) => mine === probeTicket && showTab(null, e),
    );
  };

  /** The last sitemap read; its URLs go to the list through the filter. */
  let loaded: SitemapLoad | null = null;
  /** A newer load (or a new address) makes an older answer void. */
  let loadTicket = 0;
  /** Stops the load under way. */
  let stopLoad: AbortController | null = null;

  const showError = (message: string) => {
    error.textContent = message;
    error.hidden = false;
  };

  /** FR-IDX-1: the list changed — counts and the preview follow it at once (nothing is asked). */
  function onInput(): void {
    list = parseUrlList(input.value);
    const { urls, invalid } = list;
    parsed.replaceChildren(
      t('idxCount', String(urls.length), String(invalid.length)),
      ...(invalid.length ? [el('br'), t('domInvalid', invalid.slice(0, 20).join(' '))] : []),
    );
    const { take, over: rest } = takeUrls(urls);
    takeCount = take.length;
    // An emptied list leaves its reason: a list pasted next is another one.
    if (!take.length) useReason(null);
    reasonBox.hidden = !reason;
    reasonText.textContent = reason ? t('idxReasonCheck', t(`reason_${reason}`)) : '';
    over.hidden = rest.length === 0;
    tableWrap.hidden = take.length === 0;
    over.textContent = rest.length ? t('idxOverLimit', String(rest.length)) : '';
    drawNotes();
  }

  /**
   * FR-IDX-1 «Чистка списка»: the counts of URLs outside the shown property and of those already
   * requested, and the preview table — its "Note" column only when a URL of the job has a note.
   */
  function drawNotes(): void {
    const property = shown;
    outside = property ? list.urls.filter((u) => !inProperty(property, u)) : [];
    already = list.urls.filter((u) => recent.has(u));
    outsideNote.box.hidden = outside.length === 0;
    say(outsideNote.text, outside.length && property ? t('idxOutside', String(outside.length), property) : '');
    recentNote.box.hidden = already.length === 0;
    say(recentNote.text, already.length ? t('idxRecent', String(already.length)) : '');
    dead = list.urls.filter((u) => NOT_WORTH.has(checks.get(u)?.verdict ?? 'ok'));
    deadNote.box.hidden = dead.length === 0;
    say(deadNote.text, dead.length ? t('idxDead', String(dead.length)) : '');
    const gone = new Set(dead);
    // A URL already not worth requesting is counted there only.
    unlisted = list.urls.filter((u) => marks.has(u) && !gone.has(u));
    unlistedNote.box.hidden = unlisted.length === 0;
    say(unlistedNote.text, unlisted.length ? t('idxUnlisted', String(unlisted.length)) : '');
    const out = new Set(outside);
    const rec = new Set(already);
    const { take, days } = takeUrls(list.urls);
    // FR-IDX-2b: the summary counts what the check flagged among the job's URLs (Start asks about them).
    const flaggedCount = flagged(take).length;
    const count = String(take.length);
    summary.textContent = take.length
      ? [
          days === 1 ? t('idxSummaryOneDay', count) : t('idxSummary', count, String(days)),
          ...(flaggedCount ? [t('idxSummaryFlagged', String(flaggedCount))] : []),
        ].join(' ')
      : '';
    const unchecked = take.length > 0 && !take.some((u) => checks.has(u));
    checkHint.hidden = !reason || !unchecked;
    // Another list: the last check's outcome is not about it (a check under way says its own progress).
    if (unchecked && !checking) say(checkStatus, '');
    const checkNote = (u: string) => {
      const c = checks.get(u);
      if (!c || c.verdict === 'ok') return '';
      return c.detail ? `${t(`idxCheck_${c.verdict}`)}: ${c.detail}` : t(`idxCheck_${c.verdict}`);
    };
    const mapNote = (u: string) => {
      const m = marks.get(u);
      if (!m) return '';
      return m.mark === 'other' ? t('idxNoteListedAs', m.listed) : t('idxNoteUnlisted');
    };
    const notes = take.map((u) =>
      [out.has(u) && t('idxNoteOutside'), rec.has(u) && t('idxNoteRecent'), checkNote(u), mapNote(u)]
        .filter(Boolean)
        .join('; '),
    );
    const noted = notes.some(Boolean);
    const cells = (url: string, note: string) => [el('td', {}, url), ...(noted ? [el('td', {}, note)] : [])];
    table.replaceChildren(
      ...(take.length
        ? [el('tr', {}, el('th', {}, t('idxColUrl')), ...(noted ? [el('th', {}, t('idxColNote'))] : []))]
        : []),
      ...take.map((u, i) => el('tr', {}, ...cells(u, notes[i] ?? ''))),
    );
    drawStart();
  }

  /** FR-IDX-2b: the URLs among `urls` the check flagged — not worth requesting, or not in the sitemap. */
  function flagged(urls: readonly string[]): string[] {
    const bad = new Set([...dead, ...unlisted]);
    return urls.filter((u) => bad.has(u));
  }

  /** FR-IDX-1: the list without `drop` — the URLs one per line, then its invalid lines as they were. */
  function dropFromList(drop: readonly string[]): void {
    const gone = new Set(drop);
    input.value = [...list.urls.filter((u) => !gone.has(u)), ...list.invalid].join('\n');
    onInput();
  }
  function removeFromList(drop: readonly string[]): void {
    if (starting || reading || !drop.length) return;
    dropFromList(drop);
  }

  /**
   * FR-IDX-2b: asks each site (once the hosts are granted) about the URLs given, and reads the sitemap
   * of `site` (the property's site, when a URL is on it); the notes follow every answer. Stop ends it,
   * what was answered stays.
   */
  async function runCheck(urls: string[], granted: Promise<boolean>, site: string | null): Promise<void> {
    const ctrl = new AbortController();
    checking = ctrl;
    drawStart();
    say(checkStatus, t('idxChecking', '0', String(urls.length)), 'info');
    try {
      const ok = await granted;
      if (ctrl.signal.aborted) return; // stopped while the browser asked
      if (!ok) {
        say(checkStatus, t('idxCheckDenied'), 'warning');
        return;
      }
      for (const u of urls) {
        checks.delete(u);
        marks.delete(u);
      }
      drawNotes();
      let done = 0;
      let mapRead = false;
      const [, map] = await Promise.all([
        checkUrls(
          urls,
          (url, check) => {
            checks.set(url, check);
            say(checkStatus, t('idxChecking', String(++done), String(urls.length)), 'info');
            drawNotes();
          },
          undefined,
          ctrl.signal,
        ).then(() => {
          // The pages are answered; the sitemap may still be read (up to five files).
          if (site && !mapRead && !ctrl.signal.aborted) say(checkStatus, t('idxSitemapReading'), 'info');
        }),
        site
          ? readSiteSitemap(site, undefined, ctrl.signal).finally(() => {
              mapRead = true;
            })
          : undefined,
      ]);
      if (ctrl.signal.aborted) return;
      let mapText = '';
      if (site && map?.ok) {
        for (const u of urls) {
          const m = sitemapMark(site, map.urls, u);
          if (m) marks.set(u, m);
        }
        mapText = t('idxSitemapRead', map.source, String(map.urls.size));
      } else if (map && !map.ok) {
        mapText = map.why === 'none' ? t('idxSitemapNone') : t('idxSitemapPartial', map.source);
      }
      drawNotes();
      const bad = urls.filter((u) => NOT_WORTH.has(checks.get(u)?.verdict ?? 'ok')).length;
      const unsure = urls.filter((u) => {
        const v = checks.get(u)?.verdict;
        return v === 'timeout' || v === 'http_status';
      }).length;
      const off = urls.filter((u) => marks.has(u)).length;
      say(
        checkStatus,
        [t('idxChecked', String(urls.length), String(bad), String(unsure)), mapText].filter(Boolean).join(' '),
        bad || off ? 'warning' : 'success',
      );
    } catch (e) {
      say(checkStatus, '');
      showError(e instanceof Error ? e.message : String(e));
    } finally {
      if (checking === ctrl) checking = null;
      drawStart();
    }
  }

  /** FR-IDX-1: asks the background which URLs are already requested; a later answer wins. */
  let recentTicket = 0;
  function loadRecent(): void {
    const mine = ++recentTicket;
    send({ type: 'IDX_RECENT' }).then(
      ({ urls }) => {
        if (mine !== recentTicket) return;
        recent = new Set(urls);
        drawNotes();
      },
      () => {}, // no answer: nothing is said "already requested" — the user decides as before
    );
  }

  /**
   * FR-IDX-3, ADR-0009 p. 8: the tab checked now → the job for its property → IDX_RUN in that tab. Once
   * the job exists its URLs leave the list, whatever the run says: a second Start would request them
   * again; a job that did not start goes on by Continue in Jobs.
   */
  async function startJob(confirmed: string | null): Promise<void> {
    const { take, over: rest } = takeUrls(parseUrlList(input.value).urls);
    // `confirmed`: what the user saw when pressing — a probe answered meanwhile (or while the Start
    // dialog was open) may show another property already.
    if (!take.length || !confirmed) return;
    error.hidden = true;
    started.hidden = true;
    // This probe is the newest when it starts; one started later is newer still and is the one shown.
    const mine = ++probeTicket;
    let tab: GscTab;
    try {
      tab = await probeTab();
    } catch (e) {
      if (mine === probeTicket) showTab(null, e);
      else showError(tabErrorText(e));
      return;
    }
    if (mine === probeTicket) showTab(tab);
    if (tab.resource !== confirmed) {
      // Another property than the one shown at the press: the user sees it before any job is made for it.
      showError(t('idxTabChanged', tab.resource));
      return;
    }
    // FR-IDX-2a / ADR-0010: the reason goes with the job only as the user left it ticked — and only for
    // the property whose reason page gave the list (its fix is validated there).
    const withReason = reason && reasonCheck.checked ? { reason } : {};
    if (withReason.reason && reasonFrom && reasonFrom !== tab.resource) {
      showError(t('idxReasonOther', reasonFrom));
      return;
    }
    const { jobId } = await send({
      type: 'JOB_CREATE',
      kind: 'indexing',
      inputs: take,
      resource: tab.resource,
      ...withReason,
    });
    input.value = rest.join('\n');
    onInput();
    try {
      await runInTab(tab.tabId, jobId);
      showStarted(t('idxStarted'), 'success');
      openJobs(jobId); // FR-IDX-3: the job's live report; the note stays here for the way back
    } catch (e) {
      showStarted(t('idxNotStarted', tabErrorText(e)), 'warning');
    }
  }

  /**
   * FR-IDX-2b, at Start: the job's URLs the check flagged are asked about first — without them, all, or
   * nothing. Without them and nothing left: no job (a reason list — its page validates the fix).
   */
  async function askFlagged(): Promise<boolean> {
    const { take } = takeUrls(list.urls);
    const deadIn = take.filter((u) => dead.includes(u));
    const unlistedIn = take.filter((u) => unlisted.includes(u));
    if (!deadIn.length && !unlistedIn.length) return true;
    const answer = await chooseWarning(document.body, {
      title: t('idxStartFlaggedTitle'),
      intro: t('idxStartFlaggedIntro'),
      items: [
        ...(deadIn.length ? [t('idxStartFlaggedDead', String(deadIn.length))] : []),
        ...(unlistedIn.length ? [t('idxStartFlaggedUnlisted', String(unlistedIn.length))] : []),
      ],
      confirm: t('idxStartWithout'),
      alternative: t('idxStartAll'),
    });
    if (answer === null) return false;
    if (answer === 'alternative') return true;
    const hadReason = reason !== null;
    dropFromList([...deadIn, ...unlistedIn]);
    if (list.urls.length) return true;
    if (hadReason) say(checkStatus, t('idxCheckAllDead'), 'info');
    return false;
  }

  /** FR-IDX-2: the URLs found that contain the filter text and none of the excluded parts (space-separated). */
  const matching = () => {
    const part = filter.value.trim();
    const not = exclude.value.split(/\s+/).filter(Boolean);
    return (loaded?.urls ?? []).filter((u) => (!part || u.includes(part)) && !not.some((x) => u.includes(x)));
  };

  function drawFound(): void {
    const r = loaded;
    if (!r) {
      found.replaceChildren();
      setTone(found);
      foundBox.hidden = true;
      fileErrors.hidden = true;
      matchCount = 0;
      drawStart();
      return;
    }
    const list = matching();
    found.replaceChildren(
      t('idxFound', String(r.urls.length), String(list.length)),
      ...(r.errors.length ? [el('br'), t('idxFileErrors', String(r.errors.length))] : []),
      ...(r.truncated ? [el('br'), t('idxTruncated', String(r.urls.length))] : []),
      ...(r.invalid.length ? [el('br'), t('idxLocInvalid', r.invalid.slice(0, 20).join(' '))] : []),
    );
    // §8: the outcome of the load — found, or found nothing / with losses (a warning).
    const lossy = r.urls.length === 0 || r.errors.length > 0 || r.truncated || r.invalid.length > 0;
    setTone(found, lossy ? 'warning' : 'success');
    foundBox.hidden = r.urls.length === 0;
    matchCount = list.length;
    drawStart();
    fileErrors.replaceChildren(
      ...r.errors
        .slice(0, ERRORS_SHOWN)
        .map((e) => el('li', {}, `${e.url} — ${t(`idxErr_${e.error}`, e.detail ?? '')}`)),
      ...(r.errors.length > ERRORS_SHOWN
        ? [el('li', {}, t('idxErrMore', String(r.errors.length - ERRORS_SHOWN)))]
        : []),
    );
    fileErrors.hidden = r.errors.length === 0;
  }

  /** Clears what the last load showed (a new address, a new load). */
  function forgetLoad(): void {
    loadTicket++;
    stopLoad?.abort(); // an older load asks no more files
    stopLoad = null;
    loaded = null;
    loadStatus.textContent = '';
    loadButton.disabled = false;
    stopButton.hidden = true;
    drawFound();
  }

  /** The other sitemaps found: a press puts that address in the field and loads it (as Load does). */
  function drawMore(addresses: readonly string[]): void {
    moreBox.hidden = addresses.length === 0;
    moreBox.replaceChildren(
      ...(addresses.length
        ? [
            el('p', { class: 'muted' }, t('idxFindMore')),
            el(
              'div',
              { class: 'actions' },
              ...addresses.map((address) => {
                const b = el('button', { type: 'button', class: 'btn btn--sm btn--ghost' }, address);
                b.addEventListener('click', () => {
                  forgetLoad();
                  sitemap.value = address;
                  loadButton.click(); // within this press: the browser may ask for the origin
                });
                return b;
              }),
            ),
          ]
        : []),
    );
  }

  /**
   * FR-IDX-2 «Finding the address»: robots.txt, then /sitemap.xml (findSitemaps); the first address found
   * is loaded, the others are offered. Stop and a new address end it as they end a load.
   */
  async function find(host: string, granted: Promise<boolean>): Promise<void> {
    const mine = loadTicket;
    const stop = new AbortController();
    stopLoad = stop;
    finding = true;
    drawStart();
    loadButton.disabled = true;
    stopButton.hidden = false;
    loadStatus.textContent = t('idxFinding');
    let handed = false;
    try {
      const ok = await granted;
      if (mine !== loadTicket) return;
      if (!ok) {
        loadStatus.textContent = '';
        showError(t('idxDenied', siteOrigins(host)[0]));
        return;
      }
      const found = await findSitemaps(host, undefined, stop.signal);
      if (mine !== loadTicket || !found) return;
      const [first, ...rest] = found;
      const origin = first ? sitemapOrigin(first) : null;
      if (!first || !origin) {
        loadStatus.textContent = t('idxFindNone', host);
        return;
      }
      sitemap.value = first;
      drawMore(rest);
      handed = true;
      // The origin is one of the two just granted: the load asks nothing more.
      void load(first, origin, Promise.resolve(true));
    } catch (e) {
      if (mine !== loadTicket) return;
      loadStatus.textContent = '';
      showError(e instanceof Error ? e.message : String(e));
    } finally {
      finding = false;
      if (mine === loadTicket && !handed) {
        loadButton.disabled = false;
        stopButton.hidden = true;
      }
      drawStart();
    }
  }

  async function load(address: string, origin: string, granted: Promise<boolean>): Promise<void> {
    const mine = loadTicket;
    const stop = new AbortController();
    stopLoad = stop;
    // Disabling drops the focus to the page in Chromium: it comes back here if nothing else took it.
    const focused = document.activeElement === loadButton;
    loadButton.disabled = true;
    stopButton.hidden = false;
    loadStatus.textContent = t('idxLoading');
    try {
      const ok = await granted;
      if (mine !== loadTicket) return; // another address meanwhile: this one is not read
      if (!ok) {
        loadStatus.textContent = '';
        showError(t('idxDenied', origin));
        return;
      }
      const r = await loadSitemap(address, undefined, stop.signal);
      if (mine !== loadTicket) return;
      loaded = r;
      loadStatus.textContent = '';
      drawFound();
    } catch (e) {
      if (mine !== loadTicket) return;
      loadStatus.textContent = '';
      showError(e instanceof Error ? e.message : String(e));
    } finally {
      if (mine === loadTicket) {
        loadButton.disabled = false;
        stopButton.hidden = true;
        const lost = !document.activeElement || document.activeElement === document.body;
        if (focused && lost) loadButton.focus();
      }
    }
  }

  input.addEventListener('input', onInput);
  // FR-IDX-1: empties the list (its reason goes with it); locked while Start works or a file is read.
  clearButton.addEventListener('click', () => {
    if (starting || reading) return;
    input.value = '';
    onInput();
    input.focus();
  });
  fileButton.addEventListener('click', () => {
    // Disabled while locked; the guard is for a click already queued.
    if (!starting) file.click();
  });
  file.addEventListener('change', () => {
    const f = file.files?.[0];
    if (!f || starting || reading) return;
    reading = true;
    drawStart();
    error.hidden = true;
    // FR-IDX-1: a file past the limit is not read at all; a file error leaves the list as it was.
    (f.size > FILE_LIMITS.fileBytes
      ? Promise.reject(new UrlFileError('file_too_big'))
      : f.arrayBuffer().then((b) => readUrlFile(new Uint8Array(b), /\.csv$/i.test(f.name) || f.type === 'text/csv'))
    )
      .then(
        (read) => {
          input.value = read.text;
          // FR-IDX-2a: a GSC export of a known reason brings it; any other file leaves the list without one.
          useReason(read.reason);
          onInput();
        },
        (e: unknown) =>
          showError(e instanceof UrlFileError ? t(`idxFileErr_${e.code}`) : e instanceof Error ? e.message : String(e)),
      )
      .finally(() => {
        file.value = '';
        reading = false;
        drawStart();
      });
  });

  /** A new source of the list sets its reason, ticked (FR-IDX-2a). */
  function useReason(key: ReasonKey | null, from: string | null = null): void {
    reason = key;
    reasonFrom = from;
    reasonCheck.checked = true;
  }
  // FR-IDX-2a: the reason page's table replaces the list, as a file does; nothing on the page is touched.
  // The tab is asked again at the press: it may have moved on since it was shown (Codex 01a2710e).
  reasonButton.addEventListener('click', () => {
    const confirmed = shown;
    if (!shownTab?.reason || !confirmed || starting || reading) return;
    reading = true;
    drawStart();
    error.hidden = true;
    const mine = ++probeTicket;
    (async () => {
      let tab: GscTab;
      try {
        tab = await probeTab();
      } catch (e) {
        // As at Start: the panel shows the tab as it is now (or says why there is none).
        if (mine === probeTicket) showTab(null, e);
        else showError(tabErrorText(e));
        return;
      }
      if (mine === probeTicket) showTab(tab);
      if (tab.resource !== confirmed) return showError(t('idxTabChanged', tab.resource));
      if (!tab.reason) throw new Error('not_reason_page');
      const r = await readReason(tab.tabId);
      // The page read must still be the one probed: same property, same reason.
      if (r.resource !== tab.resource || r.reason !== tab.reason) throw new Error('not_reason_page');
      // The tab asked again meanwhile (every probe takes a ticket; still asking, or showing another tab,
      // property or reason): the answer is late — the list stays and the user presses again.
      if (mine !== probeTicket) return showError(t('idxReasonLate'));
      input.value = r.urls.join('\n');
      useReason(r.reason, r.resource);
      onInput();
    })()
      .catch((e: unknown) => showError(tabErrorText(e)))
      .finally(() => {
        reading = false;
        drawStart();
      });
  });

  sitemap.addEventListener('input', forgetLoad);
  loadButton.addEventListener('click', () => {
    const address = sitemap.value.trim();
    const origin = sitemapOrigin(address);
    error.hidden = true;
    if (!origin) {
      showError(t('idxNotHttps'));
      sitemap.focus();
      return;
    }
    forgetLoad();
    // The first thing the click does: browsers grant a host only within the user's gesture (no await before).
    let granted: Promise<boolean>;
    try {
      granted = browser.permissions.request({ origins: [`${origin}/*`] });
    } catch (e) {
      granted = Promise.reject(e);
    }
    void load(address, origin, granted);
  });
  // The load's answer becomes void (its ticket), no more files are asked; the address stays.
  findButton.addEventListener('click', () => {
    const host = shown ? siteHost(shown) : null;
    if (!host || finding) return;
    error.hidden = true;
    forgetLoad();
    drawMore([]);
    // The first thing the click does: browsers grant a host only within the user's gesture (no await before).
    let granted: Promise<boolean>;
    try {
      granted = browser.permissions.request({ origins: siteOrigins(host).map((o) => `${o}/*`) });
    } catch (e) {
      granted = Promise.reject(e);
    }
    void find(host, granted);
  });
  stopButton.addEventListener('click', () => {
    forgetLoad();
    loadStatus.textContent = t('idxLoadStopped');
    loadButton.focus();
  });
  filter.addEventListener('input', drawFound);
  exclude.addEventListener('input', drawFound);
  start.addEventListener('click', () => {
    if (starting) return;
    // Disabling drops the focus to the page in Chromium: it comes back if nothing else took it — to the
    // list when Start stays off (its URLs went into the job).
    const focused = document.activeElement === start;
    const pressed = shown;
    starting = true;
    // The list stays what Start read until the job takes its URLs out of it (locked by drawStart).
    drawStart();
    askFlagged()
      .then((go) => (go ? startJob(pressed) : undefined))
      .catch((e: unknown) => showError(e instanceof Error ? e.message : String(e)))
      .finally(() => {
        starting = false;
        drawStart();
        const lost = !document.activeElement || document.activeElement === document.body;
        if (focused && lost) (start.disabled ? input : start).focus();
      });
  });
  // The active tab can change while the panel stays open: its property is asked for again. Updates of
  // background tabs are not this panel's concern.
  browser.tabs.onActivated.addListener(probe);
  browser.tabs.onUpdated.addListener((_id, _change, tab) => {
    if (tab.active) probe();
  });
  window.addEventListener('focus', probe);
  // FR-IDX-1: jobs changed (a URL requested, a job made or deleted) — "already requested" follows them.
  // FR-IDX-3: a GSC page's script has started (IDX_READY): the active tab may be that page.
  browser.runtime.onMessage.addListener((message: unknown) => {
    const type = (message as PanelEvent | { type: 'IDX_READY' } | null)?.type;
    if (type === 'JOBS_CHANGED') loadRecent();
    else if (type === 'IDX_READY') probe();
  });
  // FR-IDX-3: once the tab has loaded, IDX_READY (or the load itself) makes the panel ask it again.
  reloadButton.addEventListener('click', () => {
    browser.tabs
      .query({ active: true, currentWindow: true })
      .then(([tab]) => (tab?.id === undefined ? undefined : browser.tabs.reload(tab.id)))
      .catch((e: unknown) => showError(e instanceof Error ? e.message : String(e)));
  });
  jobsButton.addEventListener('click', () => openJobs());
  outsideNote.button.addEventListener('click', () => removeFromList(outside));
  recentNote.button.addEventListener('click', () => removeFromList(already));
  // FR-IDX-2b: a reason list with nothing left has no job, so no fix validation — the page's own does it.
  const removeFlagged = (drop: () => readonly string[]) => () => {
    const hadReason = reason !== null;
    removeFromList(drop());
    if (hadReason && !list.urls.length) say(checkStatus, t('idxCheckAllDead'), 'info');
  };
  deadNote.button.addEventListener(
    'click',
    removeFlagged(() => dead),
  );
  unlistedNote.button.addEventListener(
    'click',
    removeFlagged(() => unlisted),
  );
  checkButton.addEventListener('click', () => {
    const property = shown;
    if (!property || checking || starting || reading) return;
    const urls = takeUrls(list.urls).take.filter((u) => inProperty(property, u) && checkHost(u));
    error.hidden = true;
    if (!urls.length) {
      say(checkStatus, t('idxCheckNone'), 'warning');
      return;
    }
    // The site's sitemap is read when a URL is on the property's site; its two origins join the prompt.
    const host = siteHost(property);
    const site = host && urls.some((u) => onSite(host, u)) ? host : null;
    const origins = [...new Set([...checkPatterns(urls), ...(site ? siteOrigins(site).map((o) => `${o}/*`) : [])])];
    // The first thing the click does: browsers grant a host only within the user's gesture (no await before).
    let granted: Promise<boolean>;
    try {
      granted = browser.permissions.request({ origins });
    } catch (e) {
      granted = Promise.reject(e);
    }
    void runCheck(urls, granted, site);
  });
  checkStop.addEventListener('click', () => {
    checking?.abort();
    checking = null;
    say(checkStatus, t('idxCheckStopped'), 'info');
    drawStart();
    checkButton.focus();
  });
  addButton.addEventListener('click', () => {
    const list = matching();
    if (!list.length || starting || reading) return;
    const text = input.value.trimEnd();
    input.value = `${text ? `${text}\n` : ''}${list.join('\n')}`;
    onInput();
    input.focus();
  });

  root.append(
    error,
    el(
      'fieldset',
      { class: 'fieldset-group' },
      el('legend', {}, ...withIcon('web-scan', t('idxTitle'))),
      el('label', { for: 'idx-input', class: 'field-label' }, t('idxInput')),
      input,
      file,
      parsed,
      el('div', { class: 'actions' }, fileButton, reasonButton, clearButton),
    ),
    el(
      'fieldset',
      { class: 'fieldset-group' },
      el('legend', {}, ...withIcon('target', t('idxSitemapTitle'))),
      el('label', { for: 'idx-sitemap', class: 'field-label' }, t('idxSitemap')),
      sitemap,
      el('p', { class: 'muted', id: 'idx-sitemap-hint' }, t('idxSitemapHint')),
      el('div', { class: 'actions' }, loadButton, findButton, stopButton),
      moreBox,
      loadStatus,
      found,
      fileErrors,
      foundBox,
    ),
    el(
      'fieldset',
      { class: 'fieldset-group' },
      el('legend', {}, ...withIcon('eye', t('idxPreview'))),
      summary,
      reasonBox,
      over,
      outsideNote.box,
      recentNote.box,
      deadNote.box,
      unlistedNote.box,
      checkHint,
      el('div', { class: 'actions' }, checkButton, checkStop),
      checkStatus,
      tableWrap,
      tabStatus,
      el('div', { class: 'actions' }, start, reloadButton),
      started,
    ),
  );
  onInput();
  probe();
  loadRecent();
}
