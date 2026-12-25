/**
 * FR-IDX-2b: asks the site itself whether a URL is worth a "Request indexing" — runs in the panel, with the
 * host permissions the "Check URLs" click was granted. `fetchFn` is the page's fetch (tests pass their own).
 */

/** What one URL answered. The first group is not worth requesting; `timeout` and `http_status` are unsure. */
export const URL_VERDICTS = [
  'ok',
  'unreachable',
  'redirect',
  'not_found',
  'no_content',
  'server_error',
  'noindex',
  'canonical_elsewhere',
  'timeout',
  'http_status',
] as const;
export type UrlVerdict = (typeof URL_VERDICTS)[number];

export interface UrlCheck {
  verdict: UrlVerdict;
  /** The redirect target or the canonical (when known), or the status of an unsure answer. */
  detail?: string;
}

/** The verdicts the preview offers to take out of the list (FR-IDX-2b, *Not worth requesting*). */
export const NOT_WORTH: ReadonlySet<UrlVerdict> = new Set([
  'unreachable',
  'redirect',
  'not_found',
  'no_content',
  'server_error',
  'noindex',
  'canonical_elsewhere',
]);

export const URL_CHECK_LIMITS = { parallel: 4, timeoutMs: 15_000, bodyBytes: 2 * 1024 * 1024 } as const;

/** A plain host name, as for a sitemap (FR-IDX-2): a `*` would make the asked permission a pattern. */
const PLAIN_HOST = /^[a-z0-9-]+(\.[a-z0-9-]+)*$/;

/** The host a URL may be checked on, else null: http(s), a plain host name, no port, no login. */
export function checkHost(url: string): string | null {
  if (!URL.canParse(url)) return null;
  const u = new URL(url);
  const web = u.protocol === 'https:' || u.protocol === 'http:';
  return web && !u.port && !u.username && !u.password && PLAIN_HOST.test(u.hostname) ? u.hostname : null;
}

/** The permission patterns for checking these URLs: both schemes of each host (a redirect may switch them). */
export function checkPatterns(urls: readonly string[]): string[] {
  const hosts = new Set(urls.map(checkHost).filter((h): h is string => h !== null));
  return [...hosts].flatMap((h) => [`http://${h}/*`, `https://${h}/*`]);
}

/** Directives that carry a value after a colon — not a user agent before one (X-Robots-Tag). */
const VALUED = new Set(['max-snippet', 'max-image-preview', 'max-video-preview', 'unavailable_after']);
const NOINDEX = new Set(['noindex', 'none']);

/** `X-Robots-Tag` says noindex to every crawler or to Googlebot (`googlebot: noindex`). */
export function headerNoindex(value: string | null): boolean {
  if (!value) return false;
  let agent: string | null = null;
  for (const part of value.split(',')) {
    let token = part.trim().toLowerCase();
    const m = /^([a-z0-9_-]+)\s*:\s*(.*)$/.exec(token);
    if (m?.[1] && !VALUED.has(m[1])) {
      agent = m[1];
      token = (m[2] ?? '').trim();
    }
    if (NOINDEX.has(token) && (agent === null || agent === 'googlebot')) return true;
  }
  return false;
}

/** The first `size` bytes of the body at most; the rest is not read. */
async function head(res: Response, size: number): Promise<string> {
  if (!res.body) return (await res.text()).slice(0, size);
  const reader = res.body.getReader();
  const parts: Uint8Array[] = [];
  let got = 0;
  while (got < size) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    got += value.byteLength;
  }
  await reader.cancel().catch(() => {});
  const all = new Uint8Array(Math.min(got, size));
  let at = 0;
  for (const p of parts) {
    const piece = p.subarray(0, all.byteLength - at);
    all.set(piece, at);
    at += piece.byteLength;
  }
  return new TextDecoder().decode(all);
}

