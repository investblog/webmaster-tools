// First-paint theme: a classic script in the panel's <head> (MV3 forbids inline scripts), so the page
// never shows the dark default to a light-theme user. Same rule as src/shared/theme.ts, which keeps
// the theme afterwards; test/theme.test.ts checks the two agree.
(() => {
  let stored = null;
  try {
    stored = localStorage.getItem('wmt_theme');
  } catch {}
  const system = window.matchMedia?.('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  document.documentElement.dataset.theme = stored === 'light' || stored === 'dark' ? stored : system;
})();
