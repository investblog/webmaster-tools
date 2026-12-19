/** FR-IDX-1/2/3: the input side of an indexing job — the URL list, sitemap loading, the property rule. */

import { isHttpUrl, propertyForUrl } from './sitemaps';

/** FR-IDX-1: URLs one job takes; the rest are shown as over the limit. */
export const MAX_INDEXING_URLS = 100;
/** FR-IDX-1: the estimate assumes ~10 requests a day (U-10) — an estimate, not a promise. */
export const DAILY_REQUESTS_GUESS = 10;
/** FR-IDX-1: a URL requested this recently is "already requested" (our choice, not Google's rule). */
export const RECENT_REQUEST_MS = 7 * 24 * 60 * 60 * 1000;
/** FR-IDX-8: Google's "try again later" refusals in a row (one session) that pause the job. */
export const REFUSALS_TO_PAUSE = 3;
/** FR-IDX-8: the pause after such a refusal, instead of the usual one between URLs. */
export const REFUSED_PAUSE_MS = 180_000;

/**
 * FR-IDX-2a: the two reasons a job may carry, by their `item_key` — the same on every property and in
 * every language (docs/research/gsc-ui.md).
 */
export const REASON_KEYS = { crawled: 'CAMYFyAC', discovered: 'CAMYFiAC' } as const;
export type ReasonKey = (typeof REASON_KEYS)[keyof typeof REASON_KEYS];

/** The reasons' names as GSC shows them, English and Russian (docs/research/gsc-ui.md). */
const REASON_NAMES: Record<ReasonKey, readonly string[]> = {
  CAMYFyAC: ['Crawled - currently not indexed', 'Страница просканирована, но пока не проиндексирована'],
  CAMYFiAC: ['Discovered – currently not indexed', 'Обнаружена, не проиндексирована'],
};

/** Case, any dash and runs of spaces do not tell names apart. */
const plain = (s: string) =>
  s
    .normalize('NFC')
    .replace(/[\u2010-\u2015\u2212-]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();

/** FR-IDX-2a: one of the known reason keys (from an address, a message, a stored job). */
export function isReasonKey(v: unknown): v is ReasonKey {
  return v === REASON_KEYS.crawled || v === REASON_KEYS.discovered;
}

/** FR-IDX-1/2a: an export's `Issue` → its reason, if it is one of the known names; else null. */
export function reasonOfIssue(issue: string): ReasonKey | null {
  return REASON_OF_NAME.get(plain(issue)) ?? null;
}

/** The names made plain once: a localized export asks of every line (url-file.ts). */
const REASON_OF_NAME = new Map(
  (Object.entries(REASON_NAMES) as [ReasonKey, readonly string[]][]).flatMap(([key, names]) =>
    names.map((n) => [plain(n), key] as const),
  ),
);

/** FR-IDX-2 limits. */
export const SITEMAP_LIMITS = {
  totalBytes: 20 * 1024 * 1024,
  nestedFiles: 50,
  timeoutMs: 15_000,
  urls: 50_000,
} as const;

export interface ParsedUrls {
  /** Unique absolute http(s) URLs in input order. */
  urls: string[];
  /** Non-empty entries that are not such a URL. */
  invalid: string[];
}

/**
 * FR-IDX-1: one URL per line (or separated by spaces); duplicates go, the rest is invalid. A `#fragment`
 * is dropped: it is the same page for Google, and the inspection header shows the URL without it.
 */
export function parseUrlList(text: string): ParsedUrls {
  const seen = new Set<string>();
  const invalid: string[] = [];
  for (const entry of text.split(/\s+/)) {
    if (!entry) continue;
    if (!isHttpUrl(entry)) {
      invalid.push(entry);
      continue;
    }
    const url = new URL(entry);
    url.hash = '';
    seen.add(url.href);
  }
  return { urls: [...seen], invalid };
}

/** FR-IDX-1: the URLs the job takes, those over the limit, and the days the quota guess needs. */
export function takeUrls(urls: readonly string[]): { take: string[]; over: string[]; days: number } {
  const take = urls.slice(0, MAX_INDEXING_URLS);
  return { take, over: urls.slice(MAX_INDEXING_URLS), days: Math.ceil(take.length / DAILY_REQUESTS_GUESS) };
}

/**
 * FR-IDX-3: whether a URL belongs to the property open in GSC — a domain property: its host or a
 * subdomain; a URL prefix: the URL starts with it.
 */
export function inProperty(property: string, url: string): boolean {
  return propertyForUrl(url, [{ siteUrl: property, permissionLevel: 'siteOwner' }]) !== null;
}

/** Why one sitemap file gave nothing (shown per file in the preview; the other files' URLs are used). */
export type SitemapError =
  | 'not_https'
  | 'other_origin'
  | 'redirect_other_origin'
  | 'http_status'
  | 'timeout'
  | 'network'
  | 'too_big'
  | 'gzip'
  | 'not_sitemap'
  | 'nested_index'
  | 'too_many_files';

export interface SitemapLoad {
  urls: string[];
  errors: { url: string; error: SitemapError; detail?: string }[];
  /** `loc` entries that are not absolute http(s) URLs. */
  invalid: string[];
  /** Stopped at SITEMAP_LIMITS.urls. */
  truncated: boolean;
}

type Parsed = { kind: 'urlset' | 'index'; locs: string[] } | null;

/** A sitemap's kind and its `loc` values; null when it is neither a `urlset` nor a `sitemapindex`. */
export function parseSitemapXml(xml: string): Parsed {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) return null;
  const root = doc.documentElement;
  const kind = root.localName === 'urlset' ? 'urlset' : root.localName === 'sitemapindex' ? 'index' : null;
  if (!kind) return null;
  const entry = kind === 'urlset' ? 'url' : 'sitemap';
  const locs: string[] = [];
  for (const item of Array.from(root.children)) {
    if (item.localName !== entry) continue;
    const loc = Array.from(item.children).find((c) => c.localName === 'loc');
    const text = loc?.textContent?.trim();
    if (text) locs.push(text);
  }
  return { kind, locs };
}

