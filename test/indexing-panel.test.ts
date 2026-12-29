// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mountIndexing } from '@/panel/indexing';
import { FILE_LIMITS } from '@/shared/url-file';
import { buildZip } from './helpers/zip-builder';

const NS = 'http://www.sitemaps.org/schemas/sitemap/0.9';
const urlset = (...locs: string[]) =>
  `<urlset xmlns="${NS}">${locs.map((l) => `<url><loc>${l}</loc></url>`).join('')}</urlset>`;
const index = (...locs: string[]) =>
  `<sitemapindex xmlns="${NS}">${locs.map((l) => `<sitemap><loc>${l}</loc></sitemap>`).join('')}</sitemapindex>`;

let request: ReturnType<typeof vi.fn>;
/** Permission answers are released by hand, so a test can act while one is pending. */
let grants: Array<(ok: boolean) => void>;
let pages: Record<string, string | { status: number }>;
let fetchFn: ReturnType<typeof vi.fn>;
/** The active tab's id (undefined: no tab), what it answers to each command, and what reached it. */
let activeTab: number | undefined;
let tabAnswer: Record<string, (m: { type: string; jobId?: string }) => unknown>;
let tabSent: { tabId: number; m: { type: string; jobId?: string } }[];
/** Messages to the background and its answers. */
let bgSent: { type: string; [k: string]: unknown }[];
let bgAnswer: Record<string, () => unknown>;
let tabListeners: ((...args: unknown[]) => void)[];
/** Tabs the panel reloaded, and its way to the Jobs tab. */
let reloaded: number[];
let openJobs: ReturnType<typeof vi.fn<(jobId?: string) => void>>;
/** What the background answers to IDX_RECENT, and the panel's listeners of background broadcasts. */
let recentUrls: string[];
let panelListeners: ((m: unknown) => void)[];
/** Messages to the background other than the "already requested" lookup the panel makes by itself. */
const asked = () => bgSent.filter((m) => m.type !== 'IDX_RECENT');

