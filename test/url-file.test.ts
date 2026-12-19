// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { crc32 } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { REASON_KEYS, reasonOfIssue } from '@/shared/indexing';
import { FILE_LIMITS, readUrlFile, textUrls, UrlFileError } from '@/shared/url-file';
import { buildZip, deflateRaw } from './helpers/zip-builder';

const fixture = (name: string) => new Uint8Array(readFileSync(resolve(__dirname, 'fixtures/gsc', name)));
const PAGES = Array.from({ length: 35 }, (_, i) => `https://example.com/page-${i + 4}/`);
const code = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    if (e instanceof UrlFileError) return e.code;
    throw e;
  }
  return 'read';
};

describe('FR-IDX-1: a GSC export, told by its content', () => {
  it('"Download CSV" (a ZIP): the URLs of Table.csv, its header gone, and the reason from Metadata.csv', async () => {
    const r = await readUrlFile(fixture('export-drilldown-csv.zip'));
    expect(r.format).toBe('gsc_csv');
    expect(r.text.split('\n')).toEqual(PAGES);
    expect(r.issue).toBe('Discovered – currently not indexed');
    expect(r.reason).toBe(REASON_KEYS.discovered);
  });

  it('"Download Excel" (an XLSX): the same URLs from the Table sheet, the same reason', async () => {
    const r = await readUrlFile(fixture('export-drilldown.xlsx'));
    expect(r.format).toBe('gsc_xlsx');
    expect(r.text.split('\n')).toEqual(PAGES);
    expect(r.issue).toBe('Discovered – currently not indexed');
    expect(r.reason).toBe(REASON_KEYS.discovered);
  });

  it('the name of the file does not matter: the CSV hint is for text only', async () => {
    expect((await readUrlFile(fixture('export-drilldown.xlsx'), true)).format).toBe('gsc_xlsx');
  });

  const csvZip = (meta?: string, extra: Parameters<typeof buildZip>[0] = []) =>
    buildZip([
      { name: 'Table.csv', data: 'URL,Last crawled\r\nhttps://a.com/1,2026-12-01\r\nhttps://a.com/2,1970-01-01\r\n' },
      ...(meta === undefined ? [] : [{ name: 'Metadata.csv', data: meta }]),
      ...extra,
    ]);

  it('a Russian Issue holds a comma: it comes quoted and is read whole', async () => {
    const r = await readUrlFile(
      await csvZip('Property,Value\nIssue,"Страница просканирована, но пока не проиндексирована"'),
    );
    expect(r.text.trim()).toBe('https://a.com/1\nhttps://a.com/2');
    expect(r.reason).toBe(REASON_KEYS.crawled);
  });

  it('an unknown Issue: its text, but no reason; no Metadata.csv: neither', async () => {
    const other = await readUrlFile(await csvZip('Issue,Not found (404)'));
    expect([other.issue, other.reason]).toEqual(['Not found (404)', null]);
    const none = await readUrlFile(await csvZip());
    expect([none.issue, none.reason]).toEqual([null, null]);
  });

  // The file and sheet names follow the console's language (a German export, owner, 2026-12-19).
  it('an export in another language: the table is the one CSV headed URL; a known reason is found by its name', async () => {
    const de = await readUrlFile(
      await buildZip([
        { name: 'Diagramm.csv', data: 'Datum,Betroffene Seiten\n2026-09-21,0\n2026-09-22,48' },
        { name: 'Tabelle.csv', data: 'URL,Zuletzt gecrawlt\nhttps://a.com/1,2026-10-13\nhttps://a.com/2,2026-09-30' },
        {
          name: 'Metadaten.csv',
          data: 'Property,Wert\nSitemap,Alle bekannten Seiten\nProblem,Gecrawlt – zurzeit nicht indexiert',
        },
      ]),
    );
    expect([de.format, de.text, de.reason]).toEqual(['gsc_csv', 'https://a.com/1\nhttps://a.com/2', null]);
    const ru = await readUrlFile(
      await buildZip([
        { name: 'Таблица.csv', data: 'URL,Последнее сканирование\nhttps://a.com/1,2026-10-13' },
        { name: 'Метаданные.csv', data: 'Свойство,Значение\nПроблема,"Обнаружена, не проиндексирована"' },
      ]),
    );
    expect([ru.text, ru.issue, ru.reason]).toEqual([
      'https://a.com/1',
      'Обнаружена, не проиндексирована',
      REASON_KEYS.discovered,
    ]);
  });

  it('an English export reads only Table.csv and Metadata.csv: a broken or binary other entry does not matter', async () => {
    const r = await readUrlFile(
      await buildZip([
        { name: 'Chart.csv', data: 'Date,Affected pages', crc: 1 },
        { name: 'Other.csv', data: 'a\u0000b' },
        { name: 'Table.csv', data: 'URL\nhttps://a.com/1' },
      ]),
    );
    expect(r.text).toBe('https://a.com/1');
  });

  it('XLSX in another language: the header is in the first non-empty row, not the first filled cell of A', async () => {
    const r = xlsx([
      {
        name: 'Notes',
        target: 'worksheets/sheet1.xml',
        xml: sheet(
          '<row r="1"><c r="C1" t="inlineStr"><is><t>note</t></is></c></row>' +
            '<row r="2"><c r="A2" t="inlineStr"><is><t>URL</t></is></c></row>',
        ),
      },
      {
        name: 'Tabelle',
        target: 'worksheets/sheet2.xml',
        xml: sheet(
          '<row r="1"><c r="A1" t="inlineStr"><is><t>URL</t></is></c></row><row r="2"><c r="A2" t="inlineStr"><is><t>https://a.com/1</t></is></c></row>',
        ),
      },
    ]);
    expect((await readUrlFile(await r)).text).toBe('https://a.com/1');
  });

  it('Codex 01a28d50: an empty cell past B leaves its row empty — the next row is the header', async () => {
    const strings = '<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><si><t></t></si></sst>';
    for (const empty of [
      '<c r="C1"><v/></c>',
      '<c r="D1" t="inlineStr"><is><t> </t></is></c>',
      '<c r="C1" t="s"><v>0</v></c>',
    ]) {
      const r = await xlsx(
        [
          {
            name: 'Tabelle',
            target: 'worksheets/sheet1.xml',
            xml: sheet(
              `<row r="1">${empty}</row>` +
                '<row r="2"><c r="A2" t="inlineStr"><is><t>URL</t></is></c></row>' +
                '<row r="3"><c r="A3" t="inlineStr"><is><t>https://a.com/1</t></is></c></row>',
            ),
          },
        ],
        strings,
      );
      expect((await readUrlFile(r)).text.trim()).toBe('https://a.com/1');
    }
  });

  it('two CSVs headed URL and no Table.csv: which is the table is unknown', async () => {
    const two = buildZip([
      { name: 'a.csv', data: 'URL\nhttps://a.com/1' },
      { name: 'b.csv', data: 'URL\nhttps://a.com/2' },
    ]);
    expect(await code(readUrlFile(await two))).toBe('unknown_archive');
  });

  it('XLSX in another language: the one sheet headed URL; a known reason from another sheet', async () => {
    const r = await readUrlFile(
      await xlsx([
        {
          name: 'Diagramm',
          target: 'worksheets/sheet1.xml',
          xml: sheet('<row r="1"><c r="A1" t="inlineStr"><is><t>Datum</t></is></c></row>'),
        },
        {
          name: 'Tabelle',
          target: 'worksheets/sheet2.xml',
          xml: sheet(
            '<row r="1"><c r="A1" t="inlineStr"><is><t>URL</t></is></c></row>' +
              '<row r="2"><c r="A2" t="inlineStr"><is><t>https://a.com/1</t></is></c></row>',
          ),
        },
        {
          name: 'Метаданные',
          target: 'worksheets/sheet3.xml',
          xml: sheet(
            '<row r="1"><c r="A1" t="inlineStr"><is><t>Проблема</t></is></c><c r="B1" t="inlineStr"><is><t>Страница просканирована, но пока не проиндексирована</t></is></c></row>',
          ),
        },
      ]),
    );
    expect([r.format, r.text, r.reason]).toEqual(['gsc_xlsx', 'https://a.com/1', REASON_KEYS.crawled]);
  });

  it('stored entries and data descriptors (sizes only in the central directory) are read', async () => {
    const r = await readUrlFile(
      await buildZip([
        { name: 'Table.csv', data: 'URL,Last crawled\nhttps://a.com/1,x', method: 0 },
        { name: 'Metadata.csv', data: 'Issue,Discovered – currently not indexed', descriptor: true },
      ]),
    );
    expect([r.text, r.reason]).toEqual(['https://a.com/1', REASON_KEYS.discovered]);
  });

  const sheet = (rows: string) =>
    `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rows}</sheetData></worksheet>`;
  const xlsx = (sheets: { name: string; target: string; xml: string }[], strings?: string) =>
    buildZip([
      {
        name: 'xl/workbook.xml',
        data: `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets
          .map((s, i) => `<sheet name="${s.name}" r:id="rId${i + 7}" sheetId="${i + 1}"/>`)
          .join('')}</sheets></workbook>`,
      },
      {
        name: 'xl/_rels/workbook.xml.rels',
        data: `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets
          .map((s, i) => `<Relationship Id="rId${i + 7}" Target="${s.target}" Type="worksheet"/>`)
          .join('')}</Relationships>`,
      },
      ...sheets.map((s) => ({ name: s.target.startsWith('/') ? s.target.slice(1) : `xl/${s.target}`, data: s.xml })),
      ...(strings === undefined ? [] : [{ name: 'xl/sharedStrings.xml', data: strings }]),
    ]);

  it('XLSX: the Table sheet by name wherever it lies; inline, multi-run and shared strings; column A by reference', async () => {
    const strings =
      '<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><si><t>URL</t></si><si><r><t>https://a.com/</t></r><r><t>two</t></r><rPh><t>hint</t></rPh></si><si><t>Issue</t></si><si><t>Crawled – currently not indexed</t></si></sst>';
    const r = await readUrlFile(
      await xlsx(
        [
          {
            name: 'Chart',
            target: 'worksheets/sheet1.xml',
            xml: sheet('<row r="1"><c r="A1" t="inlineStr"><is><t>https://a.com/chart</t></is></c></row>'),
          },
          {
            name: 'Table',
            target: '/xl/worksheets/urls.xml',
            xml: sheet(
              '<row r="1"><c r="A1" t="s"><v>0</v></c></row>' +
                '<row r="2"><c r="B2" t="inlineStr"><is><t>https://a.com/col-b</t></is></c><c r="A2" t="inlineStr"><is><t>https://a.com/one</t></is></c></row>' +
                '<row r="3"><c r="A3" t="s"><v>1</v></c></row>',
            ),
          },
          {
            name: 'Metadata',
            target: 'worksheets/meta.xml',
            xml: sheet('<row r="1"><c r="A1" t="s"><v>2</v></c><c r="B1" t="s"><v>3</v></c></row>'),
          },
        ],
        strings,
      ),
    );
    expect(r.text).toBe('https://a.com/one\nhttps://a.com/two');
    expect(r.reason).toBe(REASON_KEYS.crawled);
  });

  it('an archive that is no GSC export: unknown; one that cannot be read: bad', async () => {
    expect(await code(readUrlFile(await buildZip([{ name: 'other.txt', data: 'https://a.com/' }])))).toBe(
      'unknown_archive',
    );
    expect(
      await code(readUrlFile(await xlsx([{ name: 'Sheet1', target: 'worksheets/sheet1.xml', xml: sheet('') }]))),
    ).toBe('unknown_archive');
    const whole = await csvZip('Issue,x');
    expect(await code(readUrlFile(whole.subarray(0, whole.length - 10)))).toBe('bad_archive'); // cut
    expect(await code(readUrlFile(whole.subarray(0, 40)))).toBe('bad_archive');
    expect(await code(readUrlFile(new TextEncoder().encode('PK and then text')))).toBe('bad_archive');
    expect(await code(readUrlFile(await buildZip([{ name: 'Table.csv', data: 'x', flags: 1 }])))).toBe('bad_archive');
    expect(await code(readUrlFile(await buildZip([{ name: 'Table.csv', data: 'x', method: 12 }])))).toBe('bad_archive');
    const broken = await buildZip([{ name: 'Table.csv', data: 'x', raw: new Uint8Array([0xff, 0xff, 0xff, 0xff]) }]);
    expect(await code(readUrlFile(broken))).toBe('bad_archive');
    // An XLSX whose sheet is not XML.
    expect(await code(readUrlFile(await xlsx([{ name: 'Table', target: 'worksheets/t.xml', xml: '<oops' }])))).toBe(
      'bad_archive',
    );
  });

  it('a damaged container is refused, never read from wrong places', async () => {
    const good = () => buildZip([{ name: 'Table.csv', data: 'URL\nhttps://a.com/1', method: 0 }]);
    const sig = (z: Uint8Array, b: number[]) => z.findIndex((_, i) => b.every((x, k) => z[i + k] === x));
    // Bytes after the end record: the end record is not at the end.
    const g = await good();
    expect(await code(readUrlFile(new Uint8Array([...g, 1, 2, 3])))).toBe('bad_archive');
    // The central directory's own signature broken.
    const c = await good();
    c[sig(c, [0x50, 0x4b, 0x01, 0x02]) + 2] = 0;
    expect(await code(readUrlFile(c))).toBe('bad_archive');
    // The local header's signature broken (the file still starts with "PK").
    const l = await good();
    l[2] = 0;
    expect(await code(readUrlFile(l))).toBe('bad_archive');
    // Sizes that reach past the file.
    const s = await good();
    const at = sig(s, [0x50, 0x4b, 0x01, 0x02]);
    const view = new DataView(s.buffer);
    view.setUint32(at + 20, 100_000, true);
    view.setUint32(at + 24, 100_000, true);
    expect(await code(readUrlFile(s))).toBe('bad_archive');
    // Another method, even when its data would inflate to what the directory says (size and CRC).
    const plain = 'URL\nhttps://a.com/1';
    const other = await buildZip([
      { name: 'Table.csv', data: plain, method: 12, raw: await deflateRaw(new TextEncoder().encode(plain)) },
    ]);
    expect(await code(readUrlFile(other))).toBe('bad_archive');
  });

  it('Codex 01a270a2: what comes out matches the directory; the records agree with each other', async () => {
    const two = () =>
      buildZip([
        { name: 'Table.csv', data: 'URL\nhttps://a.com/1', method: 0 },
        { name: 'Metadata.csv', data: 'Issue,x' },
      ]);
    const endOf = (z: Uint8Array) => z.length - 22;
    const edit = async (f: (v: DataView, z: Uint8Array) => void) => {
      const z = await two();
      f(new DataView(z.buffer), z);
      return code(readUrlFile(z));
    };
    expect(await edit(() => {})).toBe('read');
    // A wrong CRC, a deflate entry larger than it says, ZIP64 sizes.
    expect(await code(readUrlFile(await buildZip([{ name: 'Table.csv', data: 'https://a.com/1', crc: 1 }])))).toBe(
      'bad_archive',
    );
    expect(
      await code(readUrlFile(await buildZip([{ name: 'Table.csv', data: 'https://a.com/1', declaredSize: 3 }]))),
    ).toBe('bad_archive');
    expect(
      await code(
        readUrlFile(await buildZip([{ name: 'Table.csv', data: 'https://a.com/1', declaredSize: 0xffffffff }])),
      ),
    ).toBe('bad_archive');
    // Split over disks; fewer entries than the directory holds; a directory size that is not its own.
    expect(await edit((v, z) => v.setUint16(endOf(z) + 4, 1, true))).toBe('bad_archive');
    expect(
      await edit((v, z) => {
        v.setUint16(endOf(z) + 8, 1, true);
        v.setUint16(endOf(z) + 10, 1, true);
      }),
    ).toBe('bad_archive');
    expect(await edit((v, z) => v.setUint32(endOf(z) + 12, v.getUint32(endOf(z) + 12, true) - 1, true))).toBe(
      'bad_archive',
    );
    // The local header says another method, or encrypted.
    expect(await edit((v) => v.setUint16(8, 8, true))).toBe('bad_archive');
    expect(await edit((v) => v.setUint16(6, 1, true))).toBe('bad_archive');
    // An entry on another disk.
    expect(await edit((v, z) => v.setUint16(v.getUint32(endOf(z) + 16, true) + 34, 1, true))).toBe('bad_archive');
    // Encrypted by the directory alone.
    expect(await edit((v, z) => v.setUint16(v.getUint32(endOf(z) + 16, true) + 8, 1, true))).toBe('bad_archive');
    // A stored entry reaching into the directory — even with the CRC of what it would read.
    const z = await buildZip([{ name: 'Table.csv', data: 'https://a.com/1', method: 0 }]);
    const v = new DataView(z.buffer);
    const directory = v.getUint32(z.length - 22 + 16, true);
    const from = 30 + 'Table.csv'.length;
    const longer = directory - from + 4;
    v.setUint32(directory + 16, crc32(z.subarray(from, from + longer)), true);
    v.setUint32(directory + 20, longer, true);
    v.setUint32(directory + 24, longer, true);
    expect(await code(readUrlFile(z))).toBe('bad_archive');
  });

  it('bytes that are a view into a larger buffer are read from where the view starts', async () => {
    const zip = await buildZip([{ name: 'Table.csv', data: 'URL\nhttps://a.com/1' }]);
    const wider = new Uint8Array(zip.length + 7);
    wider.set(zip, 5);
    expect((await readUrlFile(wider.subarray(5, 5 + zip.length))).text).toBe('https://a.com/1');
  });

  it('Metadata.csv: the Issue row wherever it is, its key quoted or not; a longer key is another row', async () => {
    const meta = async (m: string) =>
      (
        await readUrlFile(
          await buildZip([
            { name: 'Table.csv', data: 'URL' },
            { name: 'Metadata.csv', data: m },
          ]),
        )
      ).issue;
    expect(await meta('Property,Value\r\nSitemap,All\r\n"Issue","Crawled - currently not indexed"\r\n')).toBe(
      'Crawled - currently not indexed',
    );
    expect(await meta('Issues,x\nIssue,y')).toBe('y');
    expect(await meta('Issue,')).toBeNull();
  });

  it('XLSX: a shared string that is not there makes the file unreadable; repeats count toward the limit', async () => {
    const one = '<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><si><t>URL</t></si></sst>';
    const table = (cells: string, strings?: string) =>
      xlsx([{ name: 'Table', target: 'worksheets/t.xml', xml: sheet(cells) }], strings);
    expect(await code(readUrlFile(await table('<row><c r="A1" t="s"><v>0</v></c></row>', one)))).toBe('read');
    for (const v of ['<v>1</v>', '<v>0.5</v>', '<v>-0</v>', '']) {
      expect(await code(readUrlFile(await table(`<row><c r="A1" t="s">${v}</c></row>`, one)))).toBe('bad_archive');
    }
    expect(await code(readUrlFile(await table('<row><c r="A1" t="s"><v>0</v></c></row>')))).toBe('bad_archive');
    // One 30 000-character string, 800 cells pointing at it: 24 MB of text from a few kilobytes.
    const long = `<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><si><t>${'a'.repeat(30_000)}</t></si></sst>`;
    const rows = Array.from({ length: 800 }, (_, i) => `<row><c r="A${i + 1}" t="s"><v>0</v></c></row>`).join('');
    expect(await code(readUrlFile(await table(rows, long)))).toBe('unpacked_too_big');
  });

  it('Codex 01a270a2: XLSX is read by its structure only — nested elements are not read again', async () => {
    const strings =
      '<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
      '<si><t>URL</t><o:t xmlns:o="urn:other">junk</o:t><si><t>https://a.com/nested</t></si></si><si><t>https://a.com/1</t></si></sst>';
    const cells =
      '<row r="1"><c r="A1" t="s"><v>0</v></c></row>' +
      '<row r="2"><c r="A2" t="s"><v>1</v></c>' +
      '<row r="3"><c r="A3" t="inlineStr"><is><t>https://a.com/in-row</t></is></c></row></row>' +
      '<row r="4"><c r="A4" t="inlineStr"><is><r><t>https://a.com/</t></r><r><t>2</t></r><rPh><t>x</t></rPh></is></c></row>';
    const r = await readUrlFile(
      await xlsx([{ name: 'Table', target: 'worksheets/t.xml', xml: sheet(cells) }], strings),
    );
    expect(r.text).toBe('https://a.com/1\nhttps://a.com/2');
  });

  it('Codex 01a270a2: a Table that is no worksheet is unreadable; an empty worksheet is an empty list', async () => {
    const as = (xml: string) => xlsx([{ name: 'Table', target: 'worksheets/t.xml', xml }]);
    const sst = '<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><si><t>x</t></si></sst>';
    expect(await code(readUrlFile(await as(sst)))).toBe('bad_archive');
    expect(
      await code(
        readUrlFile(await as('<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"/>')),
      ),
    ).toBe('bad_archive');
    expect(await code(readUrlFile(await as('<worksheet><sheetData/></worksheet>')))).toBe('bad_archive'); // no namespace
    const M = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
    const row = '<row r="1"><c r="A1" t="inlineStr"><is><t>https://a.com/1</t></is></c></row>';
    expect(await code(readUrlFile(await as(`<sst xmlns="${M}"><sheetData>${row}</sheetData></sst>`)))).toBe(
      'bad_archive',
    );
    expect(
      await code(
        readUrlFile(
          await as(`<worksheet xmlns="urn:other"><m:sheetData xmlns:m="${M}">${row}</m:sheetData></worksheet>`),
        ),
      ),
    ).toBe('bad_archive');
    // A workbook that is not XML: unreadable, not "no Table sheet".
    const broken = await buildZip([
      { name: 'xl/workbook.xml', data: '<workbook><sheets><sheet' },
      { name: 'xl/_rels/workbook.xml.rels', data: '<Relationships/>' },
    ]);
    expect(await code(readUrlFile(broken))).toBe('bad_archive');
    expect((await readUrlFile(await as(sheet('')))).text).toBe('');
  });

  it('Codex 01a270a2: the delimiter is told by exact counts, however many fields a line has', () => {
    // `;` separates; the URLs hold 63 and 64 commas — a capped count would take `,` for the delimiter.
    const a = `https://a.com/?q=${','.repeat(63)};x`;
    const b = `https://a.com/?q=${','.repeat(64)};y`;
    expect(textUrls(`${a}\n${b}`, true)).toBe(`${a.slice(0, -2)}\n${b.slice(0, -2)}`);
  });

  it('Codex 01a270a2: many quotes after a long cell are read in linear time', () => {
    const line = `https://a.com/${'"'.repeat(300_000)}`;
    const t0 = performance.now();
    expect(textUrls(`${line}\n${line}`, true).length).toBeGreaterThan(600_000);
    expect(performance.now() - t0).toBeLessThan(1000);
  });

  it('Codex 01a28d50: millions of short lines in a localized export are scanned line by line', async () => {
    const lines = 'a,b\n'.repeat(2_000_000); // 8 MB a file, 16 MB in all: inside the unpacked limit
    const zip = await buildZip([
      { name: 'Diagramm.csv', data: lines },
      { name: 'Tabelle.csv', data: 'URL\nhttps://a.com/1' },
      { name: 'Metadaten.csv', data: `${lines}Problem,Crawled - currently not indexed` },
    ]);
    const t0 = performance.now();
    expect((await readUrlFile(zip)).reason).toBe(REASON_KEYS.crawled);
    expect(performance.now() - t0).toBeLessThan(3000);
  });

  it('a zip bomb: stopped by what comes out, whatever size it declares', async () => {
    const big = new Uint8Array(FILE_LIMITS.unpackedBytes + 1).fill(0x41);
    const packed = await deflateRaw(big);
    expect(packed.length).toBeLessThan(FILE_LIMITS.fileBytes);
    const honest = await buildZip([{ name: 'Table.csv', data: 'x', raw: packed, declaredSize: big.length }]);
    expect(await code(readUrlFile(honest))).toBe('unpacked_too_big');
    const lying = await buildZip([{ name: 'Table.csv', data: 'x', raw: packed, declaredSize: 10 }]);
    expect(await code(readUrlFile(lying))).toBe('unpacked_too_big');
    // Two entries share one budget.
    const half = new Uint8Array(FILE_LIMITS.unpackedBytes / 2 + 1).fill(0x41);
    const two = await buildZip([
      { name: 'Table.csv', data: half },
      { name: 'Metadata.csv', data: half },
    ]);
    expect(await code(readUrlFile(two))).toBe('unpacked_too_big');
    // A stored entry spends the same budget.
    const most = new Uint8Array(FILE_LIMITS.unpackedBytes - 1024).fill(0x41);
    const stored = await buildZip([
      { name: 'Table.csv', data: most },
      { name: 'Metadata.csv', data: new Uint8Array(2048).fill(0x41), method: 0 },
    ]);
    expect(await code(readUrlFile(stored))).toBe('unpacked_too_big');
  });
});