/**
 * One CSV line split by `d`; a field in double quotes may hold `d` and `""`. `max`: stop once that many
 * fields are read (the first column of a long line needs no array of all of them).
 */
export function csvFields(line: string, d: string, max = Number.POSITIVE_INFINITY): string[] {
  const out: string[] = [];
  scanCsv(line, d, (cell) => out.push(cell) < max);
  return out;
}

/** How many delimiters `d` a CSV line holds outside quotes — counted, no array of fields. */
function csvDelimiters(line: string, d: string): number {
  let fields = 0;
  scanCsv(line, d, () => ++fields > 0);
  return fields - 1;
}

/** Hands each field of a CSV line to `take`, in order, while it returns true. */
function scanCsv(line: string, d: string, take: (cell: string) => boolean): void {
  let cell = '';
  // The cell is spaces only so far (a quote then opens a quoted field): kept as a flag, for
  // `cell.trim()` on every quote would go over a long cell again and again.
  let blank = true;
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i] ?? '';
    if (quoted) {
      if (c !== '"') {
        cell += c;
        if (c.trim()) blank = false;
      } else if (line[i + 1] === '"') {
        cell += '"';
        blank = false;
        i++;
      } else quoted = false;
    } else if (c === '"' && blank) {
      quoted = true;
      cell = '';
    } else if (c === d) {
      if (!take(cell)) return;
      cell = '';
      blank = true;
    } else {
      cell += c;
      if (c.trim()) blank = false;
    }
  }
  take(cell);
}

/**
 * The non-empty records of a CSV text: split at line ends outside a quoted field (one may hold a line break; a
 * quote opens a field only at its start, as in `scanCsv`). `limit`: stop after that many non-empty
 * records. Null when a quoted field is still open at the end: a stray quote must not swallow the rest of
 * the file, the caller splits by lines instead.
 */
function csvRecords(text: string, d: string, limit = Number.POSITIVE_INFINITY): string[] | null {
  const out: string[] = [];
  let start = 0;
  let filled = 0;
  let blank = true;
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i] ?? '';
    if (quoted) {
      if (c !== '"') {
        if (c.trim()) blank = false;
      } else if (text[i + 1] === '"') {
        blank = false;
        i++;
      } else quoted = false;
    } else if (c === '"' && blank) quoted = true;
    else if (c === d) blank = true;
    else if (c === '\n') {
      const record = text.slice(start, text[i - 1] === '\r' ? i - 1 : i);
      if (record.trim()) {
        out.push(record);
        if (++filled >= limit) return out;
      }
      start = i + 1;
      blank = true;
    } else if (c.trim()) blank = false;
  }
  if (quoted) return null;
  if (text.slice(start).trim()) out.push(text.slice(start));
  return out;
}