beforeEach(() => {
  activeTab = 7;
  tabAnswer = {
    IDX_PROBE: () => ({ ok: true, resource: 'https://a.com/', language: 'en' }),
    IDX_RUN: () => ({ ok: true }),
  };
  tabSent = [];
  bgSent = [];
  bgAnswer = { JOB_CREATE: () => ({ data: { jobId: 'j9' } }), IDX_RECENT: () => ({ data: { urls: recentUrls } }) };
  recentUrls = [];
  panelListeners = [];
  tabListeners = [];
  reloaded = [];
  openJobs = vi.fn();
  grants = [];
  pages = {};
  request = vi.fn(() => new Promise<boolean>((resolve) => grants.push(resolve)));
  fetchFn = vi.fn(async (input: RequestInfo | URL) => {
    const page = pages[String(input)];
    if (page === undefined) throw new TypeError('Failed to fetch');
    const res = typeof page === 'string' ? new Response(page) : new Response('', { status: page.status });
    Object.defineProperty(res, 'url', { value: String(input) });
    return res;
  });
  vi.stubGlobal('fetch', fetchFn);
  vi.stubGlobal('browser', {
    i18n: { getMessage: (key: string, subs?: string[]) => (subs ? `${key}:${subs.join('|')}` : key) },
    permissions: { request },
    runtime: {
      sendMessage: vi.fn(async (m: { type: string }) => {
        bgSent.push(m);
        const answer = bgAnswer[m.type];
        return answer ? answer() : { error: `unexpected ${m.type}` };
      }),
      onMessage: { addListener: (f: (m: unknown) => void) => panelListeners.push(f) },
    },
    tabs: {
      query: vi.fn(async () => (activeTab === undefined ? [] : [{ id: activeTab }])),
      sendMessage: vi.fn(async (tabId: number, m: { type: string }) => {
        tabSent.push({ tabId, m });
        const answer = tabAnswer[m.type];
        if (!answer) throw new Error('Could not establish connection. Receiving end does not exist.');
        return answer(m);
      }),
      onActivated: { addListener: (f: (...args: unknown[]) => void) => tabListeners.push(f) },
      onUpdated: { addListener: (f: (...args: unknown[]) => void) => tabListeners.push(f) },
      reload: vi.fn(async (tabId: number) => {
        reloaded.push(tabId);
      }),
    },
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

const settle = async () => {
  for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0));
};

function mount() {
  const root = document.createElement('div');
  document.body.append(root);
  mountIndexing(root, openJobs);
  const q = <T extends Element>(s: string) => root.querySelector<T>(s) as T;
  const buttons = () => [...root.querySelectorAll('button')];
  const button = (label: string) => buttons().find((b) => b.textContent?.includes(label)) as HTMLButtonElement;
  const type = (sel: string, value: string) => {
    const input = q<HTMLInputElement | HTMLTextAreaElement>(sel);
    input.value = value;
    input.dispatchEvent(new Event('input'));
  };
  return { root, q, button, type };
}

describe('FR-IDX-1: the list and the preview', () => {
  it('counts, the URLs taken, the days estimate; Start stays off with the reason next to it', async () => {
    tabAnswer = {}; // no content script in the active tab
    const { q, root, type, button } = mount();
    await settle();
    type('#idx-input', 'https://a.com/1\nhttps://a.com/1\nfoo\nhttps://a.com/2');
    expect(root.textContent).toContain('idxCount:2|1');
    expect(root.textContent).toContain('domInvalid:foo');
    expect(root.textContent).toContain('idxSummaryOneDay:2');
    // No URL of the job has a note: the table is the URLs alone.
    expect([...q('table').querySelectorAll('td')].map((td) => td.textContent)).toEqual([
      'https://a.com/1',
      'https://a.com/2',
    ]);
    expect(q('table').querySelectorAll('th')).toHaveLength(1);
    const start = button('actionStart');
    expect(start.disabled).toBe(true);
    expect(q(`#${start.getAttribute('aria-describedby')}`).textContent).toBe('tabErr_no_gsc');
  });

  it('Clear empties the list and its preview; off while the list is empty', () => {
    const { q, root, type, button } = mount();
    const clear = button('actionClear');
    expect(clear.disabled).toBe(true);
    type('#idx-input', 'https://a.com/1\nfoo');
    expect(clear.disabled).toBe(false);
    clear.click();
    expect(q<HTMLTextAreaElement>('#idx-input').value).toBe('');
    expect(root.textContent).toContain('idxCount:0|0');
    expect(q('table').querySelectorAll('tr')).toHaveLength(0);
    expect(clear.disabled).toBe(true);
    expect(document.activeElement).toBe(q('#idx-input'));
  });

  it('over 100: the first 100 are taken, the rest is said and not listed', () => {
    const { q, root, type } = mount();
    type('#idx-input', Array.from({ length: 103 }, (_, i) => `https://a.com/${i}`).join('\n'));
    expect(q('table').querySelectorAll('tr')).toHaveLength(101); // header + 100
    expect(root.textContent).toContain('idxSummary:100|10');
    const over = q<HTMLElement>('.warning');
    expect(over.hidden).toBe(false);
    expect(over.textContent).toBe('idxOverLimit:3');
  });
});

describe('FR-IDX-1 «Чистка списка»: not in the property, already requested', () => {
  const tds = (root: HTMLElement) => [...root.querySelectorAll('td')].map((td) => td.textContent);
  const note = (root: HTMLElement, id: string) => {
    const text = root.querySelector<HTMLElement>(`#${id}`) as HTMLElement;
    const box = text.parentElement as HTMLElement;
    const remove = box.querySelector('button') as HTMLButtonElement;
    return { text, box, remove };
  };

  it('URLs outside the tab property are counted, noted in the table and removed by one button', async () => {
    const { q, root, type } = mount();
    await settle(); // the tab: https://a.com/
    type('#idx-input', 'https://a.com/1\nhttps://b.com/2\nfoo\nhttps://c.com/3');
    const outside = note(root, 'idx-outside');
    expect(outside.box.hidden).toBe(false);
    expect(outside.box.classList.contains('panel--warning')).toBe(true);
    expect(outside.text.textContent).toBe('idxOutside:2|https://a.com/');
    expect(outside.remove.getAttribute('aria-describedby')).toBe('idx-outside');
    expect(tds(root)).toEqual([
      'https://a.com/1',
      '',
      'https://b.com/2',
      'idxNoteOutside',
      'https://c.com/3',
      'idxNoteOutside',
    ]);
    outside.remove.click();
    // The URLs left, one per line, then the invalid lines as they were.
    expect(q<HTMLTextAreaElement>('#idx-input').value).toBe('https://a.com/1\nfoo');
    expect(outside.box.hidden).toBe(true);
    expect(tds(root)).toEqual(['https://a.com/1']); // no note left: no Note column
  });

  it('no usable tab: nothing is counted as outside; another property recounts', async () => {
    tabAnswer.IDX_PROBE = () => ({ ok: true, resource: 'sc-domain:b.com', language: 'en' });
    activeTab = undefined;
    const { root, type } = mount();
    await settle();
    type('#idx-input', 'https://a.com/1\nhttps://b.com/2');
    expect(note(root, 'idx-outside').box.hidden).toBe(true);
    activeTab = 7;
    for (const f of tabListeners) f(7, {}, { active: true });
    await settle();
    expect(note(root, 'idx-outside').text.textContent).toBe('idxOutside:1|sc-domain:b.com');
    expect(tds(root)).toEqual(['https://a.com/1', 'idxNoteOutside', 'https://b.com/2', '']);
  });

  it('URLs already requested come from the background, are noted and removed; a jobs change asks again', async () => {
    recentUrls = ['https://a.com/2'];
    const { q, root, type } = mount();
    await settle();
    type('#idx-input', 'https://a.com/1\nhttps://a.com/2\nhttps://b.com/3');
    const recent = note(root, 'idx-recent');
    expect(recent.text.textContent).toBe('idxRecent:1');
    expect(tds(root)).toEqual([
      'https://a.com/1',
      '',
      'https://a.com/2',
      'idxNoteRecent',
      'https://b.com/3',
      'idxNoteOutside',
    ]);
    recent.remove.click();
    expect(q<HTMLTextAreaElement>('#idx-input').value).toBe('https://a.com/1\nhttps://b.com/3');
    expect(recent.box.hidden).toBe(true);

    recentUrls = ['https://b.com/3'];
    for (const f of panelListeners) f({ type: 'JOBS_CHANGED' });
    await settle();
    expect(recent.text.textContent).toBe('idxRecent:1');
    expect(tds(root)).toEqual(['https://a.com/1', '', 'https://b.com/3', 'idxNoteOutside; idxNoteRecent']);
  });

  it('no answer from the background: nothing is said already requested', async () => {
    bgAnswer.IDX_RECENT = () => ({ error: 'store closed' });
    const { root, type } = mount();
    await settle();
    type('#idx-input', 'https://a.com/1');
    expect(note(root, 'idx-recent').box.hidden).toBe(true);
    expect(tds(root)).toEqual(['https://a.com/1']);
  });
});

describe('FR-IDX-2: the "except" filter', () => {
  it('drops URLs containing any of its space-separated parts, together with the "only" filter', async () => {
    pages['https://a.com/sitemap.xml'] = urlset(
      'https://a.com/blog/1',
      'https://a.com/blog/tag/x',
      'https://a.com/blog/page/2',
      'https://a.com/shop/1',
    );
    const { q, root, type, button } = mount();
    type('#idx-sitemap', 'https://a.com/sitemap.xml');
    button('idxLoad').click();
    grants[0]?.(true);
    await settle();
    expect(root.textContent).toContain('idxFound:4|4');
    type('#idx-exclude', ' /tag/   /page/ ');
    expect(root.textContent).toContain('idxFound:4|2');
    type('#idx-filter', '/blog/');
    expect(root.textContent).toContain('idxFound:4|1');
    button('idxAdd').click();
    expect(q<HTMLTextAreaElement>('#idx-input').value).toBe('https://a.com/blog/1');
    type('#idx-exclude', '/blog/');
    expect(root.textContent).toContain('idxFound:4|0');
    expect(button('idxAdd').disabled).toBe(true);
  });
});

describe('FR-IDX-2: loading a sitemap', () => {
  it('asks for the origin in the click itself, before anything else', () => {
    const { type, button } = mount();
    type('#idx-sitemap', 'https://a.com/sitemap.xml');
    button('idxLoad').click();
    // Synchronously: no await may come before the request, or the browser drops the user's gesture.
    expect(request).toHaveBeenCalledWith({ origins: ['https://a.com/*'] });
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('an http address: an error, no request for access', () => {
    const { q, type, button } = mount();
    type('#idx-sitemap', 'http://a.com/sitemap.xml');
    button('idxLoad').click();
    expect(request).not.toHaveBeenCalled();
    expect(q<HTMLElement>('.error').hidden).toBe(false);
    expect(q('.error').textContent).toBe('idxNotHttps');
  });

  it('access refused: an error, nothing is fetched', async () => {
    const { q, type, button } = mount();
    type('#idx-sitemap', 'https://a.com/sitemap.xml');
    button('idxLoad').click();
    grants[0]?.(false);
    await settle();
    expect(fetchFn).not.toHaveBeenCalled();
    expect(q('.error').textContent).toBe('idxDenied:https://a.com');
    expect(button('idxLoad').disabled).toBe(false);
  });

  it('found URLs go to the list through the filter; the list keeps them once', async () => {
    pages['https://a.com/index.xml'] = index('https://a.com/s1.xml', 'https://b.com/s2.xml');
    pages['https://a.com/s1.xml'] = urlset('https://a.com/blog/1', 'https://a.com/shop/1', 'https://a.com/blog/2');
    const { q, root, type, button } = mount();
    type('#idx-input', 'https://a.com/blog/1');
    type('#idx-sitemap', 'https://a.com/index.xml');
    button('idxLoad').click();
    grants[0]?.(true);
    await settle();
    expect(root.textContent).toContain('idxFound:3|3');
    expect(root.textContent).toContain('https://b.com/s2.xml — idxErr_other_origin');
    type('#idx-filter', '/blog/');
    expect(root.textContent).toContain('idxFound:3|2');
    button('idxAdd').click();
    expect(q<HTMLTextAreaElement>('#idx-input').value).toBe(
      'https://a.com/blog/1\nhttps://a.com/blog/1\nhttps://a.com/blog/2',
    );
    expect(root.textContent).toContain('idxCount:2|0');
    expect(root.textContent).toContain('idxSummaryOneDay:2');
  });

  it('a filter that matches nothing: Add is off', async () => {
    pages['https://a.com/sitemap.xml'] = urlset('https://a.com/1');
    const { type, button } = mount();
    type('#idx-sitemap', 'https://a.com/sitemap.xml');
    button('idxLoad').click();
    grants[0]?.(true);
    await settle();
    type('#idx-filter', 'nothing');
    expect(button('idxAdd').disabled).toBe(true);
  });

  it('a new address during a load: the old answer is not shown', async () => {
    pages['https://a.com/sitemap.xml'] = urlset('https://a.com/1');
    const { root, q, type, button } = mount();
    type('#idx-sitemap', 'https://a.com/sitemap.xml');
    button('idxLoad').click();
    type('#idx-sitemap', 'https://c.com/sitemap.xml');
    grants[0]?.(true);
    await settle();
    expect(root.textContent).not.toContain('idxFound');
    expect(q<HTMLElement>('#idx-filter').closest<HTMLElement>('div[hidden]')).not.toBeNull();
    expect(button('idxLoad').disabled).toBe(false);
  });

  it('Stop: shown only while a load runs; the answer is dropped, no further file is asked, the address stays', async () => {
    // A sitemap index whose first child never answers until the test lets it.
    pages['https://a.com/sitemap.xml'] =
      '<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><sitemap><loc>https://a.com/s1.xml</loc></sitemap><sitemap><loc>https://a.com/s2.xml</loc></sitemap></sitemapindex>';
    let release: (() => void) | undefined;
    const plain = fetchFn.getMockImplementation() as (input: RequestInfo | URL) => Promise<Response>;
    fetchFn.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input) === 'https://a.com/s1.xml') {
        await new Promise<void>((r) => {
          release = r;
          init?.signal?.addEventListener('abort', () => r());
        });
        if (init?.signal?.aborted) throw new DOMException('aborted', 'AbortError');
        return plain('data:,');
      }
      return plain(input);
    });
    pages['https://a.com/s2.xml'] = urlset('https://a.com/2');
    const { root, q, type, button } = mount();
    expect(button('idxStop').hidden).toBe(true);
    type('#idx-sitemap', 'https://a.com/sitemap.xml');
    button('idxLoad').click();
    expect(button('idxStop').hidden).toBe(false);
    grants[0]?.(true);
    await settle();
    expect(release).toBeDefined(); // the first child is being read
    button('idxStop').click();
    await settle();
    expect(button('idxStop').hidden).toBe(true);
    expect(button('idxLoad').disabled).toBe(false);
    expect(root.textContent).toContain('idxLoadStopped');
    expect(root.textContent).not.toContain('idxFound');
    expect(fetchFn.mock.calls.map((c) => String(c[0]))).not.toContain('https://a.com/s2.xml');
    expect(q<HTMLInputElement>('#idx-sitemap').value).toBe('https://a.com/sitemap.xml');
  });

  it('a pattern host (*) is refused before asking for access', () => {
    const { q, type, button } = mount();
    type('#idx-sitemap', 'https://*.example.com/sitemap.xml');
    button('idxLoad').click();
    expect(request).not.toHaveBeenCalled();
    expect(q('.error').textContent).toBe('idxNotHttps');
  });

  it('a new address while access is asked: the old one is not read', async () => {
    pages['https://a.com/sitemap.xml'] = urlset('https://a.com/1');
    const { type, button } = mount();
    type('#idx-sitemap', 'https://a.com/sitemap.xml');
    button('idxLoad').click();
    type('#idx-sitemap', 'https://c.com/sitemap.xml');
    grants[0]?.(true);
    await settle();
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('a new address while access is asked, then refused: no error about the old address', async () => {
    const { q, type, button } = mount();
    type('#idx-sitemap', 'https://a.com/sitemap.xml');
    button('idxLoad').click();
    type('#idx-sitemap', 'https://c.com/sitemap.xml');
    grants[0]?.(false);
    await settle();
    expect(q<HTMLElement>('.error').hidden).toBe(true);
  });

  it('a new address while an index is read: no more files are asked', async () => {
    pages['https://a.com/index.xml'] = index('https://a.com/s1.xml', 'https://a.com/s2.xml');
    pages['https://a.com/s2.xml'] = urlset('https://a.com/2');
    let reached: () => void = () => {};
    const atS1 = new Promise<void>((r) => {
      reached = r;
    });
    const plain = fetchFn.getMockImplementation() as typeof fetch | undefined;
    fetchFn.mockImplementation((input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input) !== 'https://a.com/s1.xml') return plain?.(input, init);
      reached();
      // s1 answers once the address has changed — unless the load was stopped by then.
      return new Promise((resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
        answerS1 = () => {
          const res = new Response(urlset('https://a.com/1'));
          Object.defineProperty(res, 'url', { value: 'https://a.com/s1.xml' });
          resolve(res);
        };
      });
    });
    let answerS1 = () => {};
    const { root, type, button } = mount();
    type('#idx-sitemap', 'https://a.com/index.xml');
    button('idxLoad').click();
    grants[0]?.(true);
    await atS1;
    type('#idx-sitemap', 'https://c.com/sitemap.xml');
    answerS1();
    await settle();
    expect(fetchFn.mock.calls.map((c) => String(c[0]))).toEqual(['https://a.com/index.xml', 'https://a.com/s1.xml']);
    expect(root.textContent).not.toContain('idxFound');
  });

  it('a sitemap with nothing usable still says what it found', async () => {
    pages['https://a.com/sitemap.xml'] = urlset('/relative');
    const { root, q, type, button } = mount();
    type('#idx-sitemap', 'https://a.com/sitemap.xml');
    button('idxLoad').click();
    grants[0]?.(true);
    await settle();
    const said = [...root.querySelectorAll<HTMLElement>('[role="status"]')]
      .filter((s) => !s.closest('[hidden]'))
      .map((s) => s.textContent)
      .join(' ');
    expect(said).toContain('idxFound:0|0');
    expect(said).toContain('idxLocInvalid:/relative');
    expect(q<HTMLElement>('#idx-filter').closest<HTMLElement>('[hidden]')).not.toBeNull(); // nothing to filter
  });

  it('the focus comes back to Load when the load ends', async () => {
    pages['https://a.com/sitemap.xml'] = urlset('https://a.com/1');
    const { type, button } = mount();
    type('#idx-sitemap', 'https://a.com/sitemap.xml');
    const load = button('idxLoad');
    load.focus();
    load.click();
    // What Chromium does to a focused button that becomes disabled: the focus falls to the page.
    const elsewhere = document.createElement('input');
    document.body.append(elsewhere);
    elsewhere.focus();
    elsewhere.remove();
    grants[0]?.(true);
    await settle();
    expect(document.activeElement).toBe(load);
  });

  it('a CSV file: its first column, a URL with ; kept whole', async () => {
    const { q } = mount();
    const file = q<HTMLInputElement>('#idx-file');
    const csv = new File(['https://a.com/c;color=red,product\nhttps://a.com/d,product'], 'urls.csv', {
      type: 'text/csv',
    });
    Object.defineProperty(file, 'files', { value: [csv], configurable: true });
    file.dispatchEvent(new Event('change'));
    await settle();
    expect(q<HTMLTextAreaElement>('#idx-input').value).toBe('https://a.com/c;color=red\nhttps://a.com/d');
  });

  it('a GSC export (CSV in a ZIP) named anything: its URLs; a file error is said and leaves the list', async () => {
    const { q } = mount();
    const file = q<HTMLInputElement>('#idx-file');
    const input = q<HTMLTextAreaElement>('#idx-input');
    const choose = async (f: unknown) => {
      Object.defineProperty(file, 'files', { value: [f], configurable: true });
      file.dispatchEvent(new Event('change'));
      await settle();
      await settle();
    };
    const zip = await buildZip([{ name: 'Table.csv', data: 'URL,Last crawled\nhttps://a.com/1,x\nhttps://a.com/2,y' }]);
    await choose(new File([zip.slice()], 'export.bin'));
    expect(input.value.trim()).toBe('https://a.com/1\nhttps://a.com/2');

    await choose(new File([(await buildZip([{ name: 'other.txt', data: 'x' }])).slice()], 'x.zip'));
    expect(q('.error').textContent).toBe('idxFileErr_unknown_archive');
    expect(q<HTMLElement>('.error').hidden).toBe(false);
    expect(input.value.trim()).toBe('https://a.com/1\nhttps://a.com/2'); // untouched

    // Over the limit: not read at all.
    let asked = false;
    await choose({
      name: 'big.txt',
      type: 'text/plain',
      size: FILE_LIMITS.fileBytes + 1,
      arrayBuffer: () => {
        asked = true;
        return Promise.resolve(new ArrayBuffer(0));
      },
    });
    expect(asked).toBe(false);
    expect(q('.error').textContent).toBe('idxFileErr_file_too_big');

    // A good file clears the error.
    await choose(new File(['https://a.com/3'], 'u.txt'));
    expect(q<HTMLElement>('.error').hidden).toBe(true);
    expect(input.value).toBe('https://a.com/3');
  });

  it('per-file errors are listed with their reason', async () => {
    pages['https://a.com/index.xml'] = index('https://a.com/404.xml', 'https://a.com/ok.xml');
    pages['https://a.com/404.xml'] = { status: 404 };
    pages['https://a.com/ok.xml'] = urlset('https://a.com/ok');
    const { root, type, button } = mount();
    type('#idx-sitemap', 'https://a.com/index.xml');
    button('idxLoad').click();
    grants[0]?.(true);
    await settle();
    expect([...root.querySelectorAll('li')].map((li) => li.textContent)).toEqual([
      'https://a.com/404.xml — idxErr_http_status:404',
    ]);
    expect(root.textContent).toContain('idxFound:1|1');
    // §8: a load with losses is a warning message, not a muted hint.
    expect(foundLine(root)?.classList.contains('panel--warning')).toBe(true);
  });

  it('§8: a clean load is a success message the eye finds', async () => {
    pages['https://a.com/sitemap.xml'] = urlset('https://a.com/1', 'https://a.com/2');
    const { root, type, button } = mount();
    type('#idx-sitemap', 'https://a.com/sitemap.xml');
    button('idxLoad').click();
    grants[0]?.(true);
    await settle();
    const found = foundLine(root);
    expect(found?.textContent).toBe('idxFound:2|2');
    expect(found?.classList.contains('panel--success')).toBe(true);
    expect(found?.classList.contains('panel--compact')).toBe(true);
  });
});

