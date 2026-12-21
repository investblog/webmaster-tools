/**
 * The panel's tabs, in the order of the work (docs/spec.md §8, owner 2026-12-16). One list for the panel
 * and the welcome page, whose "Where to start" steps are these tabs: the two cannot drift apart.
 */

import type { IconName } from '@shared/icons';

export const TABS = [
  { id: 'connections', label: 'tabConnections', glyph: 'key' },
  { id: 'domains', label: 'tabDomains', glyph: 'web' },
  { id: 'sitemaps', label: 'tabSitemaps', glyph: 'target' },
  { id: 'indexing', label: 'tabIndexing', glyph: 'web-scan' },
  { id: 'jobs', label: 'tabJobs', glyph: 'progress-wrench' },
  { id: 'find', label: 'tabFind', glyph: 'magnify' },
  { id: 'settings', label: 'tabSettings', glyph: 'cog' },
] as const satisfies readonly { id: string; label: string; glyph: IconName }[];

export type TabId = (typeof TABS)[number]['id'];
