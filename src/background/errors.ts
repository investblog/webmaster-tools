/** Step errors the engine understands — docs/spec.md FR-DOM-3 (common errors table). */

/** 429, 5xx, network or timeout — retry the same step later. */
export class TransientError extends Error {
  constructor(
    message: string,
    readonly retryAfterMs?: number,
  ) {
    super(message);
    this.name = 'TransientError';
  }
}

/** The step needs the user: Google login or the Cloudflare key (FR-AUTH-4, ADR-0003). */
export class BlockedError extends Error {
  constructor(readonly status: 'blocked_google' | 'blocked_cf') {
    super(status);
    this.name = 'BlockedError';
  }
}

/** The step cannot succeed; `reason` is the report's reason code (e.g. `no_property`). */
export class StepFailed extends Error {
  constructor(
    readonly reason: string,
    detail = reason,
  ) {
    super(detail);
    this.name = 'StepFailed';
  }
}

/** A non-retryable HTTP answer; `body` is the raw response text for the item log (FR-JOB-2). */
export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly body: string,
    readonly url: string,
  ) {
    super(`HTTP ${status} ${new URL(url).pathname}: ${body.slice(0, 500)}`);
    this.name = 'HttpError';
  }
}

/** NFR-SEC-1: an error body that echoes a secret (token, key, the key's e-mail) must not carry it on. Shared by
 * the Cloudflare and Google clients: whatever they sent that is secret is masked in what they throw. */
export function redactSecrets(e: unknown, ...secrets: string[]): unknown {
  const clean = (s: string) => maskSecrets(s, secrets);
  const has = (s: string) => clean(s) !== s;
  if (e instanceof HttpError && has(e.body)) return new HttpError(e.status, clean(e.body), e.url);
  if (e instanceof TransientError && has(e.message)) return new TransientError(clean(e.message), e.retryAfterMs);
  // Anything else: same text, secrets masked.
  if (e instanceof Error && has(e.message)) return Object.assign(new Error(clean(e.message)), { name: e.name });
  return e;
}

/**
 * NFR-SEC-1: `text` with every secret replaced by `[token]` — as it was sent, as a URL or a form body
 * encodes it (an OAuth answer may echo the encoded value), and as JSON escapes it (`/` may come as `\/`).
 */
export function maskSecrets(text: string, secrets: readonly string[]): string {
  let out = text;
  for (const secret of secrets) {
    if (!secret) continue;
    const json = JSON.stringify(secret).slice(1, -1);
    const forms = new Set([
      secret,
      encodeURIComponent(secret),
      new URLSearchParams({ s: secret }).toString().slice(2),
      json,
      json.replaceAll('/', '\\/'),
    ]);
    for (const form of forms) out = out.replaceAll(form, '[token]');
  }
  return out;
}