function foundLine(root: HTMLElement): HTMLElement | undefined {
  return [...root.querySelectorAll<HTMLElement>('[role="status"]')].find((s) => s.textContent?.startsWith('idxFound'));
}

describe('FR-IDX-2: finding the property sitemap', () => {
  const found = (root: HTMLElement) => root.textContent ?? '';

  it('only with a property shown', async () => {
    activeTab = undefined;
    const { button } = mount();
    await settle();
    expect(button('idxFindSitemap').hidden).toBe(true);
  });

  it('asks for the site in the click; the first robots.txt sitemap is loaded, the others offered', async () => {
    pages['https://a.com/robots.txt'] = 'Sitemap: https://a.com/posts.xml\nSitemap: https://www.a.com/pages.xml';
    pages['https://a.com/posts.xml'] = urlset('https://a.com/p1', 'https://a.com/p2');
    pages['https://www.a.com/pages.xml'] = urlset('https://www.a.com/x');
    const { q, root, button } = mount();
    await settle();
    expect(button('idxFindSitemap').hidden).toBe(false);
    button('idxFindSitemap').click();
    expect(request).toHaveBeenCalledWith({ origins: ['https://a.com/*', 'https://www.a.com/*'] });
    expect(fetchFn).not.toHaveBeenCalled();
    grants[0]?.(true);
    await settle();
    expect(q<HTMLInputElement>('#idx-sitemap').value).toBe('https://a.com/posts.xml');
    expect(found(root)).toContain('idxFound:2|2');
    expect(found(root)).toContain('idxFindMore');
    // The other one: a press loads it (its origin is asked within the press, as Load does).
    button('https://www.a.com/pages.xml').click();
    expect(request).toHaveBeenLastCalledWith({ origins: ['https://www.a.com/*'] });
    grants[1]?.(true);
    await settle();
    expect(q<HTMLInputElement>('#idx-sitemap').value).toBe('https://www.a.com/pages.xml');
    expect(found(root)).toContain('idxFound:1|1');
  });

  it('no robots.txt line: /sitemap.xml of the site', async () => {
    pages['https://a.com/sitemap.xml'] = urlset('https://a.com/p1');
    const { q, root, button } = mount();
    await settle();
    button('idxFindSitemap').click();
    grants[0]?.(true);
    await settle();
    expect(q<HTMLInputElement>('#idx-sitemap').value).toBe('https://a.com/sitemap.xml');
    expect(found(root)).toContain('idxFound:1|1');
    expect(found(root)).not.toContain('idxFindMore');
  });

  it('nothing found: said, the field stays for an address; refused: nothing is fetched', async () => {
    const { q, root, button } = mount();
    await settle();
    button('idxFindSitemap').click();
    grants[0]?.(true);
    await settle();
    expect(found(root)).toContain('idxFindNone:a.com');
    expect(q<HTMLInputElement>('#idx-sitemap').value).toBe('');
    expect(button('idxLoad').disabled).toBe(false);
    fetchFn.mockClear();
    button('idxFindSitemap').click();
    grants[1]?.(false);
    await settle();
    expect(fetchFn).not.toHaveBeenCalled();
    expect(q('.error').textContent).toBe('idxDenied:https://a.com');
  });

  it('Stop ends the search: nothing is loaded after it', async () => {
    pages['https://a.com/robots.txt'] = 'Sitemap: https://a.com/posts.xml';
    pages['https://a.com/posts.xml'] = urlset('https://a.com/p1');
    const { q, root, button } = mount();
    await settle();
    button('idxFindSitemap').click();
    button('idxStop').click();
    grants[0]?.(true);
    await settle();
    expect(q<HTMLInputElement>('#idx-sitemap').value).toBe('');
    expect(found(root)).not.toContain('idxFound');
    expect(button('idxFindSitemap').disabled).toBe(false);
  });
});

