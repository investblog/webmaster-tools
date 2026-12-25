/**
 * FR-IDX-11: every Search Console UI literal the indexing loop relies on — a Google UI change is a fix
 * in this file. Facts and snapshots: docs/research/gsc-ui.md, test/fixtures/gsc/ (2026-12-13).
 *
 * Structure only: the English and Russian pages have the same tags, roles and Wiz controllers; texts
 * and aria-labels differ. Obfuscated classes are never used. GSC is a single-page app that keeps the
 * previous page in the DOM, hidden — so every lookup takes visible elements only.
 */

/** Address parameters: the property (`siteUrl` of the API, URL-encoded) and the per-inspection id. */
export const PARAM = { resource: 'resource_id', inspection: 'id' } as const;

/**
 * Interface languages whose texts are captured (primary subtag of `<html lang>`): the quota and refusal
 * titles (FR-IDX-8) and "Validate fix" (FR-IDX-12). The loop itself goes in any language (FR-IDX-4).
 */
export const LANGUAGES = ['en', 'ru'] as const;
export type UiLanguage = (typeof LANGUAGES)[number];

export const SEL = {
  /** The "Inspect any URL" field in the header: the only way to start an inspection. */
  searchInput: '[role=search] input[role=combobox]',
  /** "Page changed?" block of an inspection result, holding the Request indexing button. */
  requestBlock: 'c-wiz[jscontroller="a2cK7e"]',
  /** The button inside the block (a div with role=button; one element for both of its states). */
  requestButton: '[role=button]',
  /**
   * Dialogs of the inspection and request flow. `aria-modal="true"` leaves out the always-visible
   * navigation drawer (`aria-modal="false"`) and the tooltips inside the result (no `aria-modal`).
   */
  modal: '[role=dialog][aria-modal="true"], [role=alertdialog][aria-modal="true"]',
  /** "Retrieving data…", "Testing if live URL can be indexed", "Submitting request". */
  progress: '[role=progressbar]',
  /**
   * The icon of a dialog's title: a Material ligature (its text is the icon name, the same in every
   * language) right inside the title `h2` — "Indexing requested" is `<h2><i aria-hidden>check_circle</i>…`.
   */
  titleIcon: 'h2 > [aria-hidden="true"]',
  /** The close button of a result dialog ("Dismiss" / "Закрыть"): its only `button` — never one of several. */
  close: 'button',
  /** The header of an inspection result: one visible on the inspection page. */
  urlHeader: '[jscontroller="S73FSb"]',
  /** …and in it the full inspected URL as text (the element itself is hidden: the full/short toggle). */
  inspectedUrl: '[jsname="us8Fnf"]',
  /**
   * FR-IDX-2a: the "Validate fix" block of a reason page; its `data-p` names the reason's `item_key`
   * (`[13,"CAMYFyAC"]`) and its property — it ties the block to the address, not to a page seen before.
   */
  validateBlock: 'c-wiz[jscontroller="ePAqBe"]',
  /** FR-IDX-12: …and in it the "Validate fix" button (`aria-disabled="false"` while it can be pressed). */
  validateButton: '[jsname="xvvmAb"]',
  /** The examples table of a reason page: every row is in the DOM, only the current page's are shown. */
  reasonTable: 'table',
  /** …its rows (of every page of the table) … */
  reasonRow: 'tbody > tr[data-rowid]',
  /** …all body rows of the table: each must be such a row. */
  reasonBodyRow: 'tbody > tr',
  /** …and in each row one URL cell: its text is the URL; `data-string-value` holds it lower-cased (a sort key). */
  reasonUrl: ':scope > td[data-string-value]',
} as const;

/** FR-IDX-2a: the reason page's path, of the first Google account or another (`/u/<N>/`). */
export const REASON_PATH = /^\/(?:u\/\d+\/)?search-console\/index\/drilldown$/;
/** …and the address parameter naming its reason. */
export const REASON_PARAM = 'item_key';

