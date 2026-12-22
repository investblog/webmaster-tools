import 'fake-indexeddb/auto';
import {
  CF_ACCOUNT_CONNECTED,
  CF_KEY_NEEDS_EMAIL,
  CF_KEY_REJECTED,
  CF_TOKEN_LEFT,
  type CloudflareList,
  type GoogleStatus,
  isAllowedSender,
  type NamecheapList,
  NC_NEEDS_IP,
  NC_REFUSED,
  WRONG_ACCOUNT,
} from '@shared/messaging';
import { SCOPES } from '@shared/oauth';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { connectionFor, handleAuth, serialAuth, zoneTargets } from '@/background/auth-api';
import { Engine } from '@/background/engine';
import { BlockedError, HttpError, TransientError } from '@/background/errors';
import { type JobStore, openStore, StorageFullError } from '@/background/store';
import { memoryHold, Vault as RealVault, type Vault } from '@/background/vault';
import { CloudflareClient } from '@/providers/cloudflare/client';
import { CloudflareConnections } from '@/providers/cloudflare/connections';
import { GoogleAccounts } from '@/providers/google/api/auth';
import { NamecheapClient } from '@/providers/namecheap/client';
import { NamecheapConnections } from '@/providers/namecheap/connections';
import { newKdf, newVaultId, randomBytes, toBase64, unwrapDek, wrapDek } from '@/shared/vault/crypto';

let store: JobStore;
let factory: IDBFactory;
let clientId: string | undefined;
let revokes: string[];
/** The Google account the next sign-in lands on. */
let signsInAs: string;
/** When set, revoke and Cloudflare verify wait for it — to hold a request in flight. */
let gate: Promise<void> | null;

const idToken = (claims: object) => `h.${btoa(JSON.stringify(claims)).replace(/=+$/, '')}.s`;

const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input);
  if (url.endsWith('/revoke')) {
    revokes.push(new URLSearchParams(init?.body as URLSearchParams | undefined).get('token') ?? '');
    await gate;
    return new Response('');
  }
  const sub = signsInAs;
  return new Response(
    JSON.stringify({
      access_token: `a-${sub}`,
      expires_in: 3600,
      refresh_token: `r-${sub}`,
      scope: SCOPES.join(' '),
      id_token: idToken({ sub, email: `${sub}@x.com` }),
    }),
  );
}) as typeof fetch;

let cfStatus: string;
/** Cloudflare token id per token value, and the zones the token sees. */
const cfIds: Record<string, string> = { tok: 'id1', tok2: 'id2', nozones: 'id3' };
const cfFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const token = new Headers(init?.headers).get('Authorization')?.replace('Bearer ', '') ?? '';
  const path = new URL(String(input)).pathname;
  if (path.endsWith('/zones')) {
    const result = token === 'nozones' ? [] : [{ id: 'z', name: 'a.com', account: { id: 'a', name: `Acc ${token}` } }];
    return new Response(JSON.stringify({ success: true, errors: [], result }));
  }
  await gate;
  const id = cfIds[token] ?? 'idx';
  return new Response(JSON.stringify({ success: true, errors: [], result: { id, status: cfStatus } }));
}) as typeof fetch;

function hold(): () => void {
  let open!: () => void;
  gate = new Promise((r) => {
    open = r;
  });
  return open;
}

beforeEach(async () => {
  cfStatus = 'active';
  factory = new IDBFactory();
  store = await openStore(factory);
  clientId = undefined;
  revokes = [];
  signsInAs = 's1';
  gate = null;
  local = {};
  ncGranted = true;
  ncIp = '203.0.113.7';
  ncXml = ncList(98);
  ncBodies = [];
});
afterEach(() => store.close());

/** `publisher`: this build has the publisher's client (FR-AUTH-1b); without it only an own client signs in. */
function deps(changed = vi.fn(), publisher: 'chrome' | null = null) {
  return {
    google: new GoogleAccounts({ secrets: store.secrets, clientId: async () => clientId, publisher, fetch: fetchImpl }),
    cf: new CloudflareClient(cfFetch),
    cfConnections: new CloudflareConnections(store.secrets),
    store,
    now: () => 1000,
    setClientId: async (id: string | null) => {
      clientId = id ?? undefined;
    },
    changed,
    settings: settingsArea,
    nc: new NamecheapClient(async () => ncGranted, ncFetch),
    ncConnections: new NamecheapConnections(store.secrets),
  };
}

/** FR-SET-3c: Namecheap as the fake fetch answers it — the API's XML, and the trace's `ip=`. */
let ncGranted = true;
let ncIp: string | null = '203.0.113.7';
let ncXml = '';
let ncBodies: string[] = [];
const ncList = (total: number) =>
  `<?xml version="1.0" encoding="utf-8"?><ApiResponse Status="OK" xmlns="http://api.namecheap.com/xml.response"><Errors /><CommandResponse Type="namecheap.domains.getList"><DomainGetListResult><Domain ID="1" Name="a.com" IsOurDNS="true" /></DomainGetListResult><Paging><TotalItems>${total}</TotalItems><CurrentPage>1</CurrentPage><PageSize>100</PageSize></Paging></CommandResponse></ApiResponse>`;
const ncError = (code: string, text: string) =>
  `<?xml version="1.0" encoding="utf-8"?><ApiResponse Status="ERROR" xmlns="http://api.namecheap.com/xml.response"><Errors><Error Number="${code}">${text}</Error></Errors></ApiResponse>`;
const ncFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input);
  if (url.endsWith('/cdn-cgi/trace')) return new Response(ncIp ? `fl=1\nh=api.namecheap.com\nip=${ncIp}\n` : 'h=x\n');
  ncBodies.push(`${url} ${String(init?.body)}`);
  return new Response(ncXml);
}) as typeof fetch;

/** storage.local as the background's settings area sees it. */
let local: Record<string, unknown>;
const settingsArea = {
  get: async (key: string) => (key in local ? { [key]: local[key] } : {}),
  set: async (items: Record<string, unknown>) => {
    Object.assign(local, items);
  },
};

const complete = (account?: string) =>
  ({
    type: 'AUTH_COMPLETE',
    code: 'x',
    verifier: 'v',
    redirectUri: 'https://r/',
    account,
    client: clientId ?? null,
  }) as const;
const subs = (s: unknown) => (s as GoogleStatus).accounts.map((a) => [a.sub, a.signedIn]);
/** A job bound to a Google account (FR-AUTH-7). */
const bound = (sub: string) => ({ google: { sub, email: `${sub}@x.com` } });

