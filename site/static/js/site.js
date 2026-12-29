// The theme toggle, the "Copy" button of the agent prompt, the start of a wide diagram and a guide's
// video player. Nothing else runs on the site.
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
      // One cookie for both language hosts (theme-init.js); a host-only one elsewhere (pages.dev, local).
      const parent = /(^|\.)webmaster\.software$/.test(location.hostname) ? '; Domain=webmaster.software' : '';
      const secure = location.protocol === 'https:' ? '; Secure' : '';
      // biome-ignore lint/suspicious/noDocumentCookie: the Cookie Store API is not in every browser; the value is fixed
      document.cookie = `wmt-site-theme=${theme}; Path=/; Max-Age=31536000; SameSite=Lax${parent}${secure}`;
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

  // A diagram wider than a phone scrolls in its canvas: open it at the middle, where a top-down
  // diagram starts, not at its left edge.
  for (const canvas of document.querySelectorAll('.diagram__canvas'))
    canvas.scrollLeft = (canvas.scrollWidth - canvas.clientWidth) / 2;

  // A guide's video (site/build.mjs guideVideo): the cover links to YouTube. A plain click puts the
  // player in its place, so nothing comes from YouTube before it; a Ctrl/middle click still opens a tab.
  for (const cover of document.querySelectorAll('a[data-video]')) {
    cover.addEventListener('click', (event) => {
      if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      const { video, start, lang, title } = cover.dataset;
      const query = new URLSearchParams({ autoplay: '1', rel: '0', hl: lang ?? 'en' });
      if (start && start !== '0') query.set('start', start);
      // The voice is English: on another language's page the player shows that language's subtitles.
      if (lang && lang !== 'en') {
        query.set('cc_load_policy', '1');
        query.set('cc_lang_pref', lang);
      }
      const frame = document.createElement('iframe');
      frame.className = 'video__frame';
      frame.src = `https://www.youtube-nocookie.com/embed/${video}?${query}`;
      frame.title = title ?? '';
      frame.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen';
      frame.allowFullscreen = true;
      // YouTube refuses to play an embed whose page sends no referrer.
      frame.referrerPolicy = 'strict-origin-when-cross-origin';
      cover.replaceWith(frame);
      frame.focus();
    });
  }
})();
