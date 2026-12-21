/**
 * "Domains" tab — FR-DOM-1/2: a pasted list or a TXT/CSV file → preview (already yours? where the TXT
 * goes, ADR-0006) → Start. The background re-checks the list (jobs-api) and makes the same choices in
 * its steps (domain-steps), so the preview is what the job meets.
 */

import { el } from '@shared/dom';
import { cnameOntoJob, csvFirstColumn, isRootDomain, parseDomainList, parseSiteAddress } from '@shared/domains';
import { t } from '@shared/i18n';
import { withIcon } from '@shared/icons';
import { type DomainPreview, type GoogleAccountInfo, send, type ZoneTarget } from '@shared/messaging';
import { confirmWarning } from './dialog';
import { say } from './note';
import { createSelector } from './selector';

/** FR-DOM-1: domains per job. */
export const MAX_DOMAINS = 1000;
/** FR-DOM-2: properties per Search Console account (docs/research/google-api-facts.md). */
export const MAX_PROPERTIES = 1000;

/**
 * FR-DOM-2: what goes into the job — every owned domain (the job marks it `exists`) and the new ones
 * that still fit under the account's property limit, in input order.
 */
export function domainsToStart(preview: DomainPreview[], properties: number): { take: string[]; left: number } {
  let free = Math.max(0, MAX_PROPERTIES - properties);
  const take: string[] = [];
  let left = 0;
  for (const d of preview) {
    if (d.exists) take.push(d.domain);
    else if (free > 0) {
      take.push(d.domain);
      free--;
    } else left++;
  }
  return { take, left };
}

/** ADR-0007: one choice per connection and account (a user token may hold several accounts). */
const targetKey = (x: ZoneTarget) => `${x.connectionId} ${x.accountId}`;

/** ADR-0007: a new domain in no Cloudflare connection that a job could add there (a root domain). */
const creatable = (d: DomainPreview) => !d.exists && d.zone === 'none' && isRootDomain(d.domain);

/**
 * FR-DOM-12: a domain whose nameservers the job would switch at Namecheap — at a Namecheap account, and
 * waiting for its NS or about to be added to Cloudflare (`target` chosen).
 */
const switchable = (d: DomainPreview, target?: string) =>
  !d.exists && !!d.registrar && (d.zone === 'ns_pending' || (!!target && creatable(d)));

/**
 * `target`: the connection label new domains go to (ADR-0007), when the user chose one; `switching`: the
 * "Switch nameservers at Namecheap" box is ticked (FR-DOM-12).
 */
function dnsText(d: DomainPreview, target?: string, switching = false): string {
  const label = d.connection ?? '';
  const nc = switching && switchable(d, target) ? d.registrar : undefined;
  if (target && creatable(d)) return nc ? t('domZone_create_switch', target, nc) : t('domZone_create', target);
  if (d.zone === 'ns_pending') {
    const pair = (d.nameServers ?? []).join(', ');
    return nc ? t('domZone_ns_switch', label, pair, nc) : t('domZone_ns_pending', label, pair);
  }
  return t(`domZone_${d.zone}`, label);
}