describe('handleAuth — Google accounts (ADR-0004)', () => {
  it('saving a different client ID signs every account out (refresh tokens belong to the old client)', async () => {
    const d = deps();
    await handleAuth({ type: 'AUTH_SET_CLIENT', clientId: ' c1 ' }, d);
    expect(clientId).toBe('c1');
    await handleAuth(complete(), d);
    signsInAs = 's2';
    await handleAuth(complete(), d);
    expect(subs(await handleAuth({ type: 'AUTH_SET_CLIENT', clientId: 'c1' }, d))).toEqual([
      ['s1', true],
      ['s2', true],
    ]);
    expect(await handleAuth({ type: 'AUTH_SET_CLIENT', clientId: 'c2' }, d)).toMatchObject({
      accounts: [],
      clientId: 'c2',
    });
    expect(revokes.sort()).toEqual(['r-s1', 'r-s2']);
  });

  it('the built-in client → an own one is a client change too: every account is signed out (FR-AUTH-6)', async () => {
    const d = deps(vi.fn(), 'chrome');
    await handleAuth(complete(), d);
    expect(subs(await handleAuth({ type: 'AUTH_STATUS' }, d))).toEqual([['s1', true]]);
    expect(await handleAuth({ type: 'AUTH_SET_CLIENT', clientId: 'c1' }, d)).toMatchObject({
      accounts: [],
      clientId: 'c1',
    });
    expect(revokes).toEqual(['r-s1']);
  });

  it('back to the built-in client: own ID and secret gone, every account signed out, its jobs parked', async () => {
    const changed = vi.fn();
    const d = deps(changed, 'chrome');
    await handleAuth({ type: 'AUTH_SET_CLIENT', clientId: 'c1', clientSecret: 'sec' }, d);
    await handleAuth(complete(), d);
    const job = await store.createJob('domains', ['a.com'], bound('s1'), 1000);
    const r = await handleAuth({ type: 'AUTH_RESET_CLIENT' }, d);
    expect(r).toMatchObject({ clientId: null, hasClientSecret: false, accounts: [], publisher: 'chrome' });
    expect(clientId).toBeUndefined();
    expect(await d.google.clientSecret()).toBeUndefined();
    expect(revokes).toEqual(['r-s1']);
    expect((await store.getItems(job.id))[0]?.status).toBe('blocked_google');
    expect(changed).toHaveBeenCalled();
  });

  it("a new client ID without a new secret drops the old client's secret", async () => {
    const d = deps();
    await handleAuth({ type: 'AUTH_SET_CLIENT', clientId: 'c1', clientSecret: 's1' }, d);
    expect(await handleAuth({ type: 'AUTH_SET_CLIENT', clientId: 'c2' }, d)).toMatchObject({
      clientId: 'c2',
      hasClientSecret: false,
    });
    expect(await handleAuth({ type: 'AUTH_SET_CLIENT', clientId: 'c3', clientSecret: 's3' }, d)).toMatchObject({
      hasClientSecret: true,
    });
  });

  it('sign-out of A parks only A’s domain and sitemap items; B, indexing and running steps stay', async () => {
    clientId = 'c';
    const d = deps();
    await handleAuth(complete(), d);
    signsInAs = 's2';
    await handleAuth(complete(), d);
    const ofA = await store.createJob('domains', ['a.com', 'b.com'], bound('s1'), 1000);
    const ofB = await store.createJob('sitemaps', ['x'], bound('s2'), 1000);
    const indexing = await store.createJob('indexing', ['https://a.com/'], {}, 1000);
    const [a, b] = await store.getItems(ofA.id);
    if (!a || !b) throw new Error('items missing');
    const lease = await store.claim(b.id, 1000, 120_000);
    expect(lease).not.toBeNull();
    const changed = vi.fn();
    const out = await handleAuth({ type: 'AUTH_SIGN_OUT', account: 's1' }, { ...d, changed });
    expect(out).toMatchObject({ revoked: true });
    expect(subs(out)).toEqual([['s2', true]]);
    expect(revokes).toEqual(['r-s1']);
    expect((await store.getItem(a.id))?.status).toBe('blocked_google');
    expect((await store.getItem(b.id))?.status).toBe('queued');
    expect((await store.getItems(ofB.id))[0]?.status).toBe('queued');
    expect((await store.getItems(indexing.id))[0]?.status).toBe('queued');
    expect(changed).toHaveBeenCalled();
  });

  it('after sign-out and sign-in to the same account a waiting item keeps its own status and schedule', async () => {
    clientId = 'c';
    const d = deps();
    await handleAuth(complete(), d);
    const job = await store.createJob('domains', ['a.com'], bound('s1'), 1000);
    const item = (await store.getItems(job.id))[0];
    if (!item) throw new Error('item missing');
    const lease = await store.claim(item.id, 1000, 120_000);
    if (!lease) throw new Error('not claimed');
    const dnsCheckAt = 1000 + 3_600_000;
    await store.commit(item.id, lease, { status: 'waiting_dns', step: 'wait_dns', nextAttemptAt: dnsCheckAt }, 1000);
    await handleAuth({ type: 'AUTH_SIGN_OUT', account: 's1' }, d);
    expect((await store.getItem(item.id))?.status).toBe('blocked_google');
    // Signing in to another account does not release A's job.
    signsInAs = 's2';
    await handleAuth(complete(), d);
    expect((await store.getItem(item.id))?.status).toBe('blocked_google');
    signsInAs = 's1';
    await handleAuth(complete(), d);
    const back = await store.getItem(item.id);
    expect(back).toMatchObject({ status: 'waiting_dns', step: 'wait_dns', nextAttemptAt: dnsCheckAt });
    expect(back?.resume).toBeUndefined();
  });

  it('signing in again to A that lands on B is refused: B is not added, A’s jobs stay parked', async () => {
    clientId = 'c';
    const d = deps();
    await handleAuth(complete(), d);
    const job = await store.createJob('sitemaps', ['x'], bound('s1'), 1000);
    await store.blockGoogle('s1', 1000);
    signsInAs = 's2';
    await expect(handleAuth(complete('s1'), d)).rejects.toThrow(WRONG_ACCOUNT);
    expect(subs(await handleAuth({ type: 'AUTH_STATUS' }, d))).toEqual([['s1', true]]);
    expect((await store.getItems(job.id))[0]?.status).toBe('blocked_google');
  });

  it('labels: set, trimmed; empty refused', async () => {
    clientId = 'c';
    const d = deps();
    await handleAuth(complete(), d);
    const s = (await handleAuth({ type: 'AUTH_GOOGLE_LABEL', account: 's1', label: ' Main ' }, d)) as GoogleStatus;
    expect(s.accounts[0]).toMatchObject({ label: 'Main', email: 's1@x.com' });
    await expect(handleAuth({ type: 'AUTH_GOOGLE_LABEL', account: 's1', label: ' ' }, d)).rejects.toThrow();
    await expect(handleAuth({ type: 'AUTH_GOOGLE_LABEL', account: 'nobody', label: 'x' }, d)).rejects.toThrow();
  });

  it('an empty client ID is refused', async () => {
    await expect(handleAuth({ type: 'AUTH_SET_CLIENT', clientId: '  ' }, deps())).rejects.toThrow();
  });

  it('client secret: undefined keeps, empty string removes', async () => {
    const d = deps();
    await handleAuth({ type: 'AUTH_SET_CLIENT', clientId: 'c', clientSecret: 's' }, d);
    expect(await handleAuth({ type: 'AUTH_SET_CLIENT', clientId: 'c' }, d)).toMatchObject({ hasClientSecret: true });
    expect(await handleAuth({ type: 'AUTH_SET_CLIENT', clientId: 'c', clientSecret: '' }, d)).toMatchObject({
      hasClientSecret: false,
    });
  });

  it('sign-in releases that account’s blocked_google items and wakes the engine', async () => {
    const job = await store.createJob('domains', ['a.com'], bound('s1'), 1000);
    await new Engine(
      store,
      {
        domains: async () => {
          throw new BlockedError('blocked_google');
        },
      },
      { now: () => 1000 },
    ).tick();
    const changed = vi.fn();
    clientId = 'c';
    await handleAuth(complete(), deps(changed));
    expect((await store.getItems(job.id))[0]?.status).toBe('working');
    expect(changed).toHaveBeenCalledOnce();
  });
});