describe('FR-IDX-3, ADR-0009 p. 8: Start through the active GSC tab', () => {
  const list = (n: number) => Array.from({ length: n }, (_, i) => `https://a.com/${i}`).join('\n');

  it('the probe shows the property; Start checks the tab again, makes the job for it and runs it there', async () => {
    const { q, type, button } = mount();
    await settle();
    expect(q('#idx-tab').textContent).toBe('idxTab:https://a.com/');
    expect(q('#idx-tab').classList.contains('panel--info')).toBe(true);
    const start = button('actionStart');
    expect(start.disabled).toBe(true); // no URLs yet
    type('#idx-input', list(2));
    expect(start.disabled).toBe(false);
    start.click();
    await settle();
    expect(tabSent.map((s) => [s.tabId, s.m.type])).toEqual([
      [7, 'IDX_PROBE'],
      [7, 'IDX_PROBE'],
      [7, 'IDX_RUN'],
    ]);
    expect(tabSent[2]?.m.jobId).toBe('j9');
    expect(asked()).toEqual([
      {
        type: 'JOB_CREATE',
        kind: 'indexing',
        inputs: ['https://a.com/0', 'https://a.com/1'],
        resource: 'https://a.com/',
      },
    ]);
    expect(q<HTMLTextAreaElement>('#idx-input').value).toBe('');
    expect(start.disabled).toBe(true);
    // FR-IDX-3: the outcome next to Start, a success, with the way to the Jobs tab.
    const note = start.parentElement?.nextElementSibling as HTMLElement;
    expect(note.hidden).toBe(false);
    expect(note.querySelector('span')?.textContent).toBe('idxStarted');
    expect(note.classList.contains('panel--success')).toBe(true);
    // Started: the panel moves to that job's report by itself; the note's button goes to the tab only.
    expect(openJobs.mock.calls).toEqual([['j9']]);
    button('tabJobs').click();
    expect(openJobs.mock.calls).toEqual([['j9'], []]);
  });

  it('over 100: the job takes the first 100, the rest stays in the list for the next job', async () => {
    const { q, type, button } = mount();
    await settle();
    type('#idx-input', list(103));
    button('actionStart').click();
    await settle();
    expect(asked()[0]?.inputs).toHaveLength(100);
    expect(q<HTMLTextAreaElement>('#idx-input').value).toBe('https://a.com/100\nhttps://a.com/101\nhttps://a.com/102');
  });

  it('the run goes to the tab that was probed, even if another tab is active by then', async () => {
    const { type, button } = mount();
    await settle();
    tabAnswer.IDX_PROBE = () => {
      activeTab = 8; // the user switched tabs while the panel worked
      return { ok: true, resource: 'https://a.com/', language: 'en' };
    };
    type('#idx-input', list(1));
    button('actionStart').click();
    await settle();
    expect(tabSent.at(-1)).toEqual({ tabId: 7, m: { type: 'IDX_RUN', jobId: 'j9' } });
  });

  it('the tab is on another property by the click: no job, the new property is shown first', async () => {
    const { q, root, type, button } = mount();
    await settle();
    type('#idx-input', list(1));
    tabAnswer.IDX_PROBE = () => ({ ok: true, resource: 'sc-domain:b.com', language: 'en' });
    button('actionStart').click();
    await settle();
    expect(asked()).toEqual([]);
    expect(q('#idx-tab').textContent).toBe('idxTab:sc-domain:b.com');
    expect(root.querySelector('.error')?.textContent).toBe('idxTabChanged:sc-domain:b.com');
    button('actionStart').click(); // seen: now it goes
    await settle();
    expect(asked()[0]).toMatchObject({ type: 'JOB_CREATE', resource: 'sc-domain:b.com' });
  });

  // Owner, 2026-12-19: the language is no reason to refuse — only the quota and "Validate fix" need texts.
  it('a console in another language: the property with a warning, and Start is not blocked', async () => {
    tabAnswer.IDX_PROBE = () => ({
      ok: true,
      resource: 'https://a.com/',
      language: 'de',
      reason: null,
      otherLanguage: 'de',
    });
    const { q, type, button } = mount();
    await settle();
    expect(q('#idx-tab').textContent).toBe('idxTab:https://a.com/ idxTabOtherLanguage:de');
    expect(q('#idx-tab').classList.contains('panel--warning')).toBe(true);
    type('#idx-input', list(1));
    await settle();
    expect(button('actionStart').disabled).toBe(false);
  });

  // Owner, 2026-12-29: a reason page under the report's filter gives no URLs — said, not silent.
  it("a reason page under the report's filter: a warning to choose all known pages, no reason button", async () => {
    tabAnswer.IDX_PROBE = () => ({
      ok: true,
      resource: 'https://a.com/',
      language: 'en',
      reason: null,
      filtered: 'CAMYFyAC',
    });
    const { q, button } = mount();
    await settle();
    expect(q('#idx-tab').textContent).toBe('idxTab:https://a.com/ idxReasonFiltered:reason_CAMYFyAC');
    expect(q('#idx-tab').classList.contains('panel--warning')).toBe(true);
    expect(button('idxTakeReason').hidden).toBe(true);
  });

  it('the tab no longer passes the check by the click: no job, the reason replaces the property', async () => {
    const { q, type, button } = mount();
    await settle();
    type('#idx-input', list(1));
    tabAnswer.IDX_PROBE = () => ({ ok: false, error: 'ui_changed: searchInput' });
    button('actionStart').click();
    await settle();
    expect(asked()).toEqual([]);
    expect(q('#idx-tab').textContent).toBe('tabErr_ui_changed:searchInput');
    // §8: no usable tab blocks Start — a warning, and the property note's tone is gone.
    expect(q('#idx-tab').classList.contains('panel--warning')).toBe(true);
    expect(q('#idx-tab').classList.contains('panel--info')).toBe(false);
    expect(button('actionStart').disabled).toBe(true);
  });

  it('the run refused: the job stays, its URLs leave the list, the reason and Continue are said', async () => {
    tabAnswer.IDX_RUN = () => ({ ok: false, error: 'session_busy' });
    const { q, root, type, button } = mount();
    await settle();
    type('#idx-input', list(1));
    button('actionStart').click();
    await settle();
    expect(asked()).toHaveLength(1);
    expect(q<HTMLTextAreaElement>('#idx-input').value).toBe('');
    // FR-IDX-3: said next to Start as a warning, with the way to Jobs (Continue is there); not at the top.
    const note = button('actionStart').parentElement?.nextElementSibling as HTMLElement;
    expect(note.querySelector('span')?.textContent).toBe('idxNotStarted:tabErr_session_busy');
    expect(note.classList.contains('panel--warning')).toBe(true);
    expect(note.querySelector('button')?.textContent).toContain('tabJobs');
    expect((root.querySelector('.error') as HTMLElement).hidden).toBe(true);
    expect(openJobs).not.toHaveBeenCalled(); // not started: the reason stays in sight
  });

  it('a new Start hides the outcome of the last one until its own is known', async () => {
    let release: (v: unknown) => void = () => {};
    const { type, button } = mount();
    await settle();
    type('#idx-input', list(2));
    button('actionStart').click();
    await settle();
    const note = button('actionStart').parentElement?.nextElementSibling as HTMLElement;
    expect(note.hidden).toBe(false);
    tabAnswer.IDX_RUN = () => new Promise((r) => (release = r));
    type('#idx-input', list(1));
    button('actionStart').click();
    await settle();
    expect(note.hidden).toBe(true);
    release({ ok: true });
    await settle();
    expect(note.hidden).toBe(false);
  });

  it('the job refused by the background: the list stays, the reason is shown, nothing is run', async () => {
    bgAnswer.JOB_CREATE = () => ({ error: 'At most 100 items per job' });
    const { q, root, type, button } = mount();
    await settle();
    type('#idx-input', list(1));
    button('actionStart').click();
    await settle();
    expect(tabSent.map((s) => s.m.type)).not.toContain('IDX_RUN');
    expect(q<HTMLTextAreaElement>('#idx-input').value).toBe('https://a.com/0');
    expect(root.querySelector('.error')?.textContent).toBe('At most 100 items per job');
  });

  it('a second press while Start works makes no second job', async () => {
    let release: () => void = () => {};
    bgAnswer.JOB_CREATE = () =>
      new Promise((r) => {
        release = () => r({ data: { jobId: 'j9' } });
      });
    const { type, button } = mount();
    await settle();
    type('#idx-input', list(1));
    const start = button('actionStart');
    start.click();
    await settle();
    expect(start.disabled).toBe(true);
    start.click();
    release();
    await settle();
    expect(bgSent.filter((m) => m.type === 'JOB_CREATE')).toHaveLength(1);
  });

  it('a tab switch asks again; an older answer that comes late is not shown', async () => {
    const slow: ((v: unknown) => void)[] = [];
    const { q } = mount();
    await settle();
    // The first probe after the switch hangs; the second answers at once.
    tabAnswer.IDX_PROBE = () => {
      if (slow.length) return { ok: false, error: 'no_resource' };
      return new Promise((r) => {
        slow.push(r);
      });
    };
    tabListeners[0]?.();
    await settle();
    tabListeners[1]?.(7, { status: 'complete' }, { id: 7, active: true });
    await settle();
    expect(q('#idx-tab').textContent).toBe('tabErr_no_resource');
    slow[0]?.({ ok: true, resource: 'https://old.com/', language: 'en' });
    await settle();
    expect(q('#idx-tab').textContent).toBe('tabErr_no_resource');
  });

  it('an update of a background tab asks nothing', async () => {
    mount();
    await settle();
    const before = tabSent.length;
    tabListeners[1]?.(3, { status: 'complete' }, { id: 3, active: false });
    await settle();
    expect(tabSent).toHaveLength(before);
  });

  it('Codex 01a26fa0 P1: a probe that shows another property while Start asks is no confirmation of it', async () => {
    const { q, root, type, button } = mount(); // shows https://a.com/
    await settle();
    type('#idx-input', list(1));
    let releaseStart: (v: unknown) => void = () => {};
    tabAnswer.IDX_PROBE = () =>
      new Promise((r) => {
        releaseStart = r;
      });
    button('actionStart').click();
    await settle();
    // The tab moved to b.com; a tab event's probe answers first and shows it.
    tabAnswer.IDX_PROBE = () => ({ ok: true, resource: 'sc-domain:b.com', language: 'en' });
    tabListeners[0]?.();
    await settle();
    expect(q('#idx-tab').textContent).toBe('idxTab:sc-domain:b.com');
    releaseStart({ ok: true, resource: 'sc-domain:b.com', language: 'en' });
    await settle();
    expect(asked()).toEqual([]); // the user pressed for a.com
    expect(root.querySelector('.error')?.textContent).toBe('idxTabChanged:sc-domain:b.com');
  });

  it('Codex 01a26fa0 P2: the list is locked while Start works; a file being read holds Start', async () => {
    let release: () => void = () => {};
    bgAnswer.JOB_CREATE = () =>
      new Promise((r) => {
        release = () => r({ data: { jobId: 'j9' } });
      });
    pages['https://a.com/s.xml'] = urlset('https://a.com/s/1');
    const { q, type, button } = mount();
    await settle();
    type('#idx-sitemap', 'https://a.com/s.xml');
    button('idxLoad').click();
    grants[0]?.(true);
    await settle();
    expect(button('idxAdd').disabled).toBe(false); // a sitemap URL to add
    type('#idx-input', list(102));
    button('actionStart').click();
    await settle();
    const input = q<HTMLTextAreaElement>('#idx-input');
    expect(input.readOnly).toBe(true);
    expect(button('domFile').disabled).toBe(true); // the file button is off, not silently ignored
    expect(button('idxAdd').disabled).toBe(true);
    release();
    await settle();
    expect(input.readOnly).toBe(false);
    expect(button('domFile').disabled).toBe(false);
    expect(button('idxAdd').disabled).toBe(false);
    expect(input.value).toBe('https://a.com/100\nhttps://a.com/101');

    // A file chosen: Start waits until it is read (it replaces the list).
    // A file whose bytes arrive when the test says.
    const pending = (name: string, take: (resolve: (s: string) => void) => void) => ({
      name,
      type: 'text/plain',
      size: 1,
      arrayBuffer: () =>
        new Promise<ArrayBuffer>((r) => take((s) => r(new TextEncoder().encode(s).buffer as ArrayBuffer))),
    });
    let text: (s: string) => void = () => {};
    const f = pending('u.txt', (r) => (text = r));
    const file = q<HTMLInputElement>('#idx-file');
    Object.defineProperty(file, 'files', { value: [f], configurable: true });
    file.dispatchEvent(new Event('change'));
    expect(button('actionStart').disabled).toBe(true);
    expect(button('domFile').disabled).toBe(true); // one file at a time
    // Codex 01a270a2 P3: nothing typed or added meanwhile would survive the read — locked.
    expect(input.readOnly).toBe(true);
    expect(button('idxAdd').disabled).toBe(true);
    expect(q<HTMLInputElement>('#idx-reason').disabled).toBe(true); // Codex 01a2710e: the read would tick it again
    // A second change while the first is read (a click queued before the button went off) is ignored.
    let late: (s: string) => void = () => {};
    const g = pending('v.txt', (r) => (late = r));
    Object.defineProperty(file, 'files', { value: [g], configurable: true });
    file.dispatchEvent(new Event('change'));
    text('https://a.com/x');
    await settle();
    late('https://a.com/late'); // were it read, it would replace the list after the first
    await settle();
    expect(input.value).toBe('https://a.com/x');
    expect(button('actionStart').disabled).toBe(false);
    expect(button('domFile').disabled).toBe(false);
    expect(input.readOnly).toBe(false);
    expect(button('idxAdd').disabled).toBe(false);
  });

  it('no active tab, or no answer from it: the user is told to open the property in GSC', async () => {
    activeTab = undefined;
    const { q } = mount();
    await settle();
    expect(q('#idx-tab').textContent).toBe('tabErr_no_gsc');
    activeTab = 7;
    window.dispatchEvent(new Event('focus')); // the panel focused again: asked again
    await settle();
    expect(q('#idx-tab').textContent).toBe('idxTab:https://a.com/');
    tabAnswer.IDX_PROBE = () => undefined;
    window.dispatchEvent(new Event('focus'));
    await settle();
    expect(q('#idx-tab').textContent).toBe('tabErr_no_gsc');
  });
});

