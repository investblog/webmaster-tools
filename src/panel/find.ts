/**
 * "Find" tab — FR-FIND: which Cloudflare account and which Namecheap account hold a domain. One table
 * of every domain the connections see, filtered as you type; two or more names switch to a lookup in
 * the order given. The background builds the list (FIND_LIST) without a single token or key.
 */

import { csvFileName, toCsv } from '@shared/csv';
import { el } from '@shared/dom';
import { parseDomainList, zoneCandidates } from '@shared/domains';
import { t } from '@shared/i18n';
import { icon, withIcon } from '@shared/icons';
import { type FindList, type FindRow, type FindZone, send } from '@shared/messaging';
import { askNamecheapAccess } from './connections';
import { copyButton } from './copy';

/** FR-FIND-5: rows drawn at once, and the most names a lookup takes. */
export const MAX_ROWS = 200;

/** U-28: the zone in the Cloudflare dashboard — not documented, checked live before release. */
const dashLink = (accountId: string, zone: string) =>
  `https://dash.cloudflare.com/${encodeURIComponent(accountId)}/${encodeURIComponent(zone)}`;

/** A line of the table: a row, or a looked-up name no readable connection has. */
interface Line {
  name: string;
  row?: FindRow;
}

export function mountFind(root: HTMLElement): () => Promise<void> {
  let list: FindList | null = null;
  let ticket = 0;

  const query = el('input', {
    type: 'search',
    id: 'find-q',
    autocomplete: 'off',
    spellcheck: 'false',
    placeholder: t('findQuery'),
    'aria-label': t('findQuery'),
  });
  const refresh = el(
    'button',
    { type: 'button', class: 'btn btn--sm btn--ghost' },
    ...withIcon('refresh', t('findRefresh')),
  );
  const exportButton = el(
    'button',
    { type: 'button', class: 'btn btn--sm btn--ghost', disabled: '' },
    ...withIcon('download', t('actionExportCsv')),
  );
  const failedNote = el('div', { class: 'warning', role: 'status', hidden: '' });
  const status = el('p', { class: 'muted', role: 'status' });
  const error = el('p', { class: 'error', role: 'alert', hidden: '' });
  const table = el('table', { class: 'table find-table' });

  root.append(
    el('p', { class: 'muted' }, t('findIntro')),
    el('div', { class: 'find-bar' }, query, refresh, exportButton),
    failedNote,
    error,
    status,
    el('div', { class: 'table-wrap' }, table),
  );

  /**
   * FR-FIND-2: a filter, or a lookup when the field holds two or more names — or one full name the
   * filter does not find (`blog.a.com` lives in the zone `a.com`; "not found" must be said, not 0 rows).
   */
  function lines(): Line[] | 'too_many' {
    if (!list) return [];
    const rows = list.rows;
    const text = query.value.trim().toLowerCase();
    const { domains: names, invalid } = parseDomainList(text);
    const lookup = (): Line[] => {
      const by = new Map(rows.map((r) => [r.domain, r]));
      return names.map((name) => {
        const zone = zoneCandidates(name).find((c) => by.has(c));
        return { name, row: zone ? by.get(zone) : undefined };
      });
    };
    if (names.length >= 2) return names.length > MAX_ROWS ? 'too_many' : lookup();
    const has = (s: string) => s.toLowerCase().includes(text);
    const found = rows
      .filter(
        (r) =>
          !text ||
          has(r.domain) ||
          r.cloudflare.some((z) => z.connections.some(has) || (z.account && has(z.account.name))) ||
          r.namecheap.some(has),
      )
      .map((row) => ({ name: row.domain, row }));
    return found.length === 0 && names.length === 1 && invalid.length === 0 ? lookup() : found;
  }

  function zoneCell(domain: string, z: FindZone): HTMLElement {
    const who = z.account?.name ?? z.connections.join(', ');
    const via = z.connections.filter((c) => c !== z.account?.name);
    const state = el(
      'span',
      { class: 'find-state', 'data-state': z.state },
      t(`findState_${z.state}`),
      ...(z.nameServers?.length ? [` → ${z.nameServers.join(', ')}`] : []),
    );
    const actions = z.account
      ? [
          el(
            'a',
            {
              class: 'btn-icon',
              href: dashLink(z.account.id, domain),
              target: '_blank',
              rel: 'noopener noreferrer',
              'aria-label': t('findOpenDash', who),
              title: t('findOpenDash', who),
            },
            icon('open-in-new'),
          ),
          copyButton(z.account.id, t('findAccountId')),
        ]
      : [];
    return el(
      'div',
      { class: 'find-zone' },
      el('strong', {}, who),
      ...(z.account && via.length ? [el('span', { class: 'muted' }, ` · ${via.join(', ')}`)] : []),
      ' ',
      state,
      ...actions,
    );
  }

  function draw(): void {
    error.hidden = true;
    const all = lines();
    if (all === 'too_many') {
      table.replaceChildren();
      status.textContent = '';
      error.textContent = t('findTooMany', String(MAX_ROWS));
      error.hidden = false;
      exportButton.disabled = true;
      return;
    }
    const unread = (list?.failed.length ?? 0) > 0;
    const shown = all.slice(0, MAX_ROWS);
    status.textContent = !list
      ? ''
      : list.rows.length === 0 && !unread
        ? t('findEmpty')
        : all.length > MAX_ROWS
          ? t('findShownOf', String(MAX_ROWS), String(all.length))
          : t('findCount', String(all.length));
    exportButton.disabled = all.length === 0;
    table.replaceChildren(
      el('tr', {}, el('th', {}, t('findColDomain')), el('th', {}, 'Cloudflare'), el('th', {}, 'Namecheap')),
      ...shown.map(({ name, row }) =>
        row
          ? el(
              'tr',
              {},
              el('td', {}, name === row.domain ? name : `${name} → ${row.domain}`),
              el('td', {}, ...row.cloudflare.map((z) => zoneCell(row.domain, z))),
              el('td', {}, row.namecheap.join(', ')),
            )
          : el(
              'tr',
              { class: 'find-missing' },
              el('td', {}, name),
              el('td', { colspan: '2' }, t(unread ? 'findNotFoundReadable' : 'findNotFound')),
            ),
      ),
    );
  }

  function drawFailed(): void {
    const failed = list?.failed ?? [];
    failedNote.hidden = failed.length === 0;
    if (!failed.length) return;
    const parts: (string | HTMLElement)[] = [t('findFailed', failed.map((f) => `${f.label} (${f.error})`).join('; '))];
    if (failed.some((f) => f.access)) {
      const allow = el(
        'button',
        { type: 'button', class: 'btn btn--sm btn--ghost' },
        ...withIcon('key', t('findAllowNc')),
      );
      // FR-FIND-3: the host request belongs to this click (a user gesture), never to opening the tab.
      allow.addEventListener('click', () => {
        const granted = askNamecheapAccess();
        void granted.then((ok) => (ok ? load(true) : undefined)).catch(() => {});
      });
      parts.push(' ', allow);
    }
    failedNote.replaceChildren(el('p', {}, ...parts));
  }

  async function load(again: boolean): Promise<void> {
    const mine = ++ticket;
    refresh.disabled = true;
    status.textContent = t('findLoading');
    error.hidden = true;
    try {
      const answer = await send({ type: 'FIND_LIST', ...(again ? { refresh: true } : {}) });
      if (mine !== ticket) return;
      list = answer;
      drawFailed();
      draw();
    } catch (e) {
      if (mine !== ticket) return;
      status.textContent = '';
      error.textContent = e instanceof Error ? e.message : String(e);
      error.hidden = false;
    } finally {
      if (mine === ticket) refresh.disabled = false;
    }
  }

  query.addEventListener('input', () => draw());
  // FR-FIND-2: a one-line field drops the line breaks of a pasted column ("a.com\nb.com" → "a.comb.com"):
  // they become spaces, so a column from a spreadsheet stays a list.
  query.addEventListener('paste', (e) => {
    const text = e.clipboardData?.getData('text') ?? '';
    if (!/[\r\n]/.test(text)) return;
    e.preventDefault();
    const at = query.selectionStart ?? query.value.length;
    query.setRangeText(text.trim().replace(/\s+/g, ' '), at, query.selectionEnd ?? at, 'end');
    draw();
  });
  refresh.addEventListener('click', () => void load(true));
  exportButton.addEventListener('click', () => {
    const all = lines();
    if (all === 'too_many') return;
    const csv = toCsv(
      [
        t('findColDomain'),
        t('findCsvProvider'),
        t('findCsvAccount'),
        t('findCsvAccountId'),
        t('findCsvConnection'),
        t('findCsvState'),
        t('findCsvNameServers'),
      ],
      all.flatMap(({ name, row }) => {
        if (!row) return [[name, '', '', '', '', t('findNotFound'), '']];
        return [
          ...row.cloudflare.map((z) => [
            row.domain,
            'Cloudflare',
            z.account?.name ?? '',
            z.account?.id ?? '',
            z.connections.join(' '),
            z.state,
            (z.nameServers ?? []).join(' '),
          ]),
          ...row.namecheap.map((label) => [row.domain, 'Namecheap', '', '', label, '', '']),
        ];
      }),
    );
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    el('a', { href: url, download: csvFileName('find', new Date()) }).click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  });

  // Every visit asks again (the background keeps its lists 10 minutes, so this is cheap and picks up a
  // connection added meanwhile); "Refresh" makes the background read every connection again.
  return () => load(false);
}
