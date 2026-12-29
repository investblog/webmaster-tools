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
import { mountVault, type VaultUi } from './vault';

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

/** `vault`: the panel's one vault (sidepanel main); its own, mounted here, when none is given. */
export function mountFind(root: HTMLElement, given?: VaultUi): () => Promise<void> {
  let list: FindList | null = null;
  let ticket = 0;

  // Compact, as Cookiepeek's list: one bar (search with its clear button, icon actions), a count line,
  // then one-line rows whose full text is in the tooltip.
  const query = el('input', {
    type: 'search',
    id: 'find-q',
    class: 'find-search__input',
    autocomplete: 'off',
    spellcheck: 'false',
    placeholder: t('findQuery'),
    'aria-label': t('findQuery'),
    title: t('findIntro'),
  });
  const clear = el(
    'button',
    {
      type: 'button',
      class: 'find-search__clear',
      'aria-label': t('actionClear'),
      title: t('actionClear'),
      hidden: '',
    },
    icon('close'),
  );
  const iconButton = (glyph: 'refresh' | 'download', label: string) =>
    el('button', { type: 'button', class: 'btn-icon', 'aria-label': label, title: label }, icon(glyph));
  const refresh = iconButton('refresh', t('findRefresh'));
  const exportButton = iconButton('download', t('actionExportCsv'));
  exportButton.disabled = true;
  const failedNote = el('div', { class: 'warning', role: 'status', hidden: '' });
  const status = el('p', { class: 'muted find-count', role: 'status' });
  const error = el('p', { class: 'error', role: 'alert', hidden: '' });
  const table = el('table', { class: 'table find-table' });
  // FR-VAULT-7: the vault's button in the bar and a login button on each account (they follow its state).
  const vault = given ?? mountVault(root);

  root.append(
    el(
      'div',
      { class: 'find-bar' },
      el('div', { class: 'find-search' }, query, clear),
      refresh,
      exportButton,
      vault.button,
    ),
    failedNote,
    error,
    status,
    el('div', { class: 'table-wrap find-wrap' }, table),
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
          r.namecheap.some((n) => has(n.label)),
      )
      .map((row) => ({ name: row.domain, row }));
    return found.length === 0 && names.length === 1 && invalid.length === 0 ? lookup() : found;
  }

  /** The zone's state: the linked-domain mark in the state's colour, the state's words as its alt and tooltip. */
  function stateIcon(state: FindZone['state'], text: string): HTMLElement {
    const mark = icon('web-link', 'find-state');
    mark.dataset.state = state;
    mark.setAttribute('role', 'img');
    mark.setAttribute('aria-label', text);
    mark.title = text;
    return mark;
  }

  /** One zone on one line: a state mark, the account (ellipsis; the rest in the tooltip), two small icons. */
  function zoneCell(domain: string, z: FindZone): HTMLElement {
    const who = z.account?.name ?? z.connections.join(', ');
    const via = z.connections.filter((c) => c !== z.account?.name);
    const stateText = [
      t(`findState_${z.state}`),
      ...(z.nameServers?.length ? [`→ ${z.nameServers.join(', ')}`] : []),
    ].join(' ');
    const tip = [who, ...(z.account && via.length ? [via.join(', ')] : []), stateText].join(' · ');
    const actions = z.account
      ? [
          el(
            'a',
            {
              class: 'btn-icon btn-icon--xs',
              href: dashLink(z.account.id, domain),
              target: '_blank',
              rel: 'noopener noreferrer',
              'aria-label': t('findOpenDash', who),
              title: t('findOpenDash', who),
            },
            icon('open-in-new'),
          ),
          Object.assign(copyButton(z.account.id, t('findAccountId')), { className: 'btn-icon btn-icon--xs copy-btn' }),
          vault.entryButton(`cf:${z.account.id}`, z.account.name),
        ]
      : [];
    return el(
      'div',
      { class: 'find-zone', title: tip },
      stateIcon(z.state, stateText),
      el('span', { class: 'find-zone__name' }, who),
      ...actions,
    );
  }

  function draw(): void {
    error.hidden = true;
    clear.hidden = !query.value;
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
      el(
        'tr',
        {},
        el('th', { class: 'find-col-domain' }, t('findColDomain')),
        // The providers by their logos: a narrow column keeps its header whole; the name stays for screen readers.
        el(
          'th',
          { class: 'find-col-cf', title: 'Cloudflare' },
          icon('brand-cloudflare'),
          el('span', { class: 'sr-only' }, 'Cloudflare'),
        ),
        el(
          'th',
          { class: 'find-col-nc', title: 'Namecheap' },
          icon('brand-namecheap'),
          el('span', { class: 'sr-only' }, 'Namecheap'),
        ),
      ),
      ...shown.map(({ name, row }) => {
        if (!row) {
          const why = t(unread ? 'findNotFoundReadable' : 'findNotFound');
          return el(
            'tr',
            { class: 'find-missing' },
            el('td', { title: name }, name),
            el('td', { colspan: '2', title: why }, why),
          );
        }
        const shownName = name === row.domain ? name : `${name} → ${row.domain}`;
        const nc = row.namecheap.map((n) => n.label).join(', ');
        return el(
          'tr',
          {},
          el('td', { title: shownName }, shownName),
          el('td', {}, ...row.cloudflare.map((z) => zoneCell(row.domain, z))),
          el(
            'td',
            { class: 'find-nc', title: nc },
            // The login button names the connection (its title): a chip would repeat it in a narrow column.
            ...row.namecheap.map((n) => vault.entryButton(`nc:${n.id}`, n.label)),
          ),
        );
      }),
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
  clear.addEventListener('click', () => {
    query.value = '';
    draw();
    query.focus();
  });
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
          ...row.namecheap.map((n) => [row.domain, 'Namecheap', '', '', n.label, '', '']),
        ];
      }),
    );
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    el('a', { href: url, download: csvFileName('find', new Date()) }).click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  });

  // Every visit asks again (the background keeps its lists 10 minutes, so this is cheap and picks up a
  // connection added meanwhile); "Refresh" makes the background read every connection again.
  return () => Promise.all([load(false), vault.refresh()]).then(() => {});
}
