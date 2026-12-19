/**
 * FR-SET-1a: the OAuth client JSON that Cloud Console downloads ("Download JSON").
 * Format: one top-level key, `web` or `installed`, with `client_id`, `client_secret`, `redirect_uris`
 * (docs/research/google-api-facts.md#oauth-в-расширении). Parsed in the panel; the file is not kept.
 */

export type ClientJson =
  /** `clientSecret` undefined: the file has none (a later download may omit it) — keep the stored one. */
  | { ok: true; clientId: string; clientSecret?: string; hasRedirect: boolean }
  | { ok: false; reason: 'desktop' | 'invalid' };

const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/** `redirectUri` — this browser's redirect; its absence in the file is a warning, not a refusal. */
export function parseClientJson(text: string, redirectUri: string): ClientJson {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { ok: false, reason: 'invalid' };
  }
  if (typeof data !== 'object' || data === null) return { ok: false, reason: 'invalid' };
  const { web, installed } = data as { web?: unknown; installed?: unknown };
  if (typeof web !== 'object' || web === null) {
    return { ok: false, reason: typeof installed === 'object' && installed !== null ? 'desktop' : 'invalid' };
  }
  const c = web as { client_id?: unknown; client_secret?: unknown; redirect_uris?: unknown };
  const clientId = str(c.client_id);
  if (!clientId) return { ok: false, reason: 'invalid' };
  const uris = Array.isArray(c.redirect_uris) ? c.redirect_uris.map(str) : [];
  const clientSecret = str(c.client_secret) || undefined;
  return { ok: true, clientId, clientSecret, hasRedirect: uris.includes(redirectUri) };
}