describe('Cloudflare connections (FR-SET-3/5, ADR-0004)', () => {
  it('a verified token is kept in IndexedDB under its id; the panel never sees the token', async () => {
    const d = deps();
    const r = await handleAuth({ type: 'AUTH_CF_SAVE', token: ' tok ' }, d);
    expect(r).toEqual({
      connections: [{ id: 'id1', label: 'Acc tok', accountId: undefined, account: 'a', addedAt: 1000 }],
    });
    expect(JSON.stringify(r)).not.toContain('"tok"');
    // A worker or browser restart: the database is closed and opened again.
    store.close();
    store = await openStore(factory);
    expect(await new CloudflareConnections(store.secrets).get('id1')).toMatchObject({ token: 'tok' });
    expect(await handleAuth({ type: 'AUTH_CF_LIST' }, deps())).toEqual(r);
  });

  it('several connections, labelled, oldest first; the same token again updates its connection', async () => {
    let clock = 0;
    const d = { ...deps(), now: () => ++clock };
    await handleAuth({ type: 'AUTH_CF_SAVE', token: 'tok', label: 'Main' }, d);
    await handleAuth({ type: 'AUTH_CF_SAVE', token: 'nozones' }, d);
    await handleAuth({ type: 'AUTH_CF_SAVE', token: 'tok2', accountId: ' acc ' }, d);
    const again = (await handleAuth({ type: 'AUTH_CF_SAVE', token: 'tok' }, d)) as CloudflareList;
    expect(again.connections.map((c) => [c.id, c.label, c.accountId])).toEqual([
      ['id1', 'Main', undefined],
      ['id3', 'Cloudflare 2', undefined],
      ['id2', 'Acc tok2', 'acc'],
    ]);
    const renamed = (await handleAuth({ type: 'AUTH_CF_LABEL', id: 'id3', label: ' Spare ' }, d)) as CloudflareList;
    expect(renamed.connections[1]?.label).toBe('Spare');
    await expect(handleAuth({ type: 'AUTH_CF_LABEL', id: 'id3', label: ' ' }, d)).rejects.toThrow();
  });

  it('an inactive token is refused and nothing is kept', async () => {
    cfStatus = 'expired';
    const d = deps();
    await expect(handleAuth({ type: 'AUTH_CF_SAVE', token: 'tok' }, d)).rejects.toThrow(/expired/);
    expect(await handleAuth({ type: 'AUTH_CF_LIST' }, d)).toEqual({ connections: [] });
  });

  it('saving a token releases blocked_cf items and resets zone lists; remove deletes the token', async () => {
    const job = await store.createJob('domains', ['a.com'], {}, 1000);
    await new Engine(
      store,
      {
        domains: async () => {
          throw new BlockedError('blocked_cf');
        },
      },
      { now: () => 1000 },
    ).tick();
    const changed = vi.fn();
    const cfChanged = vi.fn();
    const d = { ...deps(changed), cfChanged };
    await handleAuth({ type: 'AUTH_CF_SAVE', token: 'tok', accountId: 'acc' }, d);
    expect((await store.getItems(job.id))[0]?.status).toBe('working');
    expect(changed).toHaveBeenCalledOnce();
    expect(await handleAuth({ type: 'AUTH_CF_REMOVE', id: 'id1' }, d)).toEqual({ connections: [] });
    expect(await store.secrets.get('cf:id1')).toBeUndefined();
    expect(cfChanged).toHaveBeenCalledTimes(2);
  });
});

