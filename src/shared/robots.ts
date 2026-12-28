/**
 * FR-IDX-2b, robots.txt: the rules Googlebot follows for a URL, as Google reads the file
 * (docs/research/robots-txt.md). Every doubt resolves to "not blocked": a wrong mark drops a good URL.
 */

/** robots.txt read, at most: "content which is after the maximum file size is ignored". */
export const ROBOTS_BYTES = 500 * 1024;

export interface RobotsRule {
  allow: boolean;
  /** The pattern, escapes normalised: its length is the rule's priority. */
  pattern: string;
  /** The line as the site wrote it, for the note ("Disallow: /tag/"). */
  line: string;
}

/** Field names as Google's parser takes them, its accepted misspellings included. */
const USER_AGENT = new Set(['user-agent', 'useragent', 'user agent']);
const ALLOW = new Set(['allow']);
const DISALLOW = new Set(['disallow', 'dissallow', 'dissalow', 'disalow', 'diasllow', 'disallaw']);

/** Raw UTF-8 as its percent-encoded form, every escape in upper case (`/ツ` = `/%E3%83%84`). */
export function normalisePattern(raw: string): string {
  let out = '';
  for (const ch of raw) {
    out += ch.charCodeAt(0) < 0x80 ? ch : encodeURIComponent(ch);
  }
  return out.replace(/%[0-9a-f]{2}/gi, (e) => e.toUpperCase());
}

/** The user-agent token of a line: the leading letters, `-` and `_` (`googlebot/2.1` = `googlebot`); `*`. */
function agentToken(value: string): string {
  if (/^\*(\s|$)/.test(value)) return '*';
  return (/^[a-z_-]+/i.exec(value)?.[0] ?? '').toLowerCase();
}

/** `key: value`, or `key value` without the colon; the comment and the outer spaces gone. */
function field(line: string): [string, string] | null {
  const text = line.replace(/#.*$/, '').trim();
  if (!text) return null;
  const colon = text.indexOf(':');
  if (colon > 0) return [text.slice(0, colon).trim().toLowerCase(), text.slice(colon + 1).trim()];
  const m = /^(\S+(?:\s+agent)?)\s+(\S.*)$/i.exec(text);
  return m?.[1] && m[2] ? [m[1].toLowerCase(), m[2].trim()] : null;
}

/** Googlebot's rules of a robots.txt: its `googlebot` groups combined, else the `*` groups; [] — none. */
export function parseRobots(text: string): RobotsRule[] {
  const google: RobotsRule[] = [];
  const star: RobotsRule[] = [];
  let hasGoogle = false;
  let agents = new Set<string>();
  let inRules = false; // a rule line was seen: the next user-agent starts a new group
  for (const line of text.replace(/^\uFEFF/, '').split(/\r\n|\r|\n/)) {
    const f = field(line);
    if (!f) continue;
    const [key, value] = f;
    if (USER_AGENT.has(key)) {
      if (inRules) agents = new Set();
      inRules = false;
      const token = agentToken(value);
      if (token) agents.add(token);
      if (token === 'googlebot') hasGoogle = true;
      continue;
    }
    const allow = ALLOW.has(key);
    if (!allow && !DISALLOW.has(key)) continue; // sitemap, crawl-delay, the rest: no effect on groups
    inRules = true;
    if (!value || agents.size === 0) continue; // an empty path is no rule; a rule outside any group
    const text = `${allow ? 'Allow' : 'Disallow'}: ${value}`;
    const rules: RobotsRule[] = [{ allow, pattern: normalisePattern(value), line: text }];
    // Google's parser: allowing /dir/index.html allows /dir/ itself.
    const index = /^(.*\/)index\.html?$/.exec(value);
    if (allow && index?.[1]) rules.push({ allow, pattern: `${normalisePattern(index[1])}$`, line: text });
    if (agents.has('googlebot')) google.push(...rules);
    if (agents.has('*')) star.push(...rules);
  }
  return hasGoogle ? google : star;
}

const compiled = new Map<string, RegExp>();

/** `*` — any run of characters; a final `$` — the end; otherwise a prefix from the first character. */
function matches(pattern: string, path: string): boolean {
  let re = compiled.get(pattern);
  if (!re) {
    const end = pattern.endsWith('$');
    const body = (end ? pattern.slice(0, -1) : pattern)
      .split('*')
      .map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
      .join('.*');
    re = new RegExp(`^${body}${end ? '$' : ''}`, 's');
    compiled.set(pattern, re);
  }
  return re.test(path);
}

/** The path and query Googlebot matches, escapes in upper case. */
export function robotsPath(url: string): string {
  const u = new URL(url);
  return normalisePattern((u.pathname || '/') + u.search);
}

/** The rule that closes the URL to Googlebot, or null: the longest match wins, a tie goes to Allow. */
export function blockingRule(rules: readonly RobotsRule[], url: string): RobotsRule | null {
  const path = robotsPath(url);
  let allow = -1;
  let disallow: RobotsRule | null = null;
  for (const rule of rules) {
    if (!matches(rule.pattern, path)) continue;
    if (rule.allow) allow = Math.max(allow, rule.pattern.length);
    else if (!disallow || rule.pattern.length > disallow.pattern.length) disallow = rule;
  }
  return disallow && disallow.pattern.length > allow ? disallow : null;
}
