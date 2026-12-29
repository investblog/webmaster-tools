// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mountFind } from '@/panel/find';
import type { FindList } from '@/shared/messaging';

let answer: FindList;
let asked: { type: string; refresh?: boolean }[];
let requests: number;
/** FR-VAULT-7: the vault as the background reports it (none by default: no login buttons). */
let vault: { exists: boolean; unlocked: boolean; autoLock: number; waitMs: number; entries?: unknown[] };

const row = (domain: string, account = 'Main', nc: string[] = []) => ({
  domain,
  cloudflare: [{ account: { id: `id-${account}`, name: account }, connections: [account], state: 'active' as const }],
  namecheap: nc.map((label) => ({ id: label.toLowerCase(), label })),
});

beforeEach(() => {
  asked = [];
  vault = { exists: false, unlocked: false, autoLock: 15, waitMs: 0 };
  requests = 0;
  answer = { rows: [], failed: [] };
  vi.stubGlobal('browser', {
    i18n: { getMessage: (key: string, subs?: string[]) => (subs ? `${key}:${subs.join('|')}` : key) },
    permissions: {
      request: async () => {
        requests++;
        return true;
      },
    },
    runtime: {
      sendMessage: async (m: { type: string; refresh?: boolean }) => {
        if (m.type.startsWith('VAULT_')) return { data: vault };
        asked.push(m);
        return { data: answer };
      },
    },
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

async function mount() {
  const root = document.createElement('div');
  document.body.append(root);
  const refresh = mountFind(root);
  await refresh();
  const q = root.querySelector<HTMLInputElement>('#find-q') as HTMLInputElement;
  const type = (text: string) => {
    q.value = text;
    q.dispatchEvent(new Event('input'));
  };
  const domains = () => [...root.querySelectorAll('tr')].slice(1).map((tr) => tr.querySelector('td')?.textContent);
  const status = () => root.querySelector('p.muted[role="status"]')?.textContent;
  return { root, type, domains, status };
}

describe('Find tab (FR-FIND)', () => {
  it('lists every row and filters by domain, account or Namecheap label', async () => {
    answer = {
      rows: [row('alpha.com', 'Main'), row('beta.com', 'Shop'), row('gamma.com', 'Main', ['NC One'])],
      failed: [],
    };
    const p = await mount();
    expect(p.domains()).toEqual(['alpha.com', 'beta.com', 'gamma.com']);
    expect(p.status()).toBe('findCount:3');
    p.type('SHOP');
    expect(p.domains()).toEqual(['beta.com']);
    p.type('nc one');
    expect(p.domains()).toEqual(['gamma.com']);
    p.type('eta');
    expect(p.domains()).toEqual(['beta.com']);
  });

  it('two or more names: a lookup in the order given, a subdomain matched to its zone', async () => {
    answer = { rows: [row('a.com'), row('b.com')], failed: [] };
    const p = await mount();
    p.type('b.com, blog.a.com missing.org');
    expect(p.domains()).toEqual(['b.com', 'blog.a.com → a.com', 'missing.org']);
    expect(p.root.querySelector('.find-missing')?.textContent).toContain('findNotFound');
  });

  it('one full name the filter misses is looked up: a subdomain shows its zone, an unknown one "not found"', async () => {
    answer = { rows: [row('a.com'), row('shop-a.com')], failed: [] };
    const p = await mount();
    p.type('blog.a.com');
    expect(p.domains()).toEqual(['blog.a.com → a.com']);
    p.type('nowhere.org');
    expect(p.domains()).toEqual(['nowhere.org']);
    expect(p.root.querySelector('.find-missing')).not.toBeNull();
    p.type('a.com');
    expect(p.domains()).toEqual(['a.com', 'shop-a.com']); // found by the filter: stays a filter
  });

  it('a zone two connections reach can be filtered by either label', async () => {
    answer = {
      rows: [
        {
          domain: 'a.com',
          cloudflare: [{ account: { id: 'i', name: 'Main' }, connections: ['Old', 'New'], state: 'active' }],
          namecheap: [],
        },
      ],
      failed: [],
    };
    const p = await mount();
    p.type('new');
    expect(p.domains()).toEqual(['a.com']);
    expect(p.root.querySelector('.find-zone')?.getAttribute('title')).toContain('Old, New');
  });

  // Owner, 2026-12-29: the state is a coloured mark with its words as the alt, not a bare dot.
  it("a zone's state: the linked-domain mark, its state for the colour, its words as alt and tooltip", async () => {
    answer = {
      rows: [
        {
          domain: 'a.com',
          cloudflare: [
            { account: { id: 'i', name: 'Main' }, connections: ['Main'], state: 'ns_pending', nameServers: ['x.ns'] },
          ],
          namecheap: [],
        },
      ],
      failed: [],
    };
    const p = await mount();
    const mark = p.root.querySelector('.find-zone .find-state') as HTMLElement;
    expect(mark.querySelector('use')?.getAttribute('href')).toBe('/icons-sprite.svg#i-web-link');
    expect(mark.dataset.state).toBe('ns_pending');
    expect(mark.getAttribute('role')).toBe('img');
    expect(mark.getAttribute('aria-label')).toBe('findState_ns_pending → x.ns');
    expect(mark.title).toBe('findState_ns_pending → x.ns');
    expect(p.root.querySelector('.find-dot')).toBeNull();
  });

  it('every state the table shows has its colour rule; the sprite has the mark', () => {
    const css = readFileSync(resolve(import.meta.dirname, '../src/entrypoints/sidepanel/style.css'), 'utf8');
    for (const state of ['active', 'ns_pending', 'moved']) expect(css).toContain(`.find-state[data-state="${state}"]`);
    const sprite = readFileSync(resolve(import.meta.dirname, '../public/icons-sprite.svg'), 'utf8');
    expect(sprite).toContain('id="i-web-link"');
  });

  it('a pasted column keeps its names apart: line breaks become spaces', async () => {
    answer = { rows: [row('a.com'), row('b.com')], failed: [] };
    const p = await mount();
    const q = p.root.querySelector<HTMLInputElement>('#find-q') as HTMLInputElement;
    const paste = new Event('paste', { cancelable: true });
    Object.defineProperty(paste, 'clipboardData', { value: { getData: () => 'b.com\r\na.com\n' } });
    q.dispatchEvent(paste);
    expect(paste.defaultPrevented).toBe(true);
    expect(q.value).toBe('b.com a.com');
    expect(p.domains()).toEqual(['b.com', 'a.com']);
  });

  it('while a connection is unread, a missing name says "in the connections that could be read"', async () => {
    answer = { rows: [row('a.com')], failed: [{ provider: 'cloudflare', label: 'Dead', error: 'HTTP 403' }] };
    const p = await mount();
    expect(p.root.querySelector('.warning')?.textContent).toContain('Dead (HTTP 403)');
    p.type('a.com x.org');
    expect(p.root.querySelector('.find-missing')?.textContent).toContain('findNotFoundReadable');
  });

  it('201 matches: 200 drawn and the count', async () => {
    answer = { rows: Array.from({ length: 201 }, (_, i) => row(`d${String(i).padStart(3, '0')}.com`)), failed: [] };
    const p = await mount();
    expect(p.domains()).toHaveLength(200);
    expect(p.status()).toBe('findShownOf:200|201');
  });

  it('Namecheap without access: a button asks for the host; opening the tab never does', async () => {
    answer = {
      rows: [row('a.com')],
      failed: [{ provider: 'namecheap', label: 'NC', error: 'no_access', access: true }],
    };
    const p = await mount();
    expect(requests).toBe(0);
    const allow = [...p.root.querySelectorAll('button')].find((b) => b.textContent?.includes('findAllowNc'));
    allow?.click();
    await new Promise((r) => setTimeout(r, 0));
    expect(requests).toBe(1);
    expect(asked.at(-1)).toEqual({ type: 'FIND_LIST', refresh: true });
  });

  it('a Cloudflare entry links to the zone in the dashboard and copies the account ID', async () => {
    answer = { rows: [row('a.com', 'Main')], failed: [] };
    const p = await mount();
    const link = p.root.querySelector<HTMLAnchorElement>('.find-zone a') as HTMLAnchorElement;
    expect(link.href).toBe('https://dash.cloudflare.com/id-Main/a.com');
    expect(link.rel).toContain('noopener');
    expect(p.root.querySelector('.find-zone .copy-btn')).not.toBeNull();
  });

  it('a login button on every account, whatever the vault; the Namecheap cell has only the button', async () => {
    answer = { rows: [row('a.com', 'Main', ['IB'])], failed: [] };
    const none = await mount();
    expect(none.root.querySelector('.find-zone .vault-entry')?.getAttribute('title')).toBe('vaultEntry:Main');
    const nc = none.root.querySelector('.find-nc') as HTMLElement;
    expect(nc.querySelector('.find-chip')).toBeNull();
    expect(nc.querySelector('.vault-entry')?.getAttribute('title')).toBe('vaultEntry:IB');
    document.body.replaceChildren();
    vault = { exists: true, unlocked: true, autoLock: 15, waitMs: 0, entries: [] };
    const open = await mount();
    expect(open.root.querySelector('.find-nc .vault-entry')?.getAttribute('title')).toBe('vaultEntryAdd:IB');
  });

  it('nothing connected: says where to connect', async () => {
    const p = await mount();
    expect(p.status()).toBe('findEmpty');
  });

  it('Refresh asks the background to read every connection again', async () => {
    const p = await mount();
    const refresh = [...p.root.querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === 'findRefresh');
    refresh?.click();
    await new Promise((r) => setTimeout(r, 0));
    expect(asked).toEqual([{ type: 'FIND_LIST' }, { type: 'FIND_LIST', refresh: true }]);
  });
});
