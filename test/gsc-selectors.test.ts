// @vitest-environment happy-dom
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  inspectedUrlOf,
  inspectionIdOf,
  isVisible,
  type ModalState,
  openModal,
  resourceOf,
  uiLanguage,
  validResource,
} from '@/providers/google/automation/selectors';
import { checkResult, checkStart } from '@/providers/google/automation/self-check';

// Snapshots of the owner's console, sanitized (docs/research/gsc-ui.md). They carry no stylesheet and
// happy-dom has no layout, so visibility is a stub: `hidden` marks what the live page would not render.
const visible = (el: Element) => !el.closest('[hidden]');
const HREF =
  'https://search.google.com/search-console/inspect?resource_id=https%3A%2F%2Fexample.com%2F&id=SYNTHETIC_ID';

function load(name: string): string {
  const html = readFileSync(resolve(import.meta.dirname, 'fixtures/gsc', `${name}.html`), 'utf8');
  document.body.innerHTML = html;
  document.documentElement.lang = /lang=([\w-]+)/.exec(html)?.[1] ?? '';
  return html;
}

const PANELS = ['inspect-on-google', 'inspect-on-google-ru', 'inspect-not-on-google'];
const ALERTS = ['inspect-not-in-property', 'inspect-not-in-property-ru'];

beforeEach(() => {
  document.body.innerHTML = '';
  document.documentElement.lang = '';
});

describe('address (U-8)', () => {
  it('the property is resource_id, as the API spells it', () => {
    expect(resourceOf(HREF)).toBe('https://example.com/');
    expect(resourceOf('https://search.google.com/search-console?resource_id=sc-domain%3Aexample.com')).toBe(
      'sc-domain:example.com',
    );
  });
  it('no property, or one that is not a property', () => {
    expect(resourceOf('https://search.google.com/search-console')).toBeNull();
    expect(resourceOf('https://search.google.com/search-console?resource_id=')).toBeNull();
    expect(resourceOf('https://search.google.com/search-console?resource_id=sc-domain%3A')).toBeNull();
    expect(resourceOf('https://search.google.com/search-console?resource_id=example.com')).toBeNull();
    expect(resourceOf('https://search.google.com/search-console?resource_id=javascript%3Aalert(1)')).toBeNull();
    expect(resourceOf('not a url')).toBeNull();
    for (const bad of [
      'sc-domain%3A%20',
      'sc-domain%3Aexample.com%2Fpath',
      'sc-domain%3Alocalhost',
      'sc-domain%3Aa..b',
      'sc-domain%3A-example.com',
      'sc-domain%3Aexample-.com',
      'sc-domain%3A---.com',
      `sc-domain%3A${'a'.repeat(64)}.com`,
    ]) {
      expect(resourceOf(`https://search.google.com/search-console?resource_id=${bad}`)).toBeNull();
    }
    expect(resourceOf('https://search.google.com/search-console?resource_id=sc-domain%3Axn--e1afmkfd.xn--p1ai')).toBe(
      'sc-domain:xn--e1afmkfd.xn--p1ai',
    );
  });
  it('the inspection id, only on the inspection page', () => {
    expect(inspectionIdOf(HREF)).toBe('SYNTHETIC_ID');
    expect(inspectionIdOf('https://search.google.com/search-console?resource_id=x')).toBeNull();
    // The HTTPS detail of an inspection carries the same id, but it is not the inspection page.
    expect(
      inspectionIdOf('https://search.google.com/search-console/inspect/https?resource_id=x&id=SYNTHETIC_ID'),
    ).toBeNull();
  });
  it('a second Google account: /u/<N>/ in front of the path (seen live 2026-12-13)', () => {
    expect(inspectionIdOf('https://search.google.com/u/1/search-console/inspect?resource_id=x&id=AB')).toBe('AB');
    expect(inspectionIdOf('https://search.google.com/u/x/search-console/inspect?resource_id=x&id=AB')).toBeNull();
    expect(resourceOf('https://search.google.com/u/1/search-console?hl=en&resource_id=https://example.com/')).toBe(
      'https://example.com/',
    );
  });
  it('a property value on its own (what JOB_CREATE keeps)', () => {
    expect(validResource('sc-domain:example.com')).toBe('sc-domain:example.com');
    expect(validResource('https://example.com/')).toBe('https://example.com/');
    for (const bad of ['', 'example.com', 'sc-domain:', 'sc-domain:example', 'ftp://example.com/'])
      expect(validResource(bad), bad).toBeNull();
  });
  it('language: the primary subtag of <html lang>', () => {
    expect(uiLanguage('en-GB')).toBe('en');
    expect(uiLanguage('EN')).toBe('en');
    expect(uiLanguage('ru')).toBe('ru');
    expect(uiLanguage('de')).toBeNull();
    expect(uiLanguage('')).toBeNull();
  });
});