describe('backup export and import (FR-SET-6, ADR-0011)', () => {
  const PASSWORD = 'correct horse';
  const settings = {
    sitemapTemplate: 'https://{domain}/map.xml',
    indexPauseMinSec: 5,
    indexPauseMaxSec: 9,
    dnsWaitHours: 10,
  };

  /** A full install: client with secret, two Cloudflare connections, a Google account, settings. */
  async function source() {
    const d = deps();
    await handleAuth({ type: 'AUTH_SET_CLIENT', clientId: 'c1', clientSecret: 'sec' }, d);
    await handleAuth(complete(), d);
    await handleAuth({ type: 'AUTH_CF_SAVE', token: 'tok', label: 'Main' }, d);
    await handleAuth({ type: 'AUTH_CF_SAVE', token: 'tok2', accountId: 'acc' }, d);
    await handleAuth({ type: 'AUTH_NC_SAVE', user: 'NcUser', key: 'nckey1234', label: 'Reg' }, d);
    local.jobSettings = settings;
    const { file } = (await handleAuth({ type: 'AUTH_EXPORT', password: PASSWORD }, d)) as { file: string };
    return file;
  }

  /** A fresh install (new database, empty storage.local). */
  async function fresh() {
    store.close();
    factory = new IDBFactory();
    store = await openStore(factory);
    clientId = undefined;
    local = {};
  }

  it('the file holds no secret in the clear; a fresh install gets client, connections and settings — no Google account', async () => {
    const file = await source();
    // Outside: only the envelope; `data` is base64, not JSON in the clear.
    const { data, ...outside } = JSON.parse(file);
    expect(data).toMatch(/^[A-Za-z0-9+/]+=*$/);
    // Salt and IV are random base64 and may hold any short word ('c1' did): checked for shape, not words.
    expect(Buffer.from(outside.kdf.salt, 'base64')).toHaveLength(16);
    expect(Buffer.from(outside.cipher.iv, 'base64')).toHaveLength(12);
    const fixed = { ...outside, kdf: { ...outside.kdf, salt: '' }, cipher: { ...outside.cipher, iv: '' } };
    for (const secret of ['sec', 'r-s1', 'tok', 'Main', 'map.xml', 'c1', 'nckey1234', 'NcUser'])
      expect(JSON.stringify(fixed)).not.toContain(secret);
    await fresh();
    const changed = vi.fn();
    const cfChanged = vi.fn();
    const ncChanged = vi.fn();
    const d = { ...deps(changed), cfChanged, ncChanged };
    ncBodies = [];
    const r = await handleAuth({ type: 'AUTH_IMPORT', file, password: PASSWORD }, d);
    expect(r).toEqual({ client: 'imported', cfAdded: 2, cfSkipped: 0, ncAdded: 1, ncSkipped: 0, settings: 'imported' });
    // FR-SET-3c: the Namecheap connection comes back whole, and Namecheap is not asked.
    expect(await d.ncConnections.list()).toEqual([
      { id: 'ncuser', user: 'NcUser', key: 'nckey1234', label: 'Reg', clientIp: '203.0.113.7', addedAt: 1000 },
    ]);
    expect(ncBodies).toEqual([]);
    expect(ncChanged).toHaveBeenCalledOnce();
    expect(clientId).toBe('c1');
    expect(await d.google.clientSecret()).toBe('sec');
    expect((await d.google.status()).accounts).toEqual([]);
    const cf = await d.cfConnections.list();
    expect(cf.map((c) => [c.id, c.label, c.token, c.accountId])).toEqual([
      ['id1', 'Main', 'tok', undefined],
      ['id2', 'Acc tok2', 'tok2', 'acc'],
    ]);
    expect(cf.every((c) => c.zonesAccount === undefined)).toBe(true);
    expect(local.jobSettings).toEqual(settings);
    expect(cfChanged).toHaveBeenCalledOnce();
  });

  it('merges: another client stays and no one is signed out; a connection already here is skipped', async () => {
    const file = await source();
    await fresh();
    const d = deps();
    await handleAuth({ type: 'AUTH_SET_CLIENT', clientId: 'c2', clientSecret: 'other' }, d);
    signsInAs = 's9';
    await handleAuth(complete(), d);
    await handleAuth({ type: 'AUTH_CF_SAVE', token: 'tok', label: 'Mine' }, d);
    revokes = [];
    const r = await handleAuth({ type: 'AUTH_IMPORT', file, password: PASSWORD }, d);
    expect(r).toEqual({
      client: 'other_kept',
      cfAdded: 1,
      cfSkipped: 1,
      ncAdded: 1,
      ncSkipped: 0,
      settings: 'imported',
    });
    expect(clientId).toBe('c2');
    expect(await d.google.clientSecret()).toBe('other');
    expect(subs(await d.google.status())).toEqual([['s9', true]]);
    expect(revokes).toEqual([]);
    expect((await d.cfConnections.get('id1'))?.label).toBe('Mine');
  });

  it('on the built-in client with accounts signed in, the file’s client is not taken: no one is signed out', async () => {
    const file = await source();
    await fresh();
    const d = deps(vi.fn(), 'chrome');
    await handleAuth(complete(), d);
    revokes = [];
    const r = await handleAuth({ type: 'AUTH_IMPORT', file, password: PASSWORD }, d);
    expect(r).toMatchObject({ client: 'other_kept' });
    expect(clientId).toBeUndefined();
    expect(await d.google.clientSecret()).toBeUndefined();
    expect(subs(await d.google.status())).toEqual([['s1', true]]);
    expect(revokes).toEqual([]);
  });

  it('the same client gets its missing secret; with one already, it is kept', async () => {
    const file = await source();
    await fresh();
    const d = deps();
    await handleAuth({ type: 'AUTH_SET_CLIENT', clientId: 'c1' }, d);
    expect(await handleAuth({ type: 'AUTH_IMPORT', file, password: PASSWORD }, d)).toMatchObject({
      client: 'secret_added',
    });
    expect(await d.google.clientSecret()).toBe('sec');
    await handleAuth({ type: 'AUTH_SET_CLIENT', clientId: 'c1', clientSecret: 'newer' }, d);
    expect(await handleAuth({ type: 'AUTH_IMPORT', file, password: PASSWORD }, d)).toMatchObject({
      client: 'same',
      cfAdded: 0,
      cfSkipped: 2,
    });
    expect(await d.google.clientSecret()).toBe('newer');
  });

  it('a connection twice in a file is added once', async () => {
    const backup = await import('@shared/backup');
    const conn = { id: 'id7', label: 'Twice', token: 't7', addedAt: 5 };
    const file = await backup.encryptBackup(
      { version: 1, exportedAt: 1, cloudflare: [conn, { ...conn, label: 'Again' }], settings },
      PASSWORD,
    );
    const d = deps();
    expect(await handleAuth({ type: 'AUTH_IMPORT', file, password: PASSWORD }, d)).toMatchObject({
      cfAdded: 1,
      cfSkipped: 0,
    });
    expect((await d.cfConnections.list()).map((c) => c.label)).toEqual(['Again']);
  });

  it('an import releases blocked_cf items', async () => {
    const file = await source();
    await fresh();
    const job = await store.createJob('domains', ['a.com'], {}, 1000);
    await new Engine(
      store,
      {
        domains: async () => {
          throw new BlockedError('blocked_cf');
        },
      },
      { now: () => 1000 },
    ).tick();
    const changed = vi.fn();
    // The release fails after the connections were written: importing again finishes it.
    const unblock = vi.spyOn(store, 'unblock').mockRejectedValueOnce(new Error('disk'));
    await expect(handleAuth({ type: 'AUTH_IMPORT', file, password: PASSWORD }, deps(changed))).rejects.toThrow('disk');
    expect((await store.getItems(job.id))[0]?.status).toBe('blocked_cf');
    unblock.mockRestore();
    expect(await handleAuth({ type: 'AUTH_IMPORT', file, password: PASSWORD }, deps(changed))).toMatchObject({
      cfAdded: 0,
      cfSkipped: 2,
    });
    expect((await store.getItems(job.id))[0]?.status).toBe('working');
    expect(changed).toHaveBeenCalledOnce();
  });

  it('settings that fail the check are not imported; the current ones stay', async () => {
    const d = deps();
    local.jobSettings = { ...settings, indexPauseMinSec: 0 }; // invalid: export writes the defaults
    const { file } = (await handleAuth({ type: 'AUTH_EXPORT', password: PASSWORD }, d)) as { file: string };
    const decoded = await import('@shared/backup').then((b) => b.decryptBackup(file, PASSWORD));
    expect(decoded.settings.indexPauseMinSec).toBe(20);
    expect(decoded.google).toBeUndefined();
    // A file whose settings are broken (made by hand or by a future version).
    const odd = await import('@shared/backup').then((b) =>
      b.encryptBackup({ ...decoded, settings: { ...settings, sitemapTemplate: 'no domain' } }, PASSWORD),
    );
    local.jobSettings = settings;
    expect(await handleAuth({ type: 'AUTH_IMPORT', file: odd, password: PASSWORD }, d)).toEqual({
      client: 'none',
      cfAdded: 0,
      cfSkipped: 0,
      ncAdded: 0,
      ncSkipped: 0,
      settings: 'invalid',
    });
    expect(local.jobSettings).toEqual(settings);
  });

  it('FR-VAULT-8: a real vault round-trips through the file and opens with its own key', async () => {
    const real = () => {
      const m = new Map<string, unknown>();
      return new RealVault({
        secrets: {
          get: async <T>(k: string) => m.get(k) as T | undefined,
          set: async (k, v) => void m.set(k, v),
          delete: async (k) => void m.delete(k),
        },
        hold: memoryHold(),
        now: () => 1000,
      });
    };
    const from = real();
    const kek = randomBytes(32);
    const dek = randomBytes(32);
    const id = newVaultId();
    await from.create(id, await wrapDek(kek, dek, id, newKdf()), toBase64(dek));
    await from.save({ key: 'cf:acc1', name: 'Main', login: 'me@x.com', password: 'p4ss' });
    const { file } = (await handleAuth({ type: 'AUTH_EXPORT', password: PASSWORD }, { ...deps(), vault: from })) as {
      file: string;
    };
    const to = real();
    const r = await handleAuth({ type: 'AUTH_IMPORT', file, password: PASSWORD }, { ...deps(), vault: to });
    expect(r).toMatchObject({ vault: 'imported' });
    const { vaultId, wrapper, ticket } = await to.begin();
    await to.unlock(ticket, toBase64(await unwrapDek(kek, wrapper, vaultId)));
    expect(await to.secret('cf:acc1', 'password')).toBe('p4ss');
  });

  it('FR-VAULT-8: the vault goes into the file as stored and is added only where none is', async () => {
    const container = { format: 'webmaster-tools-vault', v: 1, vaultId: 'v'.repeat(22), sealed: 'x' };
    const from = { exportContainer: vi.fn(async () => container), importContainer: vi.fn() } as unknown as Vault;
    const { file } = (await handleAuth({ type: 'AUTH_EXPORT', password: PASSWORD }, { ...deps(), vault: from })) as {
      file: string;
    };
    expect(file).not.toContain('webmaster-tools-vault'); // inside the file's own encryption
    const importContainer = vi.fn(async (_: unknown) => 'kept' as const);
    const to = { exportContainer: vi.fn(), importContainer } as unknown as Vault;
    const r = await handleAuth({ type: 'AUTH_IMPORT', file, password: PASSWORD }, { ...deps(), vault: to });
    expect(importContainer).toHaveBeenCalledWith(container);
    expect(r).toMatchObject({ vault: 'kept' });
    // A file without a vault says nothing about it.
    const plain = (await handleAuth({ type: 'AUTH_EXPORT', password: PASSWORD }, deps())) as { file: string };
    expect(
      await handleAuth({ type: 'AUTH_IMPORT', file: plain.file, password: PASSWORD }, { ...deps(), vault: to }),
    ).not.toHaveProperty('vault');
  });

  it('a wrong password changes nothing', async () => {
    const file = await source();
    await fresh();
    const d = deps();
    await expect(handleAuth({ type: 'AUTH_IMPORT', file, password: 'wrong password' }, d)).rejects.toThrow(
      'backup_wrong_password',
    );
    expect(clientId).toBeUndefined();
    expect(await d.cfConnections.list()).toEqual([]);
    expect(local).toEqual({});
  });
});