/**
 * FR-IDX-12: the "Validate fix" button's text per UI language, as the DOM holds it (shown upper-case by
 * CSS; compared case-insensitively). docs/research/gsc-ui.md, snapshot drilldown-ru.html.
 */
export const VALIDATE_TEXT: Record<UiLanguage, string> = {
  en: 'validate fix',
  ru: 'проверить исправление',
};

/**
 * ADR-0010 p. 5: how the reason's block starts once a validation is under way — GSC's answer to the click,
 * with no dialog (captured live 2026-12-25, snapshot validation-started.html: "Validation Started ·
 * Started: <date> · see details"). Russian not captured yet: there the click stays `outcome_unknown`.
 */
export const VALIDATION_STARTED_TEXT: Partial<Record<UiLanguage, string>> = {
  en: 'validation started',
};

/** Icon of the "Indexing requested" dialog. */
export const ICON_REQUESTED = 'check_circle';

/** Icon of the quota alert — Material's general error icon, so never enough by itself. */
export const ICON_ERROR = 'error_outline';

/**
 * FR-IDX-8: the title of the quota alert, word for word, in each language it was captured in (live,
 * 2026-12-13: en-GB, ru; 2026-12-20: en, the US capitalisation). Any other title stays an unrecognised
 * outcome: `quota` goes back to the queue on "Retry errors", so a wrong match would cost a second request.
 */
export const QUOTA_TITLES: readonly string[] = ['Quota exceeded', 'Quota Exceeded', 'Квота превышена'];

/**
 * FR-IDX-8: the title of the "try again later" refusal (live, 2026-12-16: en-GB, Firefox; the same markup
 * as the quota alert). The request was not taken: the URL is an `error` "Retry errors" queues again.
 */
export const REFUSED_TITLES: readonly string[] = ['Oops! Something went wrong'];

/**
 * FR-IDX-8: the title of the refusal after the live test (live, 2026-12-24: en, Chrome; the same markup
 * as the quota alert, but two buttons). Google tested this URL and did not take the request: an `error`
 * of the URL, the job goes on.
 */
export const REJECTED_TITLES: readonly string[] = ['Indexing request rejected'];

/** The MDC action of a dialog's closing button ("Dismiss"): how one button of several is told apart. */
const OK_ACTION = 'ok';

/**
 * The page keeps the inspection id in `jsdata` (`aHdXIe;<id>;…`) inside the request block; the block of
 * an earlier inspection, kept hidden, has its own (seen live 2026-12-13). Ties a block to one inspection.
 */
const INSPECTION_DATA = (id: string) => `aHdXIe;${id};`;

/** The block belongs to the inspection `id`. */
export function blockOf(block: Element, id: string): boolean {
  const mark = INSPECTION_DATA(id);
  return [block, ...block.querySelectorAll('[jsdata]')].some((e) => e.getAttribute('jsdata')?.includes(mark));
}

/** What the self-check names when the UI is not as recorded (FR-IDX-4, `ui_changed`). */
export type UiElement = 'searchInput' | 'requestBlock' | 'requestButton' | 'validateBlock' | 'reasonTable';

export type Visible = (el: Element) => boolean;

/**
 * Rendered and not hidden: `display: none` leaves no boxes; `visibility: hidden` keeps them (and is
 * inherited, so the element's own computed value covers its ancestors).
 */
export const isVisible: Visible = (el) =>
  el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';

export function visibleAll(root: ParentNode, selector: string, visible: Visible): Element[] {
  return [...root.querySelectorAll(selector)].filter(visible);
}

/** A host name of a domain property: two labels or more, each 1–63 letters, digits and inner `-`. */
const LABEL = '[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?';
const DOMAIN = new RegExp(`^(?=.{1,253}$)(?:${LABEL}\\.)+${LABEL}$`, 'i');

