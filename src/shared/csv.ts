/** CSV export — FR-JOB-3: UTF-8 with BOM (Excel), comma, RFC 4180 quoting and CRLF. */

const BOM = '\uFEFF';

function field(value: unknown): string {
  const s = value === null || value === undefined ? '' : String(value);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(header: readonly string[], rows: readonly (readonly unknown[])[]): string {
  const lines = [header, ...rows].map((row) => row.map(field).join(','));
  return `${BOM}${lines.join('\r\n')}\r\n`;
}

/** `webmaster-tools-<kind>-<YYYY-MM-DD>.csv` in local time. */
export function csvFileName(kind: string, date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `webmaster-tools-${kind}-${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}.csv`;
}
