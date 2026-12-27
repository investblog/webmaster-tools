// Sets the theme before the first paint (no flash): the saved choice, else the system's. Kept apart from
// site.js because it must run synchronously in <head>; no inline script (the CSP allows 'self' only).
// The choice is a cookie of the parent domain, so webmaster.software and ru.webmaster.software share it
// (each host has its own localStorage); localStorage is still read: a choice saved before the cookie.
(() => {
  let theme = 'dark';
  try {
    const saved =
      /(?:^|; )wmt-site-theme=(light|dark)/.exec(document.cookie)?.[1] ?? localStorage.getItem('wmt-site-theme');
    if (saved === 'light' || saved === 'dark') theme = saved;
    else if (matchMedia('(prefers-color-scheme: light)').matches) theme = 'light';
  } catch {
    // Storage blocked: follow the default.
  }
  document.documentElement.dataset.theme = theme;
})();