/** The property open in a GSC tab: `sc-domain:<host>` or an http(s) URL prefix; null when absent or malformed. */
export function resourceOf(href: string): string | null {
  let value: string | null;
  try {
    value = new URL(href).searchParams.get(PARAM.resource);
  } catch {
    return null;
  }
  return value ? validResource(value) : null;
}

/** A property value as the address carries it (`sc-domain:<host>` or an http(s) URL prefix), else null. */
export function validResource(value: string): string | null {
  if (value.startsWith('sc-domain:')) return DOMAIN.test(value.slice('sc-domain:'.length)) ? value : null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:' ? value : null;
  } catch {
    return null;
  }
}

/**
 * The path of the inspection page (other pages carry `id=` too: the HTTPS detail of an inspection); a
 * second Google account puts `/u/<N>` in front.
 */
const INSPECT_PATH = /^(?:\/u\/\d+)?\/search-console\/inspect$/;

/**
 * The id of the inspection shown: new for every inspection, null outside the inspection page. It tells
 * one inspection from another, not which URL was inspected.
 */
export function inspectionIdOf(href: string): string | null {
  try {
    const url = new URL(href);
    return INSPECT_PATH.test(url.pathname) ? url.searchParams.get(PARAM.inspection) || null : null;
  } catch {
    return null;
  }
}

/** The supported interface language of a `lang` attribute, or null (`en-GB` → `en`). */
export function uiLanguage(lang: string): UiLanguage | null {
  const primary = lang.trim().toLowerCase().split('-')[0] ?? '';
  return (LANGUAGES as readonly string[]).includes(primary) ? (primary as UiLanguage) : null;
}

/** The one open modal of the flow, as the loop needs it. */
export interface ModalState {
  el: Element;
  alert: boolean;
  busy: boolean;
  requested: boolean;
  /** Google refused the request for the daily quota: the alert, its icon and a captured title. */
  quota: boolean;
  /** Google refused the request "try again later" (REFUSED_TITLES), recognised as the quota is. */
  refused: boolean;
  /** Google's live test rejected this URL (REJECTED_TITLES), recognised as the quota is. */
  rejected: boolean;
  close: HTMLElement | null;
  /** All the dialog's text, glued — to tell one state of it from another, never shown. */
  text: string;
  /** The dialog as a person reads it, for the job log: "title — body", no icon names, no buttons. */
  said: string;
}

/** Elements that end a line of text: a space goes after them, so blocks are not glued together. */
const BLOCK = new Set(['DIV', 'P', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'LI', 'BR']);

/** The text of `root` without icon ligatures (`aria-hidden`), buttons and `skip`; blocks apart. */
function readText(root: Element, skip?: Element): string {
  const parts: string[] = [];
  const walk = (n: Node) => {
    if (n instanceof Text) parts.push(n.data);
    else if (n instanceof Element && n !== skip && !n.matches('[aria-hidden="true"], button')) {
      for (const c of n.childNodes) walk(c);
      if (BLOCK.has(n.tagName)) parts.push(' ');
    }
  };
  for (const c of root.childNodes) walk(c);
  return squash(parts.join(''));
}

/** The dialog for the job log: its title (`h2`), " — ", the rest. */
function readable(el: Element): string {
  const h2 = el.querySelector('h2');
  const title = h2 ? readText(h2) : '';
  const body = readText(el, h2 ?? undefined);
  return title && body ? `${title} — ${body}` : title || body;
}

/** A title icon of the dialog: a visible leaf with this ligature. */
function titled(el: Element, visible: Visible, icon: string): boolean {
  return visibleAll(el, SEL.titleIcon, visible).some(
    (i) => i.childElementCount === 0 && i.textContent?.trim() === icon,
  );
}

export const squash = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();
/** Text without the icon-font glyphs GSC puts in it (private use code points: a block's icon, a row's buttons). */
export const noGlyphs = (s: string | null | undefined) => (s ?? '').replace(/[\uE000-\uF8FF]/g, '');