describe('FR-IDX-2a: a job with a reason (its page or its export)', () => {
  const onReason = (urls: string[], reason = 'CAMYFyAC') => {
    tabAnswer.IDX_PROBE = () => ({ ok: true, resource: 'https://a.com/', language: 'en', reason });
    tabAnswer.IDX_REASON = () => ({ ok: true, reason, resource: 'https://a.com/', urls });
  };
  const created = () => bgSent.filter((m) => m.type === 'JOB_CREATE');

  it('the tab on a reason page: its table fills the list, the reason goes with the job (ticked)', async () => {
    onReason(['https://a.com/1', 'https://a.com/2']);
    const { q, root, button } = mount();
    await settle();
    const take = button('idxTakeReason');
    expect(take.hidden).toBe(false);
    take.click();
    await settle();
    expect(tabSent.map((s) => s.m.type)).toContain('IDX_REASON');
    expect(q<HTMLTextAreaElement>('#idx-input').value).toBe('https://a.com/1\nhttps://a.com/2');
    expect(root.textContent).toContain('idxReasonCheck:reason_CAMYFyAC');
    expect(q<HTMLInputElement>('#idx-reason').checked).toBe(true);
    button('actionStart').click();
    await settle();
    expect(created()).toEqual([
      expect.objectContaining({ inputs: ['https://a.com/1', 'https://a.com/2'], reason: 'CAMYFyAC' }),
    ]);
  });

  it('Codex 01a2710e: the tab moved on since it was shown — asked again at the press, nothing read', async () => {
    onReason(['https://a.com/1']);
    const { q, button } = mount();
    await settle();
    tabAnswer.IDX_PROBE = () => ({ ok: true, resource: 'https://b.com/', language: 'en', reason: 'CAMYFyAC' });
    button('idxTakeReason').click();
    await settle();
    expect(q('.error').textContent).toBe('idxTabChanged:https://b.com/');
    expect(tabSent.map((s) => s.m.type)).not.toContain('IDX_REASON');
    expect(q<HTMLTextAreaElement>('#idx-input').value).toBe('');
    // The page read is of another property than the one probed: not taken.
    onReason(['https://a.com/1']);
    window.dispatchEvent(new Event('focus'));
    await settle();
    tabAnswer.IDX_REASON = () => ({
      ok: true,
      reason: 'CAMYFyAC',
      resource: 'https://b.com/',
      urls: ['https://b.com/1'],
    });
    button('idxTakeReason').click();
    await settle();
    expect(q('.error').textContent).toBe('tabErr_not_reason_page');
    expect(q<HTMLTextAreaElement>('#idx-input').value).toBe('');
  });

  it('Codex 01a2710e: a read answered after the user switched tabs is late — the list stays', async () => {
    onReason(['https://a.com/1']);
    let answer: (v: unknown) => void = () => {};
    tabAnswer.IDX_REASON = () => new Promise((r) => (answer = r));
    const { q, button } = mount();
    await settle();
    q<HTMLTextAreaElement>('#idx-input').value = 'https://b.com/mine';
    button('idxTakeReason').click();
    await settle();
    activeTab = 8;
    tabAnswer.IDX_PROBE = () => ({ ok: true, resource: 'https://b.com/', language: 'en', reason: null });
    window.dispatchEvent(new Event('focus'));
    await settle();
    answer({ ok: true, reason: 'CAMYFyAC', resource: 'https://a.com/', urls: ['https://a.com/1'] });
    await settle();
    expect(q<HTMLTextAreaElement>('#idx-input').value).toBe('https://b.com/mine');
    expect(q('.error').textContent).toBe('idxReasonLate');
  });

  it('Codex 01a2710e: late too while a newer probe is still asking, or after a move to another reason', async () => {
    onReason(['https://a.com/1']);
    let answer: (v: unknown) => void = () => {};
    tabAnswer.IDX_REASON = () => new Promise((r) => (answer = r));
    const { q, button } = mount();
    await settle();
    const input = q<HTMLTextAreaElement>('#idx-input');
    input.value = 'https://a.com/mine';
    button('idxTakeReason').click();
    await settle();
    // A newer probe that has not answered yet.
    tabAnswer.IDX_PROBE = () => new Promise(() => {});
    window.dispatchEvent(new Event('focus'));
    await settle();
    answer({ ok: true, reason: 'CAMYFyAC', resource: 'https://a.com/', urls: ['https://a.com/1'] });
    await settle();
    expect(input.value).toBe('https://a.com/mine');
    expect(q('.error').textContent).toBe('idxReasonLate');
  });

  it('Codex 01a2710e: the same tab and property moved to another reason while read — late', async () => {
    onReason(['https://a.com/1']);
    let answer: (v: unknown) => void = () => {};
    tabAnswer.IDX_REASON = () => new Promise((r) => (answer = r));
    const { q, button } = mount();
    await settle();
    const input = q<HTMLTextAreaElement>('#idx-input');
    input.value = 'https://a.com/mine';
    button('idxTakeReason').click();
    await settle();
    tabAnswer.IDX_PROBE = () => ({ ok: true, resource: 'https://a.com/', language: 'en', reason: 'CAMYFiAC' });
    window.dispatchEvent(new Event('focus'));
    await settle();
    answer({ ok: true, reason: 'CAMYFyAC', resource: 'https://a.com/', urls: ['https://a.com/1'] });
    await settle();
    expect(input.value).toBe('https://a.com/mine');
    expect(q('.error').textContent).toBe('idxReasonLate');
  });

  it('Codex 01a2710e: the probe at the press fails — the panel shows the tab as it is now', async () => {
    onReason(['https://a.com/1']);
    const { q, button } = mount();
    await settle();
    tabAnswer.IDX_PROBE = () => ({ ok: false, error: 'no_resource' });
    button('idxTakeReason').click();
    await settle();
    expect(q('#idx-tab').textContent).toBe('tabErr_no_resource');
    expect(button('idxTakeReason').hidden).toBe(true);
    expect(button('actionStart').disabled).toBe(true);
  });

  it('Codex 01a2710e: a reason page list is started only on its property, unless the validation is unticked', async () => {
    onReason(['https://a.com/1']);
    const { q, button } = mount();
    await settle();
    button('idxTakeReason').click();
    await settle();
    tabAnswer.IDX_PROBE = () => ({ ok: true, resource: 'https://b.com/', language: 'en', reason: null });
    window.dispatchEvent(new Event('focus'));
    await settle();
    button('actionStart').click();
    await settle();
    expect(q('.error').textContent).toBe('idxReasonOther:https://a.com/');
    expect(created()).toEqual([]);
    q<HTMLInputElement>('#idx-reason').checked = false;
    button('actionStart').click();
    await settle();
    expect(created()).toHaveLength(1);
    expect(created()[0]).not.toHaveProperty('reason');
  });

  it('unticked: the job goes without a reason', async () => {
    onReason(['https://a.com/1']);
    const { q, button } = mount();
    await settle();
    button('idxTakeReason').click();
    await settle();
    q<HTMLInputElement>('#idx-reason').checked = false;
    button('actionStart').click();
    await settle();
    expect(created()).toHaveLength(1);
    expect(created()[0]).not.toHaveProperty('reason');
  });

  it('over 100 rows: the first 100 go; the rest stays in the list with its reason', async () => {
    const urls = Array.from({ length: 130 }, (_, i) => `https://a.com/${i}`);
    onReason(urls, 'CAMYFiAC');
    const { q, root, button } = mount();
    await settle();
    button('idxTakeReason').click();
    await settle();
    expect(root.textContent).toContain('idxOverLimit:30');
    button('actionStart').click();
    await settle();
    expect(created()[0]).toMatchObject({ inputs: urls.slice(0, 100), reason: 'CAMYFiAC' });
    expect(q<HTMLTextAreaElement>('#idx-input').value).toBe(urls.slice(100).join('\n'));
    expect(root.textContent).toContain('idxReasonCheck:reason_CAMYFiAC');
  });

  it('no reason page: no button; a refused read is said and leaves the list', async () => {
    const { q, button } = mount();
    await settle();
    expect(button('idxTakeReason').hidden).toBe(true);
    onReason([]);
    tabAnswer.IDX_REASON = () => ({ ok: false, error: 'ui_changed: validateBlock' });
    window.dispatchEvent(new Event('focus'));
    await settle();
    q<HTMLTextAreaElement>('#idx-input').value = 'https://a.com/keep';
    button('idxTakeReason').click();
    await settle();
    expect(q('.error').textContent).toBe('tabErr_ui_changed:validateBlock');
    expect(q<HTMLTextAreaElement>('#idx-input').value).toBe('https://a.com/keep');
    expect(q<HTMLElement>('#idx-reason').closest<HTMLElement>('.choice')?.hidden).toBe(true);
  });

  it('a GSC export of a known reason brings it; a plain file or an emptied list drops it', async () => {
    const { q, root, type } = mount();
    await settle();
    const file = q<HTMLInputElement>('#idx-file');
    const choose = async (f: File) => {
      Object.defineProperty(file, 'files', { value: [f], configurable: true });
      file.dispatchEvent(new Event('change'));
      await settle();
      await settle();
    };
    const box = () => q<HTMLElement>('#idx-reason').closest<HTMLElement>('.choice') as HTMLElement;
    const zip = await buildZip([
      { name: 'Table.csv', data: 'URL,Last crawled\nhttps://a.com/1,x' },
      { name: 'Metadata.csv', data: 'Issue,Discovered – currently not indexed' },
    ]);
    await choose(new File([zip.slice()], 'export.zip'));
    expect(box().hidden).toBe(false);
    expect(root.textContent).toContain('idxReasonCheck:reason_CAMYFiAC');
    await choose(new File(['https://a.com/2'], 'u.txt'));
    expect(box().hidden).toBe(true);
    await choose(new File([zip.slice()], 'export.zip'));
    type('#idx-input', '');
    type('#idx-input', 'https://a.com/other');
    expect(box().hidden).toBe(true);
  });
});

