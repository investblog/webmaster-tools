/**
 * FR-SET-3a, ADR-0005: a Global API Key pasted where a token goes. Formats (research, token formats):
 * `cfk_…` (2026+) or the older 37–45 lowercase hex — neither is a token's shape (`cfut_`/`cfat_` or 40
 * alphanumeric).
 */
export function looksLikeGlobalKey(s: string): boolean {
  return /^cfk_[A-Za-z0-9_-]{30,80}$/.test(s) || /^[a-f0-9]{37,45}$/.test(s);
}