describe('Cloudflare Global API Key (FR-SET-3a, ADR-0005)', () => {
  const KEY = `cfk_${'K3y'.repeat(14)}`;
  const EMAIL = 'owner@example.com';
  let accounts: { id: string; name: string }[];
  let calls: { method: string; path: string }[];
  let deleteFails: boolean;
  let saveFails: boolean;
  /** Per account: a reply to the token POST instead of a good one, or 'fail'. */
  let postReply: Record<string, unknown>;
  /** Accounts of the zones a plain token sees (ADR-0005 p. 8). */
  let zonesOf: Record<string, string[]>;
  /** ADR-0007: the permission groups an account lists; null — the list is refused (404). */
  let groups: { id: string; name: string }[] | null;
  const HEX40 = '0123456789abcdef'.repeat(2) + '01234567';

  const keyFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(String(input)).pathname.replace('/client/v4', '');
    const method = init?.method ?? 'GET';
    calls.push({ method, path });
    const h = new Headers(init?.headers);
    const ok = (result: unknown) => new Response(JSON.stringify({ success: true, errors: [], result }));
    // A legacy token that is 40 lowercase hex, like a legacy key (FR-SET-3a).
    if (h.get('Authorization') === `Bearer ${HEX40}` && path === '/user/tokens/verify')
      return ok({ id: 'hex-tok', status: 'active' });
    // Zones a Bearer token sees: an account token its own account, others as `zonesOf` says.
    if (path === '/zones') {
      const bearer = h.get('Authorization')?.replace('Bearer ', '') ?? '';
      const own = bearer.match(/^cfat_value_(.+)$/)?.[1];
      const accs = own ? [own] : (zonesOf[bearer] ?? []);
      return ok(accs.map((a, i) => ({ id: `z${i}`, name: `z${i}.com`, account: { id: a, name: a } })));
    }
    if (h.get('X-Auth-Key') !== KEY || h.get('X-Auth-Email') !== EMAIL)
      return new Response(JSON.stringify({ success: false, errors: [{ code: 9103, message: 'Unknown X-Auth-Key' }] }), {
        status: 403,
      });
    if (path === '/accounts') return ok(accounts);
    if (path.endsWith('/tokens/permission_groups') && groups) return ok(groups);
    const made = path.match(/^\/accounts\/([^/]+)\/tokens$/);
    if (made && method === 'POST') {
      const custom = postReply[made[1] as string];
      if (custom === 'fail') return new Response('{"success":false,"errors":[{"code":1000}]}', { status: 500 });
      return ok(custom ?? { id: `tok-${made[1]}`, value: `cfat_value_${made[1]}` });
    }
    if (method === 'DELETE') return deleteFails ? new Response('{"success":false}', { status: 500 }) : ok({ id: 'x' });
    return new Response('{}', { status: 404 });
  }) as typeof fetch;

  function keyDeps() {
    const d = deps();
    const cfConnections = new CloudflareConnections(store.secrets);
    const save = cfConnections.save.bind(cfConnections);
    cfConnections.save = async (c) => {
      if (saveFails) throw new Error('disk full');
      return save(c);
    };
    return { ...d, cf: new CloudflareClient(keyFetch), cfConnections };
  }
  const withKey = (extra: object = {}) =>
    ({ type: 'AUTH_CF_SAVE', token: ` ${KEY} `, email: ` ${EMAIL} `, ...extra }) as const;

  beforeEach(() => {
    accounts = [{ id: 'acc1', name: 'Main account' }];
    calls = [];
    deleteFails = false;
    saveFails = false;
    postReply = {};
    zonesOf = {};
    groups = null;
  });

  it('one account: a token is made and kept, labelled by the account; the key and e-mail are kept nowhere', async () => {
    const r = (await handleAuth(withKey(), keyDeps())) as CloudflareList;
    expect(r.connections).toEqual([
      expect.objectContaining({ id: 'tok-acc1', label: 'Main account', accountId: 'acc1' }),
    ]);
    expect(await store.secrets.get('cf:tok-acc1')).toMatchObject({ token: 'cfat_value_acc1', accountId: 'acc1' });
    const everything = JSON.stringify(await store.secrets.values(''));
    expect(everything).not.toContain(KEY);
    expect(everything).not.toContain(EMAIL);
    expect(JSON.stringify(r)).not.toContain(KEY);
    expect(JSON.stringify(r)).not.toContain('cfat_value_acc1');
  });

  it('ADR-0007: the token gets Zone Edit when the account lists it; without it the panel is told', async () => {
    groups = [{ id: 'zw', name: 'Zone Write' }];
    const r = (await handleAuth(withKey(), keyDeps())) as CloudflareList;
    expect(r.noZoneEdit).toBeUndefined();

    groups = null;
    accounts = [{ id: 'acc2', name: 'Second' }];
    const r2 = (await handleAuth(withKey(), keyDeps())) as CloudflareList;
    expect(r2.noZoneEdit).toEqual(['Second']);
    expect(await store.secrets.get('cf:tok-acc2')).toMatchObject({ accountId: 'acc2' }); // kept all the same
  });

  it('several accounts: nothing is made until the user picks; then only the picked ones', async () => {
    accounts = [
      { id: 'acc1', name: 'One' },
      { id: 'acc2', name: 'Two' },
    ];
    const d = keyDeps();
    const ask = (await handleAuth(withKey(), d)) as CloudflareList;
    expect(ask.choose).toEqual(accounts);
    expect(calls.filter((c) => c.method === 'POST')).toEqual([]);
    const r = (await handleAuth(withKey({ accounts: ['acc2'] }), d)) as CloudflareList;
    expect(r.connections.map((c) => [c.id, c.label])).toEqual([['tok-acc2', 'Two']]);
    expect(r.choose).toBeUndefined();
    await expect(handleAuth(withKey({ accounts: ['nope'] }), d)).rejects.toThrow('Unknown Cloudflare account');
  });

  it('an account ID typed in picks that account directly', async () => {
    accounts = [
      { id: 'acc1', name: 'One' },
      { id: 'acc2', name: 'Two' },
    ];
    const r = (await handleAuth(withKey({ accountId: 'acc1', label: 'Mine' }), keyDeps())) as CloudflareList;
    expect(r.connections.map((c) => [c.id, c.label])).toEqual([['tok-acc1', 'Mine']]);
  });

  it('no e-mail: refused before any call; a wrong e-mail: refused in the user’s words', async () => {
    await expect(handleAuth(withKey({ email: ' ' }), keyDeps())).rejects.toThrow(CF_KEY_NEEDS_EMAIL);
    expect(calls).toEqual([]);
    const err = await handleAuth(withKey({ email: 'other@example.com' }), keyDeps()).catch((e) => e);
    expect(err.message).toBe(CF_KEY_REJECTED);
    expect(err.message).not.toContain(KEY);
  });

  it('several accounts, one failing: the others are kept and reported with it, not hidden by the error', async () => {
    accounts = [
      { id: 'acc1', name: 'One' },
      { id: 'acc2', name: 'Two' },
      { id: 'acc3', name: 'Three' },
    ];
    postReply = { acc2: 'fail' };
    const cfChanged = vi.fn();
    const d = { ...keyDeps(), cfChanged };
    const r = (await handleAuth(withKey({ accounts: ['acc1', 'acc2', 'acc3'] }), d)) as CloudflareList;
    expect(r.connections.map((c) => c.id).sort()).toEqual(['tok-acc1', 'tok-acc3']);
    expect(r.failed).toEqual([{ id: 'acc2', name: 'Two', error: expect.any(String) }]);
    expect(cfChanged).toHaveBeenCalled();
  });

  it('a connected account gets no second token: alone it is an error, in a list it is marked and skipped', async () => {
    const d = keyDeps();
    await handleAuth(withKey(), d); // acc1 connected
    const posts = () => calls.filter((c) => c.method === 'POST').length;
    const before = posts();
    const err = await handleAuth(withKey(), d).catch((e) => e);
    expect(err.message).toBe(`${CF_ACCOUNT_CONNECTED}:Main account`);
    await expect(handleAuth(withKey({ accountId: 'acc1' }), d)).rejects.toThrow(CF_ACCOUNT_CONNECTED);
    expect(posts()).toBe(before); // nothing made at Cloudflare

    accounts = [...accounts, { id: 'acc2', name: 'Two' }];
    const ask = (await handleAuth(withKey(), d)) as CloudflareList;
    expect(ask.choose).toEqual([
      { id: 'acc1', name: 'Main account', connected: true },
      { id: 'acc2', name: 'Two' },
    ]);
    // A stale pick naming acc1, and acc2 twice: acc2 gets one token, acc1 none.
    const r = (await handleAuth(withKey({ accounts: ['acc1', 'acc2', 'acc2'] }), d)) as CloudflareList;
    expect(r.connections.map((c) => c.accountId).sort()).toEqual(['acc1', 'acc2']);
    expect(r.failed?.map((f) => f.error)).toEqual([`${CF_ACCOUNT_CONNECTED}:Main account`]);
    expect(posts()).toBe(before + 1);
  });

  it('an account named twice is asked once, even when its token was not kept', async () => {
    accounts = [
      { id: 'acc1', name: 'One' },
      { id: 'acc2', name: 'Two' },
    ];
    saveFails = true;
    deleteFails = true;
    await handleAuth(withKey({ accounts: ['acc2', 'acc2'] }), keyDeps()).catch(() => {});
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(1);
  });

  it('a plain token whose zones are all in an account holds it: the key skips that account', async () => {
    zonesOf[HEX40] = ['acc1', 'acc1'];
    const d = keyDeps();
    await handleAuth({ type: 'AUTH_CF_SAVE', token: HEX40 }, d);
    expect((await d.cfConnections.get('hex-tok'))?.zonesAccount).toBe('acc1');
    expect((await d.cfConnections.info())[0]).not.toHaveProperty('zonesAccount'); // background only
    await expect(handleAuth(withKey(), d)).rejects.toThrow(`${CF_ACCOUNT_CONNECTED}:Main account`);
    expect(calls.some((c) => c.method === 'POST')).toBe(false);
  });

  it('a connection saved before this is looked up once, then remembered', async () => {
    zonesOf.cfut_old = ['acc1'];
    const d = keyDeps();
    await d.cfConnections.save({ id: 'old', label: 'Old', token: 'cfut_old', addedAt: 1 });
    await expect(handleAuth(withKey(), d)).rejects.toThrow(CF_ACCOUNT_CONNECTED);
    expect((await d.cfConnections.get('old'))?.zonesAccount).toBe('acc1');
    const looked = calls.filter((c) => c.path === '/zones').length;
    await handleAuth(withKey(), d).catch(() => {});
    expect(calls.filter((c) => c.path === '/zones')).toHaveLength(looked);
  });

  it('a connection whose account is unknown is looked up once per request, not per picked account', async () => {
    accounts = [
      { id: 'acc1', name: 'One' },
      { id: 'acc2', name: 'Two' },
      { id: 'acc3', name: 'Three' },
    ];
    const d = keyDeps();
    await d.cfConnections.save({ id: 'old', label: 'Old', token: 'cfut_nozones', addedAt: 1 }); // sees no zones
    await handleAuth(withKey({ accounts: ['acc1', 'acc2', 'acc3'] }), d);
    expect(calls.filter((c) => c.path === '/zones')).toHaveLength(1);
    expect((await d.cfConnections.get('old'))?.zonesAccount).toBeUndefined(); // asked again next time
  });

  it('a rename racing the lookup keeps both the label and the account found', async () => {
    zonesOf.cfut_old = ['acc1'];
    const d = keyDeps();
    await d.cfConnections.save({ id: 'old', label: 'Old', token: 'cfut_old', addedAt: 1 });
    await Promise.all([handleAuth(withKey(), d).catch(() => {}), d.cfConnections.setLabel('old', 'Renamed')]);
    expect(await d.cfConnections.get('old')).toMatchObject({ label: 'Renamed', zonesAccount: 'acc1' });
  });

  it('zones in several accounts hold none: the key still makes the token', async () => {
    zonesOf[HEX40] = ['acc1', 'acc2'];
    const d = keyDeps();
    await handleAuth({ type: 'AUTH_CF_SAVE', token: HEX40 }, d);
    expect((await d.cfConnections.get('hex-tok'))?.zonesAccount).toBe('');
    const r = (await handleAuth(withKey(), d)) as CloudflareList;
    expect(r.connections.map((c) => c.id)).toContain('tok-acc1');
  });

  it('a plain token for an account a key already connected is kept, with a warning naming it', async () => {
    const d = keyDeps();
    await handleAuth(withKey(), d);
    zonesOf[HEX40] = ['acc1'];
    const r = (await handleAuth({ type: 'AUTH_CF_SAVE', token: HEX40 }, d)) as CloudflareList;
    expect(r.connections.map((c) => c.id).sort()).toEqual(['hex-tok', 'tok-acc1']);
    expect(r.sameAccount).toEqual(['Main account']);
    zonesOf[HEX40] = ['acc2'];
    const again = (await handleAuth({ type: 'AUTH_CF_SAVE', token: HEX40 }, d)) as CloudflareList;
    expect(again.sameAccount).toBeUndefined();
  });

  it('a failing job release does not hide a partial result', async () => {
    accounts = [
      { id: 'acc1', name: 'One' },
      { id: 'acc2', name: 'Two' },
    ];
    postReply = { acc2: 'fail' };
    const broken = Object.create(store) as JobStore;
    broken.unblock = async () => {
      throw new Error('db down');
    };
    const r = (await handleAuth(withKey({ accounts: ['acc1', 'acc2'] }), {
      ...keyDeps(),
      store: broken,
    })) as CloudflareList;
    expect(r.connections.map((c) => c.id)).toEqual(['tok-acc1']);
    expect(r.failed?.map((f) => f.id)).toEqual(['acc2']);
  });

  it('40 hex: verified once; a network failure there is not taken for a key', async () => {
    const d = keyDeps();
    await handleAuth({ type: 'AUTH_CF_SAVE', token: HEX40 }, d);
    expect(calls.filter((c) => c.path === '/user/tokens/verify')).toHaveLength(1);
    const offline = {
      ...d,
      cf: new CloudflareClient((async () => {
        throw new TypeError('Failed to fetch');
      }) as unknown as typeof fetch),
    };
    const err = await handleAuth({ type: 'AUTH_CF_SAVE', token: 'e'.repeat(40) }, offline).catch((e) => e);
    expect(err.message).not.toBe(CF_KEY_NEEDS_EMAIL);
  });

  it('a reply with an id but no value: that token is taken back; with no id: it is named', async () => {
    postReply = { acc1: { id: 'half' } };
    await expect(handleAuth(withKey(), keyDeps())).rejects.toThrow('Cloudflare did not return the new token');
    expect(calls.at(-1)).toEqual({ method: 'DELETE', path: '/accounts/acc1/tokens/half' });
    postReply = { acc1: { value: 'cfat_orphan' } };
    const err = await handleAuth(withKey(), keyDeps()).catch((e) => e);
    expect(err.message).toBe(`${CF_TOKEN_LEFT}:Webmaster Tools 1970-01-01`);
    expect(JSON.stringify(await store.secrets.values(''))).not.toContain('cfat_orphan');
  });

  it('40 lowercase hex without an e-mail: kept as a token if it verifies, else asks for the e-mail', async () => {
    const d = keyDeps();
    const r = (await handleAuth({ type: 'AUTH_CF_SAVE', token: HEX40 }, d)) as CloudflareList;
    expect(r.connections.map((c) => c.id)).toEqual(['hex-tok']);
    await expect(handleAuth({ type: 'AUTH_CF_SAVE', token: 'f'.repeat(40) }, d)).rejects.toThrow(CF_KEY_NEEDS_EMAIL);
  });

  it('a token made but not kept is deleted with the key; if that fails too, it is named', async () => {
    saveFails = true;
    await expect(handleAuth(withKey(), keyDeps())).rejects.toThrow('disk full');
    expect(calls.at(-1)).toEqual({ method: 'DELETE', path: '/accounts/acc1/tokens/tok-acc1' });
    deleteFails = true;
    const err = await handleAuth(withKey(), keyDeps()).catch((e) => e);
    expect(err.message).toBe(`${CF_TOKEN_LEFT}:Webmaster Tools 1970-01-01`);
    expect(await store.secrets.values('cf:')).toEqual([]);
  });
});

