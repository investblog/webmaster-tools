/** fetch with a timeout and the error classes the engine understands. */

import { HttpError, maskSecrets, TransientError } from './errors';

/**
 * Well under the engine's 2-minute lease (FR-JOB-5), so a hung request cannot outlive its claim, and
 * under the 30 s after which Chrome stops a worker waiting on fetch (docs/research/extension-platform.md).
 */
export const REQUEST_TIMEOUT_MS = 25_000;

export type Fetch = typeof fetch;

function retryAfterMs(res: Response): number | undefined {
  const value = res.headers.get('retry-after');
  if (!value) return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return seconds * 1000;
  const date = Date.parse(value);
  return Number.isNaN(date) ? undefined : Math.max(0, date - Date.now());
}

/**
 * Sends a request and returns the parsed JSON body (or null for an empty body).
 * 408 / 429 / 5xx / network / timeout (also while reading the body) → TransientError; other non-2xx →
 * HttpError with the raw body. The timeout signal replaces any `init.signal`: callers do not abort.
 */
export async function requestJson<T>(
  url: string,
  init: RequestInit = {},
  fetchImpl: Fetch = fetch,
  secrets: readonly string[] = [],
): Promise<T> {
  const text = await requestText(url, init, fetchImpl, secrets);
  if (!text) return null as T;
  try {
    return JSON.parse(text) as T;
  } catch {
    // The parser's message quotes a cut piece of the body, where a secret would not be found whole.
    throw new SyntaxError(`Malformed JSON from ${new URL(url).pathname}`);
  }
}

/** As `requestJson`, for a body that is not JSON (Namecheap's XML, ADR-0016): the text of a 2xx answer. */
export async function requestText(
  url: string,
  init: RequestInit = {},
  fetchImpl: Fetch = fetch,
  secrets: readonly string[] = [],
): Promise<string> {
  let res: Response;
  let text: string;
  try {
    res = await fetchImpl(url, { ...init, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
    text = await res.text();
  } catch (e) {
    throw new TransientError(maskSecrets(`Network error: ${e instanceof Error ? e.message : String(e)}`, secrets));
  }
  // NFR-SEC-1: `secrets` (what the request carried) are masked in the whole body, before it is cut.
  if (res.status === 408 || res.status === 429 || res.status >= 500) {
    throw new TransientError(`HTTP ${res.status}: ${maskSecrets(text, secrets).slice(0, 500)}`, retryAfterMs(res));
  }
  if (!res.ok) throw new HttpError(res.status, maskSecrets(text, secrets), url);
  return text;
}

export function form(params: Record<string, string | undefined>): URLSearchParams {
  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== '') body.set(k, v);
  return body;
}