describe('the inspected URL (ADR-0009)', () => {
  it('is the text of the one visible result header (snapshot inspect-url-header)', () => {
    load('inspect-url-header');
    expect(inspectedUrlOf(document, visible)).toBe('https://example.com/');
  });
  it('a hidden earlier page keeps its own header: only the visible one counts', () => {
    const html = load('inspect-url-header');
    document.body.innerHTML = `<div hidden>${html.replace('https://example.com/<', 'https://example.com/old<').replaceAll('https://example.com/', 'https://example.com/old')}</div>${html}`;
    expect(inspectedUrlOf(document, visible)).toBe('https://example.com/');
  });
  it('none, two visible or an empty one: null', () => {
    expect(inspectedUrlOf(document, visible)).toBeNull();
    const html = load('inspect-url-header');
    document.body.innerHTML = html + html;
    expect(inspectedUrlOf(document, visible)).toBeNull();
    document.body.innerHTML = '<div jscontroller="S73FSb"><div jsname="us8Fnf"> </div></div>';
    expect(inspectedUrlOf(document, visible)).toBeNull();
  });
});

describe('FR-IDX-4 start check', () => {
  it.each(PANELS)('passes on %s', (name) => {
    load(name);
    const r = checkStart(document, HREF, visible);
    expect(r).toMatchObject({ ok: true, resource: 'https://example.com/' });
    if (r.ok) expect(r.searchInput.getAttribute('role')).toBe('combobox');
  });
  it('the language comes from the page: en-GB and ru are supported', () => {
    load('inspect-on-google');
    expect(checkStart(document, HREF, visible)).toMatchObject({ ok: true, language: 'en' });
    load('inspect-on-google-ru');
    expect(checkStart(document, HREF, visible)).toMatchObject({ ok: true, language: 'ru' });
  });
  // Owner, 2026-12-19: «мы ведь на общие элементы нацелены» — the loop leans on structure, not texts.
  it('another language: the start goes on, the language named as not one of the captured', () => {
    load('inspect-on-google');
    document.documentElement.lang = 'de-DE';
    expect(checkStart(document, HREF, visible)).toMatchObject({ ok: true, language: null, lang: 'de' });
  });
  it('no property in the address comes first', () => {
    load('inspect-on-google');
    document.documentElement.lang = 'de';
    expect(checkStart(document, 'https://search.google.com/search-console', visible)).toEqual({
      ok: false,
      reason: 'no_resource',
    });
  });
  it('no inspection field → ui_changed searchInput', () => {
    load('inspect-on-google');
    document.querySelector('[role=search] input[role=combobox]')?.remove();
    expect(checkStart(document, HREF, visible)).toEqual({ ok: false, reason: 'ui_changed', element: 'searchInput' });
  });
  it('two visible inspection fields: ambiguous → ui_changed', () => {
    load('inspect-on-google');
    const form = document.querySelector('[role=search]') as Element;
    document.body.append(form.cloneNode(true));
    expect(checkStart(document, HREF, visible)).toMatchObject({ ok: false, element: 'searchInput' });
  });
  it('a hidden copy (the previous page of the app) does not count', () => {
    load('inspect-on-google');
    const old = document.createElement('div');
    old.hidden = true;
    old.append((document.querySelector('[role=search]') as Element).cloneNode(true));
    document.body.append(old);
    expect(checkStart(document, HREF, visible).ok).toBe(true);
  });
});

