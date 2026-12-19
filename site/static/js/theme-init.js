// Sets the theme before the first paint (no flash): the saved choice, else the system's. Kept apart from
// site.js because it must run synchronously in <head>; no inline script (the CSP allows 'self' only).
(() => {
  let theme = 'dark';
  try {
    const saved = localStorage.getItem('wmt-site-theme');
    if (saved === 'light' || saved === 'dark') theme = saved;
    else if (matchMedia('(prefers-color-scheme: light)').matches) theme = 'light';
  } catch {
    // Storage blocked: follow the default.
  }
  document.documentElement.dataset.theme = theme;
})();
