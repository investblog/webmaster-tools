import { describe, expect, it } from 'vitest';
import { RECENT_JOB_MS, startTab } from '@/panel/start-tab';

const now = 10 * RECENT_JOB_MS;
const old = now - RECENT_JOB_MS - 1;

describe('the tab the panel opens on (§8)', () => {
  it('a job going or waiting for the user → Jobs, connected or not', () => {
    for (const state of ['running', 'paused', 'interrupted', 'blocked', 'needs_review'] as const) {
      expect(startTab({ connected: 0, jobs: [{ state, activeAt: old }], now }), state).toBe('jobs');
    }
  });

  it('a job finished within a day → Jobs; older ones do not count', () => {
    expect(startTab({ connected: 1, jobs: [{ state: 'done', activeAt: now - 1000 }], now })).toBe('jobs');
    expect(startTab({ connected: 1, jobs: [{ state: 'done_with_errors', activeAt: old }], now })).toBe('domains');
  });

  it('nothing connected and nothing recent → Connections; connected → Domains', () => {
    expect(startTab({ connected: 0, jobs: [], now })).toBe('connections');
    expect(startTab({ connected: 0, jobs: [{ state: 'cancelled', activeAt: old }], now })).toBe('connections');
    expect(startTab({ connected: 2, jobs: [], now })).toBe('domains');
  });
});
