/**
 * §8 «Ждёт вас»: what waits for the user, one function for the panel and the toolbar badge (owner,
 * 2026-12-19). A paused job still asks — a pause does not stretch the DNS limit (FR-DOM-4); a cancelled
 * one asks only for the outcomes nobody knows (its card and banners still take them).
 */
import { IN_PROGRESS, type Item, type Job } from './types';

/** The categories, in the order the badge tooltip lists them. */
export const NEEDS = ['dns_record', 'name_servers', 'google', 'cloudflare', 'decide', 'resume'] as const;
export type Need = (typeof NEEDS)[number];
export type Needs = Partial<Record<Need, number>>;

/** The user's part in one item, or null. */
export function itemNeed(item: Pick<Item, 'status' | 'result'>): Need | null {
  switch (item.status) {
    case 'manual_dns':
      return 'dns_record';
    case 'waiting_dns':
      // ADR-0006: the record is in the new zone; only the registrar's NS switch is missing.
      return item.result.reason === 'ns_pending' ? 'name_servers' : null;
    case 'blocked_google':
      return 'google';
    case 'blocked_cf':
      return 'cloudflare';
    case 'outcome_unknown':
      return 'decide';
    default:
      return null;
  }
}

const bump = (needs: Needs, need: Need, n = 1) => {
  needs[need] = (needs[need] ?? 0) + n;
};

export function jobNeeds(
  job: Pick<Job, 'control' | 'validation'>,
  items: readonly Pick<Item, 'status' | 'result'>[],
): Needs {
  const needs: Needs = {};
  const cancelled = job.control === 'cancelled';
  for (const i of items) {
    const need = itemNeed(i);
    // A cancelled job's unfinished items are cancelled; an outcome nobody knows still waits for a word.
    if (need && (!cancelled || need === 'decide')) bump(needs, need);
  }
  // FR-IDX-12: a due validation goes on only by Continue (never in a cancelled job); an unknown one waits
  // for the user's word, as its card and banner say, cancelled or not.
  const v = job.validation?.state;
  if ((v === 'due' && !cancelled) || v === 'outcome_unknown') bump(needs, 'decide');
  // FR-IDX-9: interrupted while URLs wait — one Continue (the jobState rule).
  if (job.control === 'interrupted' && items.some((i) => IN_PROGRESS.has(i.status))) bump(needs, 'resume');
  return needs;
}

export function addNeeds(a: Needs, b: Needs): Needs {
  const sum: Needs = { ...a };
  for (const [need, n] of Object.entries(b) as [Need, number][]) bump(sum, need, n);
  return sum;
}

export function needsTotal(needs: Needs): number {
  return Object.values(needs).reduce((s, n) => s + (n ?? 0), 0);
}