describe('FR-IDX-3: finding the GSC tab', () => {
  it('no content script in the tab: "Reload the tab" reloads the active tab; IDX_READY asks it again', async () => {
    tabAnswer = {}; // opened before the extension was installed, updated or reloaded
    const { q, button } = mount();
    await settle();
    expect(q('#idx-tab').textContent).toBe('tabErr_no_gsc');
    const reload = button('idxReloadTab');
    expect(reload.hidden).toBe(false);
    reload.click();
    await settle();
    expect(reloaded).toEqual([7]);
    // The page's script has started: it says so, and the panel asks the active tab again.
    tabAnswer.IDX_PROBE = () => ({ ok: true, resource: 'https://a.com/', language: 'en' });
    for (const f of panelListeners) f({ type: 'IDX_READY' });
    await settle();
    expect(q('#idx-tab').textContent).toBe('idxTab:https://a.com/');
    expect(reload.hidden).toBe(true);
  });

  it('the button is only for a tab with no script: a GSC page that fails the check has none', async () => {
    tabAnswer.IDX_PROBE = () => ({ ok: false, error: 'no_resource' });
    const { q, button } = mount();
    await settle();
    expect(q('#idx-tab').textContent).toBe('tabErr_no_resource');
    expect(button('idxReloadTab').hidden).toBe(true);
  });
});

