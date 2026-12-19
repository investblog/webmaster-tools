/**
 * The logo-derived palette (theme.css, docs/design/palette.md) meets WCAG 2.2 AA in both themes:
 * 4.5:1 for text, 3:1 for control outlines and the focus ring (1.4.11). Pairs are the ones the panel
 * draws; a token missing from a theme fails the test instead of passing silently.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync(new URL('../src/entrypoints/sidepanel/theme.css', import.meta.url), 'utf8');

function tokens(block: string): Record<string, string> {
  return Object.fromEntries([...block.matchAll(/--([\w-]+):\s*(#[0-9a-f]{6})\b/gi)].map((m) => [m[1], m[2]]));
}

const lightAt = css.indexOf(':root[data-theme="light"] {');
const lightEnd = css.indexOf('\n}\n', lightAt); // the block's own closing brace, at column 0
const dark = tokens(css.slice(0, lightAt));
const lightOnly = tokens(css.slice(lightAt, lightEnd));
const light = { ...dark, ...lightOnly };

it('parses two separate palettes', () => {
  // A changed light selector must fail here, not fold the light values into the dark set unnoticed.
  expect(lightAt).toBeGreaterThan(0);
  expect(lightEnd).toBeGreaterThan(lightAt);
  for (const key of ['bg', 'text', 'text-muted', 'accent', 'border', 'input-bg']) {
    expect(lightOnly[key], `--${key} in the light block`).toBeDefined();
    expect(lightOnly[key], `--${key} differs between themes`).not.toBe(dark[key]);
  }
});

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function ratio(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p) as [number, number];
  return (x + 0.05) / (y + 0.05);
}

const SURFACES = ['bg', 'bg-elevated', 'bg-soft'];
const TEXT = ['text', 'text-muted', 'accent', 'danger', 'success', 'warning'];
const PAIRS: [fg: string, bg: string, min: number][] = [
  ...TEXT.flatMap((fg) => SURFACES.map((bg): [string, string, number] => [fg, bg, 4.5])),
  ['on-primary', 'primary', 4.5],
  ['on-primary', 'primary-hover', 4.5],
  ['border', 'input-bg', 3],
  ['accent', 'input-bg', 3], // focused field: solid accent ring and border
  ['accent', 'bg', 3], // focus ring
  ['primary', 'bg-elevated', 3], // the selected tab's outline in the header
];

describe.each([
  ['dark', dark],
  ['light', light],
])('%s theme', (_, theme) => {
  it.each(PAIRS)('%s on %s ≥ %s:1', (fg, bg, min) => {
    const [a, b] = [theme[fg], theme[bg]];
    expect(a, `--${fg}`).toBeDefined();
    expect(b, `--${bg}`).toBeDefined();
    expect(ratio(a as string, b as string)).toBeGreaterThanOrEqual(min);
  });
});
