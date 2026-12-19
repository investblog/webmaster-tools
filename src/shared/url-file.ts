/**
 * FR-IDX-1: a file of URLs, its format told by its content, not its name — a GSC export (a ZIP with
 * `Table.csv`, or an XLSX with a `Table` sheet — in another language, the one headed `URL`; its `Issue` gives
 * the reason) or text (TXT or CSV).
 */

import { csvFields, csvUrlColumn, type ReasonKey, reasonOfIssue } from './indexing';
import { type UnzipBudget, unzip, ZipError, zipEntries } from './zip';

/** FR-IDX-1 limits: the file read, all that is unpacked from it, and the text taken out of XLSX cells. */
export const FILE_LIMITS = {
  fileBytes: 20 * 1024 * 1024,
  unpackedBytes: 20 * 1024 * 1024,
  /** Characters: a cell may point at one long shared string many times. */
  cellChars: 20_000_000,
} as const;

export type UrlFileErrorCode = 'file_too_big' | 'unknown_archive' | 'bad_archive' | 'unpacked_too_big' | 'not_text';

export class UrlFileError extends Error {
  constructor(readonly code: UrlFileErrorCode) {
    super(`url file: ${code}`);
    this.name = 'UrlFileError';
  }
}

export interface UrlFile {
  format: 'gsc_csv' | 'gsc_xlsx' | 'text';
  /** The URLs, one per line (or as the text had them), for `parseUrlList`; the header row is gone. */
  text: string;
  /** An export's `Issue` as written, and the reason it names when it is a known one. */
  issue: string | null;
  reason: ReasonKey | null;
}

/**
 * FR-IDX-1: the URLs of a file and, for a GSC export, its reason. `csv`: the file's name or type says CSV —
 * for text only, which its content cannot always tell.
 */
export async function readUrlFile(bytes: Uint8Array, csv = false): Promise<UrlFile> {
  if (bytes.length > FILE_LIMITS.fileBytes) throw new UrlFileError('file_too_big');
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
    try {
      return await readExport(bytes);
    } catch (e) {
      if (e instanceof UrlFileError) throw e;
      if (e instanceof ZipError && e.code === 'too_big') throw new UrlFileError('unpacked_too_big');
      throw new UrlFileError('bad_archive'); // whatever else broke inside the archive: it is not readable
    }
  }
  return { format: 'text', text: textUrls(decode(bytes), csv), issue: null, reason: null };
}

async function readExport(bytes: Uint8Array): Promise<UrlFile> {
  const entries = zipEntries(bytes);
  const budget: UnzipBudget = { left: FILE_LIMITS.unpackedBytes };
  const read = async (name: string) => {
    const entry = entries.get(name);
    return entry ? decode(await unzip(bytes, entry, budget)) : null;
  };
  if (entries.has('xl/workbook.xml')) return readXlsx(read);
  let table = await read('Table.csv');
  let issue: string | null = null;
  if (table !== null) {
    const meta = await read('Metadata.csv');
    issue = meta === null ? null : csvIssue(meta);
  } else {
    // The names follow the console's language (`Tabelle.csv`, `Metadaten.csv` in German): the one CSV
    // headed `URL`; the reason from any row of the others naming a known one.
    const csvs: [string, string][] = [];
    for (const name of entries.keys()) {
      const text = /^[^/]+\.csv$/i.test(name) ? await read(name) : null;
      if (text !== null) csvs.push([name, text]);
    }
    const name = only(csvs.filter(([, text]) => headedUrl(text)).map(([n]) => n));
    table = csvs.find(([n]) => n === name)?.[1] ?? null;
    if (table === null) throw new UrlFileError('unknown_archive');
    for (const [n, text] of csvs) issue ??= n === name ? null : knownIssueIn(text);
  }
  return {
    format: 'gsc_csv',
    text: withoutHeader(csvUrlColumn(table)),
    issue,
    reason: issue ? reasonOfIssue(issue) : null,
  };
}

/** `Issue` in Metadata.csv: line by line, the first `Issue,…` row ends the search. */
function csvIssue(text: string): string | null {
  let from = 0;
  while (from <= text.length) {
    const nl = text.indexOf('\n', from);
    const line = text.slice(from, nl < 0 ? text.length : nl);
    if (line.startsWith('Issue,') || line.startsWith('"Issue",'))
      return csvFields(line.trimEnd(), ',', 2)[1]?.trim() || null;
    if (nl < 0) break;
    from = nl + 1;
  }
  return null;
}

/** The one item, or undefined when there is none or more. */
const only = <T>(items: T[]): T | undefined => (items.length === 1 ? items[0] : undefined);

