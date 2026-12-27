// Diagrams on the site: a ```mermaid fence in site/content/**.md becomes an inline SVG (docs/site.md,
// "Diagrams"; the pattern of the 301.sh site, adapted). Two halves that share hashOf below:
//   pnpm site:diagrams — renders the fences that have no SVG yet with mermaid-cli, driving the Chrome
//                        already installed (CHROME_PATH or the usual places; puppeteer's own download is
//                        off, pnpm-workspace.yaml), and writes site/diagrams/<hash>.{svg,css} and
//                        site/static/css/diagrams.css; removes the files no fence uses any more.
//   site/build.mjs      — only looks the SVG up by the fence's hash (no browser in the build or the tests);
//                        a fence without its SVG stops the build, naming this script.
// The rendered files are committed: the tests build the site on every push, without Chrome.
// Why build time: client-side mermaid is about a megabyte of JS for boxes and arrows. Why SVG: sharp at
// any zoom, and its colours are swapped for the theme's CSS variables, so it follows the light/dark
// toggle. The site's CSP is style-src 'self': mermaid's <style> block and style="" attributes would be
// dropped live (and never locally), so they move to the static diagrams.css.
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SITE = path.dirname(fileURLToPath(import.meta.url));
export const DIAGRAMS = path.join(SITE, 'diagrams');
const CONTENT = path.join(SITE, 'content');
const CONFIG = path.join(SITE, 'mermaid.config.json');
export const DIAGRAMS_CSS = path.join(SITE, 'static', 'css', 'diagrams.css');
const MMDC = path.join(path.dirname(SITE), 'node_modules', '@mermaid-js', 'mermaid-cli', 'src', 'cli.js');

/** The key of a fence's source, shared by the renderer and the build (CRLF and edges do not count). */
export const hashOf = (source) =>
  crypto.createHash('sha256').update(source.replace(/\r\n/g, '\n').trim()).digest('hex').slice(0, 16);

/** The ```mermaid fences of a Markdown text: the words after `mermaid` are the caption. */
export function mermaidBlocks(md) {
  return [...md.matchAll(/^```mermaid[ \t]*(.*)\r?\n([\s\S]*?)^```/gm)].map((m) => ({
    caption: m[1].trim(),
    source: m[2].trimEnd(),
  }));
}

/** Every fence under site/content, with its file. */
export function contentBlocks() {
  const out = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) walk(full);
      else if (e.name.endsWith('.md'))
        for (const b of mermaidBlocks(fs.readFileSync(full, 'utf8'))) out.push({ ...b, file: full });
    }
  };
  walk(CONTENT);
  return out;
}

/** diagrams.css: the rules of every SVG in use, in hash order (so the file depends on the set only). */
export const diagramsCss = (hashes) =>
  [...new Set(hashes)]
    .sort()
    .map((h) => fs.readFileSync(path.join(DIAGRAMS, `${h}.css`), 'utf8').trim())
    .join('\n');

// The palette of mermaid.config.json → the site's variables (site/static/css/theme.css, dark values).
const TOKENS = [
  ['#1b1946', '--bg-soft'],
  ['#131136', '--bg-elevated'],
  ['#0b0a24', '--bg'],
  ['#6a68a0', '--border'],
  ['#eceaf7', '--text'],
  ['#a9a7cc', '--text-muted'],
];
/** Colours mermaid writes itself and no theme variable sets, made themeable or harmless. */
const DERIVED = [['rgba(11, 10, 36, 0.5)', 'color-mix(in srgb, var(--bg, #0b0a24) 50%, transparent)']];
const TRANSPARENT = 'rgba(255, 255, 255, 0)';

/** Top-level CSS rules (an @keyframes block stays whole). */
function rules(css) {
  const out = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < css.length; i++) {
    if (css[i] === '{') depth++;
    else if (css[i] === '}' && --depth === 0) {
      out.push(css.slice(start, i + 1));
      start = i + 1;
    }
  }
  return out;
}