/** A page's noindex (`robots` / `googlebot` meta) or its canonical elsewhere; null — nothing against it. */
export function pageVerdict(html: string, url: string): UrlCheck | null {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  for (const meta of doc.querySelectorAll('meta[name][content]')) {
    const name = meta.getAttribute('name')?.trim().toLowerCase();
    if (name !== 'robots' && name !== 'googlebot') continue;
    const words = (meta.getAttribute('content') ?? '').split(',').map((w) => w.trim().toLowerCase());
    if (words.some((w) => NOINDEX.has(w))) return { verdict: 'noindex' };
  }
  const link = [...doc.querySelectorAll('link[rel][href]')].find((l) =>
    (l.getAttribute('rel') ?? '').toLowerCase().split(/\s+/).includes('canonical'),
  );
  const href = link?.getAttribute('href')?.trim();
  if (!href) return null;
  const baseHref = doc.querySelector('base[href]')?.getAttribute('href');
  const base = baseHref && URL.canParse(baseHref, url) ? new URL(baseHref, url).href : url;
  if (!URL.canParse(href, base)) return null;
  const canonical = new URL(href, base);
  const self = new URL(url);
  canonical.hash = '';
  self.hash = '';
  return canonical.href === self.href ? null : { verdict: 'canonical_elsewhere', detail: canonical.href };
}

const INIT: RequestInit = { credentials: 'omit', cache: 'no-store' };

async function drop(res: Response): Promise<void> {
  await res.body?.cancel().catch(() => {});
}

/** Where a redirect leads, when a request that follows it may read the answer; else undefined. */
async function target(url: string, fetchFn: typeof fetch, signal: AbortSignal): Promise<string | undefined> {
  try {
    const res = await fetchFn(url, { ...INIT, redirect: 'follow', signal });
    await drop(res);
    return res.redirected && res.url && res.url !== url ? res.url : undefined;
  } catch {
    return undefined;
  }
}

/**
 * One URL's verdict (FR-IDX-2b); undefined when `signal` stopped it. A redirect is not followed: an
 * extension's fetch gets an opaque redirect (status 0, no `Location`), so a second request learns the target.
 */
export async function checkUrl(
  url: string,
  fetchFn: typeof fetch = (input, init) => fetch(input, init),
  signal?: AbortSignal,
): Promise<UrlCheck | undefined> {
  if (signal?.aborted) return undefined;
  const ctrl = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    ctrl.abort();
  }, URL_CHECK_LIMITS.timeoutMs);
  const stop = () => ctrl.abort();
  signal?.addEventListener('abort', stop);
  try {
    const res = await fetchFn(url, { ...INIT, redirect: 'manual', signal: ctrl.signal });
    const status = res.status;
    /** A verdict without the body: it is not read. */
    const say = async (verdict: UrlVerdict, detail?: string): Promise<UrlCheck> => {
      await drop(res);
      return detail ? { verdict, detail } : { verdict };
    };
    if (res.type === 'opaqueredirect' || (status >= 300 && status < 400)) {
      const location = res.headers.get('location');
      await drop(res);
      const to = location && URL.canParse(location, url) ? new URL(location, url).href : undefined;
      return say('redirect', to ?? (await target(url, fetchFn, ctrl.signal)));
    }
    if (status === 0) return say('unreachable');
    if (status === 404 || status === 410) return say('not_found');
    if (status >= 500) return say('server_error', String(status));
    if (status >= 400) return say('http_status', String(status));
    if (status !== 200) return say('no_content', String(status));
    if (headerNoindex(res.headers.get('x-robots-tag'))) return say('noindex');
    const type = res.headers.get('content-type') ?? '';
    if (type && !/html/i.test(type)) return say('ok');
    return pageVerdict(await head(res, URL_CHECK_LIMITS.bodyBytes), url) ?? { verdict: 'ok' };
  } catch (e) {
    if (signal?.aborted) return undefined;
    const name = e instanceof Error ? e.name : '';
    return { verdict: timedOut || name === 'TimeoutError' ? 'timeout' : 'unreachable' };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', stop);
  }
}

/** Checks the URLs, `URL_CHECK_LIMITS.parallel` at a time; each answer goes to `onResult` as it comes. */
export async function checkUrls(
  urls: readonly string[],
  onResult: (url: string, check: UrlCheck) => void,
  fetchFn: typeof fetch = (input, init) => fetch(input, init),
  signal?: AbortSignal,
): Promise<void> {
  let next = 0;
  const worker = async () => {
    while (next < urls.length && !signal?.aborted) {
      const url = urls[next++] as string;
      const check = await checkUrl(url, fetchFn, signal);
      if (check && !signal?.aborted) onResult(url, check);
    }
  };
  await Promise.all(Array.from({ length: Math.min(URL_CHECK_LIMITS.parallel, urls.length) }, worker));
}