/**
 * The first value `take` gives for the lines of `text`, in order — line by line, never an array of all
 * of them: millions of short lines fit the unpacked limit.
 */
function firstOfLines<T>(text: string, take: (line: string) => T | undefined): T | undefined {
  let from = 0;
  while (from <= text.length) {
    const nl = text.indexOf('\n', from);
    const found = take(text.slice(from, nl < 0 ? text.length : nl).replace(/\r$/, ''));
    if (found !== undefined) return found;
    if (nl < 0) break;
    from = nl + 1;
  }
  return undefined;
}

const isUrlHeader = (cell: string | undefined) => /^"?url"?$/i.test(cell?.trim() ?? '');

/** A CSV whose first non-empty line starts with the header `URL` (quoted or not). */
const headedUrl = (text: string): boolean =>
  firstOfLines(text, (l) => (l.trim() ? isUrlHeader(csvFields(l, ',', 1)[0]) : undefined)) ?? false;

/** In a CSV's `name, value` lines of any language: the first value that is a known reason's name. */
const knownIssueIn = (text: string): string | null =>
  firstOfLines(text, (l) => {
    const value = csvFields(l, ',', 2)[1]?.trim();
    return value && reasonOfIssue(value) ? value : undefined;
  }) ?? null;

/** The same in a sheet's rows. */
function knownIssue(rows: string[][]): string | null {
  for (const r of rows) {
    const value = r[1]?.trim();
    if (value && reasonOfIssue(value)) return value;
  }
  return null;
}

/** `Issue` in the Metadata sheet's `name, value` rows. */
function metadataIssue(rows: string[][]): string | null {
  const row = rows.find((r) => r[0]?.trim() === 'Issue');
  return row?.[1]?.trim() || null;
}

type Read = (name: string) => Promise<string | null>;

const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

/** An XLSX: the `Table` and `Metadata` sheets (or, in another language, the one headed URL), column A (and B). */
async function readXlsx(read: Read): Promise<UrlFile> {
  const workbook = xml(await read('xl/workbook.xml'));
  const rels = xml(await read('xl/_rels/workbook.xml.rels'));
  const targets = new Map<string, string>();
  for (const r of Array.from(rels.getElementsByTagName('Relationship'))) {
    const id = r.getAttribute('Id');
    const target = r.getAttribute('Target');
    if (id && target) targets.set(id, target.startsWith('/') ? target.slice(1) : `xl/${target.replace(/^\.\//, '')}`);
  }
  const sheets = new Map<string, string>();
  for (const s of Array.from(workbook.getElementsByTagNameNS(MAIN, 'sheet'))) {
    const name = s.getAttribute('name');
    const id = s.getAttributeNS(REL, 'id') ?? s.getAttribute('r:id');
    const path = id ? targets.get(id) : undefined;
    if (name !== null && path && !sheets.has(name)) sheets.set(name, path);
  }
  const shared = await sharedStrings(read);
  const taken: UnzipBudget = { left: FILE_LIMITS.cellChars };
  const rowsOfSheet = async (name: string) => rowsOf(xml(await read(sheets.get(name) ?? '')), shared, taken);
  // The sheet names follow the console's language, as the CSV names do (readExport).
  let table: string[][] | undefined;
  let issue: string | null;
  if (sheets.has('Table')) {
    table = await rowsOfSheet('Table');
    issue = sheets.has('Metadata') ? metadataIssue(await rowsOfSheet('Metadata')) : null;
  } else {
    const all = new Map<string, string[][]>();
    for (const name of sheets.keys()) all.set(name, await rowsOfSheet(name));
    // The header is in the first non-empty row, as in a CSV (headedUrl) — not the first filled cell of A.
    const name = only([...all].filter(([, rows]) => isUrlHeader(rows.find((r) => r.some((c) => c?.trim()))?.[0])));
    table = name === undefined ? undefined : all.get(name[0]);
    issue = null;
    for (const [n, rows] of all) issue ??= n === name?.[0] ? null : knownIssue(rows);
  }
  if (table === undefined) throw new UrlFileError('unknown_archive');
  return {
    format: 'gsc_xlsx',
    text: withoutHeader(table.map((r) => (r[0] ?? '').trim()).join('\n')),
    issue,
    reason: issue ? reasonOfIssue(issue) : null,
  };
}

/**
 * The child elements of `el` named `name` (SpreadsheetML). Only the structure's own levels are read —
 * never all descendants: nested elements in a forged file would repeat their text in every ancestor.
 */
