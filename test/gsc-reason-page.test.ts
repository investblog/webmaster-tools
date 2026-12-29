// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { filteredReasonOfAddress, readReasonPage, reasonOfAddress } from '@/providers/google/automation/reason-page';
import { REASON_KEYS } from '@/shared/indexing';

// The snapshot has no stylesheet and happy-dom no layout: `hidden` marks what the page would not render.
const visible = (el: Element) => !el.closest('[hidden]');
const PAGE = 'https://search.google.com/search-console/index/drilldown?resource_id=https%3A%2F%2Fexample.com%2F';
const CRAWLED = `${PAGE}&item_key=${REASON_KEYS.crawled}`;
const SNAPSHOT = readFileSync(resolve(import.meta.dirname, 'fixtures/gsc/drilldown-ru.html'), 'utf8');

beforeEach(() => {
  document.body.innerHTML = SNAPSHOT;
});

describe('FR-IDX-2a: the reason of a GSC address', () => {
  it('the drilldown page of a known reason, of any Google account', () => {
    expect(reasonOfAddress(CRAWLED)).toBe(REASON_KEYS.crawled);
    expect(reasonOfAddress(`${PAGE}&item_key=${REASON_KEYS.discovered}`)).toBe(REASON_KEYS.discovered);
    expect(reasonOfAddress(CRAWLED.replace('/search-console/', '/u/2/search-console/'))).toBe(REASON_KEYS.crawled);
  });

  it('another reason, another page, no key, not an address: none', () => {
    expect(reasonOfAddress(`${PAGE}&item_key=CAMYFxAC`)).toBeNull();
    expect(reasonOfAddress(CRAWLED.replace('/index/drilldown', '/index'))).toBeNull();
    expect(reasonOfAddress(CRAWLED.replace('/index/drilldown', '/index/drilldown/x'))).toBeNull();
    expect(reasonOfAddress(CRAWLED.replace('/search-console/', '/u/x/search-console/'))).toBeNull();
    expect(reasonOfAddress(PAGE)).toBeNull();
    expect(reasonOfAddress('not a url')).toBeNull();
  });
});

/** An `item_key` from its bytes, as GSC writes it (base64url, no padding). */
const keyOf = (bytes: number[]) =>
  btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
/** The key of a reason under one sitemap's filter: field 1 = 1, field 2 = the sitemap URL. */
const sitemapKey = (sitemap: string, reason = 0x17) => {
  const url = [...new TextEncoder().encode(sitemap)];
  const length = url.length < 0x80 ? [url.length] : [(url.length & 0x7f) | 0x80, url.length >> 7];
  return keyOf([0x08, 0x01, 0x12, ...length, ...url, 0x18, reason, 0x20, 0x02]);
};

