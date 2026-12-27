/** "Jobs" tab — FR-JOB-1 list with controls, FR-JOB-3 CSV export, FR-JOB-6 storage-full banner, §8 banners for blocked items. */

import { csvFileName, toCsv } from '@shared/csv';
import { el } from '@shared/dom';
import { t } from '@shared/i18n';
import { type IconName, withIcon } from '@shared/icons';
import type { DomainResult } from '@shared/jobs/domain-result';
import { isFinished, lastReason } from '@shared/jobs/state';
import {
  BLOCKED,
  ERROR_FINAL,
  IN_PROGRESS,
  type Item,
  type ItemStatus,
  type JobKind,
  jobGoogle,
  jobResource,
  RUNNABLE,
  type UnknownAction,
} from '@shared/jobs/types';
import {
  JOB_CANCELLED,
  JOB_CHANGED,
  JOB_FINISHED,
  JOB_GONE,
  JOB_NO_GOOGLE,
  JOB_REQUESTING,
  type JobSummary,
  send,
} from '@shared/messaging';
import { decodePair } from '@shared/sitemaps';
import { signIn } from './connections';
import { COPIED_MS, copyable } from './copy';
import { confirmWarning } from './dialog';
import { createDrawer } from './drawer';
import { continueIndexing, continueValidation, tabErrorText } from './gsc-tab';
import { say } from './note';
import { createSelector } from './selector';

const str = (v: unknown): string => (v === undefined || v === null ? '' : String(v));

/** A job action the background refused, in the user's words (NFR-I18N); anything else as it came. */
function jobErrorText(e: unknown): string {
  const message = e instanceof Error ? e.message : String(e);
  if (message === JOB_CANCELLED) return t('jobErrCancelled');
  if (message === JOB_GONE) return t('jobErrGone');
  if (message === JOB_REQUESTING) return t('jobErrRequesting');
  if (message === JOB_CHANGED) return t('jobErrChanged');
  if (message === JOB_NO_GOOGLE) return t('jobErrNoGoogle');
  if (message === JOB_FINISHED) return t('jobErrFinished');
  return message;
}

/**
 * FR-IDX-10: Continue — an indexing job through the GSC tab of its property (ADR-0009 p. 8), the others by
 * their control alone. A refusal of the tab comes back in words; the background's own codes stay codes.
 */
async function resume(job: JobSummary): Promise<void> {
  // FR-IDX-12: every URL is done and the validation is due — Continue is that step, never a URL run.
  if (job.validation?.state === 'due') {
    try {
      await continueValidation(job);
    } catch (e) {
      throw new Error(tabErrorText(e, jobResource(job) ?? ''));
    }
    return;
  }
  // Its loop still holds the session (paused while Google answers a click): it goes on in its own tab.
  // Nothing left to request (the last URL failed): only the pause is lifted. Neither needs this tab.
  if (job.kind !== 'indexing' || job.live || !job.counts.queued) {
    await send({ type: 'JOB_CONTROL', jobId: job.id, control: 'active' });
    return;
  }
  try {
    await continueIndexing(job);
  } catch (e) {
    throw new Error(tabErrorText(e, jobResource(job) ?? ''));
  }
}

/** ADR-0009 p. 8: an active indexing job with URLs left and no session has no loop — it waits for Continue. */
const idleJob = (job: JobSummary) =>
  job.kind === 'indexing' &&
  job.control === 'active' &&
  job.state === 'running' &&
  !job.live &&
  job.validation?.state !== 'requesting';
/** FR-IDX-12: a validation the user's Continue runs (the job not cancelled; active, paused or interrupted). */
const validationDue = (job: JobSummary) => job.validation?.state === 'due' && job.control !== 'cancelled';
/** FR-JOB-1 "Cancel selected": an item the job would cancel (the background also skips busy ones). */
const canCancel = (job: JobSummary, i: Item) =>
  job.control !== 'cancelled' && (RUNNABLE.has(i.status) || BLOCKED.has(i.status));
/** FR-JOB-1 "Retry selected": what "Retry errors" takes back, for one item. */
const canRetry = (job: JobSummary, i: Item) =>
  job.control !== 'cancelled' &&
  (job.kind === 'indexing' ? i.status === 'error' || i.status === 'quota' : i.status === 'failed');
const actionable = (job: JobSummary, i: Item) => canCancel(job, i) || canRetry(job, i);

/** The state as the card and the items drawer both say it. */
const stateText = (job: JobSummary) => {
  // Continue presses "Validate fix" in the user's GSC: said whatever the control (Codex 01a27169).
  if (validationDue(job)) return t('jobValidationDue');
  if (job.validation?.state === 'requesting' && job.state === 'running') return t('jobValidationRequesting');
  const dns = waitsAtDns(job);
  if (dns) return t(dns);
  return idleJob(job) ? t('jobIdle') : t(`jobState_${job.state}`);
};

/**
 * FR-JOB-1 / §8 «Ждёт вас»: running, yet every unfinished item waits for the user at DNS (a TXT record by
 * hand, the NS switch) — "Running" would hide that (owner, 2026-12-19). The state itself stays. Named by
 * what they wait for: a job waiting only for NS said "add the DNS records" (live 2026-12-20).
 */
function waitsAtDns(job: JobSummary): 'jobWaitingDns' | 'jobWaitingNs' | 'jobWaitingDnsNs' | null {
  if (job.state !== 'running') return null;
  // Every unfinished item: a URL waiting for a decision is the user's too, but not at DNS (Codex review).
  const open = [...IN_PROGRESS, 'outcome_unknown' as const].reduce((sum, s) => sum + (job.counts[s] ?? 0), 0);
  const records = job.needs?.dns_record ?? 0;
  const ns = job.needs?.name_servers ?? 0;
  if (records + ns === 0 || records + ns !== open) return null;
  return !ns ? 'jobWaitingDns' : !records ? 'jobWaitingNs' : 'jobWaitingDnsNs';
}

/** Validation details: the codes the extension writes, in words; what GSC showed, as it came. */
const VALIDATION_CODES: ReadonlySet<string> = new Set([
  'nothing_requested',
  'validation_recent',
  'tab_closed',
  'no_answer',
  'cancelled',
  'no_dialog',
  'left_page',
  'late',
  'dialog',
  'address',
]);
export function validationDetailText(detail: string): string {
  if (VALIDATION_CODES.has(detail)) return t(`valDetail_${detail}`);
  if (detail.startsWith('not_clicked: '))
    return t('valDetail_not_clicked', validationDetailText(detail.slice('not_clicked: '.length)));
  if (detail.startsWith('dialog: ')) return t('valDetail_dialogText', detail.slice('dialog: '.length));
  if (detail.startsWith('started: ')) return t('valDetail_started', detail.slice('started: '.length));
  if (detail.startsWith('language: ')) return t('valDetail_language', detail.slice('language: '.length));
  // The page check's own words around what GSC showed (Codex 01a27169).
  const buttons = /^buttons: (\d+); ([\s\S]*)$/.exec(detail);
  if (buttons) return t('valDetail_buttons', buttons[1] ?? '', buttons[2] ?? '');
  const other = /^button: ([\s\S]*?); ([\s\S]*)$/.exec(detail);
  if (other) return t('valDetail_button', other[1] ?? '', other[2] ?? '');
  if (detail.startsWith('disabled; ')) return t('valDetail_disabled', detail.slice('disabled; '.length));
  if (detail.startsWith('ui_changed'))
    return t('tabErr_ui_changed', detail.slice('ui_changed'.length).replace(/^:\s*/, ''));
  return detail;
}

