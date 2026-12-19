/** Test-only ZIP writer: the container variants a reader must take or refuse (FR-IDX-1). */

import { crc32 } from 'node:zlib';

export interface BuildEntry {
  name: string;
  data: Uint8Array | string;
  /** 0 stored, 8 deflate (default), anything else written as is. */
  method?: number;
  /** Sizes left zero in the local header, a data descriptor after the data (general flag bit 3). */
  descriptor?: boolean;
  /** Extra general-purpose flags (bit 0: encrypted). */
  flags?: number;
  /** The uncompressed size written in the central directory, when it should lie. */
  declaredSize?: number;
  /** The CRC-32 written, when it should be wrong (default: the data's). */
  crc?: number;
  /** Replace the stored data (after compression) — for a damaged stream. */
  raw?: Uint8Array;
}

const enc = new TextEncoder();

export async function deflateRaw(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([bytes.slice()]).stream().pipeThrough(new CompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export async function buildZip(entries: BuildEntry[]): Promise<Uint8Array> {
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  const push = (b: Uint8Array) => {
    parts.push(b);
    offset += b.length;
  };
  for (const e of entries) {
    const plain = typeof e.data === 'string' ? enc.encode(e.data) : e.data;
    const method = e.method ?? 8;
    const packed = e.raw ?? (method === 8 ? await deflateRaw(plain) : plain);
    const name = enc.encode(e.name);
    const flags = (e.flags ?? 0) | (e.descriptor ? 8 : 0);
    // From node, not from the code under test: a wrong crc32 there must not agree with itself.
    const crc = e.crc ?? crc32(plain);
    const at = offset;
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(6, flags, true);
    local.setUint16(8, method, true);
    local.setUint32(14, e.descriptor ? 0 : crc, true);
    local.setUint32(18, e.descriptor ? 0 : packed.length, true);
    local.setUint32(22, e.descriptor ? 0 : plain.length, true);
    local.setUint16(26, name.length, true);
    push(new Uint8Array(local.buffer));
    push(name);
    push(packed);
    if (e.descriptor) {
      const d = new DataView(new ArrayBuffer(16));
      d.setUint32(0, 0x08074b50, true);
      d.setUint32(4, crc, true);
      d.setUint32(8, packed.length, true);
      d.setUint32(12, plain.length, true);
      push(new Uint8Array(d.buffer));
    }
    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 0x02014b50, true);
    c.setUint16(4, 20, true);
    c.setUint16(6, 20, true);
    c.setUint16(8, flags, true);
    c.setUint16(10, method, true);
    c.setUint32(16, crc, true);
    c.setUint32(20, packed.length, true);
    c.setUint32(24, e.declaredSize ?? plain.length, true);
    c.setUint16(28, name.length, true);
    c.setUint32(42, at, true);
    const header = new Uint8Array(46 + name.length);
    header.set(new Uint8Array(c.buffer));
    header.set(name, 46);
    central.push(header);
  }
  const start = offset;
  for (const h of central) push(h);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, entries.length, true);
  end.setUint16(10, entries.length, true);
  end.setUint32(12, offset - start, true);
  end.setUint32(16, start, true);
  push(new Uint8Array(end.buffer));
  const out = new Uint8Array(offset);
  let n = 0;
  for (const p of parts) {
    out.set(p, n);
    n += p.length;
  }
  return out;
}
