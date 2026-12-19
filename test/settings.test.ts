import { DEFAULT_SETTINGS, loadSettings, saveSettings, validateSettings } from '@shared/settings';
import { describe, expect, it } from 'vitest';

function area() {
  const m = new Map<string, unknown>();
  return {
    get: async (k: string) => (m.has(k) ? { [k]: m.get(k) } : {}),
    set: async (items: Record<string, unknown>) => {
      for (const [k, v] of Object.entries(items)) m.set(k, v);
    },
  };
}

describe('job settings (FR-SET-4)', () => {
  it('defaults: sitemap.xml, 20–60 s pauses, 72 h DNS wait', async () => {
    expect(await loadSettings(area())).toEqual({
      sitemapTemplate: 'https://{domain}/sitemap.xml',
      indexPauseMinSec: 20,
      indexPauseMaxSec: 60,
      dnsWaitHours: 72,
    });
  });

  it('saves valid settings and reads them back', async () => {
    const a = area();
    const s = { ...DEFAULT_SETTINGS, sitemapTemplate: 'https://{domain}/sitemap_index.xml', dnsWaitHours: 24 };
    await saveSettings(a, s);
    expect(await loadSettings(a)).toEqual(s);
  });

  it('names the wrong field', () => {
    expect(validateSettings({ ...DEFAULT_SETTINGS, sitemapTemplate: 'https://x.com/sitemap.xml' })).toBe(
      'sitemapTemplate',
    );
    expect(validateSettings({ ...DEFAULT_SETTINGS, sitemapTemplate: 'ftp://{domain}/s.xml' })).toBe('sitemapTemplate');
    expect(validateSettings({ ...DEFAULT_SETTINGS, indexPauseMinSec: 70 })).toBe('indexPause');
    expect(validateSettings({ ...DEFAULT_SETTINGS, indexPauseMinSec: 0 })).toBe('indexPause');
    expect(validateSettings({ ...DEFAULT_SETTINGS, dnsWaitHours: Number.NaN })).toBe('dnsWaitHours');
  });

  it('refuses to save invalid settings; broken stored settings fall back to defaults', async () => {
    const a = area();
    await expect(saveSettings(a, { ...DEFAULT_SETTINGS, dnsWaitHours: 0 })).rejects.toThrow('dnsWaitHours');
    await a.set({ jobSettings: { indexPauseMinSec: 100, indexPauseMaxSec: 10 } });
    expect(await loadSettings(a)).toEqual(DEFAULT_SETTINGS);
  });
});