describe('FR-IDX-4 result check', () => {
  it.each([...PANELS, 'inspect-after-request'])('finds the request button on %s', (name) => {
    load(name);
    const r = checkResult(document, visible);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.button.closest('c-wiz')?.getAttribute('jscontroller')).toBe('a2cK7e');
      expect(r.button.getAttribute('aria-label')).toMatch(/Request indexing|Запросить индексирование/);
    }
  });
  it.each(PANELS)('the block of %s belongs to its inspection id (jsdata), not to another', (name) => {
    load(name);
    expect(checkResult(document, visible, 'SYNTHETIC_ID').ok).toBe(true);
    expect(checkResult(document, visible, 'OTHER_ID')).toEqual({
      ok: false,
      reason: 'ui_changed',
      element: 'requestBlock',
    });
  });
  it('an id that only starts the same is not the same inspection', () => {
    load('inspect-on-google');
    expect(checkResult(document, visible, 'SYNTHETIC')).toMatchObject({ ok: false });
  });
  it('no request block → ui_changed requestBlock', () => {
    load('inspect-on-google');
    document.querySelector('c-wiz[jscontroller="a2cK7e"]')?.remove();
    expect(checkResult(document, visible)).toEqual({ ok: false, reason: 'ui_changed', element: 'requestBlock' });
  });
  it('a block without its button → ui_changed requestButton', () => {
    load('inspect-on-google');
    document.querySelector('c-wiz[jscontroller="a2cK7e"] [role=button]')?.remove();
    expect(checkResult(document, visible)).toEqual({ ok: false, reason: 'ui_changed', element: 'requestButton' });
  });
  it("the previous inspection's hidden block is not taken", () => {
    load('inspect-on-google');
    const old = document.createElement('div');
    old.hidden = true;
    old.append((document.querySelector('c-wiz[jscontroller="a2cK7e"]') as Element).cloneNode(true));
    document.body.prepend(old);
    const r = checkResult(document, visible);
    expect(r.ok).toBe(true);
    if (r.ok) expect(old.contains(r.button)).toBe(false);
  });
  it('a hidden button inside the visible block is not taken', () => {
    load('inspect-on-google');
    const button = document.querySelector('c-wiz[jscontroller="a2cK7e"] [role=button]') as HTMLElement;
    const stale = button.cloneNode(true) as HTMLElement;
    stale.hidden = true;
    button.before(stale);
    const r = checkResult(document, visible);
    expect(r.ok && r.button).toBe(button);
  });
  it('two visible blocks: which URL is it? → ui_changed', () => {
    load('inspect-on-google');
    const block = document.querySelector('c-wiz[jscontroller="a2cK7e"]') as Element;
    block.after(block.cloneNode(true));
    expect(checkResult(document, visible)).toMatchObject({ ok: false, element: 'requestBlock' });
  });
  it('the start page has no result yet', () => {
    document.body.innerHTML = '<form role="search"><input role="combobox"></form>';
    expect(checkResult(document, visible)).toMatchObject({ ok: false, element: 'requestBlock' });
  });
});

/** The single open modal; fails the test on `ambiguous`. */
function modal(): ModalState | null {
  const m = openModal(document, visible);
  if (m === 'ambiguous') throw new Error('ambiguous');
  return m;
}
const dialog = (inner: string, attrs = 'role="dialog" aria-modal="true"') => `<div ${attrs}>${inner}</div>`;