const kids = (el: Element | null | undefined, name: string): Element[] =>
  el ? Array.from(el.children).filter((k) => k.localName === name && k.namespaceURI === MAIN) : [];

/** The workbook's shared strings (`sst > si`); a string of several runs is their text joined. */
async function sharedStrings(read: Read): Promise<string[]> {
  const text = await read('xl/sharedStrings.xml');
  if (text === null) return [];
  return kids(xml(text).documentElement, 'si').map(runs);
}

/** A string's text (`si` or `is`): its `t`, or the `t` of its runs `r` — not phonetic hints (`rPh`). */
const runs = (el: Element | undefined) =>
  Array.from(el?.children ?? [])
    .flatMap((k) =>
      k.namespaceURI !== MAIN ? [] : k.localName === 't' ? [k] : k.localName === 'r' ? kids(k, 't') : [],
    )
    .map((t) => t.textContent ?? '')
    .join('');

/** In a row of `rowsOf`, after A and B: a cell of another column has a value. */
const OTHER_COLUMN = '+';

/**
 * A sheet's rows (`worksheet > sheetData > row > c`) as columns A and B (and `OTHER_COLUMN`), by each
 * cell's reference (empty cells may be left out). A shared string that is not there — no index, not a whole number, past the
 * table — makes the file unreadable: it must not stand for an empty or another cell. What is taken out
 * spends `taken`.
 */
function rowsOf(sheet: Document, shared: string[], taken: UnzipBudget): string[][] {
  // A sheet that is not one (a link to another part) must not read as an empty table.
  const root = sheet.documentElement;
  const data = root.localName === 'worksheet' && root.namespaceURI === MAIN ? kids(root, 'sheetData')[0] : undefined;
  if (!data) throw new UrlFileError('bad_archive');
  return kids(data, 'row').map((row) => {
    const out: string[] = [];
    for (const c of kids(row, 'c')) {
      const col = /^([A-Z]+)/.exec(c.getAttribute('r') ?? '')?.[1];
      const at = col === 'A' ? 0 : col === 'B' ? 1 : -1;
      const type = c.getAttribute('t');
      const v = kids(c, 'v')[0]?.textContent ?? '';
      let value: string;
      if (type === 's') {
        const index = /^\d+$/.test(v.trim()) ? Number(v) : -1;
        const found = shared[index];
        if (found === undefined) {
          if (at < 0) continue; // a column never read cannot spoil the file
          throw new UrlFileError('bad_archive');
        }
        value = found;
      } else {
        value = type === 'inlineStr' ? runs(kids(c, 'is')[0]) : v;
      }
      taken.left -= value.length;
      if (taken.left < 0) throw new UrlFileError('unpacked_too_big');
      // Past B only a mark that the row is not empty (its first row heads a sheet in readXlsx).
      if (at < 0) {
        if (value.trim()) out[2] = OTHER_COLUMN;
      } else out[at] = value;
    }
    return out;
  });
}

function xml(text: string | null): Document {
  if (text === null) throw new UrlFileError('bad_archive');
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) throw new UrlFileError('bad_archive');
  return doc;
}

/** UTF-8, or UTF-16 with its BOM; a NUL byte otherwise means a binary file. */
function decode(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes.subarray(2));
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes.subarray(2));
  if (bytes.includes(0)) throw new UrlFileError('not_text');
  return new TextDecoder().decode(bytes); // drops a UTF-8 BOM
}

/**
 * FR-IDX-1: text → URLs. A CSV (its first column) when its first line is a `URL` header followed by a
 * delimiter, when it holds a tab (never in a URL), or when the file says so (`csv`: its name or type);
 * otherwise a list of URLs separated by spaces and lines. The content alone cannot tell more:
 * `https://a.com/x,2026-01-01` is a URL too, and URLs may hold `,` and `;`.
 */
export function textUrls(text: string, csv = false): string {
  const first = text.split(/\r?\n/).find((l) => l.trim()) ?? '';
  const header = /^"?url"?\s*[,;\t]/i.test(first.trim());
  return withoutHeader(csv || header || text.includes('\t') ? csvUrlColumn(text) : text);
}

/** The first non-empty line, when it is the header `URL` (quoted or not), is dropped. */
function withoutHeader(text: string): string {
  const lines = text.split(/\r?\n/);
  const first = lines.findIndex((l) => l.trim());
  if (first >= 0 && /^"?url"?$/i.test(csvFields(lines[first] ?? '', ',', 1)[0]?.trim() ?? '')) lines.splice(first, 1);
  return lines.join('\n');
}
