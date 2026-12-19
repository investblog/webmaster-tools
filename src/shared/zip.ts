/**
 * FR-IDX-1: the least of a ZIP reader for GSC exports (a CSV ZIP, an XLSX) — entries from the central
 * directory, stored or deflate, unpacked with `DecompressionStream("deflate-raw")` and counted as they
 * come. Sizes are read from the central directory: a streaming writer leaves them zero in the local
 * header (a data descriptor follows the data). What comes out is checked against the directory's size
 * and CRC-32: a damaged file must not replace the user's list.
 */

/** `bad`: not readable (cut, damaged, ZIP64, split, encrypted, another method); `too_big`: past the budget. */
export class ZipError extends Error {
  constructor(readonly code: 'bad' | 'too_big') {
    super(`zip: ${code}`);
    this.name = 'ZipError';
  }
}

export interface ZipEntry {
  name: string;
  method: number;
  flags: number;
  crc: number;
  compressedSize: number;
  size: number;
  /** Where the entry's local header starts. */
  offset: number;
  /** Where the central directory starts: an entry's data ends before it. */
  directory: number;
}

const EOCD = 0x06054b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;

/** The archive's entries by name; `ZipError('bad')` when its directory cannot be read. */
export function zipEntries(bytes: Uint8Array): Map<string, ZipEntry> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = (at: number) => view.getUint16(at, true);
  const u32 = (at: number) => view.getUint32(at, true);
  // The end record is 22 bytes plus a comment of up to 65 535, and it ends the file.
  let end = -1;
  for (let at = bytes.length - 22; at >= Math.max(0, bytes.length - 22 - 0xffff); at--) {
    if (u32(at) === EOCD && at + 22 + u16(at + 20) === bytes.length) {
      end = at;
      break;
    }
  }
  if (end < 0) throw new ZipError('bad');
  const count = u16(end + 10);
  const size = u32(end + 12);
  const start = u32(end + 16);
  // One disk only. The directory ends right at the end record: a ZIP64 archive (its own records lie in
  // between, or the fields are all ones) or a cut one fails here.
  const split = u16(end + 4) !== 0 || u16(end + 6) !== 0 || u16(end + 8) !== count;
  if (split || start + size !== end) throw new ZipError('bad');
  const entries = new Map<string, ZipEntry>();
  const names = new TextDecoder();
  let at = start;
  for (let n = 0; n < count; n++) {
    if (at + 46 > end || u32(at) !== CENTRAL) throw new ZipError('bad');
    const nameLength = u16(at + 28);
    const next = at + 46 + nameLength + u16(at + 30) + u16(at + 32);
    if (next > end) throw new ZipError('bad');
    const entry: ZipEntry = {
      name: names.decode(bytes.subarray(at + 46, at + 46 + nameLength)),
      method: u16(at + 10),
      flags: u16(at + 8),
      crc: u32(at + 16),
      compressedSize: u32(at + 20),
      size: u32(at + 24),
      offset: u32(at + 42),
      directory: start,
    };
    // Encrypted entries (bit 0), ZIP64 sizes and an entry on another disk are not read.
    if (entry.flags & 1 || entry.compressedSize === 0xffffffff || entry.size === 0xffffffff || u16(at + 34) !== 0) {
      throw new ZipError('bad');
    }
    entries.set(entry.name, entry);
    at = next;
  }
  // The directory is exactly what the end record says it is.
  if (at !== end) throw new ZipError('bad');
  return entries;
}

/** What is left of the unpacking budget of one file: spent as the bytes come out. */
export interface UnzipBudget {
  left: number;
}

/** The entry's bytes, unpacked; `too_big` as soon as they pass the budget, `bad` when unreadable. */
export async function unzip(bytes: Uint8Array, entry: ZipEntry, budget: UnzipBudget): Promise<Uint8Array> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const at = entry.offset;
  if (at + 30 > entry.directory || view.getUint32(at, true) !== LOCAL) throw new ZipError('bad');
  // The local header agrees with the directory on what matters: the method and encryption.
  if (view.getUint16(at + 8, true) !== entry.method || (view.getUint16(at + 6, true) & 1) !== 0) {
    throw new ZipError('bad');
  }
  const from = at + 30 + view.getUint16(at + 26, true) + view.getUint16(at + 28, true);
  const to = from + entry.compressedSize;
  if (to > entry.directory) throw new ZipError('bad');
  const data = bytes.subarray(from, to);
  let out: Uint8Array;
  if (entry.method === 0) {
    if (entry.size !== entry.compressedSize) throw new ZipError('bad');
    if (data.length > budget.left) throw new ZipError('too_big');
    out = data.slice();
  } else if (entry.method === 8) {
    if (entry.size > budget.left) throw new ZipError('too_big'); // declared: no need to start
    out = await inflate(data, budget.left);
  } else {
    throw new ZipError('bad');
  }
  if (out.length !== entry.size || crc32(out) !== entry.crc) throw new ZipError('bad');
  budget.left -= out.length;
  return out;
}

/** Inflated bytes; `too_big` past `limit` (counted as they come: a declared size may lie). */
async function inflate(data: Uint8Array, limit: number): Promise<Uint8Array> {
  const parts: Uint8Array[] = [];
  let total = 0;
  try {
    const reader = new Blob([data.slice()]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > limit) {
        await reader.cancel().catch(() => {});
        throw new ZipError('too_big');
      }
      parts.push(value);
    }
  } catch (e) {
    throw e instanceof ZipError ? e : new ZipError('bad');
  }
  const out = new Uint8Array(total);
  let n = 0;
  for (const p of parts) {
    out.set(p, n);
    n += p.byteLength;
  }
  return out;
}

let table: Uint32Array | null = null;

/** CRC-32 (IEEE 802.3, the ZIP one). */
export function crc32(bytes: Uint8Array): number {
  if (!table) {
    table = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      table[n] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (const b of bytes) crc = (table[(crc ^ b) & 0xff] ?? 0) ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}