export function mountDomains(root: HTMLElement): () => Promise<void> {
  const account = createSelector('dom-account-label', () => switchAccount());
  const accountRow = el(
    'div',
    { class: 'field field--inline', hidden: '' },
    el('span', { class: 'field-label', id: 'dom-account-label' }, t('smAccount')),
    account.root,
  );
  // ADR-0007 p. 1: where to add the root domains that are in no Cloudflare connection — off by default.
  const target = createSelector('dom-create-label', () => drawTable());
  // FR-DOM-10: site records for the zones the job adds — shown only once a connection is chosen.
  const siteAddress = el('input', {
    type: 'text',
    id: 'dom-site',
    autocomplete: 'off',
    spellcheck: 'false',
    placeholder: t('domSitePlaceholder'),
  });
  const siteProxied = el('input', { type: 'checkbox', id: 'dom-site-proxied' });
  const siteRow = el(
    'div',
    { class: 'field', hidden: '' },
    el('label', { for: 'dom-site', class: 'field-label' }, t('domSite')),
    siteAddress,
    el('p', { class: 'muted' }, t('domSiteHint')),
    el('div', { class: 'choice' }, siteProxied, el('label', { for: 'dom-site-proxied' }, t('domSiteProxied'))),
  );
  const targetRow = el(
    'div',
    { class: 'field field--inline', hidden: '' },
    el('span', { class: 'field-label', id: 'dom-create-label' }, t('domCreate')),
    target.root,
  );
  // FR-DOM-12: off by default; shown while the preview has domains the job could switch at Namecheap.
  const switchNs = el('input', { type: 'checkbox', id: 'dom-switch-ns' });
  const switchText = el('label', { for: 'dom-switch-ns' });
  const switchRow = el('div', { class: 'choice', hidden: '' }, switchNs, switchText);
  switchNs.addEventListener('change', () => drawTable());
  const ncWarning = el('p', { class: 'warning', role: 'status', hidden: '' });
  const error = el('p', { class: 'error', role: 'alert', hidden: '' });
  const input = el('textarea', { id: 'dom-input', rows: '8', 'aria-label': t('domInput') });
  const file = el('input', { type: 'file', id: 'dom-file', accept: '.txt,.csv,text/plain,text/csv', hidden: '' });
  const fileButton = el(
    'button',
    { type: 'button', class: 'btn btn--sm btn--ghost' },
    ...withIcon('upload', t('domFile')),
  );
  const clearButton = el(
    'button',
    { type: 'button', class: 'btn btn--sm btn--ghost', disabled: '' },
    ...withIcon('cancel', t('actionClear')),
  );
  const parsed = el('p', { class: 'muted', role: 'status' });
  const previewButton = el(
    'button',
    { type: 'button', class: 'btn btn--sm btn--ghost', disabled: '' },
    ...withIcon('eye', t('actionPreview')),
  );
  const table = el('table', { class: 'table' });
  const warning = el('p', { class: 'warning', role: 'status', hidden: '' });
  const status = el('p', { role: 'status' });
  const start = el(
    'button',
    { type: 'button', class: 'btn btn--primary', disabled: '' },
    ...withIcon('play', t('actionStart')),
  );

  /** The account the panel may start under: set by a successful load. */
  let loadedAccount: string | null = null;
  /** What the shown preview was made for; Start sends only when the input and account still match it. */
  let previewed: { key: string; take: string[]; rows: DomainPreview[]; targets: ZoneTarget[] } | null = null;
  let previewTicket = 0;

  const domains = () => parseDomainList(input.value);
  const keyOf = (list: string[]) => `${loadedAccount}\n${list.join('\n')}`;
  const showError = (e: unknown) => {
    error.textContent = e instanceof Error ? e.message : String(e);
    error.hidden = false;
  };

  /** The input changed: the old preview no longer applies. */
  function onInput(): void {
    previewTicket++;
    previewed = null;
    table.replaceChildren();
    targetRow.hidden = true;
    siteRow.hidden = true;
    switchRow.hidden = true;
    // FR-DOM-12: off by default for every new preview.
    switchNs.checked = false;
    ncWarning.hidden = true;
    warning.hidden = true;
    status.textContent = '';
    const { domains: list, invalid } = domains();
    parsed.replaceChildren(
      t('domCount', String(list.length), String(invalid.length)),
      ...(invalid.length ? [el('br'), t('domInvalid', invalid.slice(0, 20).join(' '))] : []),
    );
    const tooMany = list.length > MAX_DOMAINS;
    if (tooMany) {
      warning.textContent = t('domTooMany', String(MAX_DOMAINS));
      warning.hidden = false;
    }
    previewButton.disabled = !loadedAccount || list.length === 0 || tooMany;
    clearButton.disabled = !input.value.trim();
    start.disabled = true;
  }

  /** The connection new domains go to: chosen and shown, else none. */
  const chosenTarget = (): ZoneTarget | undefined =>
    targetRow.hidden ? undefined : previewed?.targets.find((x) => targetKey(x) === target.value);

  /** FR-DOM-12: the taken domains the job would switch at Namecheap, by the choices on screen. */
  const toSwitch = (): DomainPreview[] => {
    if (!previewed) return [];
    const taken = new Set(previewed.take);
    const label = chosenTarget()?.label;
    return previewed.rows.filter((d) => taken.has(d.domain) && switchable(d, label));
  };
  /** The box ticked and shown, with domains to switch. */
  const switching = () => !switchRow.hidden && switchNs.checked && toSwitch().length > 0;

  /** The preview table; the DNS column follows the "Add to Cloudflare" and Namecheap choices. */
  function drawTable(): void {
    if (!previewed) return;
    const taken = new Set(previewed.take);
    const label = chosenTarget()?.label;
    siteRow.hidden = !label;
    const count = toSwitch().length;
    switchRow.hidden = count === 0;
    switchText.textContent = t('domSwitchNs', String(count));
    const on = switching();
    const gsc = (d: DomainPreview) => (d.exists ? 'domExists' : taken.has(d.domain) ? 'domNew' : 'domOverLimit');
    table.replaceChildren(
      el('tr', {}, el('th', {}, t('domColDomain')), el('th', {}, t('domColGsc')), el('th', {}, t('domColDns'))),
      ...previewed.rows.map((d) =>
        el(
          'tr',
          { 'data-zone': d.zone },
          el('td', {}, d.domain),
          el('td', {}, t(gsc(d))),
          el('td', {}, gsc(d) === 'domNew' ? dnsText(d, label, on) : ''),
        ),
      ),
    );
  }

  async function runPreview(): Promise<void> {
    const list = domains().domains;
    const sub = loadedAccount;
    if (!sub || list.length === 0 || list.length > MAX_DOMAINS) return;
    const mine = ++previewTicket;
    previewButton.disabled = true;
    error.hidden = true;
    try {
      const answer = await send({ type: 'DOMAINS_PREVIEW', account: sub, domains: list });
      if (mine !== previewTicket) return;
      const { take, left } = domainsToStart(answer.domains, answer.properties);
      const taken = new Set(take);
      // The choice made for the last preview stays when its connection is still offered.
      const kept = answer.targets.some((x) => targetKey(x) === target.value) ? target.value : '';
      target.setOptions([
        { value: '', label: t('domCreateNo') },
        ...answer.targets.map((x) => ({ value: targetKey(x), label: x.label })),
      ]);
      target.value = kept;
      targetRow.hidden = !(answer.targets.length && answer.domains.some((d) => taken.has(d.domain) && creatable(d)));
      warning.hidden = left === 0;
      warning.textContent = left ? t('domPropertyLimit', String(answer.properties), String(left)) : '';
      // FR-DOM-12: a Namecheap account whose list could not be read — its domains are not marked.
      const failed = answer.registrarFailed ?? [];
      ncWarning.hidden = failed.length === 0;
      ncWarning.textContent = failed.length
        ? t('domNcFailed', failed.map((f) => `${f.label} (${f.error})`).join('; '))
        : '';
      previewed = { key: keyOf(list), take, rows: answer.domains, targets: answer.targets };
      drawTable();
      say(status, t('domReady', String(take.length)), 'info');
      start.disabled = take.length === 0;
    } catch (e) {
      if (mine !== previewTicket) return;
      showError(e instanceof Error && e.message === 'blocked_google' ? new Error(t('smSignInFirst')) : e);
    } finally {
      if (mine === previewTicket) previewButton.disabled = false;
    }
  }

  input.addEventListener('input', onInput);
  // FR-DOM-1: empties the input; the preview made for it goes too (onInput).
  clearButton.addEventListener('click', () => {
    input.value = '';
    onInput();
    input.focus();
  });
  fileButton.addEventListener('click', () => file.click());
  file.addEventListener('change', () => {
    const f = file.files?.[0];
    if (!f) return;
    f.text().then((text) => {
      input.value = /\.csv$/i.test(f.name) || f.type === 'text/csv' ? csvFirstColumn(text) : text;
      file.value = '';
      onInput();
    }, showError);
  });
  previewButton.addEventListener('click', () => void runPreview());

  /** Only the preview on screen may start, for the input and account it was made for. */
  const current = () => {
    const list = domains().domains;
    const ok = previewed && loadedAccount && previewed.key === keyOf(list) && loadedAccount === account.value;
    return ok ? previewed : null;
  };

  start.addEventListener('click', () => void startJob());

  async function startJob(): Promise<void> {
    let sent = current();
    if (!sent || !loadedAccount) {
      start.disabled = true;
      return;
    }
    const sub = loadedAccount;
    const zoneTarget = chosenTarget();
    const taken = new Set(sent.take);
    const adding = zoneTarget ? sent.rows.filter((d) => taken.has(d.domain) && creatable(d)).length : 0;
    // FR-DOM-10: the site address, if typed, must read as IPv4 or a host name (the background checks again).
    const typed = adding ? siteAddress.value.trim() : '';
    const site = typed ? parseSiteAddress(typed) : null;
    const selfCname = !!site && cnameOntoJob(site, sent.take);
    if ((typed && !site) || selfCname) {
      error.textContent = t(selfCname ? 'domSiteSelf' : 'domSiteInvalid');
      error.hidden = false;
      siteAddress.focus();
      return;
    }
    const proxied = siteProxied.checked;
    // FR-DOM-12: how many domains the job will switch at Namecheap.
    const switched = switching() ? toSwitch().length : 0;
    start.disabled = true;
    error.hidden = true;
    // ADR-0007 p. 7, ADR-0016 p. 6: adding domains or switching nameservers starts only after the warnings.
    if (adding || switched) {
      const ns = switched ? [t('domWarnNsCount', String(switched)), t('domWarnNsForwarding')] : [];
      const items = adding
        ? [
            ...['domWarnRecords', 'domWarnDnssec', 'domWarnLimits', 'domWarnPending', 'domWarnNoDelete'].map((k) =>
              t(k),
            ),
            ...ns,
          ]
        : [...ns, t('domWarnRecords'), t('domWarnDnssec')];
      // FR-DOM-10: the dialog says which site records will be made.
      if (site) items.unshift(t(proxied ? 'domWarnSiteProxied' : 'domWarnSite', site.type, site.content));
      const go = await confirmWarning(root, {
        title: t(adding ? 'domWarnTitle' : 'domWarnNsTitle'),
        intro: adding ? t('domWarnIntro', String(adding)) : t('domWarnNsIntro', String(switched)),
        items,
        confirm: t('domWarnConfirm'),
      });
      // The form may have changed behind the dialog: then nothing starts.
      const siteChanged = siteAddress.value.trim() !== typed || siteProxied.checked !== proxied;
      const nsChanged = (switching() ? toSwitch().length : 0) !== switched;
      if (current() !== sent || chosenTarget() !== zoneTarget || siteChanged || nsChanged) sent = null;
      if (!go || !sent) {
        // Start comes back as the preview on screen allows it (a new one may have nothing to take).
        start.disabled = !current()?.take.length;
        return;
      }
    }
    const createZone =
      adding && zoneTarget
        ? { createZone: { connectionId: zoneTarget.connectionId, accountId: zoneTarget.accountId } }
        : {};
    const siteRecord = createZone.createZone && typed ? { siteRecord: { address: typed, proxied } } : {};
    const switchFlag = switched ? { switchNs: true } : {};
    // The answer touches the form only while its preview is still the one on screen: the list may
    // have been edited and previewed again meanwhile.
    send({
      type: 'JOB_CREATE',
      kind: 'domains',
      inputs: sent.take,
      account: sub,
      ...createZone,
      ...siteRecord,
      ...switchFlag,
    })
      .then(() => {
        if (previewed !== sent) return;
        say(status, t('jobCreated'), 'success');
        previewed = null;
      })
      .catch((e) => {
        if (previewed !== sent) return;
        showError(e);
        start.disabled = false;
      });
  }

  root.append(
    error,
    el(
      'fieldset',
      { class: 'fieldset-group' },
      el('legend', {}, ...withIcon('web', t('domTitle'))),
      accountRow,
      el('label', { for: 'dom-input', class: 'field-label' }, t('domInput')),
      input,
      file,
      parsed,
      el('div', { class: 'actions' }, fileButton, previewButton, clearButton),
    ),
    el(
      'fieldset',
      { class: 'fieldset-group' },
      el('legend', {}, ...withIcon('dns', t('domPreview'))),
      el('div', { class: 'table-wrap' }, table),
      targetRow,
      siteRow,
      switchRow,
      warning,
      ncWarning,
      el('div', { class: 'actions' }, start),
      status,
    ),
  );
  onInput();

  // Refreshes overlap (tab clicks): only the latest answer is applied.
  let ticket = 0;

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
    onInput(); // void the preview at once, not after AUTH_STATUS: no Start or late answer in between
    let sub: string;
    try {
      sub = pickAccount((await send({ type: 'AUTH_STATUS' })).accounts);
    } catch (e) {
      if (mine !== ticket) return;
      loadedAccount = null;
      onInput();
      showError(e instanceof Error && e.message === 'blocked_google' ? new Error(t('smSignInFirst')) : e);
      return;
    }
    if (mine !== ticket) return;
    error.hidden = true;
    // The property list and Cloudflare connections may have changed since the preview (another
    // account, or the same one while the tab was away): the preview on screen is void.
    loadedAccount = sub;
    onInput();
  };
  function switchAccount(): void {
    loadedAccount = null;
    onInput();
    void load();
  }
  return load;
}