/** A rendered SVG → the inline SVG and its CSS: no <style>, no style="", colours as variables. */
export function themeable(raw, id) {
  const svgId = `d-${id}`;
  let svg = raw;
  let css = (svg.match(/<style>([\s\S]*?)<\/style>/)?.[1] ?? '').trim();
  svg = svg.replace(/<style>[\s\S]*?<\/style>/, '');
  // Dead for this config: the 'neo' look and KaTeX labels (and their fixed colours).
  css = rules(css)
    .filter((r) => !/data-look="neo"|\.katex/.test(r))
    .join('');
  // Filters no element refers to (mermaid adds drop shadows the classic look does not use).
  svg = svg.replace(/<filter id="([^"]+)"[\s\S]*?<\/filter>/g, (f, fid) => (svg.includes(`url(#${fid})`) ? f : ''));
  svg = svg.replace(/<defs><\/defs>/g, '');
  // style="" attributes → rules of the static file, by a data attribute.
  const styled = [];
  svg = svg.replace(/<svg ([^>]*?)\s?style="[^"]*"/, '<svg $1'); // the root's: background, set below
  svg = svg.replace(/\sstyle="([^"]*)"/g, (_, s) => {
    const body = s.replace(/;+\s*$/, '').trim();
    if (!body) return '';
    styled.push(body);
    return ` data-s="${styled.length - 1}"`;
  });
  css += styled.map((s, i) => `#${svgId} [data-s="${i}"]{${s}}`).join('');
  // The reset in site.css (img, svg max-width: 100%) would shrink a wide diagram to the column, its
  // 15 px labels to a few px on a phone: at most to 3/4 of the natural width, then the canvas scrolls.
  const natural = Number(svg.match(/<svg[^>]*\swidth="([\d.]+)"/)?.[1] ?? 0);
  css += `#${svgId}{display:block;margin-inline:auto;max-width:100%;height:auto${natural ? `;min-width:${Math.round(natural * 0.75)}px` : ''}}`;
  // Once each: an all-digit hex (#131136) is its own upper case.
  for (const [hex, token] of TOKENS)
    for (const h of new Set([hex, hex.toUpperCase()])) {
      svg = svg.replaceAll(h, `var(${token}, ${hex})`);
      css = css.replaceAll(h, `var(${token}, ${hex})`);
    }
  for (const [literal, themed] of DERIVED) css = css.replaceAll(literal, themed);
  return { svg: svg.trim(), css };
}

