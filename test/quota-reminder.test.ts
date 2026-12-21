// FR-IDX-8a: the quota reminder — who is due, once per quota stop, and what a click opens.
import { describe, expect, it } from 'vitest';
import {
  dueReminders,
  propertyLabel,
  REMIND_AFTER_MS,
  REMINDED_KEY,
  type Reminder,
  reminderId,
  reminderTarget,
  remindQuota,
} from '@/background/quota-reminder';
import type { Item, Job } from '@/shared/jobs/types';

const DAY = REMIND_AFTER_MS;
const STOP = 1_000_000;

const job = (over: Partial<Job> = {}): Job => ({
  id: 'j1',
  kind: 'indexing',
  control: 'paused',
  createdAt: 0,
  updatedAt: STOP,
  total: 3,
  params: { resource: 'sc-domain:example.com' },
  ...over,
});

const item = (seq: number, status: Item['status'], updatedAt = STOP): Item => ({
  id: `i${seq}`,
  jobId: 'j1',
  seq,
  kind: 'indexing',
  input: `https://example.com/${seq}`,
  status,
  step: null,
  failedStep: null,
  attempt: 0,
  nextAttemptAt: 0,
  deadlineAt: null,
  leaseId: null,
  leaseUntil: 0,
  result: {},
  log: [],
  updatedAt,
});

const quotaStop = () => [item(1, 'requested', STOP - 60_000), item(2, 'quota'), item(3, 'queued')];

describe('dueReminders', () => {
  it('reminds a paused indexing job a day after its latest quota URL, with the URLs still to go', () => {
    const jobs = [{ job: job(), items: quotaStop() }];
    expect(dueReminders(jobs, STOP + DAY - 1, {})).toEqual([]);
    expect(dueReminders(jobs, STOP + DAY, {})).toEqual([
      { jobId: 'j1', at: STOP, property: 'sc-domain:example.com', left: 2 },
    ]);
  });

  it('once per quota stop; a later quota stop of the same job reminds again', () => {
    const jobs = [{ job: job(), items: quotaStop() }];
    expect(dueReminders(jobs, STOP + 2 * DAY, { j1: STOP })).toEqual([]);
    const later = [{ job: job(), items: [item(2, 'quota', STOP + DAY)] }];
    expect(dueReminders(later, STOP + 2 * DAY, { j1: STOP })).toHaveLength(1);
    // Only the newest quota URL retried: the older one left is no new stop.
    const older = [{ job: job(), items: [item(1, 'quota', STOP - 60_000), item(2, 'queued', STOP + DAY)] }];
    expect(dueReminders(older, STOP + 2 * DAY, { j1: STOP })).toEqual([]);
  });

  it('none for an active, interrupted or cancelled job, a job without quota URLs or property, or another kind', () => {
    const at = STOP + 2 * DAY;
    for (const control of ['active', 'interrupted', 'cancelled'] as const)
      expect(dueReminders([{ job: job({ control }), items: quotaStop() }], at, {}), control).toEqual([]);
    expect(dueReminders([{ job: job(), items: [item(1, 'error'), item(2, 'queued')] }], at, {})).toEqual([]);
    expect(dueReminders([{ job: job({ params: {} }), items: quotaStop() }], at, {})).toEqual([]);
    expect(dueReminders([{ job: job({ kind: 'domains' }), items: quotaStop() }], at, {})).toEqual([]);
  });
});

describe('the notification', () => {
  it('a click opens the property in Search Console (U-8: resource_id is the encoded siteUrl)', () => {
    expect(reminderTarget(reminderId({ jobId: 'j1', property: 'sc-domain:example.com' }))).toBe(
      'https://search.google.com/search-console?resource_id=sc-domain%3Aexample.com',
    );
    expect(reminderTarget(reminderId({ jobId: 'j1', property: 'https://example.com/' }))).toBe(
      'https://search.google.com/search-console?resource_id=https%3A%2F%2Fexample.com%2F',
    );
    expect(reminderTarget('other')).toBeNull();
  });

  it('a domain property reads as its host', () => {
    expect(propertyLabel('sc-domain:example.com')).toBe('example.com');
    expect(propertyLabel('https://example.com/')).toBe('https://example.com/');
  });
});

describe('remindQuota', () => {
  const run = (over: { granted?: boolean; stored?: Record<string, unknown>; failWrite?: boolean; jobs?: Job[] }) => {
    const stored: Record<string, unknown> = { ...over.stored };
    const shown: Reminder[] = [];
    const done = remindQuota({
      granted: async () => over.granted ?? true,
      listJobs: async () => over.jobs ?? [job()],
      getItems: async () => quotaStop(),
      area: {
        get: async (key) => (key in stored ? { [key]: stored[key] } : {}),
        set: async (items) => {
          if (over.failWrite) throw new Error('QUOTA_BYTES');
          Object.assign(stored, items);
        },
      },
      now: () => STOP + DAY,
      show: async (r) => {
        shown.push(r);
      },
    });
    return { done, stored, shown };
  };

  it('writes the marker, then shows; the next pass shows nothing', async () => {
    const first = run({});
    await first.done;
    expect(first.shown).toHaveLength(1);
    expect(first.stored[REMINDED_KEY]).toEqual({ j1: STOP });
    const second = run({ stored: first.stored });
    await second.done;
    expect(second.shown).toEqual([]);
  });

  it('shows nothing without the permission, or when the marker cannot be written', async () => {
    const off = run({ granted: false });
    await off.done;
    expect(off.shown).toEqual([]);
    const full = run({ failWrite: true });
    await expect(full.done).rejects.toThrow('QUOTA_BYTES');
    expect(full.shown).toEqual([]);
  });

  it('drops the markers of deleted jobs', async () => {
    const r = run({ jobs: [], stored: { [REMINDED_KEY]: { gone: 1 } } });
    await r.done;
    expect(r.stored[REMINDED_KEY]).toEqual({});
  });
});
