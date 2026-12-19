import { addNeeds, itemNeed, jobNeeds, needsTotal } from '@shared/jobs/attention';
import type { ItemStatus } from '@shared/jobs/types';
import { describe, expect, it } from 'vitest';

const item = (status: ItemStatus, result: Record<string, unknown> = {}) => ({ status, result });

describe('itemNeed — §8 «Ждёт вас», one category per row', () => {
  it('manual_dns: add the TXT record by hand', () => {
    expect(itemNeed(item('manual_dns', { reason: 'no_zone' }))).toBe('dns_record');
  });
  it('waiting_dns with ns_pending: change the NS at the registrar', () => {
    expect(itemNeed(item('waiting_dns', { reason: 'ns_pending' }))).toBe('name_servers');
  });
  it('waiting_dns for any other reason waits for DNS by itself', () => {
    expect(itemNeed(item('waiting_dns', {}))).toBeNull();
    expect(itemNeed(item('waiting_dns', { reason: null }))).toBeNull();
  });
  it('blocked items: sign in to Google, fix the Cloudflare connection', () => {
    expect(itemNeed(item('blocked_google'))).toBe('google');
    expect(itemNeed(item('blocked_cf'))).toBe('cloudflare');
  });
  it('outcome_unknown: the user decides', () => {
    expect(itemNeed(item('outcome_unknown'))).toBe('decide');
  });
  it('everything else needs nothing from the user', () => {
    for (const s of ['queued', 'working', 'requesting', 'done', 'failed', 'cancelled', 'requested'] as const)
      expect(itemNeed(item(s)), s).toBeNull();
  });
});

describe('jobNeeds', () => {
  it('counts the items by category', () => {
    const items = [
      item('manual_dns'),
      item('manual_dns'),
      item('waiting_dns', { reason: 'ns_pending' }),
      item('waiting_dns'),
      item('blocked_google'),
      item('done'),
    ];
    expect(jobNeeds({ control: 'active' }, items)).toEqual({ dns_record: 2, name_servers: 1, google: 1 });
  });
  it('a paused job still asks (a pause does not stretch the DNS limit, FR-DOM-4)', () => {
    const items = [item('manual_dns'), item('blocked_cf')];
    expect(jobNeeds({ control: 'paused' }, items)).toEqual({ dns_record: 1, cloudflare: 1 });
  });
  it('a cancelled job asks only for the outcomes nobody knows — its card still takes them (Codex review)', () => {
    const items = [item('cancelled'), item('outcome_unknown')];
    expect(jobNeeds({ control: 'cancelled', validation: { state: 'outcome_unknown', at: 1 } }, items)).toEqual({
      decide: 2,
    });
    // A due validation of a cancelled job is never clicked: nothing to decide.
    expect(jobNeeds({ control: 'cancelled', validation: { state: 'due', at: 1 } }, [item('cancelled')])).toEqual({});
  });
  it('a due or unknown validation is one decision', () => {
    expect(jobNeeds({ control: 'active', validation: { state: 'due', at: 1 } }, [item('requested')])).toEqual({
      decide: 1,
    });
    expect(
      jobNeeds({ control: 'active', validation: { state: 'outcome_unknown', at: 1 } }, [item('outcome_unknown')]),
    ).toEqual({ decide: 2 });
    expect(jobNeeds({ control: 'active', validation: { state: 'requesting', at: 1 } }, [])).toEqual({});
  });
  it('an interrupted job with URLs left is one Continue; with none left it is what its items say', () => {
    expect(jobNeeds({ control: 'interrupted' }, [item('queued'), item('queued')])).toEqual({ resume: 1 });
    expect(jobNeeds({ control: 'interrupted' }, [item('requested'), item('outcome_unknown')])).toEqual({
      decide: 1,
    });
  });
});

it('addNeeds and needsTotal sum categories', () => {
  const sum = addNeeds({ dns_record: 2, google: 1 }, { dns_record: 1, resume: 1 });
  expect(sum).toEqual({ dns_record: 3, google: 1, resume: 1 });
  expect(needsTotal(sum)).toBe(5);
  expect(needsTotal({})).toBe(0);
});