describe('serialAuth — one connection request at a time', () => {
  it('a sign-in sent while sign-out waits on the revoke ends signed in, with nothing parked', async () => {
    clientId = 'c';
    const d = deps();
    const send = serialAuth(d);
    await send(complete());
    const job = await store.createJob('domains', ['a.com'], bound('s1'), 1000);
    const open = hold();
    const out = send({ type: 'AUTH_SIGN_OUT', account: 's1' });
    const back = send(complete());
    await new Promise((r) => setTimeout(r, 10));
    open();
    await out;
    expect(subs(await back)).toEqual([['s1', true]]);
    expect((await store.getItems(job.id))[0]?.status).toBe('queued');
  });

  it('a remove sent while a save of the same token is being verified wins', async () => {
    const send = serialAuth(deps());
    const open = hold();
    const save = send({ type: 'AUTH_CF_SAVE', token: 'tok' });
    const remove = send({ type: 'AUTH_CF_REMOVE', id: 'id1' });
    await new Promise((r) => setTimeout(r, 10));
    open();
    await save;
    await remove;
    expect(await send({ type: 'AUTH_CF_LIST' })).toEqual({ connections: [] });
  });

  it('lost: a dead token parks every item of that account only, waiting or not (FR-AUTH-4)', async () => {
    clientId = 'c';
    const changed = vi.fn();
    const d = deps(changed);
    const send = serialAuth(d);
    await send(complete());
    signsInAs = 's2';
    await send(complete());
    const a = await store.createJob('domains', ['a.com', 'b.com'], bound('s1'), 1000);
    const b = await store.createJob('domains', ['c.com'], bound('s2'), 1000);
    // What onLost finds: s1's token already dropped (GoogleAuth.dropRefreshToken).
    await store.secrets.update('google:s1', (r: object | undefined) => ({ ...r, refreshToken: undefined }));
    await send.lost('s1');
    expect((await store.getItems(a.id)).map((i) => i.status)).toEqual(['blocked_google', 'blocked_google']);
    expect((await store.getItems(b.id))[0]?.status).toBe('queued');
    expect(changed).toHaveBeenCalled();
  });

  it('Remove of a dropped account (signedOutOnly): deleted without a revoke; refused once signed in again (FR-AUTH-5)', async () => {
    clientId = 'c';
    const send = serialAuth(deps());
    await send(complete());
    signsInAs = 's2';
    await send(complete());
    const job = await store.createJob('domains', ['a.com'], bound('s1'), 1000);
    await store.secrets.update('google:s1', (r: object | undefined) => ({ ...r, refreshToken: undefined }));
    const out = await send({ type: 'AUTH_SIGN_OUT', account: 's1', signedOutOnly: true });
    expect(subs(out)).toEqual([['s2', true]]);
    expect(revokes).toEqual([]); // no token: nothing asked of Google
    expect((await store.getItems(job.id))[0]?.status).toBe('blocked_google');
    // s2 is signed in: a stale Remove from a panel that showed it dropped never signs it out.
    await expect(send({ type: 'AUTH_SIGN_OUT', account: 's2', signedOutOnly: true })).rejects.toThrow(
      'google_signed_in',
    );
    expect(subs(await send({ type: 'AUTH_STATUS' }))).toEqual([['s2', true]]);
    expect(revokes).toEqual([]);
  });

  it('lost after the account signed in again parks nothing', async () => {
    clientId = 'c';
    const send = serialAuth(deps());
    await send(complete());
    const job = await store.createJob('domains', ['a.com'], bound('s1'), 1000);
    await send.lost('s1');
    expect((await store.getItems(job.id))[0]?.status).toBe('queued');
  });

  it('a failed request does not stall the queue', async () => {
    const send = serialAuth(deps());
    await expect(send({ type: 'AUTH_SET_CLIENT', clientId: ' ' })).rejects.toThrow();
    expect(await send({ type: 'AUTH_CF_LIST' })).toEqual({ connections: [] });
  });
});