/**
 * FR-IDX-1: the first column of a CSV of URLs. A URL may hold `,` and `;`, so the delimiter is the one
 * of tab, `,`, `;` found the same number of times in each of the first records (quotes respected; a
 * quoted field may hold a line break). The one after a `URL` header wins; else one whose records keep
 * to their lines: a quote after a delimiter of another kind (`;"Paris,"`) must not join lines. None such — one column. A first field
 * over several lines (a cell with a list) gives a URL per line.
 */
export function csvUrlColumn(text: string): string {
  let lines: string[] | undefined;
  const byLines = () => {
    lines ??= text.split(/\r?\n/);
    return lines;
  };
  const fits: { d: string; spans: boolean }[] = [];
  for (const d of ['\t', ',', ';']) {
    const sample: string[] = [];
    for (const l of csvRecords(text, d, 5) ?? byLines()) {
      if (l.trim()) sample.push(l);
      if (sample.length === 5) break;
    }
    const counts = sample.map((l) => csvDelimiters(l, d));
    if ((counts[0] ?? 0) > 0 && counts.every((c) => c === counts[0]))
      fits.push({ d, spans: sample.some((l) => l.includes('\n')) });
  }
  // The header says it (`URL;…`): that one, if it fits — a comment may hold the other kind.
  const declared = /^\s*"?url"?[^\S\r\n\t]*([\t,;])/i.exec(text)?.[1]; // \s* also skips empty lines before it
  // No delimiter: NUL, which a text line never holds — only the quotes are undone.
  const delimiter = (fits.find((f) => f.d === declared) ?? fits.find((f) => !f.spans) ?? fits[0])?.d ?? '\0';
  const rows = csvRecords(text, delimiter) ?? byLines().filter((l) => l.trim());
  return rows.map((l) => (csvFields(l, delimiter, 1)[0] ?? '').trim()).join('\n');
}

const GZIP = [0x1f, 0x8b];

/** What is left of the 20 MB for all files of one load: spent as the bytes arrive, kept on a failure. */
interface Budget {
  left: number;
}

/** The body, or null as soon as it passes the budget (read no further, keep nothing of it). */
async function capped(res: Response, budget: Budget): Promise<Uint8Array | null> {
  const declared = Number(res.headers.get('content-length'));
  if (declared > budget.left) {
    await drop(res);
    return null;
  }
  if (!res.body) {
    const all = new Uint8Array(await res.arrayBuffer());
    budget.left -= all.byteLength;
    return budget.left < 0 ? null : all;
  }
  const reader = res.body.getReader();
  const parts: Uint8Array[] = [];
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    budget.left -= value.byteLength;
    if (budget.left < 0) {
      await reader.cancel().catch(() => {});
      return null;
    }
    parts.push(value);
  }
  const all = new Uint8Array(parts.reduce((n, p) => n + p.byteLength, 0));
  let at = 0;
  for (const p of parts) {
    all.set(p, at);
    at += p.byteLength;
  }
  return all;
}

/** A response refused before its body is read: the body is not downloaded. */
async function drop(res: Response): Promise<void> {
  await res.body?.cancel().catch(() => {});
}

/** A plain host name: letters, digits, `-` and dots (an IDN arrives in punycode). */
const PLAIN_HOST = /^[a-z0-9-]+(\.[a-z0-9-]+)*$/;

/**
 * The origin a sitemap address may be loaded from, else null: https, a plain host name, no port. A `*`
 * in the host would make the permission asked a pattern for many sites; Firefox match patterns take
 * no port (docs/spec.md FR-IDX-2).
 */
export function sitemapOrigin(address: string): string | null {
  if (!URL.canParse(address)) return null;
  const url = new URL(address);
  const plain = !url.port && !url.username && !url.password && PLAIN_HOST.test(url.hostname);
  return url.protocol === 'https:' && plain ? url.origin : null;
}

