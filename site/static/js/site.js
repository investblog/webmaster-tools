// The theme toggle and the "Copy" button of the agent prompt. Nothing else runs on the site.
(() => {
  const root = document.documentElement;
  const toggle = document.getElementById('theme-toggle');
  const label = () => {
    if (!toggle) return;
    const next = root.dataset.theme === 'light' ? 'labelDark' : 'labelLight';
    toggle.setAttribute('aria-label', toggle.dataset[next] ?? '');
    toggle.title = toggle.dataset[next] ?? '';
  };
  label();
  toggle?.addEventListener('click', () => {
    const theme = root.dataset.theme === 'light' ? 'dark' : 'light';
    root.dataset.theme = theme;
    try {
      localStorage.setItem('wmt-site-theme', theme);
    } catch {
      // Storage blocked: the choice lasts for this page only.
    }
    label();
  });

  for (const button of document.querySelectorAll('[data-copy]')) {
    const text = document.getElementById(button.dataset.copy)?.textContent ?? '';
    const idle = button.textContent;
    button.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(text);
        button.textContent = button.dataset.copied ?? idle;
        setTimeout(() => {
          button.textContent = idle;
        }, 2000);
      } catch {
        // Clipboard refused (no permission): select the text so it can be copied by hand.
        const code = document.getElementById(button.dataset.copy);
        if (code) getSelection()?.selectAllChildren(code);
      }
    });
  }
})();
