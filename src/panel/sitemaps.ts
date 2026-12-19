/**
 * "Sitemaps" tab — FR-MAP-1/2: pick properties, build sitemap URLs from the template or map a URL list,
 * preview, start a job. The background re-checks the inputs (jobs-api).
 */

import { el } from '@shared/dom';
import { t } from '@shared/i18n';
import { icon, withIcon } from '@shared/icons';
import { type GoogleAccountInfo, send } from '@shared/messaging';
import { loadSettings } from '@shared/settings';
import {
  canSubmitSitemaps,
  encodePair,
  isHttpUrl,
  propertyForUrl,
  type Site,
  sitemapFromTemplate,
} from '@shared/sitemaps';
import { say } from './note';
import { createSelector } from './selector';

const MAX_PAIRS = 1000;

interface Pair {
  siteUrl: string | null;
  feedpath: string;
}

export function mountSitemaps(root: HTMLElement): () => Promise<void> {
  let sites: Site[] = [];
  const selected = new Set<string>();

  // FR-AUTH-7: the job runs under one Google account; with several the user picks it here.
  // The design system's value selector (no native <select>), as in the job drawer's filter.
  const account = createSelector('sm-account-label', () => switchAccount());
  const accountRow = el(
    'div',
    { class: 'field field--inline', hidden: '' },
    el('span', { class: 'field-label', id: 'sm-account-label' }, t('smAccount')),
    account.root,
  );
  /** The account whose properties are on screen: the job is bound to it. */
  let loadedAccount: string | null = null;
  const status = el('p', { role: 'status' });
  const error = el('p', { class: 'error', role: 'alert', hidden: '' });
  const filter = el('input', {
    type: 'search',
    id: 'sm-filter',
    autocomplete: 'off',
    placeholder: t('smFilter'),
    'aria-label': t('smFilter'),
  });
  const noSites = el('p', { class: 'muted', hidden: '' }, t('smNoSites'));
  const list = el('ul', { class: 'site-list' });
  const picked = el('p', { class: 'muted', role: 'status' });
  const clearSelection = el(
    'button',
    { type: 'button', class: 'btn btn--sm btn--ghost', disabled: '' },
    ...withIcon('cancel', t('actionClearSelection')),
  );
  const modeTemplate = el('input', { type: 'radio', name: 'sm-mode', id: 'sm-mode-template', checked: '' });
  const modeList = el('input', { type: 'radio', name: 'sm-mode', id: 'sm-mode-list' });
  const urls = el('textarea', { id: 'sm-urls', rows: '6', hidden: '', 'aria-label': t('smModeList') });
  const preview = el('table', { class: 'table' });
  const start = el(
    'button',
    { type: 'button', class: 'btn btn--primary', disabled: '' },
    ...withIcon('play', t('actionStart')),
  );

  // Set while the error on screen is a failed preview's: the next good preview clears only that one.
  let previewError = false;
  const showError = (e: unknown) => {
    error.textContent = e instanceof Error ? e.message : String(e);
    error.hidden = false;
    previewError = false;
  };

  const visible = () => {
    const q = filter.value.trim().toLowerCase();
    return sites.filter((s) => s.siteUrl.toLowerCase().includes(q));
  };

  /** FR-MAP-1: how many are selected, and how many of them the filter hides (they go into the job too). */
  function drawPicked(): void {
    const shown = new Set(visible().map((s) => s.siteUrl));
    const hidden = [...selected].filter((s) => !shown.has(s)).length;
    picked.textContent = !selected.size
      ? ''
      : hidden
        ? t('smSelectedHidden', String(selected.size), String(hidden))
        : t('smSelected', String(selected.size));
    clearSelection.disabled = selected.size === 0;
  }

  function renderSites(): void {
    list.replaceChildren(
      ...visible().map((s) => {
        const box = el('input', { type: 'checkbox', id: `sm-${s.siteUrl}` });
        box.checked = selected.has(s.siteUrl);
        box.addEventListener('change', () => {
          if (box.checked) selected.add(s.siteUrl);
          else selected.delete(s.siteUrl);
          drawPicked();
          updatePreview();
        });
        return el('li', {}, box, el('label', { for: `sm-${s.siteUrl}` }, s.siteUrl));
      }),
    );
    drawPicked();
  }

  async function pairs(): Promise<Pair[]> {
    if (modeTemplate.checked) {
      const { sitemapTemplate } = await loadSettings(browser.storage.local as never);
      return [...selected].map((siteUrl) => ({ siteUrl, feedpath: sitemapFromTemplate(siteUrl, sitemapTemplate) }));
    }
    const lines = [...new Set(urls.value.split(/\s+/).filter(Boolean))];
    return lines.map((feedpath) => ({ siteUrl: propertyForUrl(feedpath, sites), feedpath }));
  }

  let ready = 0; // valid pairs in the last preview
  // Start needs a loaded property list: before the first load, and after a failed one (e.g. not signed
  // in), a URL list would map to no property and the job would fail as no_property.
  let loaded = false;
  const canStart = () => loaded && ready > 0 && ready <= MAX_PAIRS;

  // Previews overlap (template mode waits for the settings, a list does not): only the latest one
  // touches the table and Start. A superseded preview answers null, its failure included.
  let previewTicket = 0;
  async function renderPreview(): Promise<Pair[] | null> {
    const mine = ++previewTicket;
    let all: Pair[];
    try {
      all = await pairs();
    } catch (e) {
      if (mine !== previewTicket) return null;
      throw e;
    }
    if (mine !== previewTicket) return null;
    const ps = all.filter((p) => isHttpUrl(p.feedpath));
    // §8: bad lines are shown in the preview and left out of the job.
    preview.replaceChildren(
      el('tr', {}, el('th', {}, t('smProperty')), el('th', {}, t('smSitemap'))),
      ...all.map((p) =>
        el(
          'tr',
          {},
          el('td', {}, isHttpUrl(p.feedpath) ? (p.siteUrl ?? t('smNoProperty')) : t('smInvalidUrl')),
          el('td', {}, p.feedpath),
        ),
      ),
    );
    ready = ps.length;
    start.disabled = !canStart();
    if (previewError) {
      error.hidden = true;
      previewError = false;
    }
    // §8: a count while picking is a hint; over the limit blocks Start — a warning.
    if (ps.length > MAX_PAIRS) say(status, t('smTooMany', String(MAX_PAIRS)), 'warning');
    else say(status, t('smCount', String(ps.length)));
    return ps;
  }
  /** The latest preview failed: there is no preview, so no job from a stale one. */
  const previewFailed = (e: unknown) => {
    ready = 0;
    start.disabled = true;
    showError(e);
    previewError = true;
  };
  const updatePreview = () => {
    renderPreview().catch(previewFailed);
  };

  const selectAll = el(
    'button',
    { type: 'button', class: 'btn btn--sm btn--ghost' },
    ...withIcon('check', t('actionSelectAll')),
  );
  selectAll.addEventListener('click', () => {
    for (const s of visible()) selected.add(s.siteUrl);
    renderSites();
    updatePreview();
  });
  clearSelection.addEventListener('click', () => {
    selected.clear();
    renderSites();
    updatePreview();
  });
  filter.addEventListener('input', renderSites);
  for (const r of [modeTemplate, modeList]) {
    r.addEventListener('change', () => {
      urls.hidden = !modeList.checked;
      updatePreview();
    });
  }
  urls.addEventListener('input', updatePreview);

  start.addEventListener('click', () => {
    start.disabled = true;
    error.hidden = true;
    renderPreview()
      .catch((e) => {
        previewFailed(e);
        return null;
      })
      .then(async (ps) => {
        // Superseded by a newer preview, or no longer startable: that preview decides, nothing is sent.
        if (!ps || !canStart() || !loadedAccount || loadedAccount !== account.value) return;
        await send({
          type: 'JOB_CREATE',
          kind: 'sitemaps',
          inputs: ps.map((p) => encodePair(p.siteUrl, p.feedpath)),
          account: loadedAccount,
        });
        say(status, t('jobCreated'), 'success');
      })
      .catch(showError)
      .finally(() => {
        start.disabled = !canStart();
      });
  });

  // 301-ui fieldset-group: the section name sits on the border (legend), not in a row of its own.
  root.append(
    error,
    el(
      'fieldset',
      { class: 'fieldset-group' },
      el('legend', {}, ...withIcon('web', t('smSites'))),
      accountRow,
      el('div', { class: 'input-icon' }, icon('magnify'), filter),
      list,
      noSites,
      picked,
      el('div', { class: 'actions' }, selectAll, clearSelection),
    ),
    el(
      'fieldset',
      { class: 'fieldset-group' },
      el('legend', {}, ...withIcon('directions-fork', t('smMode'))),
      el('div', { class: 'choice' }, modeTemplate, el('label', { for: 'sm-mode-template' }, t('smModeTemplate'))),
      el('div', { class: 'choice' }, modeList, el('label', { for: 'sm-mode-list' }, t('smModeList'))),
      urls,
      el('div', { class: 'table-wrap' }, preview),
      el('div', { class: 'actions' }, start),
      status,
    ),
  );

  // Refreshes overlap (tab clicks, panel events): only the latest answer is applied.
  let ticket = 0;

  /** Fills the account picker from the signed-in accounts; keeps the user's choice while it exists. */
  function pickAccount(accounts: GoogleAccountInfo[]): string {
    const signed = accounts.filter((a) => a.signedIn);
    const keep = signed.some((a) => a.sub === account.value) ? account.value : signed[0]?.sub;
    account.setOptions(signed.map((a) => ({ value: a.sub, label: a.label })));
    accountRow.hidden = signed.length < 2;
    if (!keep) throw new Error('blocked_google');
    account.value = keep;
    return keep;
  }

  const load = async () => {
    const mine = ++ticket;
    let list: Site[];
    let sub: string;
    try {
      sub = pickAccount((await send({ type: 'AUTH_STATUS' })).accounts);
      list = (await send({ type: 'SITES_LIST', account: sub })).sites.filter(canSubmitSitemaps);
    } catch (e) {
      if (mine !== ticket) return;
      loadedAccount = null;
      // Not signed in: the background answers blocked_google (FR-AUTH-4). The old list is dropped, not
      // left on screen as if it were current, and Start stays off until a load succeeds. A preview still
      // running is void too: it must not redraw the table afterwards.
      previewTicket++;
      loaded = false;
      sites = [];
      selected.clear();
      noSites.hidden = true;
      renderSites();
      preview.replaceChildren();
      status.textContent = '';
      ready = 0;
      start.disabled = true;
      showError(e instanceof Error && e.message === 'blocked_google' ? new Error(t('smSignInFirst')) : e);
      return;
    }
    if (mine !== ticket) return;
    error.hidden = true;
    // Another account: its properties are another list, nothing stays selected.
    if (loadedAccount !== sub) selected.clear();
    loadedAccount = sub;
    sites = list;
    for (const s of [...selected]) if (!sites.some((x) => x.siteUrl === s)) selected.delete(s);
    loaded = true;
    noSites.hidden = sites.length > 0;
    renderSites();
    try {
      await renderPreview();
    } catch (e) {
      if (mine !== ticket) return;
      previewFailed(e);
    }
  };
  function switchAccount(): void {
    // Until the other account's list arrives, nothing may start under the previous one.
    loaded = false;
    previewTicket++;
    start.disabled = true;
    void load();
  }
  return load;
}