/** The colour literals left outside a var(--…, fallback): each would ignore the light theme. */
export function fixedColours(text) {
  const bare = text.replace(/var\(--[\w-]+, #[0-9a-f]{3,8}\)/gi, '').replaceAll(TRANSPARENT, '');
  return [...new Set(bare.match(/#[0-9a-f]{3,8}\b|rgba?\([^)]*\)|hsla?\([^)]*\)/gi) ?? [])];
}

function findChrome() {
  return [
    process.env.CHROME_PATH,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    `${os.homedir()}/AppData/Local/Google/Chrome/Application/chrome.exe`,
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ]
    .filter(Boolean)
    .find((p) => fs.existsSync(p));
}

function fail(message) {
  console.error(`[diagrams] ${message}`);
  process.exit(1);
}

function main() {
  // Every hex of the config needs its variable here, or the SVGs ship dark in the light theme.
  const vars = JSON.parse(fs.readFileSync(CONFIG, 'utf8')).themeVariables ?? {};
  const known = new Set(TOKENS.map(([hex]) => hex));
  const unmapped = [...new Set(Object.values(vars).filter((v) => /^#[0-9a-f]{6}$/i.test(v)))].filter(
    (hex) => !known.has(hex.toLowerCase()),
  );
  if (unmapped.length) fail(`mermaid.config.json uses ${unmapped.join(', ')}, which TOKENS does not map`);

  const blocks = contentBlocks();
  // Top to bottom only: a left-to-right chain is a strip of tiny text on a phone (301.sh, 2026-09-30).
  const flat = blocks.filter((b) => /^\s*(flowchart|graph)\s+(LR|RL)\b/.test(b.source));
  for (const b of flat) console.error(`[diagrams] ${path.relative(SITE, b.file)}: "${b.caption}" is horizontal`);
  if (flat.length) fail('use flowchart TB (docs/site.md, Diagrams)');

  fs.mkdirSync(DIAGRAMS, { recursive: true });
  // The cache key is the source alone (the build computes it too): a new config or processing renders all.
  const stamp = crypto
    .createHash('sha256')
    .update(fs.readFileSync(CONFIG))
    .update(themeable.toString())
    .digest('hex')
    .slice(0, 16);
  const stampFile = path.join(DIAGRAMS, 'config.hash');
  const fresh = fs.existsSync(stampFile) && fs.readFileSync(stampFile, 'utf8').trim() === stamp;
  const wanted = new Set(blocks.map((b) => hashOf(b.source)));
  for (const f of fs.readdirSync(DIAGRAMS).filter((f) => /\.(svg|css)$/.test(f)))
    if (!fresh || !wanted.has(f.replace(/\.\w+$/, ''))) fs.rmSync(path.join(DIAGRAMS, f));

  const todo = blocks.filter((b, i, all) => {
    const h = hashOf(b.source);
    return !fs.existsSync(path.join(DIAGRAMS, `${h}.svg`)) && all.findIndex((x) => hashOf(x.source) === h) === i;
  });
  if (todo.length) {
    const chrome = findChrome();
    if (!chrome) fail('no Chrome found: set CHROME_PATH (mermaid lays diagrams out in a browser; none is downloaded)');
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wmt-diagrams-'));
    const puppeteer = path.join(tmp, 'puppeteer.json');
    fs.writeFileSync(puppeteer, JSON.stringify({ executablePath: chrome.replace(/\\/g, '/'), args: ['--no-sandbox'] }));
    try {
      for (const b of todo) {
        const id = hashOf(b.source);
        const input = path.join(tmp, `${id}.mmd`);
        const raw = path.join(tmp, `${id}.svg`);
        fs.writeFileSync(input, `${b.source}\n`, 'utf8');
        // mmdc's own script under this Node: no shell, so no quoting of paths.
        const res = spawnSync(
          process.execPath,
          [MMDC, '-i', input, '-o', raw, '-c', CONFIG, '-p', puppeteer, '-b', 'transparent', '--svgId', `d-${id}`],
          { encoding: 'utf8', cwd: path.dirname(SITE) },
        );
        if (res.status !== 0 || !fs.existsSync(raw))
          fail(`${path.relative(SITE, b.file)}: "${b.caption}" did not render\n${res.stdout ?? ''}${res.stderr ?? ''}`);
        const { svg, css } = themeable(fs.readFileSync(raw, 'utf8'), id);
        const left = fixedColours(svg + css);
        if (left.length) fail(`${path.relative(SITE, b.file)}: "${b.caption}" keeps fixed colours ${left.join(', ')}`);
        if (/<style|\sstyle="/.test(svg)) fail(`${path.relative(SITE, b.file)}: "${b.caption}" keeps inline styles`);
        fs.writeFileSync(path.join(DIAGRAMS, `${id}.svg`), `${svg}\n`, 'utf8');
        fs.writeFileSync(path.join(DIAGRAMS, `${id}.css`), `${css}\n`, 'utf8');
      }
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  }
  fs.writeFileSync(stampFile, `${stamp}\n`, 'utf8');
  fs.writeFileSync(
    DIAGRAMS_CSS,
    `/* Generated by site/diagrams.mjs (pnpm site:diagrams) — do not edit. */\n${diagramsCss([...wanted])}\n`,
    'utf8',
  );
  console.log(`[diagrams] ${todo.length} rendered, ${wanted.size - todo.length} kept -> site/diagrams`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