describe("FR-IDX-2a: a known reason under the report's filter (docs/research/gsc-ui.md)", () => {
  const at = (key: string) => `${PAGE}&item_key=${key}`;

  it('the keys GSC navigated to: all submitted, unsubmitted only, one sitemap', () => {
    // Seen live 2026-12-29 ("Crawled"); the key of all known pages is `CAMYFyAC`.
    expect(filteredReasonOfAddress(at('CAIYFyAC'))).toBe(REASON_KEYS.crawled);
    expect(filteredReasonOfAddress(at('CAQYFyAC'))).toBe(REASON_KEYS.crawled);
    expect(filteredReasonOfAddress(at('CAIYFiAC'))).toBe(REASON_KEYS.discovered);
    expect(filteredReasonOfAddress(at(sitemapKey('https://example.com/sitemap.xml')))).toBe(REASON_KEYS.crawled);
    expect(keyOf([0x08, 0x03, 0x18, 0x17, 0x20, 0x02])).toBe(REASON_KEYS.crawled); // the bytes read right
    expect(filteredReasonOfAddress(at(sitemapKey(`https://example.com/${'a'.repeat(200)}.xml`, 0x16)))).toBe(
      REASON_KEYS.discovered,
    );
    expect(filteredReasonOfAddress(at('CAIYFyAC').replace('/search-console/', '/u/1/search-console/'))).toBe(
      REASON_KEYS.crawled,
    );
  });

  it('such a page is no reason page: its URLs are not read', () => {
    expect(reasonOfAddress(at('CAIYFyAC'))).toBeNull();
    expect(readReasonPage(document, at('CAIYFyAC'), visible)).toEqual({ ok: false, reason: 'not_reason_page' });
  });

  it('the unfiltered key, another reason, other bytes, another page: none', () => {
    expect(filteredReasonOfAddress(CRAWLED)).toBeNull();
    expect(filteredReasonOfAddress(at('CAIYFSAC'))).toBeNull(); // reason byte 0x15
    expect(filteredReasonOfAddress(at(keyOf([0x08, 0x02, 0x18, 0x17, 0x20, 0x02, 0x00])))).toBeNull();
    expect(filteredReasonOfAddress(at(keyOf([0x08, 0x02, 0x18, 0x17, 0x20, 0x01])))).toBeNull();
    expect(filteredReasonOfAddress(at(keyOf([0x08, 0x02, 0x18, 0x17])))).toBeNull();
    expect(filteredReasonOfAddress(at(keyOf([0x08, 0x01, 0x12, 0x40, 0x18, 0x17, 0x20, 0x02])))).toBeNull();
    expect(filteredReasonOfAddress(at('not base64!'))).toBeNull();
    expect(filteredReasonOfAddress(at('A'))).toBeNull();
    expect(filteredReasonOfAddress(at('CAIYFyAC').replace('/index/drilldown', '/index'))).toBeNull();
    expect(filteredReasonOfAddress(PAGE)).toBeNull();
    expect(filteredReasonOfAddress('not a url')).toBeNull();
  });
});

