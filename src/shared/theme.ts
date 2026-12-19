/**
 * Colour theme of the panel, after ../cloudflare-tools (src/shared/theme.ts): `data-theme` on <html>
 * selects the token block in theme.css; the choice is kept in localStorage. No stored choice = follow
 * the system. The header button flips the theme; flipping back to what the system shows forgets the
 * choice, so "follow the system" is never lost. public/theme-init.js applies the same rule in <head>,
 * before the first paint (test/theme.test.ts keeps the two in step).
 */

export type Theme = 'dark' | 'light';

const KEY = 'wmt_theme';
const LIGHT = '(prefers-color-scheme: light)';

/** The choice while localStorage refuses writes or reads; undefined = storage works. */
let memory: Theme | null | undefined;
let listener: ((theme: Theme) => void) | undefined;

function systemTheme(): Theme {
  return window.matchMedia?.(LIGHT).matches ? 'light' : 'dark';
}

function stored(): Theme | null {
  if (memory !== undefined) return memory;
  try {
    const value = localStorage.getItem(KEY);
    return value === 'dark' || value === 'light' ? value : null;
  } catch {
    return null; // storage blocked: follow the system
  }
}

function store(theme: Theme | null): void {
  try {
    if (theme) localStorage.setItem(KEY, theme);
    else localStorage.removeItem(KEY);
    memory = undefined;
  } catch {
    memory = theme; // storage blocked: the choice holds until the panel closes
  }
}

export function currentTheme(): Theme {
  return stored() ?? systemTheme();
}

function apply(): void {
  const theme = currentTheme();
  document.documentElement.dataset.theme = theme;
  listener?.(theme);
}

/** Applies the theme and follows system changes while no choice is stored, and a flip made in another
 *  open panel (the `storage` event); `onChange` sees every apply. */
export function initTheme(onChange?: (theme: Theme) => void): void {
  listener = onChange;
  apply();
  window.matchMedia?.(LIGHT).addEventListener?.('change', apply);
  window.addEventListener('storage', (e) => {
    if (e.key === KEY || e.key === null) apply();
  });
}

/** The toggle's name: the theme a click switches to (so a screen reader also hears the current one). */
export function toggleLabelKey(theme: Theme): 'themeToLight' | 'themeToDark' {
  return theme === 'dark' ? 'themeToLight' : 'themeToDark';
}

export function toggleTheme(): Theme {
  const next: Theme = currentTheme() === 'dark' ? 'light' : 'dark';
  store(next === systemTheme() ? null : next);
  apply();
  return next;
}