describe('dialogs of the flow (U-10)', () => {
  it('"Indexing requested": success by its icon, with a close button', () => {
    load('request-indexing-requested');
    const m = modal();
    expect(m).toMatchObject({ alert: false, busy: false, requested: true });
    expect(m?.close?.textContent).toContain('Dismiss');
    expect(m?.text).toContain('Indexing requested');
  });
  it.each(ALERTS)('%s: an alert, not a success', (name) => {
    load(name);
    const m = modal();
    expect(m).toMatchObject({ alert: true, busy: false, requested: false });
    expect(m?.close).not.toBeNull();
  });
  it('a dialog with two visible buttons has no close button: none is guessed (ADR-0009 p. 4.3)', () => {
    load('request-indexing-requested');
    const dialog = document.querySelector('[role=dialog][aria-modal="true"]');
    dialog?.append(Object.assign(document.createElement('button'), { textContent: 'Confirm' }));
    expect(modal()).toMatchObject({ requested: true, close: null });
  });
  it.each([...PANELS, 'inspect-after-request'])(
    'no modal on %s: the tooltip dialog and the result icon are not a success',
    (name) => {
      const html = load(name);
      expect(html).toContain('role="dialog"'); // the canonical tooltip is there…
      expect(openModal(document, visible)).toBeNull(); // …but it is not a modal of the flow
    },
  );
  it('the always-shown navigation drawer is not a modal (aria-modal="false", live 2026-12-13)', () => {
    // Synthetic: the drawer is outside the captured subtrees; its attributes were read live.
    document.body.innerHTML = dialog(
      '<span aria-hidden="true">check_circle</span>',
      'role="dialog" aria-modal="false" aria-label="navigational drawer"',
    );
    expect(openModal(document, visible)).toBeNull();
  });
  it('a dialog with progress is busy (synthetic: the busy dialogs were seen live, not captured)', () => {
    document.body.innerHTML = dialog('<div role="progressbar"></div><button>Cancel</button>');
    expect(modal()).toMatchObject({ busy: true, requested: false });
  });
  it('a hidden success dialog left in the DOM is not read as the open one', () => {
    load('request-indexing-requested');
    (document.querySelector('[role=dialog]') as HTMLElement).hidden = true;
    expect(openModal(document, visible)).toBeNull();
  });
  it('a result dialog without the icon is neither a success nor the quota (other errors are unknown)', () => {
    load('request-indexing-requested');
    for (const i of document.querySelectorAll('[aria-hidden="true"]')) i.textContent = 'error';
    expect(modal()).toMatchObject({ requested: false, quota: false, busy: false, alert: false });
  });
  it.each([
    ['request-indexing-quota', 'Dismiss'],
    ['request-indexing-quota-ru', 'Закрыть'],
  ])('%s (live 2026-12-13): the quota, not a success, with its one button', (name, button) => {
    load(name);
    const m = modal();
    expect(m).toMatchObject({ alert: true, busy: false, requested: false, quota: true });
    expect(m?.close?.textContent).toBe(button);
  });
  it('request-indexing-quota-en-us (live 2026-12-20, lang=en): the US title "Quota Exceeded" is the quota too', () => {
    load('request-indexing-quota-en-us');
    const m = modal();
    expect(m).toMatchObject({ alert: true, busy: false, requested: false, quota: true, refused: false });
    expect(m?.close?.textContent).toBe('Dismiss');
    expect(m?.said).toBe(
      "Quota Exceeded — Sorry--we couldn't process this request because you've exceeded your daily quota. Please try submitting this again tomorrow.",
    );
  });
  it.each(ALERTS)('%s: an alert without the quota title is not the quota', (name) => {
    load(name);
    expect(modal()?.quota).toBe(false);
    expect(modal()?.refused).toBe(false);
    expect(modal()?.rejected).toBe(false);
  });
  it('request-indexing-rejected (live 2026-12-24, Chrome): the live test rejected it — closed with its ok "Dismiss"', () => {
    load('request-indexing-rejected');
    const m = modal();
    expect(m).toMatchObject({
      alert: true,
      busy: false,
      requested: false,
      quota: false,
      refused: false,
      rejected: true,
    });
    // Two buttons: the one marked as the dialog's ok action, not "View live test".
    expect(m?.close?.textContent).toBe('Dismiss');
    expect(m?.said).toBe('Indexing request rejected — During live testing, indexing issues were detected with the URL');
  });
  it('the rejection title is matched whole and against the label; without its ok button there is nothing to press', () => {
    load('request-indexing-rejected');
    document.querySelector('[role=alertdialog]')?.setAttribute('aria-label', 'Indexing request');
    expect(modal()?.rejected).toBe(false);
    load('request-indexing-rejected');
    (document.querySelector('h2 > span') as Element).textContent = 'Indexing request rejected again';
    expect(modal()?.rejected).toBe(false);
    load('request-indexing-rejected');
    for (const b of document.querySelectorAll('button')) b.removeAttribute('data-mdc-dialog-action');
    expect(modal()).toMatchObject({ rejected: true, close: null });
    // Another alert with two buttons gets no close button from the ok mark: only the rejection does.
    load('request-indexing-rejected');
    (document.querySelector('h2 > span') as Element).textContent = 'Something else';
    document.querySelector('[role=alertdialog]')?.setAttribute('aria-label', 'Something else');
    expect(modal()).toMatchObject({ rejected: false, close: null });
  });
  it.each(['request-indexing-quota', 'request-indexing-refused'])('%s: not the rejection', (name) => {
    load(name);
    expect(modal()?.rejected).toBe(false);
  });
  it('request-indexing-refused (live 2026-12-16, Firefox): "try again later", not the quota, with its one button', () => {
    load('request-indexing-refused');
    const m = modal();
    expect(m).toMatchObject({ alert: true, busy: false, requested: false, quota: false, refused: true });
    expect(m?.close?.textContent).toBe('Dismiss');
    expect(m?.text).toContain('We had a problem submitting your indexing request.');
  });
  it.each([
    [
      'request-indexing-refused',
      'Oops! Something went wrong — We had a problem submitting your indexing request. Please try again later.',
    ],
    [
      'request-indexing-quota',
      "Quota exceeded — Sorry, we couldn't process this request because you've exceeded your daily quota. Please try submitting this again tomorrow.",
    ],
  ])('%s: logged as read — "title — body", no icon name, no button', (name, said) => {
    load(name);
    const m = modal();
    expect(m?.said).toBe(said);
    expect(m?.text).toContain('Dismiss'); // the compared text is still all of it
  });
  it('a dialog without a title is logged as its text, blocks apart', () => {
    document.body.innerHTML =
      '<div role="alertdialog" aria-modal="true"><div>URL not in property</div><div>Try another.</div><button>Dismiss</button></div>';
    expect(modal()?.said).toBe('URL not in property Try another.');
  });
  it('the quota is not the refusal; the refusal title is matched whole and against the label', () => {
    load('request-indexing-quota');
    expect(modal()?.refused).toBe(false);
    load('request-indexing-refused');
    document.querySelector('[role=alertdialog]')?.setAttribute('aria-label', 'Oops!');
    expect(modal()?.refused).toBe(false);
    load('request-indexing-refused');
    (document.querySelector('h2 > span') as Element).textContent = 'Oops! Something went wrong again';
    expect(modal()?.refused).toBe(false);
  });
  /** The quota snapshot with its title (and the alert's label, unless `label` says otherwise) replaced. */
  const retitled = (title: string, label = title) => {
    load('request-indexing-quota');
    (document.querySelector('h2 > span') as Element).textContent = title;
    document.querySelector('[role=alertdialog]')?.setAttribute('aria-label', label);
  };
  it('the quota icon with another title is not the quota: other errors stay unknown (FR-IDX-8)', () => {
    retitled('Something went wrong');
    expect(modal()).toMatchObject({ alert: true, quota: false });
  });
  it('the quota title is matched whole, not as a part', () => {
    retitled('Quota exceeded for this property');
    expect(modal()?.quota).toBe(false);
  });
  it("the quota title must be the alert's label too", () => {
    retitled('Quota exceeded', 'Request failed');
    expect(modal()?.quota).toBe(false);
    retitled('Quota exceeded');
    expect(modal()?.quota).toBe(true);
  });
  it('hidden text in the title is not read: a hidden quota title beside a visible icon is not the quota', () => {
    document.body.innerHTML = dialog(
      '<h2><i aria-hidden="true">error_outline</i><span hidden>Quota exceeded</span></h2><button>Dismiss</button>',
      'role="alertdialog" aria-modal="true" aria-label="Quota exceeded"',
    );
    expect(modal()?.quota).toBe(false);
  });
  it('a comment in the title is not read: a quota title in a comment is not the quota', () => {
    document.body.innerHTML = dialog(
      '<h2><i aria-hidden="true">error_outline</i><!--Quota exceeded--></h2><button>Dismiss</button>',
      'role="alertdialog" aria-modal="true" aria-label="Quota exceeded"',
    );
    expect(modal()?.quota).toBe(false);
    // …while plain text beside the icon (no element) is read.
    document.body.innerHTML = dialog(
      '<h2><i aria-hidden="true">error_outline</i>Quota exceeded</h2><button>Dismiss</button>',
      'role="alertdialog" aria-modal="true" aria-label="Quota exceeded"',
    );
    expect(modal()?.quota).toBe(true);
  });
  it('a title holding nested elements is not the quota (its text could hide parts)', () => {
    retitled('Quota exceeded');
    const span = document.querySelector('h2 > span') as Element;
    span.replaceChildren('Quota ', Object.assign(document.createElement('b'), { textContent: 'exceeded' }));
    expect(modal()?.quota).toBe(false);
  });
  it.each(['first', 'last'])('two visible titles in the alert, the quota one %s: not the quota', (order) => {
    const quota = '<h2><i aria-hidden="true">error_outline</i><span>Quota exceeded</span></h2>';
    const other = '<h2>Request failed</h2>';
    document.body.innerHTML = dialog(
      `${order === 'first' ? quota + other : other + quota}<button>Dismiss</button>`,
      'role="alertdialog" aria-modal="true" aria-label="Quota exceeded"',
    );
    expect(modal()?.quota).toBe(false);
  });
  it.each([
    ['afterbegin', 'warning'],
    ['beforeend', ''],
  ])('a second icon in the title (%s, "%s"): not the quota', (where, text) => {
    retitled('Quota exceeded');
    document.querySelector('h2')?.insertAdjacentHTML(where as InsertPosition, `<i aria-hidden="true">${text}</i>`);
    expect(modal()?.quota).toBe(false);
  });
  it('the quota title under another icon is not the quota', () => {
    load('request-indexing-quota');
    (document.querySelector('h2 > i') as Element).textContent = 'warning';
    expect(modal()?.quota).toBe(false);
  });
  it('the quota title outside the title (in the body text) is not the quota', () => {
    document.body.innerHTML = dialog(
      '<h2><i aria-hidden="true">error_outline</i><span>Request failed</span></h2><div>Quota exceeded</div><button>Dismiss</button>',
      'role="alertdialog" aria-modal="true"',
    );
    expect(modal()).toMatchObject({ alert: true, quota: false });
  });
  it('the quota dialog that is not an alert, or is busy, is not the quota', () => {
    load('request-indexing-quota');
    const el = document.querySelector('[role=alertdialog]') as Element;
    el.setAttribute('role', 'dialog');
    expect(modal()).toMatchObject({ alert: false, quota: false, requested: false });
    el.setAttribute('role', 'alertdialog');
    el.insertAdjacentHTML('beforeend', '<div role="progressbar"></div>');
    expect(modal()).toMatchObject({ busy: true, quota: false });
  });
  it('a hidden quota icon is not the quota', () => {
    load('request-indexing-quota');
    (document.querySelector('h2 > i') as HTMLElement).hidden = true;
    expect(modal()?.quota).toBe(false);
  });
  it("the result card's check_circle under a dialog is not the dialog's success", () => {
    load('inspect-on-google'); // the card shows check_circle: URL is on Google
    document.body.insertAdjacentHTML(
      'beforeend',
      dialog('<i aria-hidden="true">error</i>Something went wrong<button>Dismiss</button>'),
    );
    expect(modal()).toMatchObject({ requested: false });
  });
  it('only an icon counts, not a text that happens to read check_circle', () => {
    document.body.innerHTML = dialog('<span>check_circle</span><button>Dismiss</button>');
    expect(modal()?.requested).toBe(false);
  });
  it('a hidden check_circle inside an error dialog is not a success', () => {
    document.body.innerHTML = dialog(
      '<h2><i hidden aria-hidden="true">check_circle</i><i aria-hidden="true">error</i>Failed</h2><button>Dismiss</button>',
    );
    expect(modal()?.requested).toBe(false);
  });
  it('a check_circle outside the title (a step that passed in a failed request) is not the outcome', () => {
    document.body.innerHTML = dialog(
      '<h2>Request failed</h2><div><i aria-hidden="true">check_circle</i> Live test passed</div><button>Dismiss</button>',
    );
    expect(modal()?.requested).toBe(false);
  });
  it("a titled check_circle elsewhere on the page is not this dialog's outcome", () => {
    document.body.innerHTML = `<h2><i aria-hidden="true">check_circle</i>Elsewhere</h2>${dialog(
      '<h2><i aria-hidden="true">error</i>Failed</h2><button>Dismiss</button>',
    )}`;
    expect(modal()?.requested).toBe(false);
  });
  it('a visible icon wrapper with a hidden check_circle inside is not a success', () => {
    document.body.innerHTML = dialog(
      '<h2><span aria-hidden="true"><i hidden>check_circle</i></span><span>Failed</span></h2><button>Dismiss</button>',
    );
    expect(modal()?.requested).toBe(false);
  });
  it('an alert or a busy dialog is never a success, whatever icon it shows', () => {
    document.body.innerHTML = dialog(
      '<h2><i aria-hidden="true">check_circle</i><span>Done</span></h2><button>OK</button>',
      'role="alertdialog" aria-modal="true"',
    );
    expect(modal()).toMatchObject({ alert: true, requested: false });
    document.body.innerHTML = dialog(
      '<h2><i aria-hidden="true">check_circle</i><span>Done</span></h2><div role="progressbar"></div>',
    );
    expect(modal()).toMatchObject({ busy: true, requested: false });
  });
  it('a hidden progress bar is not busy; a hidden button is not the close button', () => {
    document.body.innerHTML = dialog(
      '<h2><i aria-hidden="true">check_circle</i><span>Done</span></h2><div hidden role="progressbar"></div><button hidden>Cancel</button><button>Dismiss</button>',
    );
    const m = modal();
    expect(m).toMatchObject({ busy: false, requested: true });
    expect(m?.close?.textContent).toBe('Dismiss');
  });
  it.each(['success first', 'success last'])(
    'two visible modals (%s): ambiguous — DOM order was never observed, none is taken',
    (order) => {
      load('request-indexing-requested'); // a stale success…
      const busy = dialog('<div role="progressbar"></div><button>Cancel</button>'); // …and a progress (synthetic)
      document.body.insertAdjacentHTML(order === 'success first' ? 'beforeend' : 'afterbegin', busy);
      expect(openModal(document, visible)).toBe('ambiguous');
    },
  );
});

