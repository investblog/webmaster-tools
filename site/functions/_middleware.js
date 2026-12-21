/**
 * Markdown content negotiation on webmaster.software (ADR-0015; the spintax.net pattern, its ADR 0001).
 *
 * `GET /guides/how-it-works/` with `Accept: text/markdown` answers with the page's Markdown mirror
 * (`/guides/how-it-works.md`, written by site/build.mjs) under the same URL, 200 and `text/markdown`.
 * Any other request gets the static page, with `Vary: Accept`: one URL, two representations.
 *
 * `_headers` and `_redirects` cannot branch on a request header, so this needs a Function. Its reach is
 * the `_routes.json` build.mjs writes from PAGES: assets, .md files and the 404 never come here.
 * Cloudflare Pages runs it from site/functions/ because wrangler deploys from site/.
 */

/** `/` → `/index.md`, `/guides/x/` → `/guides/x.md`: mirrorPath in site/build.mjs (a Function cannot import the build). */
const mirrorFor = (pathname) => (pathname === '/' ? '/index.md' : `${pathname.replace(/\/$/, '')}.md`);

/** The client asked for Markdown: `text/markdown` in Accept, unless with q=0. Browsers never send it. */
function wantsMarkdown(accept) {
  if (!accept) return false;
  for (const entry of accept.split(',')) {
    const [type, ...params] = entry.split(';');
    if (type.trim().toLowerCase() !== 'text/markdown') continue;
    const q = params.map((p) => p.trim()).find((p) => p.toLowerCase().startsWith('q='));
    return !q || Number.parseFloat(q.slice(2)) > 0;
  }
  return false;
}

export async function onRequest({ request, env, next }) {
  if (request.method !== 'GET' && request.method !== 'HEAD') return next();
  const url = new URL(request.url);
  if (wantsMarkdown(request.headers.get('Accept'))) {
    const mirror = await env.ASSETS.fetch(new Request(new URL(mirrorFor(url.pathname), url.origin)));
    if (mirror.ok) {
      // The mirror's own headers (`_headers`: the site's security headers, text/markdown, noindex), plus
      // the canonical HTML page and the header the choice was made by.
      const headers = new Headers(mirror.headers);
      headers.set('Vary', 'Accept');
      headers.set('Link', `<${url.origin}${url.pathname}>; rel="canonical"`);
      return new Response(request.method === 'HEAD' ? null : mirror.body, { status: 200, headers });
    }
  }
  const page = await next();
  const out = new Response(page.body, page);
  out.headers.append('Vary', 'Accept');
  return out;
}