describe('FR-IDX-2a: the reason page read from its DOM (snapshot drilldown-ru)', () => {
  it('all URLs of the table, hidden rows of its other pages too', () => {
    document.querySelector('tr[data-rowid="2"]')?.setAttribute('hidden', ''); // another page of the table
    expect(readReasonPage(document, CRAWLED, visible)).toEqual({
      ok: true,
      reason: REASON_KEYS.crawled,
      resource: 'https://example.com/',
      urls: ['https://example.com/page-1/', 'https://example.com/page-2/', 'https://example.com/page-3/'],
    });
  });

  it('not on a reason page: said, nothing read', () => {
    expect(readReasonPage(document, PAGE, visible)).toEqual({ ok: false, reason: 'not_reason_page' });
  });

  it('the visible block is of another reason (an earlier page kept in the DOM): ui_changed', () => {
    expect(readReasonPage(document, `${PAGE}&item_key=${REASON_KEYS.discovered}`, visible)).toEqual({
      ok: false,
      reason: 'ui_changed',
      element: 'validateBlock',
    });
  });

  it('a hidden earlier page is not read; two visible blocks or tables, or none, are ui_changed', () => {
    const page = document.body.innerHTML;
    // The earlier page hidden: the current one is read.
    document.body.innerHTML = `<div hidden>${page.replaceAll('page-', 'old-')}</div>${page}`;
    expect(readReasonPage(document, CRAWLED, visible)).toMatchObject({ ok: true, urls: expect.any(Array) });
    expect(JSON.stringify(readReasonPage(document, CRAWLED, visible))).not.toContain('old-');
    // Both visible: which one is the page's is not known.
    document.body.innerHTML = page + page;
    expect(readReasonPage(document, CRAWLED, visible)).toMatchObject({ ok: false, element: 'validateBlock' });
    document.body.innerHTML = page;
    document.querySelector('c-wiz')?.remove();
    expect(readReasonPage(document, CRAWLED, visible)).toMatchObject({ ok: false, element: 'validateBlock' });
    document.body.innerHTML = page + page.replace(/<!-- h1[\s\S]*?<!-- table[^>]*-->/, '');
    expect(readReasonPage(document, CRAWLED, visible)).toMatchObject({ ok: false, element: 'reasonTable' });
    document.body.innerHTML = page;
    document.querySelector('table')?.remove();
    expect(readReasonPage(document, CRAWLED, visible)).toMatchObject({ ok: false, element: 'reasonTable' });
  });

  it('Codex 01a2710e: the same reason of another property (the address moved on, the page not yet)', () => {
    const other = CRAWLED.replace('https%3A%2F%2Fexample.com%2F', 'sc-domain%3Aexample.com');
    expect(readReasonPage(document, other, visible)).toMatchObject({ ok: false, element: 'validateBlock' });
  });

  it('Codex 01a2710e: a row without exactly one http(s) URL cell is a changed table, never a shorter list', () => {
    const cell = (n: number) => document.querySelectorAll('td[data-string-value]')[n] as Element;
    const broken = (change: () => void) => {
      document.body.innerHTML = SNAPSHOT;
      change();
      return readReasonPage(document, CRAWLED, visible);
    };
    expect(broken(() => cell(1).setAttribute('data-string-value', ''))).toMatchObject({ element: 'reasonTable' });
    expect(broken(() => cell(2).setAttribute('data-string-value', 'javascript:x'))).toMatchObject({
      element: 'reasonTable',
    });
    expect(broken(() => cell(0).removeAttribute('data-string-value'))).toMatchObject({ element: 'reasonTable' });
    // Another string column in the rows: which one is the URL is not known.
    expect(
      broken(() => {
        const td = document.createElement('td');
        td.setAttribute('data-string-value', 'https://example.com/x');
        cell(0).parentElement?.append(td);
      }),
    ).toMatchObject({ element: 'reasonTable' });
    // A body row that lost its mark.
    expect(broken(() => document.querySelector('tr[data-rowid="1"]')?.removeAttribute('data-rowid'))).toMatchObject({
      element: 'reasonTable',
    });
    expect(broken(() => {})).toMatchObject({ ok: true });
  });

  /** A URL cell as GSC draws it: the URL as it is in the text, lower-cased in the attribute (its sort key). */
  const setCell = (n: number, text: string, key = text.toLowerCase()) => {
    const cell = document.querySelectorAll('td[data-string-value]')[n] as Element;
    cell.setAttribute('data-string-value', key);
    const walker = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (node.textContent?.trim().startsWith('http')) node.textContent = text;
    }
  };

  it('Codex 01a2710e: a URL is taken as the parser writes it — a space would split it in the list', () => {
    setCell(0, 'https://example.com/a b');
    const r = readReasonPage(document, CRAWLED, visible);
    expect(r.ok && r.urls[0]).toBe('https://example.com/a%20b');
  });

  it("the URL keeps its case: the cell's text, not the lower-cased attribute (seen live 2026-12-25)", () => {
    setCell(0, 'https://example.com/Termek/?wmc-currency=EUR');
    const r = readReasonPage(document, CRAWLED, visible);
    expect(r.ok && r.urls[0]).toBe('https://example.com/Termek/?wmc-currency=EUR');
  });

  it('a text that is not the attribute but for case (cut, another URL) is a changed table', () => {
    setCell(1, 'https://example.com/page-2…', 'https://example.com/page-2/');
    expect(readReasonPage(document, CRAWLED, visible)).toMatchObject({ element: 'reasonTable' });
    document.body.innerHTML = SNAPSHOT;
    setCell(1, 'https://example.com/other/', 'https://example.com/page-2/');
    expect(readReasonPage(document, CRAWLED, visible)).toMatchObject({ element: 'reasonTable' });
  });

  it('a table without URL cells (another table of the page) is not the examples table', () => {
    document.body.insertAdjacentHTML(
      'beforeend',
      '<table><tbody><tr data-rowid="0"><td>chart</td></tr></tbody></table>',
    );
    expect(readReasonPage(document, CRAWLED, visible)).toMatchObject({ ok: true });
  });
});