const KIND_ICON: Record<JobKind, IconName> = {
  domains: 'web',
  sitemaps: 'target',
  indexing: 'web-scan',
};

/** NFR-PERF: records drawn per step of the items drawer. */
const PORTION = 200;
/** One pass of the progress bar's shimmer; style.css `job-shimmer` runs this long. */
export const SHIMMER_MS = 1600;

const iso = (at: number) => new Date(at).toISOString();
const localTime = (at: number) => new Date(at).toLocaleString();

/** FR-DOM-8, FR-IDX-10: the time of every status change — the item's log, one line per entry (CSV). */
const history = (i: Item, time: (at: number) => string) =>
  i.log.map((e) => `${time(e.at)} ${e.step}: ${e.outcome}${e.detail ? ` — ${e.detail}` : ''}`).join('\n');

/**
 * §8 record title: an http(s) URL, split before the last segment of its path — the start shortens, the
 * end stays; the query and fragment go with the tail. Inside the property `base` it also loses what the
 * heading or the record already says: the scheme and host (as written, port included). The text is
 * kept as written (not re-encoded). Anything else: the whole text, as the head, and no link.
 */
export function shortUrl(text: string, base?: string): { head: string; tail: string; href?: string } {
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return { head: text, tail: '' };
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return { head: text, tail: '' };
  let inside = false;
  if (base?.startsWith('sc-domain:')) {
    inside = url.hostname === base.slice('sc-domain:'.length).toLowerCase();
  } else if (base) {
    // A URL-prefix property matches on a path boundary, as in sitemaps.ts: not "/blog" for "/blogger".
    inside = text.startsWith(base.endsWith('/') ? base : `${base}/`) || text === base;
  }
  // scheme://authority | path | ?query#fragment — on the text as written.
  const from = text.indexOf('//') + 2;
  const at = text.slice(from).search(/[/?#]/);
  const authority = at < 0 ? text.length : from + at;
  const rest = text.slice(authority);
  const q = rest.search(/[?#]/);
  const path = (q < 0 ? rest : rest.slice(0, q)) || (inside ? '/' : '');
  const extra = q < 0 ? '' : rest.slice(q);
  const cut = path.replace(/\/+$/, '').lastIndexOf('/') + 1;
  const prefix = inside ? '' : text.slice(0, authority);
  return { head: prefix + path.slice(0, cut), tail: path.slice(cut) + extra, href: url.href };
}

/** The message for `key`, or '' when the locale has none (`t` falls back to the key itself). */
const known = (key: string) => {
  const m = t(key);
  return m === key ? '' : m;
};

/** One formatter each for the journal: a job may hold 1000 records (NFR-PERF). */
let clock: { time: Intl.DateTimeFormat; day: Intl.DateTimeFormat } | null = null;
const dayOf = (at: number) => new Date(at).toDateString();

/**
 * §8 the drawer's journal: every entry on a line — a short time (the date on the first entry of a day,
 * unless today), the outcome in the user's words (the code when there are none), the error text.
 * Indexing has one step, so its name is left out.
 */
function journal(i: Item): HTMLElement {
  clock ??= {
    time: new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
    day: new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' }),
  };
  const { time, day } = clock;
  const today = dayOf(Date.now());
  let shownDay = today;
  return el(
    'ol',
    { class: 'record__log' },
    ...i.log.map((e) => {
      const d = dayOf(e.at);
      const when = d === shownDay ? time.format(e.at) : `${day.format(e.at)} ${time.format(e.at)}`;
      shownDay = d;
      // "retry" is the engine's after a temporary error (an error entry) or the user's re-queue.
      const code = e.outcome === 'retry' && e.isError ? 'retry_error' : e.outcome;
      const word = known(`itemStatus_${code}`) || known(`logOutcome_${code}`) || e.outcome;
      const what = i.kind === 'indexing' ? word : `${e.step}: ${word}`;
      return el(
        'li',
        { ...(e.isError && { 'data-error': '' }) },
        el('time', { datetime: new Date(e.at).toISOString() }, when),
        ' ',
        what,
        ...(e.detail ? [el('span', { class: 'record__detail' }, ` — ${e.detail}`)] : []),
      );
    }),
  );
}

/**
 * Per-kind view of an item. FR-JOB-3: CSV columns depend on the kind (`header` + `row`); the drawer
 * shows the same data as a record titled by `title` with labelled `details`. Domains and indexing add
 * theirs with M4/M6.
 */
interface KindView {
  header: string[];
  row: (i: Item) => string[];
  title: (i: Item) => string;
  /** The property the title lies in (its scheme and host are not repeated); else the job's own. */
  base?: (i: Item) => string | undefined;
  details: (i: Item) => Detail[];
  /** What the user is to do about the item, first in its record (§8: a manual_dns item); empty — none. */
  hint?: (i: Item) => string;
}

/**
 * A record's labelled value. `copies`: what the user carries elsewhere (§8 «Копирование») — each is
 * shown on its own line with a copy button instead of `value`, which the CSV keeps.
 */
type Detail = [label: string, value: string, copies?: string[]];

function kindView(kind: JobKind): KindView {
  if (kind === 'sitemaps') {
    const yesNo = (v: unknown) => (v === undefined ? '' : t(v ? 'yes' : 'no'));
    const when = (v: unknown) => (typeof v === 'string' && v ? new Date(v).toLocaleString() : '');
    return {
      header: [t('smProperty'), t('smSitemap'), t('smLastSubmitted'), t('smIsPending'), t('smErrors'), t('smWarnings')],
      row: (i) => {
        const { siteUrl, feedpath } = decodePair(i.input);
        const r = i.result;
        return [siteUrl ?? '', feedpath, str(r.lastSubmitted), str(r.isPending), str(r.errors), str(r.warnings)];
      },
      title: (i) => decodePair(i.input).feedpath,
      base: (i) => decodePair(i.input).siteUrl ?? undefined,
      details: (i) => {
        const r = i.result;
        return [
          [t('smProperty'), decodePair(i.input).siteUrl ?? ''],
          [t('smLastSubmitted'), when(r.lastSubmitted)],
          [t('smIsPending'), yesNo(r.isPending)],
          [t('smErrors'), str(r.errors)],
          [t('smWarnings'), str(r.warnings)],
        ];
      },
    };
  }
  if (kind === 'domains') {
    // FR-DOM-8: the TXT value (for adding it by hand), where it went, and why the item waits.
    const fields = (i: Item): Detail[] => {
      const r = i.result as DomainResult;
      // Why it waits stays shown while the item is blocked, failed or cancelled; a done one waits for nothing.
      const open = i.status !== 'done';
      // A zone the job added keeps its pair in the report and CSV, done or not (FR-DOM-9).
      const ns =
        (open && r.reason === 'ns_pending') || (!!r.zoneCreated && r.zoneCreated === r.cf?.zoneId)
          ? (r.nameServers ?? [])
          : [];
      return [
        [t('domTxt'), str(r.txt), typeof r.txt === 'string' && r.txt ? [r.txt] : undefined],
        [t('domCloudflare'), r.cf ? `${r.cf.label} · ${r.cf.zone}` : ''],
        [t('domWait'), open && typeof r.reason === 'string' ? t(`domReason_${r.reason}`) : ''],
        [t('domNameServers'), ns.join(', '), ns],
      ];
    };
    return {
      header: [t('domColDomain'), ...fields({ result: {} } as Item).map(([label]) => label), t('domHistory')],
      row: (i) => [i.input, ...fields(i).map(([, value]) => value), history(i, iso)],
      title: (i) => i.input,
      // §8: a record added by hand — its name and when it is checked next (the CSV has the domain already).
      details: (i) => {
        const manual = i.status === 'manual_dns';
        return [
          ...(manual ? ([[t('domName'), i.input]] as Detail[]) : []),
          ...fields(i),
          ...(manual && i.nextAttemptAt ? ([[t('domNextCheck'), localTime(i.nextAttemptAt)]] as Detail[]) : []),
          [t('domStep'), i.step ?? ''],
        ];
      },
      hint: (i) => (i.status === 'manual_dns' && i.deadlineAt ? t('domManualHint', localTime(i.deadlineAt)) : ''),
    };
  }
  if (kind === 'indexing') {
    // FR-IDX-10: the URL and its journal with times; status, reason and time are the common CSV columns.
    return {
      header: [t('idxColUrl'), t('domHistory')],
      row: (i) => [i.input, history(i, iso)],
      title: (i) => i.input,
      details: () => [],
    };
  }
  return { header: [t('csvInput')], row: (i) => [i.input], title: (i) => i.input, details: () => [] };
}

async function exportCsv(job: JobSummary): Promise<void> {
  const { items } = await send({ type: 'JOB_ITEMS', jobId: job.id });
  const view = kindView(job.kind);
  const csv = toCsv(
    [...view.header, t('csvStatus'), t('csvStep'), t('csvReason'), t('csvUpdated')],
    items.map((i) => [...view.row(i), i.status, i.step ?? '', lastReason(i), new Date(i.updatedAt).toISOString()]),
  );
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  el('a', { href: url, download: csvFileName(job.kind, new Date()) }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export type Variant = 'primary' | 'ghost' | 'danger';

/** A 301-ui button with its icon; stays disabled while its task runs. */
export function button(
  label: string,
  onClick: () => Promise<unknown>,
  variant: Variant = 'ghost',
  glyph?: IconName,
): HTMLButtonElement {
  const b = el(
    'button',
    { type: 'button', class: `btn btn--sm btn--${variant}` },
    ...(glyph ? withIcon(glyph, label) : [label]),
  );
  b.addEventListener('click', () => {
    // Disabling drops the focus to the page in Chromium: it comes back here if nothing else took it.
    const focused = document.activeElement === b;
    b.disabled = true;
    onClick().finally(() => {
      b.disabled = false;
      const lost = !document.activeElement || document.activeElement === document.body;
      if (focused && lost && b.isConnected) b.focus();
    });
  });
  return b;
}

function jobRow(
  job: JobSummary,
  refresh: () => Promise<void>,
  showItems: (job: JobSummary) => void,
  report: (e?: unknown) => void,
): HTMLElement {
  const finished = Object.entries(job.counts)
    .filter(([s]) => !IN_PROGRESS.has(s as ItemStatus) && !BLOCKED.has(s as ItemStatus) && s !== 'outcome_unknown')
    .reduce((sum, [, n]) => sum + (n ?? 0), 0);
  const actions: HTMLElement[] = [];
  const idle = idleJob(job);
  const act = (label: string, glyph: IconName, run: () => Promise<unknown>, variant?: Variant) => {
    const b = button(
      label,
      () =>
        run().then(
          () => {
            report();
            return refresh();
          },
          (e: unknown) => {
            report(e);
            return refresh();
          },
        ),
      variant,
      glyph,
    );
    actions.push(b);
    return b;
  };
  const items = el(
    'button',
    { type: 'button', class: 'btn btn--sm btn--primary', 'data-items': job.id },
    ...withIcon('eye', t('jobItems')),
  );
  items.addEventListener('click', () => showItems(job));
  actions.push(items);
  if (job.state !== 'cancelled' && job.state !== 'done' && job.state !== 'done_with_errors') {
    // FR-IDX-8/9: a paused job (quota too) and an interrupted one go on only by the user's Continue. A job
    // with nothing left to run — interrupted, or waiting only for the user's outcome_unknown decisions
    // (needs_review) — has nothing to continue or pause: a pause would outlive the decisions (FR-JOB-1).
    // An active indexing job with URLs left and no session has no loop either (ADR-0009 p. 8).
    // FR-IDX-12: a due validation goes on only by Continue (whatever the control); one being clicked has
    // nothing to continue or pause — its outcome comes by itself.
    // A paused job whose click goes on (a late Pause) has nothing to continue either (Codex 01a27169).
    const clicking = job.validation?.state === 'requesting';
    if (!clicking && (job.control === 'paused' || job.state === 'interrupted' || idle || validationDue(job)))
      act(t('actionResume'), 'play', () => resume(job));
    else if (!clicking && job.control === 'active' && job.state !== 'needs_review')
      act(t('actionPause'), 'pause', () => send({ type: 'JOB_CONTROL', jobId: job.id, control: 'paused' }));
    act(t('actionCancel'), 'cancel', async () => {
      const go = await confirmWarning(document.body, {
        title: t('jobCancelTitle'),
        items: [t(job.kind === 'indexing' ? 'jobCancelItemsIndexing' : 'jobCancelItems'), t('jobKeepsDone')],
        confirm: t('jobCancelConfirm'),
        dismiss: t('jobCancelKeep'),
        danger: true,
      });
      if (go) await send({ type: 'JOB_CANCEL', jobId: job.id });
    });
  }
  // FR-IDX-12: the user closes the validation — one GSC answered unknown, or a due one not wanted. `seenAt`:
  // the validation as this card showed it (changed since → refused in words).
  const v = job.validation;
  const decide = (action: 'requested' | 'skip', seenAt: number) =>
    send({ type: 'JOB_VALIDATION', jobId: job.id, action, seenAt });
  // The banner of an unknown validation leads here (data-validation-decide).
  if (v?.state === 'outcome_unknown')
    act(t('actionValidationRequested'), 'check', () => decide('requested', v.at)).dataset.validationDecide = job.id;
  if (v?.state === 'outcome_unknown' || (v?.state === 'due' && job.control !== 'cancelled'))
    act(t('actionValidationSkip'), 'cancel', () => decide('skip', v.at), 'ghost');
  // FR-DOM-7: items waiting for DNS are checked at once (the limit stays).
  if ((job.counts.waiting_dns ?? 0) + (job.counts.manual_dns ?? 0) > 0 && job.control !== 'cancelled') {
    act(t('actionCheckNow'), 'refresh', () => send({ type: 'JOB_CHECK_NOW', jobId: job.id }));
  }
  // What JOB_RETRY takes back (FR-IDX-10: indexing errors and quota; outcome_unknown only by hand).
  const retryable =
    job.kind === 'indexing' ? (job.counts.error ?? 0) + (job.counts.quota ?? 0) : (job.counts.failed ?? 0);
  if (retryable > 0 && job.control !== 'cancelled') {
    act(t('actionRetryErrors'), 'refresh', () => send({ type: 'JOB_RETRY', jobId: job.id }));
  }
  actions.push(button(t('actionExportCsv'), () => exportCsv(job), 'ghost', 'download'));
  act(
    t('actionDelete'),
    'trash',
    async () => {
      const go = await confirmWarning(document.body, {
        title: t('jobDeleteTitle'),
        items: [t('jobDeleteItems', String(job.total)), t('jobKeepsDone')],
        confirm: t('actionDelete'),
        danger: true,
      });
      if (go) await send({ type: 'JOB_DELETE', jobId: job.id });
    },
    'danger',
  );

  // FR-JOB-1: the share passed, and the shimmer while the job really runs (its phase from the clock: the
  // list is redrawn on every change, and a restarted animation would jump).
  const fill = el('div', { class: 'job-bar__fill' });
  fill.style.width = `${job.total ? Math.min(100, (finished / job.total) * 100) : 0}%`;
  // A due validation waits for Continue whatever the control (Codex 01a27169): it does not move.
  const moving = job.state === 'running' && !idle && !validationDue(job);
  const bar = el('div', { class: 'job-bar', 'aria-hidden': 'true', ...(moving && { 'data-moving': '' }) }, fill);
  if (moving) bar.style.setProperty('--shimmer-delay', `-${Date.now() % SHIMMER_MS}ms`);

  const created = new Date(job.createdAt);
  // FR-AUTH-7: the Google account the job runs under (its email as of creation).
  const google = jobGoogle(job);
  const account = google ? [' · ', google.email ?? google.sub] : [];
  return el(
    'li',
    { class: 'job card', 'data-state': job.state },
    el(
      'div',
      { class: 'job-head' },
      el('strong', { class: 'with-icon' }, ...withIcon(KIND_ICON[job.kind], t(`jobKind_${job.kind}`))),
      el('time', { datetime: created.toISOString() }, created.toLocaleString()),
    ),
    el(
      'div',
      { class: 'job-state' },
      stateText(job),
      ' · ',
      t('jobProgress', String(finished), String(job.total)),
      ...account,
    ),
    bar,
    ...(job.current ? [el('div', { class: 'job-current' }, t('jobCurrent', job.current))] : []),
    ...(v
      ? [
          el(
            'div',
            { class: 'job-validation', 'data-validation': v.state },
            t(`validation_${v.state}`),
            ...(v.detail ? [' · ', validationDetailText(v.detail)] : []),
          ),
        ]
      : []),
    el('div', { class: 'job-actions' }, ...actions),
  );
}

function tone(status: ItemStatus): 'ok' | 'error' | 'busy' | 'warn' | 'idle' {
  if (ERROR_FINAL.has(status)) return 'error';
  if (status === 'outcome_unknown') return 'warn';
  if (IN_PROGRESS.has(status)) return 'busy';
  if (status === 'done' || status === 'exists' || status === 'requested') return 'ok';
  return 'idle';
}

/**
 * §8 job screen in a drawer: the item records with a status filter. One drawer for the tab; while it is
 * open, list refreshes reload its items in place and keep the filter. Each load takes a ticket; only
 * the latest one may write, so a slow older answer never overwrites a newer one.
 */
function itemsDrawer(fallbackFocus: () => HTMLElement | null, refresh: () => Promise<void>) {
  let job: JobSummary | null = null;
  let items: Item[] = [];
  let ticket = 0;
  let drawing = 0;
  // One opening of one job: a close or a switch starts the next; what an older one started stays there.
  let opening = 0;
  const drawer = createDrawer(() => {
    job = null;
    ticket++;
    drawing++;
    opening++;
    restore = undefined;
    filter.close(); // a menu left open would reappear with the next job
    picked.clear();
    pickNote.textContent = '';
  }, fallbackFocus);
  const filterLabel = el('span', { class: 'field-label', id: 'items-filter-label' }, t('fieldStatus'));
  const filter = createSelector('items-filter-label', () => {
    render();
    drawPick();
  });
  const list = el('div', { class: 'records' });
  const error = el('p', { class: 'error', role: 'alert', hidden: '' });
  const unknown = el('div', { class: 'banners' });

  // FR-JOB-1: the items the user ticked (by id) — the actions take them as the list shows them now.
  const picked = new Set<string>();
  const pickedText = el('span', { role: 'status' });
  const pickNote = el('p', { class: 'muted', role: 'status' });
  const barButton = (label: string, glyph: IconName, onClick: () => void) => {
    const b = el('button', { type: 'button', class: 'btn btn--sm btn--ghost' }, ...withIcon(glyph, label));
    b.addEventListener('click', onClick);
    return b;
  };
  const pickShown = barButton(t('actionSelectAll'), 'check', () => {
    if (!job) return;
    for (const i of shownItems()) if (actionable(job, i)) picked.add(i.id);
    render();
    drawPick();
  });
  const clearPick = barButton(t('actionClearSelection'), 'cancel', () => {
    picked.clear();
    render();
    drawPick();
  });
  const cancelPicked = barButton(t('actionCancelSelected'), 'cancel', () => void onPicked('cancel'));
  const retryPicked = barButton(t('actionRetrySelected'), 'refresh', () => void onPicked('retry'));
  const pickBar = el(
    'div',
    { class: 'job-actions', hidden: '' },
    pickedText,
    pickShown,
    clearPick,
    cancelPicked,
    retryPicked,
  );
  /** A pick action under way: its buttons stay off until it is done. */
  let picking = false;
  /** §8: the filter the next load opens on. */
  let wantFilter: ItemStatus | undefined;

  /**
   * §8 "Copy all TXT": every manual_dns record of the job (not only those the filter shows), one line of a
   * zone file each — for a DNS host that takes a list or a zone import.
   */
  const manualLines = () =>
    items
      .filter((i) => i.status === 'manual_dns' && typeof i.result.txt === 'string' && i.result.txt)
      .map((i) => `${i.input}. IN TXT "${i.result.txt as string}"`);
  const copyAll = el(
    'button',
    { type: 'button', class: 'btn btn--sm btn--ghost' },
    ...withIcon('copy', t('actionCopyAllTxt')),
  );
  let copiedTimer: ReturnType<typeof setTimeout> | undefined;
  copyAll.addEventListener('click', async () => {
    clearTimeout(copiedTimer);
    // As copyButton (§8 «Копирование»): a check on success; a refusal says so and keeps the copy icon.
    try {
      await navigator.clipboard.writeText(manualLines().join('\n'));
      copyAll.replaceChildren(...withIcon('check', t('copyDone')));
      copyAll.dataset.copied = 'ok';
    } catch {
      copyAll.replaceChildren(...withIcon('copy', t('copyFailed')));
      copyAll.dataset.copied = 'error';
    }
    copiedTimer = setTimeout(() => {
      copyAll.replaceChildren(...withIcon('copy', t('actionCopyAllTxt')));
      delete copyAll.dataset.copied;
    }, COPIED_MS);
  });
  const copyBar = el('div', { class: 'job-actions', hidden: '' }, copyAll);
  function drawCopyAll(): void {
    copyBar.hidden = job?.kind !== 'domains' || manualLines().length === 0;
  }

  drawer.body.append(
    el('div', { class: 'field field--inline' }, filterLabel, filter.root),
    error,
    unknown,
    copyBar,
    pickBar,
    pickNote,
    list,
  );
  drawer.footer.append(
    button(t('actionExportCsv'), () => (job ? exportCsv(job) : Promise.resolve()), 'ghost', 'download'),
  );

  // NFR-A11Y: a redraw replaces the decision buttons. The one focused (or just pressed: pressing disables
  // it, which drops the focus) is found again by its key; if its URL is decided, the next URL's gets it.
  // A bar button's key names the URLs it stands for: when they change, focus never lands on the new one.
  interface Want {
    key: string;
    /** `seq` of the record it was in (-1: the bar) — "next" is the first undecided record after it. */
    seq: number;
  }
  let restore: Want | undefined;
  /** The item whose title link had the focus when a redraw removed it: it gets the focus back. */
  let linkWant: string | undefined;
  /** The same for an item's tick (FR-JOB-1). */
  let pickWant: string | undefined;
  const focusedWant = (): Want | undefined => {
    const a = document.activeElement;
    if (!(a instanceof HTMLElement) || !drawer.body.contains(a) || !a.dataset.key) return undefined;
    return { key: a.dataset.key, seq: Number(a.closest<HTMLElement>('[data-seq]')?.dataset.seq ?? -1) };
  };
  /** The focus left with a redrawn element: on the page itself, or outside the drawer. */
  const adrift = () => {
    const a = document.activeElement;
    return !(a instanceof HTMLElement) || a === document.body || !drawer.root.contains(a);
  };
  const byKey = (scope: HTMLElement, key: string) =>
    [...scope.querySelectorAll<HTMLElement>('[data-key]')].find((b) => b.dataset.key === key);

  /**
   * FR-IDX-7: the user's decision on outcome_unknown URLs after checking them in GSC — one URL, or all
   * those shown in the bar: always the URLs the user saw, as they saw them (`seen`), never "every such
   * URL now" (a break meanwhile may add one nobody checked). "Request again" never for a cancelled job.
   */
  const decisions = (targets: Item[], all: boolean): HTMLButtonElement[] => {
    const itemIds = targets.map((i) => i.id);
    const seen = Object.fromEntries(targets.map((i) => [i.id, i.updatedAt]));
    const seq = all ? -1 : (targets[0]?.seq ?? -1);
    const decide = (action: UnknownAction, key: string) => async () => {
      if (!job) return;
      const mine = opening;
      const want = { key, seq };
      error.hidden = true;
      restore = want;
      try {
        await send({ type: 'JOB_UNKNOWN', jobId: job.id, action, itemIds, seen });
        await refresh();
      } catch (e) {
        if (restore === want) restore = undefined;
        if (mine !== opening) return; // closed or switched meanwhile: not this opening's message
        error.textContent = jobErrorText(e);
        error.hidden = false;
      }
    };
    const make = (action: UnknownAction, label: string, glyph: IconName) => {
      // The URLs and their versions: a URL that broke again is a new outcome, never the button focused before.
      const what = targets.map((i) => `${i.id}@${i.updatedAt}`).join(',');
      const key = all ? `all:${what}:${action}` : `${what}:${action}`;
      const b = button(t(label), decide(action, key), 'ghost', glyph);
      b.dataset.key = key;
      return b;
    };
    return [
      make('requested', all ? 'unknownAllRequested' : 'unknownRequested', 'check'),
      ...(job?.control === 'cancelled' ? [] : [make('retry', all ? 'unknownAllRetry' : 'unknownRetry', 'refresh')]),
      make('skip', all ? 'unknownAllSkip' : 'unknownSkip', 'cancel'),
    ];
  };
  // The bar is redrawn only when the URLs it stands for change: a progress refresh keeps its focus.
  let unknownShown = '';
  const drawUnknown = () => {
    // FR-IDX-7: "all" is the URLs the user saw — under a filter that hides them, there is no bar.
    const listed = !filter.value || filter.value === 'outcome_unknown';
    const open = listed ? items.filter((i) => i.status === 'outcome_unknown') : [];
    const key = open.length
      ? `${job?.id}:${job?.control === 'cancelled'}:${open.map((i) => `${i.id}@${i.updatedAt}`).join(',')}`
      : '';
    if (key === unknownShown) return;
    unknownShown = key;
    unknown.replaceChildren(
      ...(open.length
        ? [
            el(
              'div',
              { class: 'banner banner--action' },
              el('span', { role: 'status' }, t('unknownBanner', String(open.length))),
              ...decisions(open, true),
            ),
          ]
        : []),
    );
  };

  /** The records the status filter lets through. */
  const shownItems = () => (filter.value ? items.filter((i) => i.status === filter.value) : items);

  /** FR-JOB-1: the pick bar — what is ticked (and hidden by the filter), which actions it allows. */
  function drawPick(): void {
    const j = job;
    if (!j) return;
    // A ticked item that left (done meanwhile, gone) is no longer picked.
    for (const id of [...picked]) {
      const i = items.find((x) => x.id === id);
      if (!i || !actionable(j, i)) picked.delete(id);
    }
    const any = items.some((i) => actionable(j, i));
    pickBar.hidden = !any;
    const sel = items.filter((i) => picked.has(i.id));
    const visible = new Set(shownItems().map((i) => i.id));
    const hidden = sel.filter((i) => !visible.has(i.id)).length;
    pickedText.textContent = hidden
      ? t('itemsPickedHidden', String(sel.length), String(hidden))
      : t('itemsPicked', String(sel.length));
    cancelPicked.disabled = picking || !sel.some((i) => canCancel(j, i));
    retryPicked.disabled = picking || !sel.some((i) => canRetry(j, i));
    clearPick.disabled = picking || sel.length === 0;
    pickShown.disabled = picking || !shownItems().some((i) => actionable(j, i) && !picked.has(i.id));
  }

  /**
   * FR-JOB-1: "Cancel selected" (after the dialog) / "Retry selected" — the ticked items as the list
   * shows them at the press (`seen`): one changed since is left as it is by the background.
   */
  async function onPicked(kind: 'cancel' | 'retry'): Promise<void> {
    const j = job;
    if (!j || picking) return;
    const mine = opening;
    const targets = items.filter((i) => picked.has(i.id) && (kind === 'cancel' ? canCancel(j, i) : canRetry(j, i)));
    if (!targets.length) return;
    picking = true;
    drawPick();
    try {
      if (kind === 'cancel') {
        const go = await confirmWarning(document.body, {
          title: t('itemsCancelTitle', String(targets.length)),
          items: [t(j.kind === 'indexing' ? 'itemsCancelItemsIndexing' : 'itemsCancelItems'), t('jobKeepsDone')],
          confirm: t('actionCancelSelected'),
          dismiss: t('jobCancelKeep'),
          danger: true,
        });
        if (!go || mine !== opening) return;
      }
      const itemIds = targets.map((i) => i.id);
      const seen = Object.fromEntries(targets.map((i) => [i.id, i.updatedAt]));
      const n =
        kind === 'cancel'
          ? (await send({ type: 'JOB_ITEMS_CANCEL', jobId: j.id, itemIds, seen })).cancelled
          : (await send({ type: 'JOB_RETRY', jobId: j.id, itemIds, seen })).retried;
      if (mine !== opening) return;
      for (const id of itemIds) picked.delete(id);
      error.hidden = true;
      // §8: all of them — a success; some changed meanwhile — a warning that says how many.
      say(
        pickNote,
        t(kind === 'cancel' ? 'itemsCancelled' : 'itemsRetried', String(n), String(itemIds.length)),
        n === itemIds.length ? 'success' : 'warning',
      );
      await refresh();
    } catch (e) {
      if (mine !== opening) return;
      error.textContent = jobErrorText(e);
      error.hidden = false;
    } finally {
      picking = false;
      if (mine === opening) drawPick();
    }
  }

  const pickBox = (i: Item, title: string) => {
    const box = el('input', {
      type: 'checkbox',
      class: 'record__pick',
      'data-pick': i.id,
      'aria-label': t('itemPick', title),
    });
    box.checked = picked.has(i.id);
    box.addEventListener('change', () => {
      if (box.checked) picked.add(i.id);
      else picked.delete(i.id);
      pickNote.textContent = '';
      drawPick();
    });
    return box;
  };

  // One record per item: a fieldset whose legend is the item itself, on one line (§8), then labelled
  // values (empty ones left out) and the journal. The legend on the border saves a row per record
  // (301-ui fieldset-group). The status is said only when the journal's last entry does not say it; the
  // error text is in the journal, next to its entry.
  const record = (view: KindView, i: Item) => {
    const title = view.title(i);
    const { head, tail, href } = shortUrl(title, view.base?.(i) ?? (job ? jobResource(job) : undefined));
    const parts = [el('span', { class: 'record__head' }, head), el('span', { class: 'record__tail' }, tail)];
    const name = href
      ? el(
          'a',
          // The full URL is its name too: the shortened text may be the same for two URLs.
          {
            href,
            target: '_blank',
            rel: 'noopener noreferrer',
            title,
            'aria-label': title,
            'data-item': i.id,
            class: 'record__link',
          },
          ...parts,
        )
      : el('span', { class: 'record__link', title }, ...parts);
    // FR-JOB-1: a tick only where an action applies; its name is the item's full title.
    const tick = job && actionable(job, i) ? [pickBox(i, title)] : [];
    const hint = view.hint?.(i);
    const rows: Detail[] = [
      ...view.details(i),
      [t('fieldStatus'), i.log.at(-1)?.outcome === i.status ? '' : t(`itemStatus_${i.status}`)],
    ];
    const pairs = rows.flatMap(([label, value, copies]) =>
      value
        ? [
            el('dt', {}, label),
            // One value: its button names the field; several (the NS pair): each names its value.
            el('dd', {}, ...(copies?.length ? copies.map((c) => copyable(c, copies.length > 1 ? c : label)) : [value])),
          ]
        : [],
    );
    return el(
      'fieldset',
      { class: 'fieldset-group record', 'data-tone': tone(i.status), 'data-seq': String(i.seq) },
      el('legend', { class: 'record__title' }, ...tick, name),
      ...(hint ? [el('p', { class: 'record__hint' }, hint)] : []),
      ...(pairs.length ? [el('dl', {}, ...pairs)] : []),
      ...(i.log.length ? [journal(i)] : []),
      ...(i.status === 'outcome_unknown' ? [el('div', { class: 'job-actions' }, ...decisions([i], false))] : []),
    );
  };
  // NFR-PERF: the records are drawn in portions — the first at once, the rest after the browser paints.
  // A redraw of the same view draws at once as many as were there: the list never shrinks under the
  // reader, so the scroll position stays.
  let drawnFor = '';
  const render = () => {
    if (!job) return;
    const mine = ++drawing;
    // The pressed decision is restored only if the focus was lost (to the page, or still on that button) —
    // not if the user went on to another control meanwhile.
    const a = document.activeElement;
    const lost =
      !(a instanceof HTMLElement) || !drawer.root.contains(a) || (!!restore && a.dataset.key === restore.key);
    let want = focusedWant() ?? (lost ? restore : undefined);
    restore = undefined;
    // A focused title link (no data-key: it is never a "next decision") comes back on its record — also
    // after a redraw that came before the previous one had drawn it, while the focus is still adrift.
    const focusedLink =
      a instanceof HTMLElement && list.contains(a) ? a.closest<HTMLElement>('a[data-item]')?.dataset.item : undefined;
    linkWant = focusedLink ?? (adrift() ? linkWant : undefined);
    // A focused tick comes back the same way (a progress refresh while the user picks items).
    const focusedPick = a instanceof HTMLElement && list.contains(a) ? a.dataset.pick : undefined;
    pickWant = focusedPick ?? (adrift() ? pickWant : undefined);
    drawUnknown();
    const land = (scope: HTMLElement) => {
      const target = want ? byKey(scope, want.key) : undefined;
      if (target) {
        target.focus();
        want = undefined;
      }
    };
    land(unknown);
    const view = kindView(job.kind);
    const shown = filter.value ? items.filter((i) => i.status === filter.value) : items;
    // The same view redrawn: the list keeps its height until the last portion is in — it never shrinks
    // under the reader, so the scroll position stays.
    const viewKey = `${job.id}|${filter.value}`;
    list.style.minHeight = viewKey === drawnFor ? `${list.offsetHeight}px` : '';
    drawnFor = viewKey;
    const draw = (from: number) => {
      if (mine !== drawing) return; // a newer render, or closed
      list.append(...shown.slice(from, from + PORTION).map((i) => record(view, i)));
      land(list);
      // Only while the focus is still lost (a portion comes later: the user may have moved on meanwhile),
      // and without scrolling to it.
      const again = linkWant
        ? [...list.querySelectorAll<HTMLElement>('a[data-item]')].find((l) => l.dataset.item === linkWant)
        : undefined;
      if (again) {
        if (adrift()) again.focus({ preventScroll: true });
        linkWant = undefined;
      }
      const tick = pickWant
        ? [...list.querySelectorAll<HTMLElement>('[data-pick]')].find((b) => b.dataset.pick === pickWant)
        : undefined;
      if (tick) {
        if (adrift()) tick.focus({ preventScroll: true });
        pickWant = undefined;
      }
      // Its record lost the tick (done meanwhile) or left the view: the focus goes to the filter.
      if (pickWant && from + PORTION >= shown.length) {
        if (adrift()) filter.root.querySelector<HTMLElement>('.dropdown__trigger')?.focus();
        pickWant = undefined;
      }
      // Its record left the view (a filter, a new status): the focus goes to the filter, not to the page.
      if (linkWant && from + PORTION >= shown.length) {
        if (adrift()) filter.root.querySelector<HTMLElement>('.dropdown__trigger')?.focus();
        linkWant = undefined;
      }
      if (from + PORTION < shown.length) {
        setTimeout(() => draw(from + PORTION), 0);
        return;
      }
      list.style.minHeight = '';
      if (want) {
        // Its URL is decided: the next undecided one after it, else any — never one of the same URL (broken
        // again, unseen) nor the bar's buttons, whose URLs the user has not seen change — else the filter.
        // From the bar ("all"), whatever is left is a set the user has not seen: the filter.
        const after = want.seq;
        const url = want.key.split('@')[0];
        const keys = want.key.startsWith('all:')
          ? []
          : [...list.querySelectorAll<HTMLElement>('[data-key]')].filter((b) => b.dataset.key?.split('@')[0] !== url);
        const next =
          keys.find((b) => Number(b.closest<HTMLElement>('[data-seq]')?.dataset.seq) > after) ??
          keys[0] ??
          filter.root.querySelector<HTMLElement>('.dropdown__trigger');
        next?.focus();
      }
    };
    list.replaceChildren();
    draw(0);
  };
  const heading = (j: JobSummary) => {
    drawer.title.replaceChildren(...withIcon(KIND_ICON[j.kind], t(`jobKind_${j.kind}`)));
    // §8: the property is named here, so the records leave its scheme and host out.
    const resource = jobResource(j);
    drawer.subtitle.textContent = [stateText(j), new Date(j.createdAt).toLocaleString(), resource]
      .filter(Boolean)
      .join(' · ');
  };
  const load = async (j: JobSummary) => {
    const mine = ++ticket;
    let loaded: Item[];
    try {
      loaded = (await send({ type: 'JOB_ITEMS', jobId: j.id })).items;
    } catch (e) {
      if (mine !== ticket) return;
      error.textContent = jobErrorText(e);
      error.hidden = false;
      return;
    }
    if (mine !== ticket) return; // closed, switched or reloaded meanwhile
    error.hidden = true;
    items = loaded;
    const statuses = [...new Set(items.map((i) => i.status))];
    filter.setOptions([
      { value: '', label: t('filterAll') },
      ...statuses.map((s) => ({ value: s, label: t(`itemStatus_${s}`) })),
    ]);
    // §8: a DNS banner opens the job on the items it speaks of.
    if (wantFilter) {
      filter.value = wantFilter;
      wantFilter = undefined;
    }
    drawCopyAll();
    drawPick(); // first: it drops ticks of items that left, so the records draw the rest
    render();
  };

  return {
    root: drawer.root,
    /** `status`: the filter to open on (§8 DNS banners); none — the job as it was left. */
    show(j: JobSummary, opener: () => HTMLElement | null, status?: ItemStatus) {
      wantFilter = status;
      if (job?.id !== j.id) {
        filter.setOptions([{ value: '', label: t('filterAll') }]);
        filter.value = '';
        items = [];
        drawing++; // a portion of the previous job's records must not land here
        opening++;
        restore = undefined;
        list.replaceChildren();
        unknown.replaceChildren();
        unknownShown = '';
        error.hidden = true;
        picked.clear();
        pickNote.textContent = '';
        pickBar.hidden = true;
        copyBar.hidden = true;
      }
      job = j;
      linkWant = undefined; // a link of the drawer's last opening never takes the focus here
      heading(j); // before opening: the dialog is never announced without a name
      drawer.open(opener);
      return load(j);
    },
    /** After a list refresh: follow the open job, or close if it is gone. */
    sync(jobs: JobSummary[]) {
      if (!job) return;
      const fresh = jobs.find((j) => j.id === job?.id);
      if (!fresh) return drawer.close();
      job = fresh;
      heading(fresh);
      return load(fresh);
    },
  };
}

interface ActionBanner {
  root: HTMLElement;
  text: HTMLElement;
}

let bannerIds = 0;

/**
 * §8: one banner with one fixing button. The text is a polite live region, announced when it changes;
 * the button names its banner (`aria-describedby`); an error of the action is an alert of its own.
 */
function actionBanner(action: HTMLButtonElement, error?: HTMLElement): ActionBanner {
  const text = el('span', { id: `job-banner-${++bannerIds}`, role: 'status' });
  action.setAttribute('aria-describedby', text.id);
  const root = el('div', { class: 'banner banner--action' }, text, action, ...(error ? [error] : []));
  return { root, text };
}

/**
 * §8 / FR-AUTH-4: items waiting for the user — `blocked_google` per account (sign in to that one again)
 * and `blocked_cf` (open Connections). The items go on by themselves once fixed. A banner lives while
 * its cause does: a refresh changes its text only, so a sign-in under way, its error and the focus stay.
 */
function blockedBanners(
  refresh: () => Promise<void>,
  openConnections: () => void,
  showItems: (job: JobSummary, status?: ItemStatus) => void,
  report: (e?: unknown) => void,
  showValidation: (jobId: string) => void = () => {},
) {
  const root = el('div', { class: 'banners' });
  const shown = new Map<string, ActionBanner>();
  // A banner made for a job acts on the job as of the latest refresh, not as it was when the banner came.
  const latest = new Map<string, JobSummary>();

  /**
   * FR-IDX-9: an interrupted indexing job goes on only by the user's Continue (the card has it too). Its
   * failure is said above the list, as a card's: once the job is active the banner is gone, and a refusal
   * of the tab that comes after that would land nowhere (ADR-0009 p. 8).
   */
  const interruptedBanner = (jobId: string): ActionBanner => {
    const go = button(
      t('actionResume'),
      async () => {
        try {
          const job = latest.get(jobId);
          if (!job) throw new Error(JOB_GONE);
          await resume(job);
          report();
        } catch (e) {
          report(e);
        }
        await refresh();
      },
      'primary',
      'play',
    );
    return actionBanner(go);
  };
  /** FR-IDX-7: URLs to check by hand — the button opens the job's items, where the decisions are. */
  /** §8 «Ждёт вас»: DNS work of the user's — the button opens the job on those items. */
  const dnsBanner = (jobId: string, status: ItemStatus, label: string): ActionBanner =>
    actionBanner(
      button(
        t(label),
        async () => {
          const job = latest.get(jobId);
          if (job) showItems(job, status);
        },
        'primary',
        'dns',
      ),
    );
  const unknownBanner = (jobId: string): ActionBanner =>
    actionBanner(
      button(
        t('actionReview'),
        async () => {
          const job = latest.get(jobId);
          if (job) showItems(job);
        },
        'primary',
        'eye',
      ),
    );

  /** FR-IDX-12: a validation whose outcome GSC did not say — the button leads to its card's decisions. */
  const validationBanner = (jobId: string): ActionBanner =>
    actionBanner(button(t('actionShowValidation'), async () => showValidation(jobId), 'primary', 'eye'));

  const googleBanner = (sub: string, email: string | undefined): ActionBanner => {
    const error = el('p', { class: 'error', role: 'alert', hidden: '' });
    const again = button(
      t('actionSignInAgain'),
      async () => {
        error.hidden = true;
        try {
          const status = await send({ type: 'AUTH_STATUS' });
          const known = status.accounts.find((a) => a.sub === sub);
          await signIn(status, known ?? { sub, email, label: email ?? sub, signedIn: false, addedAt: 0 });
          await refresh();
        } catch (e) {
          error.textContent = e instanceof Error ? e.message : String(e);
          error.hidden = false;
        }
      },
      'primary',
      'user',
    );
    return actionBanner(again, error);
  };

  const draw = (jobs: JobSummary[]): void => {
    const google = new Map<string, { email?: string; n: number }>();
    let cf = 0;
    for (const job of jobs) {
      cf += job.counts.blocked_cf ?? 0;
      const n = job.counts.blocked_google ?? 0;
      const ref = jobGoogle(job);
      if (!n || !ref) continue;
      const seen = google.get(ref.sub) ?? { email: ref.email, n: 0 };
      seen.n += n;
      google.set(ref.sub, seen);
    }
    const wanted = new Map<string, { text: string; make: () => ActionBanner }>();
    for (const [sub, { email, n }] of google) {
      wanted.set(`g:${sub}`, {
        text: t('bannerGoogle', email ?? sub, String(n)),
        make: () => googleBanner(sub, email),
      });
    }
    if (cf) {
      wanted.set('cf', {
        text: t('bannerCf', String(cf)),
        make: () => actionBanner(button(t('bannerCfOpen'), async () => openConnections(), 'primary', 'key')),
      });
    }
    latest.clear();
    for (const job of jobs) {
      latest.set(job.id, job);
      const when = new Date(job.createdAt).toLocaleString();
      if (job.state === 'interrupted') {
        wanted.set(`i:${job.id}`, {
          text: t(
            'bannerInterrupted',
            when,
            String(job.counts.queued ?? 0),
            t(`interruptCause_${job.interruptedBy ?? 'other'}`),
          ),
          make: () => interruptedBanner(job.id),
        });
      }
      const unknown = job.counts.outcome_unknown ?? 0;
      if (unknown) {
        wanted.set(`u:${job.id}`, {
          text: t('bannerUnknown', when, String(unknown)),
          make: () => unknownBanner(job.id),
        });
      }
      const dns = job.needs?.dns_record ?? 0;
      if (dns) {
        wanted.set(`d:${job.id}`, {
          text: t('bannerDnsRecord', when, String(dns)),
          make: () => dnsBanner(job.id, 'manual_dns', 'actionShowRecords'),
        });
      }
      const ns = job.needs?.name_servers ?? 0;
      if (ns) {
        wanted.set(`n:${job.id}`, {
          text: t('bannerNameServers', when, String(ns)),
          make: () => dnsBanner(job.id, 'waiting_dns', 'actionShowNameServers'),
        });
      }
      if (job.validation?.state === 'outcome_unknown') {
        wanted.set(`v:${job.id}`, {
          text: t('bannerValidationUnknown', when),
          make: () => validationBanner(job.id),
        });
      }
    }
    for (const [key, b] of shown) {
      if (wanted.has(key)) continue;
      b.root.remove();
      shown.delete(key);
    }
    for (const [key, { text, make }] of wanted) {
      let b = shown.get(key);
      if (!b) {
        b = make();
        shown.set(key, b);
        // Google banners first, then Cloudflare and the jobs' own in order of arrival; banners already
        // shown are never moved (focus stays).
        const before = key.startsWith('g:') ? [...shown].find(([k]) => !k.startsWith('g:'))?.[1].root : null;
        root.insertBefore(b.root, before ?? null);
      }
      if (b.text.textContent !== text) b.text.textContent = text;
    }
  };

  return { root, draw };
}

/** The Jobs tab: `refresh` redraws it; `open(jobId)` opens that job's items drawer. */
export type JobsPanel = (() => Promise<void>) & { open(jobId: string): Promise<void> };

export function mountJobs(root: HTMLElement, openConnections: () => void = () => {}): JobsPanel {
  const banner = el('div', { class: 'banner', role: 'alert', hidden: '' }, t('storageFullBanner'));
  // A card or banner action refused (e.g. Continue on a job another panel cancelled): said here, then the
  // list redrawn.
  const failed = el('p', { class: 'error', role: 'alert', hidden: '' });
  const report = (e?: unknown) => {
    failed.hidden = e === undefined;
    failed.textContent = e === undefined ? '' : jobErrorText(e);
  };
  const blocked = blockedBanners(
    () => refresh(),
    openConnections,
    (job, status) => showItems(job, status),
    report,
    (jobId) => {
      const decide = list.querySelector<HTMLElement>(`[data-validation-decide="${jobId}"]`);
      decide?.scrollIntoView({ block: 'nearest' });
      decide?.focus();
    },
  );
  const list = el('ul', { class: 'jobs' });
  // FR-JOB-1: the finished jobs as the list last showed them — "Delete finished" deletes only these.
  let finishedIds: string[] = [];
  const deleteFinished = button(
    t('actionDeleteFinished'),
    async () => {
      const ids = finishedIds;
      try {
        const go = await confirmWarning(document.body, {
          title: t('jobsDeleteFinishedTitle', String(ids.length)),
          items: [t('jobsDeleteFinishedItems'), t('jobKeepsDone')],
          confirm: t('actionDelete'),
          danger: true,
        });
        if (go) await send({ type: 'JOBS_DELETE_FINISHED', jobIds: ids });
        report();
      } catch (e) {
        report(e);
      }
      await refresh();
    },
    'ghost',
    'trash',
  );
  const toolbar = el('div', { class: 'actions', hidden: '' }, deleteFinished);
  // The job's own button is gone after a delete: focus falls back to the Jobs tab.
  const drawer = itemsDrawer(
    () => document.querySelector<HTMLElement>('#tab-jobs'),
    () => refresh(),
  );
  root.append(banner, blocked.root, failed, toolbar, list, drawer.root);
  const showItems = (job: JobSummary, status?: ItemStatus) =>
    void drawer.show(job, () => list.querySelector<HTMLElement>(`[data-items="${job.id}"]`), status);

  // Refreshes overlap (panel events, button actions): only the latest answer is drawn.
  let ticket = 0;
  const refresh = async () => {
    const mine = ++ticket;
    const [{ jobs }, { storageFull }] = await Promise.all([
      send({ type: 'JOBS_LIST' }),
      send({ type: 'ENGINE_STATUS' }),
    ]);
    if (mine !== ticket) return;
    banner.hidden = !storageFull;
    blocked.draw(jobs);
    finishedIds = jobs.filter((j) => isFinished(j.state)).map((j) => j.id);
    toolbar.hidden = finishedIds.length === 0;
    list.replaceChildren(
      ...(jobs.length
        ? jobs.map((j) => jobRow(j, refresh, showItems, report))
        : [el('li', { class: 'empty' }, t('jobsEmpty'))]),
    );
    await drawer.sync(jobs);
  };
  /** FR-IDX-3: a job just started from another tab — its items drawer, as its card's button opens it. */
  const open = async (jobId: string) => {
    const { jobs } = await send({ type: 'JOBS_LIST' });
    const job = jobs.find((j) => j.id === jobId);
    if (job) showItems(job);
  };
  return Object.assign(refresh, { open });
}
