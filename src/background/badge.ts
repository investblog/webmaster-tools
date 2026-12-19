/**
 * §8: the toolbar badge, in order — indexing that goes (`…`; owner, 2026-12-19: «если боковая вкладка
 * закрыта, стоит показывать, что идёт работа»), else what waits for the user as the count `N` (owner,
 * 2026-12-19: «только действие»; `!N` read as «11» on the icon), else a bare `!` for a full storage
 * (FR-JOB-6), else nothing. The tooltip names each line. One badge for the whole browser, never per tab.
 */
import { NEEDS, type Needs, needsTotal } from '@shared/jobs/attention';
import type { JobSummary } from '@shared/messaging';

/** The panel's warning tone (`--warning` of the light theme, theme.css): white badge text stays readable. */
export const BADGE_COLOR = '#8A5600';
/** Work that goes: the brand orange (`--accent` of the light theme), dark enough for white text. */
export const RUNNING_COLOR = '#BF3A0D';
const RUNNING_TEXT = '…';
const CAP = 99;

/** An indexing job that goes: its URLs with an outcome, of all of them. */
export interface Progress {
  done: number;
  total: number;
}

export interface ActionLike {
  setBadgeText(details: { text: string }): Promise<void> | void;
  setBadgeBackgroundColor(details: { color: string }): Promise<void> | void;
  setTitle(details: { title: string }): Promise<void> | void;
}

type Translate = (key: string, ...substitutions: string[]) => string;

type IndexingView = Pick<JobSummary, 'kind' | 'control' | 'live' | 'counts'> & {
  validation?: Pick<NonNullable<JobSummary['validation']>, 'state'>;
};

/**
 * §8: an indexing job goes when it is not paused and has a session (FR-IDX-9a, its pause between URLs
 * too) or its "Validate fix" click is under way (FR-IDX-12). Other kinds go by themselves, for days.
 */
export function indexingProgress(job: IndexingView): Progress | null {
  if (job.kind !== 'indexing' || job.control !== 'active') return null;
  if (!job.live && job.validation?.state !== 'requesting') return null;
  const total = Object.values(job.counts).reduce((sum, n) => sum + (n ?? 0), 0);
  const open = (job.counts.queued ?? 0) + (job.counts.requesting ?? 0);
  return { done: total - open, total };
}

/**
 * FR-JOB-6: a full storage stops all work, yet the session record may stay — its removal is a write that
 * fails too (Codex 01a28d9d).
 */
const goes = (storageFull: boolean, indexing: Progress[]) => (storageFull ? [] : indexing);

export function badgeText(needs: Needs, storageFull: boolean, indexing: Progress[] = []): string {
  if (goes(storageFull, indexing).length) return RUNNING_TEXT;
  const n = needsTotal(needs);
  if (n > CAP) return `${CAP}+`;
  if (n > 0) return String(n);
  return storageFull ? '!' : '';
}

export const badgeColor = (indexing: Progress[] = []): string => (indexing.length ? RUNNING_COLOR : BADGE_COLOR);

export function badgeTitle(needs: Needs, storageFull: boolean, t: Translate, indexing: Progress[] = []): string {
  const going = goes(storageFull, indexing).map((p) => t('badgeTitleIndexing', String(p.done), String(p.total)));
  const lines = NEEDS.filter((k) => (needs[k] ?? 0) > 0).map((k) => t(`need_${k}`, String(needs[k])));
  if (storageFull) lines.push(t('needStorageFull'));
  if (going.length) return [...going, ...(lines.length ? [t('badgeNeedsMore'), ...lines] : [])].join('\n');
  return lines.length ? [t('badgeTitleNeeds'), ...lines].join('\n') : t('extName');
}

export async function paintBadge(
  action: ActionLike,
  needs: Needs,
  storageFull: boolean,
  t: Translate,
  indexing: Progress[] = [],
): Promise<void> {
  await action.setBadgeBackgroundColor({ color: badgeColor(goes(storageFull, indexing)) });
  await action.setBadgeText({ text: badgeText(needs, storageFull, indexing) });
  await action.setTitle({ title: badgeTitle(needs, storageFull, t, indexing) });
}

/** Chromium builds MV3 (`action`); Firefox builds MV2, where the toolbar button is `browserAction`. */
export function toolbarAction<A>(api: { action?: A; browserAction?: A }): A | undefined {
  return api.action ?? api.browserAction;
}
