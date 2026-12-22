// @vitest-environment happy-dom
import type { DomainPreview } from '@shared/messaging';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { domainsToStart, MAX_PROPERTIES, mountDomains } from '@/panel/domains';

/** DOMAINS_PREVIEW answers are released by hand, so tests can order overlapping previews. */
let previews: Array<{ msg: { account: string; domains: string[] }; resolve: (reply: unknown) => void }>;
let accounts: { sub: string; label: string; signedIn: boolean; addedAt: number }[];
let sendMessage: ReturnType<typeof vi.fn>;
let created: unknown[];
/** Set: JOB_CREATE answers wait here instead of coming back at once. */
let held: Array<(reply: unknown) => void> | null;

beforeEach(() => {
  previews = [];
  created = [];
  held = null;
  accounts = [{ sub: 's1', label: 'Main', signedIn: true, addedAt: 1 }];
  sendMessage = vi.fn(
    (m: { type: string; account: string; domains: string[] }) =>
      new Promise((resolve) => {
        if (m.type === 'DOMAINS_PREVIEW')
          previews.push({
            msg: m,
            // No connection to add domains to, unless the test says so (ADR-0007).
            resolve: (reply) => resolve({ data: { targets: [], ...(reply as { data: object }).data } }),
          });
        else if (m.type === 'AUTH_STATUS') resolve({ data: { clientId: 'c', hasClientSecret: false, accounts } });
        else if (m.type === 'JOB_CREATE') {
          created.push(m);
          if (held) held.push(resolve);
          else resolve({ data: { jobId: 'j1' } });
        } else resolve({ data: {} });
      }),
  );
  vi.stubGlobal('browser', {
    i18n: { getMessage: (key: string, subs?: string[]) => (subs ? `${key}:${subs.join('|')}` : key) },
    runtime: { sendMessage },
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

const settle = async () => {
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
};

const row = (domain: string, exists = false, zone: DomainPreview['zone'] = 'active'): DomainPreview => ({
  domain,
  exists,
  zone,
  connection: 'Main',
});

async function mount() {
  const root = document.createElement('div');
  document.body.append(root);
  const refresh = mountDomains(root);
  const input = root.querySelector<HTMLTextAreaElement>('#dom-input') as HTMLTextAreaElement;
  const buttons = () => [...root.querySelectorAll<HTMLButtonElement>('button')];
  const preview = () => buttons().find((b) => b.textContent?.includes('actionPreview')) as HTMLButtonElement;
  const start = root.querySelector<HTMLButtonElement>('.btn--primary') as HTMLButtonElement;
  const type = (text: string) => {
    input.value = text;
    input.dispatchEvent(new Event('input'));
  };
  const rows = () => [...root.querySelectorAll('tr')].slice(1).map((tr) => tr.textContent);
  const error = root.querySelector<HTMLElement>('.error') as HTMLElement;
  const warning = root.querySelector<HTMLElement>('.warning') as HTMLElement;
  await refresh();
  return { root, refresh, input, preview, start, type, rows, error, warning };
}

describe('Domains tab (FR-DOM-1/2)', () => {
  it('counts domains and invalid lines; preview needs a list; Start needs a preview', async () => {
    const ui = await mount();
    expect(ui.preview().disabled).toBe(true);
    ui.type('a.com\nhttps://B.com/x\n???\na.com');
    expect(ui.root.textContent).toContain('domCount:2|1');
    expect(ui.root.textContent).toContain('domInvalid:???');
    expect(ui.preview().disabled).toBe(false);
    expect(ui.start.disabled).toBe(true);

    ui.preview().click();
    await settle();
    expect(previews[0]?.msg).toMatchObject({ account: 's1', domains: ['a.com', 'b.com'] });
    previews[0]?.resolve({ data: { properties: 3, domains: [row('a.com', true), row('b.com', false, 'ns_pending')] } });
    await settle();
    expect(ui.rows()).toEqual(['a.comdomExists', 'b.comdomNewdomZone_ns_pending:Main|']);
    expect(ui.start.disabled).toBe(false);

    ui.start.click();
    await settle();
    expect(created).toEqual([{ type: 'JOB_CREATE', kind: 'domains', inputs: ['a.com', 'b.com'], account: 's1' }]);
  });

  it('Clear empties the input and voids its preview; it is off while the input is empty', async () => {
    const ui = await mount();
    const clear = [...ui.root.querySelectorAll<HTMLButtonElement>('button')].find(
      (b) => b.textContent === 'actionClear',
    ) as HTMLButtonElement;
    expect(clear.disabled).toBe(true);
    ui.type('a.com');
    ui.preview().click();
    await settle();
    previews[0]?.resolve({ data: { properties: 0, domains: [row('a.com')] } });
    await settle();
    expect(ui.start.disabled).toBe(false);
    clear.click();
    expect(ui.input.value).toBe('');
    expect(ui.root.textContent).toContain('domCount:0|0');
    expect(ui.rows()).toEqual([]);
    expect(ui.start.disabled).toBe(true);
    expect(clear.disabled).toBe(true);
    expect(document.activeElement).toBe(ui.input);
  });

  it('an edit after the preview voids it: no Start, and a late answer is not drawn', async () => {
    const ui = await mount();
    ui.type('a.com');
    ui.preview().click();
    await settle();
    ui.type('a.com\nc.com');
    previews[0]?.resolve({ data: { properties: 0, domains: [row('a.com')] } });
    await settle();
    expect(ui.rows()).toEqual([]);
    expect(ui.start.disabled).toBe(true);
    ui.start.click();
    await settle();
    expect(created).toEqual([]);
  });

  it('switching the account voids the preview made for the other one', async () => {
    accounts = [
      { sub: 's1', label: 'Main', signedIn: true, addedAt: 1 },
      { sub: 's2', label: 'Other', signedIn: true, addedAt: 2 },
    ];
    const ui = await mount();
    ui.type('a.com');
    ui.preview().click();
    await settle();
    previews[0]?.resolve({ data: { properties: 0, domains: [row('a.com')] } });
    await settle();
    expect(ui.start.disabled).toBe(false);
    // The other account is chosen: same list, another property list.
    const trigger = ui.root.querySelector<HTMLButtonElement>('[aria-haspopup="listbox"]') as HTMLButtonElement;
    trigger.click();
    ui.root.querySelector<HTMLElement>('[role="option"][data-value="s2"]')?.click();
    await settle();
    expect(ui.start.disabled).toBe(true);
    expect(ui.rows()).toEqual([]);
    ui.preview().click();
    await settle();
    expect(previews[1]?.msg.account).toBe('s2');
  });

  it('coming back to the tab voids the preview even for the same account', async () => {
    const ui = await mount();
    ui.type('a.com');
    ui.preview().click();
    await settle();
    previews[0]?.resolve({ data: { properties: 0, domains: [row('a.com')] } });
    await settle();
    expect(ui.start.disabled).toBe(false);
    const back = ui.refresh(); // the tab is selected again: properties or connections may have changed
    expect(ui.start.disabled).toBe(true); // at once, before AUTH_STATUS answers
    await back;
    expect(ui.start.disabled).toBe(true);
    expect(ui.rows()).toEqual([]);
    ui.start.click();
    await settle();
    expect(created).toEqual([]);
  });

  it('a late answer to the first Start leaves the next preview alone', async () => {
    held = [];
    const ui = await mount();
    ui.type('a.com');
    ui.preview().click();
    await settle();
    previews[0]?.resolve({ data: { properties: 0, domains: [row('a.com')] } });
    await settle();
    ui.start.click(); // job A is being created
    ui.type('b.com');
    ui.preview().click();
    await settle();
    previews[1]?.resolve({ data: { properties: 0, domains: [row('b.com')] } });
    await settle();
    held[0]?.({ data: { jobId: 'j1' } }); // A is created only now
    await settle();
    expect(ui.root.textContent).not.toContain('jobCreated');
    ui.start.click(); // the preview of b.com still starts
    await settle();
    expect(created).toMatchObject([{ inputs: ['a.com'] }, { inputs: ['b.com'] }]);
  });

  it('not signed in: a hint instead of a preview', async () => {
    accounts = [];
    const ui = await mount();
    ui.type('a.com');
    expect(ui.error.hidden).toBe(false);
    expect(ui.error.textContent).toBe('smSignInFirst');
    expect(ui.preview().disabled).toBe(true);
  });

  it('more than 1000 domains: a warning and no preview', async () => {
    const ui = await mount();
    ui.type(Array.from({ length: 1001 }, (_, i) => `d${i}.com`).join('\n'));
    expect(ui.warning.hidden).toBe(false);
    expect(ui.warning.textContent).toBe('domTooMany:1000');
    expect(ui.preview().disabled).toBe(true);
  });

  it('the property limit leaves out the new domains that do not fit, and says how many', async () => {
    const ui = await mount();
    ui.type('a.com\nb.com\nc.com');
    ui.preview().click();
    await settle();
    previews[0]?.resolve({ data: { properties: 999, domains: [row('a.com'), row('b.com', true), row('c.com')] } });
    await settle();
    expect(ui.warning.textContent).toBe('domPropertyLimit:999|1');
    // The row left out says so instead of "will be added".
    expect(ui.rows()).toEqual(['a.comdomNewdomZone_active:Main', 'b.comdomExists', 'c.comdomOverLimit']);
    ui.start.click();
    await settle();
    expect(created).toMatchObject([{ inputs: ['a.com', 'b.com'] }]);
  });
});

describe('Add to Cloudflare (ADR-0007, FR-DOM-9)', () => {
  // A user token with two accounts: one choice each (ADR-0007 p. 1).
  const TARGETS = [
    { connectionId: 'c1', label: 'Main · A', accountId: 'acc1' },
    { connectionId: 'c1', label: 'Main · B', accountId: 'acc2' },
  ];

  /** A preview of x.com (in no connection) and a.com (in Cloudflare), with a connection to add to. */
  async function previewed() {
    const ui = await mount();
    ui.type('x.com\na.com');
    ui.preview().click();
    await settle();
    previews[0]?.resolve({
      data: { properties: 0, domains: [row('x.com', false, 'none'), row('a.com')], targets: TARGETS },
    });
    await settle();
    const createRow = ui.root.querySelector('#dom-create-label')?.parentElement as HTMLElement;
    const choose = (value: string) => {
      (createRow.querySelector('[aria-haspopup="listbox"]') as HTMLButtonElement).click();
      createRow.querySelector<HTMLElement>(`[role="option"][data-value="${value}"]`)?.click();
    };
    const dialog = () => ui.root.querySelector<HTMLDialogElement>('dialog.dialog--warning');
    return { ...ui, createRow, choose, dialog };
  }

  it('off by default: the choice is offered, the row says "add by hand", Start adds nothing', async () => {
    const ui = await previewed();
    expect(ui.createRow.hidden).toBe(false);
    expect(ui.rows()[0]).toBe('x.comdomNewdomZone_none:Main');
    ui.start.click();
    await settle();
    expect(ui.dialog()).toBeNull();
    expect(created).toEqual([{ type: 'JOB_CREATE', kind: 'domains', inputs: ['x.com', 'a.com'], account: 's1' }]);
  });

  it('chosen: the row says where it goes; Start asks first — Cancel starts nothing, confirm sends the choice', async () => {
    const ui = await previewed();
    ui.choose('c1 acc2');
    expect(ui.rows()[0]).toBe('x.comdomNewdomZone_create:Main · B');
    ui.start.click();
    await settle();
    expect(ui.dialog()?.textContent).toContain('domWarnRecords');
    expect(ui.dialog()?.textContent).toContain('domWarnIntro:1');
    [...(ui.dialog()?.querySelectorAll('button') ?? [])].find((b) => b.textContent === 'actionCancel')?.click();
    await settle();
    expect(created).toEqual([]);
    expect(ui.dialog()).toBeNull();
    expect(ui.start.disabled).toBe(false);

    ui.start.click();
    await settle();
    ui.dialog()?.querySelector<HTMLButtonElement>('[data-confirm]')?.click();
    await settle();
    expect(created).toEqual([
      {
        type: 'JOB_CREATE',
        kind: 'domains',
        inputs: ['x.com', 'a.com'],
        account: 's1',
        createZone: { connectionId: 'c1', accountId: 'acc2' },
      },
    ]);
  });

  it('the list edited behind the dialog: confirming starts nothing', async () => {
    const ui = await previewed();
    ui.choose('c1 acc2');
    ui.start.click();
    await settle();
    ui.type('x.com');
    ui.dialog()?.querySelector<HTMLButtonElement>('[data-confirm]')?.click();
    await settle();
    expect(created).toEqual([]);
  });

  it('a new preview with nothing to take lands behind the dialog: Cancel leaves Start off', async () => {
    const ui = await previewed();
    ui.choose('c1 acc2');
    ui.preview().click(); // asked again; its answer comes while the dialog is open
    await settle();
    ui.start.click();
    await settle();
    // The account is full now: neither domain fits.
    previews[1]?.resolve({
      data: { properties: MAX_PROPERTIES, domains: [row('x.com', false, 'none'), row('a.com', false)] },
    });
    await settle();
    [...(ui.dialog()?.querySelectorAll('button') ?? [])].find((b) => b.textContent === 'actionCancel')?.click();
    await settle();
    expect(ui.start.disabled).toBe(true);
  });

  describe('site address (FR-DOM-10)', () => {
    const site = (ui: { root: HTMLElement }) => ({
      row: ui.root.querySelector<HTMLInputElement>('#dom-site')?.closest('.field') as HTMLElement,
      address: ui.root.querySelector<HTMLInputElement>('#dom-site') as HTMLInputElement,
      proxied: ui.root.querySelector<HTMLInputElement>('#dom-site-proxied') as HTMLInputElement,
    });

    it('shown only once a connection is chosen; the dialog names the records; the address goes as typed', async () => {
      const ui = await previewed();
      expect(site(ui).row.hidden).toBe(true);
      ui.choose('c1 acc2');
      expect(site(ui).row.hidden).toBe(false);
      site(ui).address.value = ' 203.0.113.7 ';
      site(ui).proxied.checked = true;
      ui.start.click();
      await settle();
      expect(ui.dialog()?.textContent).toContain('domWarnSiteProxied:A|203.0.113.7');
      ui.dialog()?.querySelector<HTMLButtonElement>('[data-confirm]')?.click();
      await settle();
      expect(created).toEqual([
        {
          type: 'JOB_CREATE',
          kind: 'domains',
          inputs: ['x.com', 'a.com'],
          account: 's1',
          createZone: { connectionId: 'c1', accountId: 'acc2' },
          siteRecord: { address: '203.0.113.7', proxied: true },
        },
      ]);
    });

    it('a bad address stops Start before the dialog; empty sends no site records', async () => {
      const ui = await previewed();
      ui.choose('c1 acc2');
      site(ui).address.value = 'https://lb.example.net/';
      ui.start.click();
      await settle();
      expect(ui.dialog()).toBeNull();
      expect(ui.root.querySelector('.error')?.textContent).toBe('domSiteInvalid');
      site(ui).address.value = '';
      ui.start.click();
      await settle();
      expect(ui.dialog()?.textContent).not.toContain('domWarnSite');
      ui.dialog()?.querySelector<HTMLButtonElement>('[data-confirm]')?.click();
      await settle();
      expect(created[0]).not.toHaveProperty('siteRecord');
    });

    it('a CNAME onto a domain of the job or its www is refused before the dialog, in the user’s words', async () => {
      const ui = await previewed();
      ui.choose('c1 acc2');
      site(ui).address.value = 'www.a.com';
      ui.start.click();
      await settle();
      expect(ui.dialog()).toBeNull();
      expect(ui.root.querySelector('.error')?.textContent).toBe('domSiteSelf');
      expect(created).toEqual([]);
    });

    it('the address changed behind the dialog: confirming starts nothing', async () => {
      const ui = await previewed();
      ui.choose('c1 acc2');
      site(ui).address.value = '203.0.113.7';
      ui.start.click();
      await settle();
      site(ui).address.value = '203.0.113.8';
      ui.dialog()?.querySelector<HTMLButtonElement>('[data-confirm]')?.click();
      await settle();
      expect(created).toEqual([]);
    });
  });

  it('no connection to add to, or nothing to add: no choice shown', async () => {
    const ui = await mount();
    ui.type('x.com');
    ui.preview().click();
    await settle();
    previews[0]?.resolve({ data: { properties: 0, domains: [row('x.com', false, 'none')] } });
    await settle();
    expect(ui.root.querySelector('#dom-create-label')?.parentElement?.hidden).toBe(true);
  });
});

describe('Switch nameservers at Namecheap (FR-DOM-12, ADR-0016)', () => {
  const TARGETS = [{ connectionId: 'c1', label: 'Main · A', accountId: 'acc1' }];
  const nc = (d: DomainPreview): DomainPreview => ({ ...d, registrar: 'Reg' });

  /** p.com waits for its NS, x.com is in no zone, a.com is active — all three at Namecheap. */
  async function previewed(extra: object = {}) {
    const ui = await mount();
    ui.type('p.com\nx.com\na.com');
    ui.preview().click();
    await settle();
    previews[0]?.resolve({
      data: {
        properties: 0,
        domains: [
          nc({ ...row('p.com', false, 'ns_pending'), nameServers: ['ada.ns', 'bob.ns'] }),
          nc(row('x.com', false, 'none')),
          { ...row('a.com'), registrar: undefined },
        ],
        targets: TARGETS,
        ...extra,
      },
    });
    await settle();
    const box = ui.root.querySelector<HTMLInputElement>('#dom-switch-ns') as HTMLInputElement;
    const tick = () => {
      box.checked = true;
      box.dispatchEvent(new Event('change'));
    };
    const createRow = ui.root.querySelector('#dom-create-label')?.parentElement as HTMLElement;
    const choose = (value: string) => {
      (createRow.querySelector('[aria-haspopup="listbox"]') as HTMLButtonElement).click();
      createRow.querySelector<HTMLElement>(`[role="option"][data-value="${value}"]`)?.click();
    };
    const dialog = () => ui.root.querySelector<HTMLDialogElement>('dialog.dialog--warning');
    const confirm = async () => {
      ui.start.click();
      await settle();
      dialog()?.querySelector<HTMLButtonElement>('[data-confirm]')?.click();
      await settle();
    };
    return { ...ui, box, tick, choose, dialog, confirm };
  }

  it('offered for the pending domain, off by default: Start sends no switch and asks nothing', async () => {
    const ui = await previewed();
    expect(ui.box.closest('div')?.hidden).toBe(false);
    expect(ui.box.checked).toBe(false);
    expect(ui.box.closest('div')?.textContent).toBe('domSwitchNs:1');
    expect(ui.rows()[0]).toBe('p.comdomNewdomZone_ns_pending:Main|ada.ns, bob.ns');
    ui.start.click();
    await settle();
    expect(ui.dialog()).toBeNull();
    expect(created).toEqual([
      { type: 'JOB_CREATE', kind: 'domains', inputs: ['p.com', 'x.com', 'a.com'], account: 's1' },
    ]);
  });

  it('ticked: the row names Namecheap; Start warns about the switch, then sends it', async () => {
    const ui = await previewed();
    ui.tick();
    expect(ui.rows()[0]).toBe('p.comdomNewdomZone_ns_switch:Main|ada.ns, bob.ns|Reg');
    ui.start.click();
    await settle();
    expect(ui.dialog()?.textContent).toContain('domWarnNsIntro:1');
    expect(ui.dialog()?.textContent).toContain('domWarnNsRecords');
    // ADR-0018: the records are copied by the job, so the "copy them yourself" warning is not there.
    expect(ui.dialog()?.textContent).not.toContain('domWarnRecords');
    ui.dialog()?.querySelector<HTMLButtonElement>('[data-confirm]')?.click();
    await settle();
    expect(created).toEqual([
      { type: 'JOB_CREATE', kind: 'domains', inputs: ['p.com', 'x.com', 'a.com'], account: 's1', switchNs: true },
    ]);
  });

  it('with "Add to Cloudflare" the new domain counts too, in the one Cloudflare dialog', async () => {
    const ui = await previewed();
    ui.choose('c1 acc1');
    expect(ui.box.closest('div')?.textContent).toBe('domSwitchNs:2');
    ui.tick();
    expect(ui.rows()[1]).toBe('x.comdomNewdomZone_create_switch:Main · A|Reg');
    ui.start.click();
    await settle();
    expect(ui.dialog()?.textContent).toContain('domWarnIntro:1');
    expect(ui.dialog()?.textContent).toContain('domWarnNsCount:2');
    ui.dialog()?.querySelector<HTMLButtonElement>('[data-confirm]')?.click();
    await settle();
    expect(created).toEqual([
      {
        type: 'JOB_CREATE',
        kind: 'domains',
        inputs: ['p.com', 'x.com', 'a.com'],
        account: 's1',
        createZone: { connectionId: 'c1', accountId: 'acc1' },
        switchNs: true,
      },
    ]);
  });

  it('nothing to switch: no box; an account whose list failed is named', async () => {
    const ui = await mount();
    ui.type('a.com');
    ui.preview().click();
    await settle();
    previews[0]?.resolve({
      data: { properties: 0, domains: [row('a.com')], registrarFailed: [{ label: 'Old', error: '1011102 bad' }] },
    });
    await settle();
    expect(ui.root.querySelector<HTMLInputElement>('#dom-switch-ns')?.closest('div')?.hidden).toBe(true);
    const warn = [...ui.root.querySelectorAll<HTMLElement>('.warning')].find((w) => !w.hidden);
    expect(warn?.textContent).toBe('domNcFailed:Old (1011102 bad)');
  });

  it('a new preview starts unticked again', async () => {
    const ui = await previewed();
    ui.tick();
    ui.type('p.com');
    ui.preview().click();
    await settle();
    previews[1]?.resolve({
      data: {
        properties: 0,
        domains: [nc({ ...row('p.com', false, 'ns_pending'), nameServers: ['ada.ns', 'bob.ns'] })],
      },
    });
    await settle();
    expect(ui.box.closest('div')?.hidden).toBe(false);
    expect(ui.box.checked).toBe(false);
  });

  it('unticked behind the dialog: confirming starts nothing', async () => {
    const ui = await previewed();
    ui.tick();
    ui.start.click();
    await settle();
    ui.box.checked = false;
    ui.box.dispatchEvent(new Event('change'));
    ui.dialog()?.querySelector<HTMLButtonElement>('[data-confirm]')?.click();
    await settle();
    expect(created).toEqual([]);
  });
});

describe('domainsToStart (FR-DOM-2)', () => {
  it('owned domains always go in; new ones only while the account has room', () => {
    const list = [row('a.com'), row('b.com', true), row('c.com'), row('d.com', true)];
    expect(domainsToStart(list, 0)).toEqual({ take: ['a.com', 'b.com', 'c.com', 'd.com'], left: 0 });
    expect(domainsToStart(list, 999)).toEqual({ take: ['a.com', 'b.com', 'd.com'], left: 1 });
    expect(domainsToStart(list, 1200)).toEqual({ take: ['b.com', 'd.com'], left: 2 });
  });
});