describe('auth messages and the content script (NFR-SEC-3)', () => {
  it('a GSC content script cannot send AUTH_ messages', () => {
    const gsc = { id: 'e', url: 'https://search.google.com/search-console/x', tab: {} };
    for (const type of ['AUTH_STATUS', 'AUTH_COMPLETE', 'AUTH_SIGN_OUT', 'AUTH_SET_CLIENT']) {
      expect(isAllowedSender(gsc, type, 'e', 'chrome-extension://e/')).toBe(false);
    }
  });
});

describe('zoneTargets (ADR-0007 p. 1)', () => {
  it('account token: its account; user token: every account it lists, else the one its zones are in', async () => {
    const conns = [
      { id: 'a', token: 'cfat_a', accountId: 'acc1', label: 'A', addedAt: 1 }, // never asked
      { id: 'b', token: 'tb', label: 'B', addedAt: 2 }, // one account
      { id: 'c', token: 'tc', label: 'C', addedAt: 3 }, // two accounts: one choice each, by name
      { id: 'd', token: 'td', zonesAccount: 'acc9', label: 'D', addedAt: 4 }, // lists none: its zones'
      { id: 'e', token: 'te', label: 'E', addedAt: 5 }, // list refused, no zones: not offered
    ];
    const cfConnections = { list: async () => conns, setZonesAccount: vi.fn() };
    const lists: Record<string, { id: string; name: string }[]> = {
      tb: [{ id: 'acc2', name: 'Two' }],
      tc: [
        { id: 'x', name: 'X' },
        { id: 'y', name: 'Y' },
      ],
    };
    const cf = {
      listZones: async () => [],
      listAccounts: vi.fn(async (c: { token: string }) => {
        if (c.token === 'te') throw new Error('refused');
        return lists[c.token] ?? [];
      }),
    };
    expect(await zoneTargets({ cf, cfConnections } as unknown as Parameters<typeof zoneTargets>[0])).toEqual([
      { connectionId: 'a', label: 'A', accountId: 'acc1' },
      { connectionId: 'b', label: 'B', accountId: 'acc2' },
      { connectionId: 'c', label: 'C · X', accountId: 'x' },
      { connectionId: 'c', label: 'C · Y', accountId: 'y' },
      { connectionId: 'd', label: 'D', accountId: 'acc9' },
    ]);
    expect(cf.listAccounts).not.toHaveBeenCalledWith(expect.objectContaining({ token: 'cfat_a' }));
  });

  it('Cloudflare not reached: the panel gets the others; a job step gets the error only when nothing matched', async () => {
    const conns = [
      { id: 'b', token: 'tb', label: 'B', addedAt: 2 }, // not answered now
      { id: 'c', token: 'tc', label: 'C', addedAt: 3 }, // lists acc2
    ];
    const cfConnections = { list: async () => conns, setZonesAccount: vi.fn() };
    const cf = {
      listZones: async () => [],
      listAccounts: async (c: { token: string }) => {
        if (c.token === 'tb') throw new TransientError('HTTP 503');
        return [{ id: 'acc2', name: 'Two' }];
      },
    };
    const deps = { cf, cfConnections } as unknown as Parameters<typeof zoneTargets>[0];
    expect(await zoneTargets(deps)).toEqual([{ connectionId: 'c', label: 'C', accountId: 'acc2' }]);
    expect(await connectionFor(deps, 'acc2')).toBe('c');
    await expect(connectionFor(deps, 'acc9')).rejects.toBeInstanceOf(TransientError);
    conns.shift();
    expect(await connectionFor(deps, 'acc9')).toBeUndefined();
  });

  it('a token Cloudflare refuses (401) is never the replacement, even with its zones’ account remembered', async () => {
    const conns = [
      { id: 'old', token: 'dead', zonesAccount: 'acc1', label: 'Old', addedAt: 1 },
      { id: 'new', token: 'live', label: 'New', addedAt: 2 },
    ];
    const cf = {
      listZones: async () => [],
      listAccounts: async (c: { token: string }) => {
        if (c.token === 'dead')
          throw new HttpError(401, '{"success":false}', 'https://api.cloudflare.com/client/v4/accounts');
        return [{ id: 'acc1', name: 'One' }];
      },
    };
    const deps = { cf, cfConnections: { list: async () => conns, setZonesAccount: vi.fn() } } as unknown as Parameters<
      typeof connectionFor
    >[0];
    expect(await connectionFor(deps, 'acc1')).toBe('new');
  });

  it('a full disk while remembering a token’s account stops the search at once (FR-JOB-6)', async () => {
    const conns = [
      { id: 'u', token: 'tu', label: 'U', addedAt: 1 }, // lists nothing: its zones' account is remembered
      { id: 'a', token: 'cfat_a', accountId: 'acc1', label: 'A', addedAt: 2 },
    ];
    const cf = {
      listAccounts: async () => [],
      listZones: async () => [{ id: 'z', name: 'a.com', account: { id: 'acc1' } }],
    };
    const setZonesAccount = vi.fn(async () => {
      throw new StorageFullError();
    });
    const deps = { cf, cfConnections: { list: async () => conns, setZonesAccount } } as unknown as Parameters<
      typeof connectionFor
    >[0];
    await expect(connectionFor(deps, 'acc1')).rejects.toBeInstanceOf(StorageFullError);
  });
});

