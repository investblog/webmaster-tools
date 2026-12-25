/**
 * FR-IDX-2a: a reason page of the Page indexing report (`…/index/drilldown?…&item_key=<key>`) — its reason
 * from the address, its URLs from the examples table. Read only: nothing on the page is touched.
 * Facts: docs/research/gsc-ui.md "Страница причины…", snapshot test/fixtures/gsc/drilldown-ru.html.
 */

import { isReasonKey, type ReasonKey } from '@shared/indexing';
import { isHttpUrl } from '@shared/sitemaps';
import {
  isVisible,
  REASON_PARAM,
  REASON_PATH,
  resourceOf,
  SEL,
  type UiElement,
  type Visible,
  visibleAll,
} from './selectors';

/** The known reason a GSC address shows, or null (another page, another reason). */
export function reasonOfAddress(href: string): ReasonKey | null {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  const key = url.searchParams.get(REASON_PARAM);
  return REASON_PATH.test(url.pathname) && isReasonKey(key) ? key : null;
}

export type ReasonRead =
  | { ok: true; reason: ReasonKey; resource: string; urls: string[] }
  | { ok: false; reason: 'not_reason_page' }
  | { ok: false; reason: 'ui_changed'; element: UiElement };

/**
 * The reason page's URLs: the one visible "Validate fix" block must name the address's reason and
 * property (GSC keeps an earlier page hidden in the DOM, and the same reason of another property looks
 * alike), and the one visible table with URL rows gives all of them — the hidden ones of its other pages
 * too. A row without exactly one http(s) URL cell is a changed UI: never a shorter or empty list.
 */
export function readReasonPage(doc: Document, href: string, visible: Visible = isVisible): ReasonRead {
  const reason = reasonOfAddress(href);
  const resource = resourceOf(href);
  if (!reason || !resource) return { ok: false, reason: 'not_reason_page' };
  const blocks = visibleAll(doc, SEL.validateBlock, visible);
  const data = blocks[0]?.getAttribute('data-p') ?? '';
  if (blocks.length !== 1 || !data.includes(`"${reason}"`) || !data.includes(`"${resource}"`))
    return { ok: false, reason: 'ui_changed', element: 'validateBlock' };
  const rowsOf = (t: Element) => [...t.querySelectorAll(SEL.reasonRow)];
  const tables = visibleAll(doc, SEL.reasonTable, visible).filter((t) =>
    rowsOf(t).some((r) => r.querySelector(SEL.reasonUrl)),
  );
  const table = tables[0];
  if (tables.length !== 1 || !table) return { ok: false, reason: 'ui_changed', element: 'reasonTable' };
  const changed = { ok: false, reason: 'ui_changed', element: 'reasonTable' } as const;
  // Every body row is an example row: one that lost its mark would be dropped without a word.
  const rows = rowsOf(table);
  if (table.querySelectorAll(SEL.reasonBodyRow).length !== rows.length) return changed;
  const urls: string[] = [];
  for (const row of rows) {
    const cells = row.querySelectorAll(SEL.reasonUrl);
    // The attribute is GSC's sort key, lower-cased (`?wmc-currency=eur`, seen live 2026-12-25); the cell's
    // text is the URL as it is, next to the icon-font glyphs of its buttons (private use code points). They
    // must agree but for case: anything else (a cut text) is a changed UI.
    const key = cells[0]?.getAttribute('data-string-value') ?? '';
    const url = (cells[0]?.textContent ?? '').replace(/[\uE000-\uF8FF]/g, '').trim();
    if (cells.length !== 1 || !isHttpUrl(url) || url.toLowerCase() !== key.toLowerCase()) return changed;
    // As the URL parser writes it: a space or a tab in the cell would split it in the list.
    urls.push(new URL(url).href);
  }
  return { ok: true, reason, resource, urls };
}