describe('isVisible (live check; snapshots use a stub)', () => {
  const boxed = (el: Element) => {
    el.getClientRects = () => [new DOMRect(0, 0, 10, 10)] as unknown as DOMRectList;
    return el;
  };
  it('an element with boxes is visible', () => {
    document.body.innerHTML = '<div><span>x</span></div>';
    expect(isVisible(boxed(document.querySelector('span') as Element))).toBe(true);
  });
  it('no boxes (display: none): hidden', () => {
    document.body.innerHTML = '<span>x</span>';
    const el = document.querySelector('span') as Element;
    el.getClientRects = () => [] as unknown as DOMRectList;
    expect(isVisible(el)).toBe(false);
  });
  it('visibility: hidden keeps the boxes but is hidden — on the element or inherited from a parent', () => {
    document.body.innerHTML = '<div style="visibility: hidden"><span>x</span></div><i style="visibility: hidden">y</i>';
    expect(isVisible(boxed(document.querySelector('span') as Element))).toBe(false);
    expect(isVisible(boxed(document.querySelector('i') as Element))).toBe(false);
  });
});

describe('snapshots stay sanitized (plan M1, "Обезличивание снимков GSC")', () => {
  const dir = resolve(import.meta.dirname, 'fixtures/gsc');
  const files = readdirSync(dir).filter((f) => f.endsWith('.html'));
  it.each(files)('%s: only synthetic hosts and ids, no addresses', (file) => {
    const html = readFileSync(resolve(dir, file), 'utf8');
    const hosts = new Set([...html.matchAll(/https?:\/\/([a-z0-9.-]+)/gi)].map((m) => m[1]));
    for (const host of hosts) expect(['example.com', 'support.google.com', 'www.w3.org']).toContain(host);
    for (const m of html.matchAll(/[?&;]id=([\w-]+)/g)) expect(m[1]).toBe('SYNTHETIC_ID');
    // Properties are URL-encoded in addresses (https%3A%2F%2F…, sc-domain%3A…): checked decoded.
    for (const m of html.matchAll(/resource_id=([^&"'\s<>]+)/g)) {
      expect(['https://example.com/', 'sc-domain:example.com']).toContain(decodeURIComponent(m[1] ?? ''));
    }
    for (const m of html.matchAll(/aHdXIe;([^;]*);/g)) expect(m[1]).toBe('SYNTHETIC_ID');
    expect(html).not.toMatch(/[\w.+-]+@[\w-]+\.[\w.]+/);
    expect(html).not.toMatch(/googleusercontent|<script|<style|<img/i);
  });
});