describe('Namecheap connections (FR-SET-3c, ADR-0016)', () => {
  const save = (extra: Partial<{ user: string; key: string; label: string; clientIp: string }> = {}) => ({
    type: 'AUTH_NC_SAVE' as const,
    user: 'NcUser',
    key: 'nckey1234',
    ...extra,
  });
  const sentOf = (i: number) => new URLSearchParams((ncBodies[i] ?? '').split(' ')[1]);

  it('keeps a key Namecheap accepted: a form POST, the key never in the URL, the IPv4 from the trace', async () => {
    const d = deps();
    const r = (await handleAuth(save(), d)) as NamecheapList;
    expect(r).toEqual({ connections: [{ id: 'ncuser', user: 'NcUser', label: 'NcUser', addedAt: 1000 }], domains: 98 });
    expect(ncBodies).toHaveLength(1);
    expect((ncBodies[0] ?? '').split(' ')[0]).toBe('https://api.namecheap.com/xml.response');
    expect(sentOf(0).get('ApiKey')).toBe('nckey1234');
    expect(sentOf(0).get('ClientIp')).toBe('203.0.113.7');
    expect(sentOf(0).get('Command')).toBe('namecheap.domains.getList');
    expect(JSON.stringify(r)).not.toContain('nckey1234');
    // The same user again (any case) updates its connection and keeps its label and time.
    await handleAuth({ type: 'AUTH_NC_LABEL', id: 'ncuser', label: 'Reg' }, d);
    await handleAuth(save({ user: 'ncuser', key: 'newkey' }), d);
    const all = await d.ncConnections.list();
    expect(all.map((c) => [c.id, c.key, c.label, c.addedAt])).toEqual([['ncuser', 'newkey', 'Reg', 1000]]);
  });

  it('a refused key is not kept; each refusal says what to fix, the whitelist one with the IPv4', async () => {
    const d = deps();
    ncXml = ncError('1011102', 'API Key is invalid or API access has not been enabled');
    await expect(handleAuth(save(), d)).rejects.toThrow(`${NC_REFUSED}:key:1011102 API Key is invalid`);
    ncXml = ncError('1011150', 'Parameter RequestIP is invalid');
    await expect(handleAuth(save(), d)).rejects.toThrow(`${NC_REFUSED}:ip:203.0.113.7`);
    ncXml = ncError('1016103', 'Parameter UserName is unauthorized');
    await expect(handleAuth(save(), d)).rejects.toThrow(`${NC_REFUSED}:user:`);
    // An answer that echoes the key never carries it on (NFR-SEC-1).
    ncXml = ncError('5050900', 'Unknown exceptions for nckey1234');
    const e = await handleAuth(save(), d).catch((x: Error) => x);
    expect(String(e)).toContain(`${NC_REFUSED}:other:5050900`);
    expect(String(e)).not.toContain('nckey1234');
    expect(await d.ncConnections.list()).toEqual([]);
  });

  it('without host access nothing is sent; without an IPv4 the panel is asked for one', async () => {
    const d = deps();
    ncGranted = false;
    await expect(handleAuth(save(), d)).rejects.toThrow(`${NC_REFUSED}:access:`);
    await expect(handleAuth({ type: 'AUTH_NC_IP' }, d)).rejects.toThrow(`${NC_REFUSED}:access:`);
    expect(ncBodies).toEqual([]);
    ncGranted = true;
    ncIp = null;
    expect(await handleAuth({ type: 'AUTH_NC_IP' }, d)).toEqual({ ip: null });
    await expect(handleAuth(save(), d)).rejects.toThrow(NC_NEEDS_IP);
    await expect(handleAuth(save({ clientIp: '1.2.3' }), d)).rejects.toThrow(NC_NEEDS_IP);
    expect(ncBodies).toEqual([]);
    await handleAuth(save({ clientIp: '198.51.100.4' }), d);
    expect(sentOf(0).get('ClientIp')).toBe('198.51.100.4');
    expect((await d.ncConnections.get('ncuser'))?.clientIp).toBe('198.51.100.4');
  });

  it('"Check": the saved key and IPv4 list one page — its total, or the refusal; nothing changes', async () => {
    const ncChanged = vi.fn();
    const d = { ...deps(), ncChanged };
    await handleAuth(save({ clientIp: '198.51.100.4' }), d);
    ncXml = ncList(42);
    expect(await handleAuth({ type: 'AUTH_NC_CHECK', id: 'ncuser' }, d)).toEqual({ domains: 42 });
    expect(sentOf(1).get('ApiKey')).toBe('nckey1234');
    expect(sentOf(1).get('ClientIp')).toBe('198.51.100.4');
    expect(sentOf(1).get('Page')).toBe('1');
    expect(ncChanged).toHaveBeenCalledTimes(2);
    ncXml = ncError('1011150', 'Parameter RequestIP is invalid');
    await expect(handleAuth({ type: 'AUTH_NC_CHECK', id: 'ncuser' }, d)).rejects.toThrow(
      `${NC_REFUSED}:ip:203.0.113.7`,
    );
    await expect(handleAuth({ type: 'AUTH_NC_CHECK', id: 'nobody' }, d)).rejects.toThrow('No such');
    expect((await d.ncConnections.list()).map((c) => c.id)).toEqual(['ncuser']);
  });

  it('"Remove" forgets the key and the domain lists are read again', async () => {
    const ncChanged = vi.fn();
    const d = { ...deps(), ncChanged };
    await handleAuth(save(), d);
    const r = (await handleAuth({ type: 'AUTH_NC_REMOVE', id: 'ncuser' }, d)) as NamecheapList;
    expect(r.connections).toEqual([]);
    expect(await d.ncConnections.list()).toEqual([]);
    expect(ncChanged).toHaveBeenCalledTimes(2);
  });
});