/** An address as shown in an error: without a user name and password it may carry (NFR-SEC-1). */
function bare(s: string): string {
  // Not an http(s) URL the parser takes (`u:secret@a.com` parses with the scheme `u:` and no login), so
  // where a login ends is unsure: everything between the scheme and the last `@` goes.
  const url = URL.canParse(s) ? new URL(s) : null;
  if (url?.protocol !== 'https:' && url?.protocol !== 'http:') {
    const at = s.lastIndexOf('@');
    return at < 0 ? s : (/^[a-z][a-z0-9+.-]*:\/*/i.exec(s)?.[0] ?? '') + s.slice(at + 1);
  }
  if (!url.username && !url.password) return s;
  url.username = '';
  url.password = '';
  return url.href;
}

/**
 * FR-IDX-2: loads one sitemap or sitemap index (one level) from a single https origin, within the
 * limits. `fetchFn` is the page's fetch (tests pass their own). Errors are per file. `signal` stops
 * the load (a new address in the panel): the request under way is aborted, no file is asked after.
 */
export async function loadSitemap(
  address: string,
  fetchFn: typeof fetch = (input, init) => fetch(input, init),
  signal?: AbortSignal,
): Promise<SitemapLoad> {
  const out: SitemapLoad = { urls: [], errors: [], invalid: [], truncated: false };
  const report = (url: string, error: SitemapError, detail?: string) => {
    out.errors.push({ url: bare(url), error, ...(detail ? { detail: bare(detail) } : {}) });
  };
  const origin = sitemapOrigin(address);
  if (!origin) {
    report(address, 'not_https');
    return out;
  }
  const seen = new Set<string>();
  const budget: Budget = { left: SITEMAP_LIMITS.totalBytes };

  const read = async (url: string): Promise<Parsed | undefined> => {
    const fail = (error: SitemapError, detail?: string) => {
      report(url, error, detail);
      return undefined;
    };
    if (signal?.aborted) return undefined; // stopped before this file: an abort event will not come
    if (new URL(url).pathname.endsWith('.gz')) return fail('gzip');
    if (budget.left <= 0) return fail('too_big');
    // One timer for the request and its body (15 s a file); the caller's stop aborts it as well.
    const ctrl = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      ctrl.abort();
    }, SITEMAP_LIMITS.timeoutMs);
    const stop = () => ctrl.abort();
    signal?.addEventListener('abort', stop);
    let body: Uint8Array | null;
    try {
      const res = await fetchFn(url, { redirect: 'follow', signal: ctrl.signal });
      // fetch follows a redirect before we can stop it: only an answer from the same https origin counts.
      const final = res.url || url;
      if (sitemapOrigin(final) !== origin) {
        await drop(res);
        return fail('redirect_other_origin', final);
      }
      if (!res.ok) {
        await drop(res);
        return fail('http_status', String(res.status));
      }
      if (new URL(final).pathname.endsWith('.gz')) {
        await drop(res);
        return fail('gzip');
      }
      body = await capped(res, budget);
    } catch (e) {
      if (signal?.aborted) return undefined;
      const name = e instanceof Error ? e.name : '';
      return fail(timedOut || name === 'TimeoutError' ? 'timeout' : 'network');
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', stop);
    }
    if (!body) {
      budget.left = 0;
      return fail('too_big');
    }
    if (body[0] === GZIP[0] && body[1] === GZIP[1]) return fail('gzip');
    const parsed = parseSitemapXml(new TextDecoder().decode(body));
    return parsed ?? fail('not_sitemap');
  };

  const take = (locs: readonly string[]) => {
    for (const loc of locs) {
      if (out.urls.length >= SITEMAP_LIMITS.urls) {
        out.truncated = true;
        return;
      }
      if (!isHttpUrl(loc)) {
        out.invalid.push(bare(loc)); // shown in the panel: never with a login
        continue;
      }
      const href = new URL(loc).href;
      if (seen.has(href)) continue;
      seen.add(href);
      out.urls.push(href);
    }
  };

  const top = await read(address);
  if (!top) return out;
  if (top.kind === 'urlset') {
    take(top.locs);
    return out;
  }
  const files = [...new Set(top.locs)];
  const skipped = files.length - SITEMAP_LIMITS.nestedFiles;
  // One line for the files over the limit: an index may list up to 50,000.
  if (skipped > 0) report(address, 'too_many_files', String(skipped));
  for (const loc of files.slice(0, SITEMAP_LIMITS.nestedFiles)) {
    if (signal?.aborted) break;
    // The URL limit is reached and more files are left: they are not asked.
    if (out.urls.length >= SITEMAP_LIMITS.urls) {
      out.truncated = true;
      break;
    }
    // Known before asking: a file on another origin (or not https) is refused without a request.
    if (!URL.canParse(loc) || new URL(loc).protocol !== 'https:') {
      report(loc, 'not_https');
      continue;
    }
    if (new URL(loc).origin !== origin) {
      report(loc, 'other_origin');
      continue;
    }
    const child = await read(loc);
    if (!child) continue;
    if (child.kind === 'index') {
      report(loc, 'nested_index');
      continue;
    }
    take(child.locs);
  }
  return out;
}
