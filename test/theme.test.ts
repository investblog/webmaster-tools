// @vitest-environment happy-dom
/**
 * Theme toggle (src/shared/theme.ts): data-theme follows the system until the user flips it; a flip
 * back to the system theme forgets the choice, so a later system change is followed again.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { currentTheme, initTheme, toggleLabelKey, toggleTheme } from '@shared/theme';
import { beforeEach, expect, it, vi } from 'vitest';

let systemLight = false;
let onChange: (() => void) | undefined;

beforeEach(() => {
  localStorage.clear();
  delete document.documentElement.dataset.theme;
  systemLight = false;
  onChange = undefined;
  vi.stubGlobal('matchMedia', (query: string) => ({
    get matches() {
      return query === '(prefers-color-scheme: light)' && systemLight;
    },
    addEventListener: (_: string, cb: () => void) => {
      onChange = cb;
    },
  }));
});

const shown = () => document.documentElement.dataset.theme;

it('follows the system when nothing is stored, including later changes', () => {
  systemLight = true;
  initTheme();
  expect(shown()).toBe('light');
  systemLight = false;
  onChange?.();
  expect(shown()).toBe('dark');
});

it('a flip is stored and survives a system change', () => {
  initTheme();
  expect(toggleTheme()).toBe('light');
  expect(shown()).toBe('light');
  expect(localStorage.getItem('wmt_theme')).toBe('light');
  systemLight = true;
  onChange?.();
  systemLight = false;
  onChange?.();
  expect(shown()).toBe('light');
});

it('flipping back to the system theme forgets the choice', () => {
  initTheme();
  toggleTheme();
  expect(toggleTheme()).toBe('dark');
  expect(localStorage.getItem('wmt_theme')).toBeNull();
  systemLight = true;
  onChange?.();
  expect(shown()).toBe('light');
});

it('a stored choice wins over the system on the next open', () => {
  localStorage.setItem('wmt_theme', 'dark');
  systemLight = true;
  initTheme();
  expect(shown()).toBe('dark');
  expect(currentTheme()).toBe('dark');
});

it('with storage blocked the toggle still flips both ways (held in memory)', () => {
  const blocked = () => {
    throw new DOMException('blocked', 'SecurityError');
  };
  const real = localStorage;
  vi.stubGlobal('localStorage', { getItem: blocked, setItem: blocked, removeItem: blocked });
  try {
    initTheme();
    expect(shown()).toBe('dark');
    expect(toggleTheme()).toBe('light');
    expect(shown()).toBe('light');
    expect(toggleTheme()).toBe('dark');
    expect(shown()).toBe('dark');
  } finally {
    vi.stubGlobal('localStorage', real);
    toggleTheme(); // storage works again: a stored write clears the module's in-memory choice
    real.clear();
  }
});

it('onChange sees every applied theme (the toggle label follows it)', () => {
  const seen: string[] = [];
  initTheme((theme) => seen.push(theme));
  toggleTheme();
  toggleTheme();
  systemLight = true;
  onChange?.();
  expect(seen).toEqual(['dark', 'light', 'dark', 'light']);
});

const initScript = readFileSync(resolve(import.meta.dirname, '../public/theme-init.js'), 'utf8');

it.each([
  [null, false],
  [null, true],
  ['light', false],
  ['dark', true],
  ['junk', true],
])('public/theme-init.js agrees with the module (stored %s, system light %s)', (value, light) => {
  if (value) localStorage.setItem('wmt_theme', value);
  systemLight = light;
  new Function(initScript)();
  expect(shown()).toBe(currentTheme());
});

it('the init script is a classic blocking script in <head>, before the panel module', () => {
  const html = readFileSync(resolve(import.meta.dirname, '../src/entrypoints/sidepanel/index.html'), 'utf8');
  const head = html.slice(html.indexOf('<head>'), html.indexOf('</head>'));
  const tag = head.match(/<script\b[^>]*src="\/theme-init\.js"[^>]*>/)?.[0];
  expect(tag, 'theme-init.js in <head>').toBeDefined();
  expect(tag).not.toMatch(/\b(type="module"|defer|async)\b/);
  expect(html.indexOf('/theme-init.js')).toBeLessThan(html.indexOf('./main.ts'));
});

it('a flip in another open panel (storage event) is applied here too', () => {
  const seen: string[] = [];
  initTheme((theme) => seen.push(theme));
  localStorage.setItem('wmt_theme', 'light'); // written by the other panel
  window.dispatchEvent(new StorageEvent('storage', { key: 'wmt_theme', newValue: 'light' }));
  expect(shown()).toBe('light');
  expect(seen.at(-1)).toBe('light');
});

it('the toggle is named after the theme it switches to, in every locale', () => {
  expect(toggleLabelKey('dark')).toBe('themeToLight');
  expect(toggleLabelKey('light')).toBe('themeToDark');
  for (const lang of ['en', 'ru']) {
    const catalog = JSON.parse(
      readFileSync(resolve(import.meta.dirname, `../public/_locales/${lang}/messages.json`), 'utf8'),
    );
    expect(catalog.themeToLight?.message, lang).toBeTruthy();
    expect(catalog.themeToDark?.message, lang).toBeTruthy();
  }
});