describe('FR-IDX-1: a text file', () => {
  const read = async (s: string, csv = false) => (await readUrlFile(new TextEncoder().encode(s), csv)).text;

  it('a list: URLs with , and ; stay whole; a URL header line goes', async () => {
    expect(await read('URL\nhttps://a.com/?a=1,2\nhttps://a.com/b;c')).toBe('https://a.com/?a=1,2\nhttps://a.com/b;c');
    expect(await read('https://a.com/1 https://a.com/2')).toBe('https://a.com/1 https://a.com/2');
    // Only the first line is a header.
    expect(await read('https://a.com/1\nURL')).toBe('https://a.com/1\nURL');
  });

  it('a CSV: told by a URL header with a delimiter, a tab, or the file name — then the first column', async () => {
    expect(await read('URL,Last crawled\nhttps://a.com/1,2026-12-01')).toBe('https://a.com/1');
    expect(await read('"URL";"Date"\n"https://a.com/1";x')).toBe('https://a.com/1');
    expect(await read('https://a.com/1\tx\nhttps://a.com/2\ty')).toBe('https://a.com/1\nhttps://a.com/2');
    expect(await read('https://a.com/1,2026-12-01\nhttps://a.com/2,2026-12-02', true)).toBe(
      'https://a.com/1\nhttps://a.com/2',
    );
    // Without any of these it is a list: the line is a URL as it stands.
    expect(await read('https://a.com/1,2026-12-01')).toBe('https://a.com/1,2026-12-01');
    expect(textUrls('URL,x\nhttps://a.com/1,y')).toBe('https://a.com/1');
  });

  it('UTF-8 with a BOM, UTF-16 with its BOM; a NUL byte: not text', async () => {
    expect(await read('﻿https://a.com/1')).toBe('https://a.com/1');
    const le = new Uint8Array([0xff, 0xfe, ...Array.from('https://a.com/ü').flatMap((c) => [c.charCodeAt(0), 0])]);
    expect((await readUrlFile(le)).text).toBe('https://a.com/ü');
    const be = new Uint8Array([0xfe, 0xff, ...Array.from('https://a.com/b').flatMap((c) => [0, c.charCodeAt(0)])]);
    expect((await readUrlFile(be)).text).toBe('https://a.com/b');
    expect(await code(readUrlFile(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0, 1])))).toBe('not_text');
  });

  it('a file over the limit is not read', async () => {
    expect(await code(readUrlFile(new Uint8Array(FILE_LIMITS.fileBytes + 1).fill(0x61)))).toBe('file_too_big');
  });
});

describe('FR-IDX-2a: an Issue → its reason', () => {
  it('the four known names, whatever the dash, case or spaces', () => {
    expect(reasonOfIssue('Crawled - currently not indexed')).toBe(REASON_KEYS.crawled);
    expect(reasonOfIssue('Crawled – currently not indexed')).toBe(REASON_KEYS.crawled);
    expect(reasonOfIssue('  crawled —  CURRENTLY not indexed ')).toBe(REASON_KEYS.crawled);
    expect(reasonOfIssue('Discovered - currently not indexed')).toBe(REASON_KEYS.discovered);
    expect(reasonOfIssue('Страница просканирована, но пока не проиндексирована')).toBe(REASON_KEYS.crawled);
    expect(reasonOfIssue('Обнаружена, не проиндексирована')).toBe(REASON_KEYS.discovered);
  });

  it('another reason, or a part of a known one: none', () => {
    expect(reasonOfIssue('Not found (404)')).toBeNull();
    expect(reasonOfIssue('Crawled')).toBeNull();
    expect(reasonOfIssue('Crawled - currently not indexed (2)')).toBeNull();
    expect(reasonOfIssue('')).toBeNull();
  });
});
