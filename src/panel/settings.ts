/**
 * "Settings" tab — docs/spec.md FR-SET-4, §8 (its own tab since 2026-12-16; it was a block of
 * "Connections"). Read and written by the panel directly: storage.local is a trusted-context store here.
 */

import { el } from '@shared/dom';
import { t } from '@shared/i18n';
import { withIcon } from '@shared/icons';
import { type Area, type JobSettings, loadSettings, saveSettings, validateSettings } from '@shared/settings';
import { block } from './connections';
import { say } from './note';

/** Mounts the tab; returns its refresh (the stored settings, e.g. after a backup import). */
export function mountSettings(root: HTMLElement): () => Promise<void> {
  const area = browser.storage.local as unknown as Area;
  const field = (id: string, type: 'text' | 'number') => el('input', { type, id, autocomplete: 'off' });
  const sitemap = field('set-sitemap', 'text');
  const pauseMin = field('set-pause-min', 'number');
  const pauseMax = field('set-pause-max', 'number');
  const dnsWait = field('set-dns-wait', 'number');

  const ui = block<JobSettings>(render);
  /** The save just made: its render says so (a refresh clears the line). */
  let saved = false;
  function render(s: JobSettings): void {
    sitemap.value = s.sitemapTemplate;
    pauseMin.value = String(s.indexPauseMinSec);
    pauseMax.value = String(s.indexPauseMaxSec);
    dnsWait.value = String(s.dnsWaitHours);
    say(ui.status, saved ? t('settingsSaved') : '', saved ? 'success' : undefined);
    saved = false;
  }
  ui.actions.append(
    ui.button(
      t('actionSave'),
      'check',
      async () => {
        say(ui.status, ''); // an earlier "Saved" must not stand beside this attempt's error
        const s: JobSettings = {
          sitemapTemplate: sitemap.value.trim(),
          indexPauseMinSec: pauseMin.valueAsNumber,
          indexPauseMaxSec: pauseMax.valueAsNumber,
          dnsWaitHours: dnsWait.valueAsNumber,
        };
        const error = validateSettings(s);
        if (error) throw new Error(t(`settingsError_${error}`));
        await saveSettings(area, s);
        saved = true;
        return s;
      },
      'primary',
    ),
  );

  root.append(
    el(
      'fieldset',
      { class: 'fieldset-group' },
      el('legend', {}, ...withIcon('cog', t('settingsTitle'))),
      el('label', { for: 'set-sitemap' }, t('settingsSitemap')),
      sitemap,
      el('label', { for: 'set-pause-min' }, t('settingsPauseMin')),
      pauseMin,
      el('label', { for: 'set-pause-max' }, t('settingsPauseMax')),
      pauseMax,
      el('label', { for: 'set-dns-wait' }, t('settingsDnsWait')),
      dnsWait,
      el('p', { class: 'muted' }, t('settingsHint')),
      ui.actions,
      ui.status,
      ui.error,
    ),
  );
  return () => loadSettings(area).then(render, ui.showError);
}