describe('FR-IDX-2b: Check URLs', () => {
  /** What each URL's site answers: a status, a page, a redirect (opaque), or unreachable (absent). */
  let site: Record<string, { status?: number; html?: string; redirect?: true }>;
  beforeEach(() => {
    site = {};
    fetchFn.mockImplementation(async (input: RequestInfo | URL) => {
      const s = site[String(input)];
      if (!s) throw new TypeError('Failed to fetch');
      if (s.redirect) {
        const res = new Response(null);
        Object.defineProperty(res, 'type', { value: 'opaqueredirect' });
        return res;
      }
      return new Response(s.status === 204 ? null : (s.html ?? ''), {
        status: s.status ?? 200,
        headers: { 'content-type': 'text/html' },
      });
    });
  });
  const tds = (root: HTMLElement) => [...root.querySelectorAll('td')].map((td) => td.textContent);
  const dead = (root: HTMLElement) => {
    const text = root.querySelector<HTMLElement>('#idx-dead') as HTMLElement;
    return { text, box: text.parentElement as HTMLElement, remove: text.nextElementSibling as HTMLButtonElement };
  };

  it('asks for the origins of the URLs in the property, in the click itself; refused — nothing is fetched', async () => {
    tabAnswer.IDX_PROBE = () => ({ ok: true, resource: 'sc-domain:a.com', language: 'en' });
    const { root, type, button } = mount();
    await settle(); // the tab: https://a.com/
    type('#idx-input', 'https://a.com/1\nhttp://www.a.com/2\nhttps://b.com/3');
    button('idxCheck').click();
    // The URLs' own origins, then the site's two for its sitemap (https://a.com is already there).
    expect(request).toHaveBeenCalledWith({
      origins: ['https://a.com/*', 'http://www.a.com/*', 'https://www.a.com/*'],
    });
    expect(button('idxCheck').disabled).toBe(true);
    grants[0]?.(false);
    await settle();
    expect(fetchFn).not.toHaveBeenCalled();
    expect(root.textContent).toContain('idxCheckDenied');
    expect(button('idxCheck').disabled).toBe(false);
  });

  it('the verdicts are noted; not worth requesting — one banner and Remove; unsure stays', async () => {
    tabAnswer.IDX_PROBE = () => ({ ok: true, resource: 'sc-domain:a.com', language: 'en' });
    site = {
      'https://a.com/ok': { html: '<link rel="canonical" href="/ok">' },
      'https://a.com/dup': { html: '<link rel="canonical" href="/">' },
      'https://a.com/gone': { status: 404 },
      'https://a.com/empty': { status: 204 },
      'https://a.com/tr/': { redirect: true },
      'https://a.com/waf': { status: 403 },
      // http://www.a.com/x — does not resolve
    };
    const urls = Object.keys(site).concat('http://www.a.com/x');
    const { q, root, type, button } = mount();
    await settle();
    type('#idx-input', urls.join('\n'));
    button('idxCheck').click();
    grants[0]?.(true);
    await settle();
    expect(tds(root)).toEqual([
      'https://a.com/ok',
      '',
      'https://a.com/dup',
      'idxCheck_canonical_elsewhere: https://a.com/',
      'https://a.com/gone',
      'idxCheck_not_found',
      'https://a.com/empty',
      'idxCheck_no_content: 204',
      'https://a.com/tr/',
      'idxCheck_redirect',
      'https://a.com/waf',
      'idxCheck_http_status: 403',
      'http://www.a.com/x',
      'idxCheck_unreachable',
    ]);
    expect(root.textContent).toContain('idxChecked:7|5|1');
    const d = dead(root);
    expect(d.box.hidden).toBe(false);
    expect(d.text.textContent).toBe('idxDead:5');
    d.remove.click();
    expect(q<HTMLTextAreaElement>('#idx-input').value).toBe('https://a.com/ok\nhttps://a.com/waf');
    expect(d.box.hidden).toBe(true);
    // The verdicts stay with their URLs: the unsure one is still said.
    expect(tds(root)).toEqual(['https://a.com/ok', '', 'https://a.com/waf', 'idxCheck_http_status: 403']);
  });

  /** The Start dialog (FR-IDX-2b, at Start), and its three ways out. */
  const startDialog = () => document.querySelector<HTMLDialogElement>('dialog.dialog--warning');
  const press = (sel: string) => startDialog()?.querySelector<HTMLButtonElement>(sel)?.click();
  const created = () => asked().filter((m) => m.type === 'JOB_CREATE');
  async function flaggedList() {
    site = { 'https://a.com/gone': { status: 404 }, 'https://a.com/ok': { html: '' } };
    const ui = mount();
    await settle();
    ui.type('#idx-input', 'https://a.com/gone\nhttps://a.com/ok');
    ui.button('idxCheck').click();
    grants[0]?.(true);
    await settle();
    return ui;
  }

  it('the summary counts the flagged URLs; Start asks first — Cancel starts nothing', async () => {
    const { root, button } = await flaggedList();
    expect(root.textContent).toContain('idxSummaryFlagged:1');
    button('actionStart').click();
    await settle();
    expect(startDialog()?.textContent).toContain('idxStartFlaggedDead:1');
    expect(startDialog()?.textContent).not.toContain('idxStartFlaggedUnlisted');
    expect(created()).toEqual([]);
    [...(startDialog()?.querySelectorAll('button') ?? [])].find((b) => b.textContent === 'actionCancel')?.click();
    await settle();
    expect(startDialog()).toBeNull();
    expect(created()).toEqual([]);
    expect(button('actionStart').disabled).toBe(false);
  });

  it('Start all: the list as it is — nothing is removed without a press', async () => {
    const { button } = await flaggedList();
    button('actionStart').click();
    await settle();
    press('[data-alternative]');
    await settle();
    expect(created()).toEqual([expect.objectContaining({ inputs: ['https://a.com/gone', 'https://a.com/ok'] })]);
  });

  it('Start without them: the flagged URLs leave the list, the rest is the job', async () => {
    const { button } = await flaggedList();
    button('actionStart').click();
    await settle();
    press('[data-confirm]');
    await settle();
    expect(created()).toEqual([expect.objectContaining({ inputs: ['https://a.com/ok'] })]);
  });

  it('Start without them and nothing is left: no job; a reason list — its page validates the fix', async () => {
    tabAnswer.IDX_PROBE = () => ({ ok: true, resource: 'sc-domain:a.com', language: 'en', reason: 'CAMYFyAC' });
    tabAnswer.IDX_REASON = () => ({
      ok: true,
      reason: 'CAMYFyAC',
      resource: 'sc-domain:a.com',
      urls: ['https://a.com/x'],
    });
    const { root, button } = mount();
    await settle();
    button('idxTakeReason').click();
    await settle();
    button('idxCheck').click();
    grants[0]?.(true);
    await settle();
    button('actionStart').click();
    await settle();
    press('[data-confirm]');
    await settle();
    expect(created()).toEqual([]);
    expect(root.textContent).toContain('idxCheckAllDead');
  });

  it('the tab moves to another property while the dialog is open: no job for it', async () => {
    const { root, button } = await flaggedList();
    button('actionStart').click();
    await settle();
    tabAnswer.IDX_PROBE = () => ({ ok: true, resource: 'https://b.com/', language: 'en' });
    for (const f of tabListeners) f(1, {}, { active: true });
    await settle();
    press('[data-alternative]');
    await settle();
    expect(created()).toEqual([]);
    expect(root.textContent).toContain('idxTabChanged:https://b.com/');
  });

  it('nothing flagged: Start asks nothing', async () => {
    site = { 'https://a.com/ok': { html: '' } };
    const { type, button } = mount();
    await settle();
    type('#idx-input', 'https://a.com/ok');
    button('idxCheck').click();
    grants[0]?.(true);
    await settle();
    button('actionStart').click();
    await settle();
    expect(startDialog()).toBeNull();
    expect(created()).toHaveLength(1);
  });

  describe('the site sitemap', () => {
    /** Text answers beside the HTML pages: robots.txt and sitemaps. */
    let files: Record<string, string>;
    beforeEach(() => {
      files = {};
      tabAnswer.IDX_PROBE = () => ({ ok: true, resource: 'sc-domain:a.com', language: 'en' });
      const pagesOf = fetchFn.getMockImplementation() as typeof fetch | undefined;
      fetchFn.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
        const body = files[String(input)];
        if (body === undefined) return pagesOf?.(input, init);
        const res = new Response(body);
        Object.defineProperty(res, 'url', { value: String(input) });
        return res;
      });
    });
    const unlisted = (root: HTMLElement) => {
      const text = root.querySelector<HTMLElement>('#idx-unlisted') as HTMLElement;
      return { text, box: text.parentElement as HTMLElement, remove: text.nextElementSibling as HTMLButtonElement };
    };
    async function check(urls: string[]) {
      const ui = mount();
      await settle();
      ui.type('#idx-input', urls.join('\n'));
      ui.button('idxCheck').click();
      grants[0]?.(true);
      await settle(); // robots.txt, then the sitemap
      await settle();
      return ui;
    }

    it('robots.txt names it: URLs not listed get their banner; another address names the listed one', async () => {
      files['https://a.com/robots.txt'] = 'User-agent: *\nDisallow:\n\nSitemap: https://a.com/map.xml\n';
      files['https://a.com/map.xml'] = urlset('https://a.com/in', 'https://a.com/moved');
      site = {
        'https://a.com/in': { html: '' },
        'https://a.com/spare': { html: '' },
        'https://b.a.com/z': { html: '' },
      };
      const { root } = await check([
        'https://a.com/in',
        'https://a.com/spare',
        'http://www.a.com/moved',
        'https://b.a.com/z',
      ]);
      expect(tds(root)).toEqual([
        'https://a.com/in',
        '',
        'https://a.com/spare',
        'idxNoteUnlisted',
        'http://www.a.com/moved',
        'idxCheck_unreachable; idxNoteListedAs:https://a.com/moved',
        // Another subdomain: not compared.
        'https://b.a.com/z',
        '',
      ]);
      expect(root.textContent).toContain('idxSitemapRead:https://a.com/map.xml|2');
      // The unreachable one is counted as not worth requesting only.
      const u = unlisted(root);
      expect(u.text.textContent).toBe('idxUnlisted:1');
      u.remove.click();
      expect(root.querySelector<HTMLTextAreaElement>('#idx-input')?.value).not.toContain('https://a.com/spare');
    });

    it('no robots.txt line: /sitemap.xml of the apex, then of www.', async () => {
      files['https://www.a.com/sitemap.xml'] = urlset('https://www.a.com/in');
      site = { 'https://www.a.com/in': { html: '' }, 'https://www.a.com/spare': { html: '' } };
      const { root } = await check(['https://www.a.com/in', 'https://www.a.com/spare']);
      expect(tds(root)).toEqual(['https://www.a.com/in', '', 'https://www.a.com/spare', 'idxNoteUnlisted']);
    });

    it('no sitemap: nothing is marked and the panel says so', async () => {
      site = { 'https://a.com/x': { html: '' } };
      const { root } = await check(['https://a.com/x']);
      expect(root.textContent).toContain('idxSitemapNone');
      expect(unlisted(root).box.hidden).toBe(true);
    });

    it('a sitemap read in part is not compared', async () => {
      files['https://a.com/robots.txt'] = 'Sitemap: https://a.com/index.xml';
      files['https://a.com/index.xml'] = index('https://a.com/s1.xml', 'https://a.com/s2.xml');
      files['https://a.com/s1.xml'] = urlset('https://a.com/in');
      // s2.xml does not answer.
      site = { 'https://a.com/x': { html: '' } };
      const { root } = await check(['https://a.com/x']);
      expect(root.textContent).toContain('idxSitemapPartial:https://a.com/index.xml');
      expect(unlisted(root).box.hidden).toBe(true);
    });

    it('Start names the URLs not in the sitemap', async () => {
      files['https://a.com/sitemap.xml'] = urlset('https://a.com/in');
      site = { 'https://a.com/in': { html: '' }, 'https://a.com/spare': { html: '' } };
      const { button } = await check(['https://a.com/in', 'https://a.com/spare']);
      button('actionStart').click();
      await settle();
      expect(startDialog()?.textContent).toContain('idxStartFlaggedUnlisted:1');
      press('[data-confirm]');
      await settle();
      expect(created()).toEqual([expect.objectContaining({ inputs: ['https://a.com/in'] })]);
    });
  });

  it('another list: the last check is not said about it; the verdicts come back with their URLs', async () => {
    site = { 'https://a.com/gone': { status: 404 } };
    const { root, type, button } = mount();
    await settle();
    type('#idx-input', 'https://a.com/gone');
    button('idxCheck').click();
    grants[0]?.(true);
    await settle();
    expect(root.textContent).toContain('idxChecked:1|1|0');
    type('#idx-input', 'https://a.com/new');
    expect(root.textContent).not.toContain('idxChecked');
    type('#idx-input', 'https://a.com/gone');
    expect(tds(root)).toEqual(['https://a.com/gone', 'idxCheck_not_found']);
  });

  it('only URLs in the property shown are checked; none — said, nothing asked', async () => {
    const { root, type, button } = mount();
    await settle();
    type('#idx-input', 'https://b.com/1\nhttps://a.com:8443/2');
    button('idxCheck').click();
    expect(request).not.toHaveBeenCalled();
    expect(root.textContent).toContain('idxCheckNone');
  });

  it('a reason list: the hint until checked; all removed — the reason page validates the fix', async () => {
    tabAnswer.IDX_PROBE = () => ({ ok: true, resource: 'sc-domain:a.com', language: 'en', reason: 'CAMYFyAC' });
    tabAnswer.IDX_REASON = () => ({
      ok: true,
      reason: 'CAMYFyAC',
      resource: 'sc-domain:a.com',
      urls: ['http://www.a.com/1', 'http://www.a.com/2'],
    });
    const { root, button } = mount();
    await settle();
    button('idxTakeReason').click();
    await settle();
    const hint = [...root.querySelectorAll('p')].find((p) => p.textContent === 'idxCheckHint') as HTMLElement;
    expect(hint.hidden).toBe(false);
    button('idxCheck').click();
    grants[0]?.(true);
    await settle();
    expect(hint.hidden).toBe(true);
    dead(root).remove.click();
    expect(root.textContent).toContain('idxCheckAllDead');
    expect(button('actionStart').disabled).toBe(true);
  });

  it('Stop: no more URLs are asked, what was answered stays', async () => {
    const urls = Array.from({ length: 8 }, (_, i) => `https://a.com/${i}`);
    for (const u of urls) site[u] = { status: 404 };
    const { root, type, button } = mount();
    await settle();
    type('#idx-input', urls.join('\n'));
    button('idxCheck').click();
    // The sitemap's Stop comes first in the panel; the check's is the second one.
    const stop = [...root.querySelectorAll('button')].filter((b) => b.textContent?.includes('idxStop'))[1];
    expect(stop?.hidden).toBe(false);
    stop?.click();
    grants[0]?.(true);
    await settle();
    expect(fetchFn).not.toHaveBeenCalled();
    expect(root.textContent).toContain('idxCheckStopped');
    expect(stop?.hidden).toBe(true);
    expect(button('idxCheck').disabled).toBe(false);
  });
});
