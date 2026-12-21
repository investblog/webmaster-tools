import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ZoneResolver } from '@/background/cf-zones';
import { HttpError, TransientError } from '@/background/errors';
import { findList } from '@/background/find';
import type { NcListing } from '@/background/nc-domains';
import { type JobStore, openStore } from '@/background/store';
import type { CfCredential, CloudflareClient, Zone } from '@/providers/cloudflare/client';
import { CloudflareConnections } from '@/providers/cloudflare/connections';
import type { NcConnection } from '@/providers/namecheap/connections';

let store: JobStore;
let conns: CloudflareConnections;
/** Zones per token; a function throws instead. */
let byToken: Record<string, Zone[] | (() => never)>;

const client = {
  async listZones(cred: CfCredential): Promise<Zone[]> {
    const z = byToken[cred.token];
    if (typeof z === 'function') z();
    return (z as Zone[] | undefined) ?? [];
  },
} as unknown as CloudflareClient;

const acc = { id: 'acc1', name: 'Main' };
const zone = (id: string, name: string, extra: Partial<Zone> = {}): Zone => ({ id, name, account: acc, ...extra });
const add = (id: string, token: string, addedAt: number, label = id) => conns.save({ id, token, label, addedAt });
const nc = (label: string, names: string[] | null, error?: string): NcListing => ({
  conn: { id: label, label, user: 'u', key: 'NC-SECRET-KEY', addedAt: 1 } as unknown as NcConnection,
  names: names && new Set(names),
  ...(error ? { error } : {}),
});

beforeEach(async () => {
  store = await openStore(new IDBFactory());
  conns = new CloudflareConnections(store.secrets);
  byToken = {};
});
afterEach(() => store.close());

const run = (ncList?: () => Promise<NcListing[]>) => findList(() => new ZoneResolver(conns, client).listings(), ncList);

describe('Find (FR-FIND)', () => {
  it('a zone seen by two connections of one account is one entry with both labels, oldest first', async () => {
    await add('old', 't1', 1);
    await add('new', 't2', 2);
    byToken.t1 = [zone('z1', 'a.com')];
    byToken.t2 = [zone('z1', 'a.com')];
    const { rows } = await run();
    expect(rows).toEqual([
      { domain: 'a.com', cloudflare: [{ account: acc, connections: ['old', 'new'], state: 'active' }], namecheap: [] },
    ]);
  });

  it('one name in two accounts is two entries, the active one first, with the pending pair', async () => {
    await add('c1', 't1', 1);
    await add('c2', 't2', 2);
    byToken.t1 = [zone('z1', 'a.com', { status: 'pending', name_servers: ['x.ns', 'y.ns'] })];
    byToken.t2 = [zone('z2', 'a.com', { account: { id: 'acc2', name: 'Other' } })];
    const [row] = (await run()).rows;
    expect(row?.cloudflare.map((z) => [z.connections, z.state, z.nameServers])).toEqual([
      [['c2'], 'active', undefined],
      [['c1'], 'ns_pending', ['x.ns', 'y.ns']],
    ]);
  });

  it('a Namecheap-only domain is a row; a domain in both has both; rows are sorted', async () => {
    await add('c1', 't1', 1);
    byToken.t1 = [zone('z1', 'b.com')];
    const { rows } = await run(async () => [nc('NC', ['b.com', 'a.com'])]);
    expect(rows.map((r) => [r.domain, r.cloudflare.length, r.namecheap])).toEqual([
      ['a.com', 0, [{ id: 'NC', label: 'NC' }]],
      ['b.com', 1, [{ id: 'NC', label: 'NC' }]],
    ]);
  });

  it('an unreadable Cloudflare connection is named with its reason; the others stand', async () => {
    await add('dead', 't1', 1);
    await add('ok', 't2', 2);
    byToken.t1 = () => {
      throw new HttpError(403, 'denied', 'https://api.cloudflare.com/client/v4/zones');
    };
    byToken.t2 = [zone('z2', 'a.com')];
    const out = await run();
    expect(out.failed).toEqual([{ provider: 'cloudflare', label: 'dead', error: 'HTTP 403' }]);
    expect(out.rows.map((r) => r.domain)).toEqual(['a.com']);
  });

  it('a temporary Cloudflare error marks that connection unread instead of failing the list', async () => {
    await add('flaky', 't1', 1);
    await add('ok', 't2', 2);
    byToken.t1 = () => {
      throw new TransientError('HTTP 503');
    };
    byToken.t2 = [zone('z2', 'a.com')];
    const out = await run();
    expect(out.failed).toEqual([{ provider: 'cloudflare', label: 'flaky', error: 'HTTP 503' }]);
    expect(out.rows).toHaveLength(1);
  });

  it('Namecheap without host access is flagged; a Namecheap timeout keeps the Cloudflare rows', async () => {
    await add('c1', 't1', 1);
    byToken.t1 = [zone('z1', 'a.com')];
    const noAccess = await run(async () => [nc('NC', null, 'no_access No access to api.namecheap.com')]);
    expect(noAccess.failed).toEqual([
      { provider: 'namecheap', label: 'NC', error: 'no_access No access to api.namecheap.com', access: true },
    ]);
    const down = await run(async () => {
      throw new TransientError('timeout');
    });
    expect(down.rows.map((r) => r.domain)).toEqual(['a.com']);
    expect(down.failed).toEqual([{ provider: 'namecheap', label: 'Namecheap', error: 'timeout' }]);
  });

  it('the answer carries no token or key', async () => {
    await add('c1', 'CF-SECRET-TOKEN', 1);
    byToken['CF-SECRET-TOKEN'] = [zone('z1', 'a.com')];
    const out = JSON.stringify(await run(async () => [nc('NC', ['b.com'])]));
    expect(out).not.toContain('CF-SECRET-TOKEN');
    expect(out).not.toContain('NC-SECRET-KEY');
  });
});