/**
 * A refusal alert as captured: one visible title (`h2`) whose only icon is the `error_outline` leaf and
 * whose other children are visible leaves (so no hidden text is read) spelling one of `titles` — the
 * same text as the alert's `aria-label`. Anything else is not that refusal.
 */
function alertTitled(el: Element, visible: Visible, titles: readonly string[]): boolean {
  const title = errorTitle(el, visible);
  return title !== null && titles.includes(title) && squash(el.getAttribute('aria-label')) === title;
}

/** The title text of an `error_outline` alert, read only from visible leaves; null if not of that shape. */
function errorTitle(el: Element, visible: Visible): string | null {
  const titles = visibleAll(el, 'h2', visible);
  const h2 = titles[0];
  if (!h2 || titles.length > 1) return null;
  const icons = [...h2.children].filter((c) => c.matches('[aria-hidden="true"]'));
  const icon = icons[0];
  if (!icon || icons.length > 1 || !visible(icon) || icon.childElementCount !== 0) return null;
  if (squash(icon.textContent) !== ICON_ERROR) return null;
  // Text nodes and elements only: a comment's textContent is its hidden text (an element's leaves it out).
  const rest = [...h2.childNodes].filter((n) => n !== icon && (n instanceof Text || n instanceof Element));
  if (rest.some((n) => n instanceof Element && (n.childElementCount !== 0 || !visible(n)))) return null;
  return squash(rest.map((n) => n.textContent ?? '').join(''));
}

/**
 * The open modal: null when none is shown; `ambiguous` when more than one is — the order of dialogs in
 * the DOM was never observed, so none of them is taken for the current one (the loop waits).
 * Success needs a visible `check_circle` as the icon of the dialog's title (an icon elsewhere — a step
 * that passed inside a failed request — is not the outcome), in a dialog neither an alert nor busy.
 * Quota and the refusals need all of: an alert, not busy, and a captured title (`alertTitled`). The close
 * button is the dialog's only one; the rejection after the live test has two, and is closed with the one
 * the markup marks as its `ok` action ("Dismiss"), never by the caption.
 */
export function openModal(root: ParentNode, visible: Visible): ModalState | 'ambiguous' | null {
  const open = visibleAll(root, SEL.modal, visible);
  const el = open[0];
  if (!el) return null;
  if (open.length > 1) return 'ambiguous';
  const alert = el.getAttribute('role') === 'alertdialog';
  const busy = visibleAll(el, SEL.progress, visible).length > 0;
  const buttons = visibleAll(el, SEL.close, visible);
  const rejected = alert && !busy && alertTitled(el, visible, REJECTED_TITLES);
  const ok = buttons.filter((b) => b.getAttribute('data-mdc-dialog-action') === OK_ACTION);
  const close = buttons.length === 1 ? buttons[0] : rejected && ok.length === 1 ? ok[0] : undefined;
  return {
    el,
    alert,
    busy,
    requested: !alert && !busy && titled(el, visible, ICON_REQUESTED),
    quota: alert && !busy && alertTitled(el, visible, QUOTA_TITLES),
    refused: alert && !busy && alertTitled(el, visible, REFUSED_TITLES),
    rejected,
    close: close instanceof HTMLElement ? close : null,
    text: squash(el.textContent),
    said: readable(el),
  };
}

/**
 * The URL whose inspection is shown: the text of the one visible result header; null when there is no
 * header or more than one (a hidden earlier page of the single-page app keeps its own).
 */
export function inspectedUrlOf(root: ParentNode, visible: Visible): string | null {
  const headers = visibleAll(root, SEL.urlHeader, visible);
  const header = headers[0];
  if (!header || headers.length > 1) return null;
  return header.querySelector(SEL.inspectedUrl)?.textContent?.trim() || null;
}
