import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ZoneResolver } from '@/background/cf-zones';
import { HttpError, TransientError } from '@/background/errors';
import { type JobStore, openStore } from '@/background/store';
import type { CfCredential, CloudflareClient, Zone } from '@/providers/cloudflare/client';
import { CloudflareConnections } from '@/providers/cloudflare/connections';

let store: JobStore;
let conns: CloudflareConnections;
/** Zones per token; a function throws instead. */
let byToken: Record<string, Zone[] | (() => never)>;
let listed: string[];

const client = {
  async listZones(cred: CfCredential): Promise<Zone[]> {
    listed.push(cred.token);
    const z = byToken[cred.token];
    if (typeof z === 'function') z();
    return (z as Zone[] | undefined) ?? [];
  },
} as unknown as CloudflareClient;

const zone = (id: string, name: string): Zone => ({ id, name });
const add = (id: string, token: string, addedAt: number, label = id) => conns.save({ id, token, label, addedAt });

beforeEach(async () => {
  store = await openStore(new IDBFactory());
  conns = new CloudflareConnections(store.secrets);
  byToken = {};
  listed = [];
});
afterEach(() => store.close());

describe('ZoneResolver (ADR-0004 p. 6)', () => {
  it('no connections → blocked; all answered without the zone → none', async () => {
    const r = new ZoneResolver(conns, client);
    expect(await r.resolve('a.com')).toEqual({ kind: 'blocked' });
    await add('c1', 't1', 1);
    byToken.t1 = [zone('z', 'other.com')];
    r.forget();
    expect(await r.resolve('a.com')).toEqual({ kind: 'none' });
  });

  it('finds the zone in the second connection; the most specific zone wins over the older connection', async () => {
    await add('old', 't1', 1);
    await add('new', 't2', 2);
    byToken.t1 = [zone('z1', 'example.com')];
    byToken.t2 = [zone('z2', 'shop.example.com'), zone('z3', 'b.org')];
    const r = new ZoneResolver(conns, client);
    expect(await r.resolve('b.org')).toEqual({
      kind: 'found',
      connection: { id: 'new', label: 'new' },
      zone: zone('z3', 'b.org'),
    });
    expect(await r.resolve('x.shop.example.com')).toMatchObject({ connection: { id: 'new' }, zone: { id: 'z2' } });
    expect(await r.resolve('example.com')).toMatchObject({ connection: { id: 'old' }, zone: { id: 'z1' } });
  });

  it('the same zone in two connections → the one added first', async () => {
    await add('later', 't2', 5);
    await add('first', 't1', 1);
    byToken.t1 = [zone('z1', 'a.com')];
    byToken.t2 = [zone('z1', 'a.com')];
    expect(await new ZoneResolver(conns, client).resolve('a.com')).toMatchObject({ connection: { id: 'first' } });
  });

  it('the same zone pending in an older connection and active in a newer one → the active one (ADR-0006)', async () => {
    await add('old', 't1', 1);
    await add('new', 't2', 2);
    await add('newest', 't3', 3);
    byToken.t1 = [{ ...zone('z1', 'a.com'), status: 'pending' }];
    byToken.t2 = [{ ...zone('z2', 'a.com'), status: 'active' }];
    byToken.t3 = [{ ...zone('z3', 'a.com'), status: 'active' }];
    const r = new ZoneResolver(conns, client);
    expect(await r.resolve('a.com')).toMatchObject({ connection: { id: 'new' }, zone: { id: 'z2' } });
    // No active copy anywhere: the oldest, as before.
    byToken.t2 = [{ ...zone('z2', 'a.com'), status: 'moved' }];
    byToken.t3 = [];
    r.forget();
    expect(await r.resolve('a.com')).toMatchObject({ connection: { id: 'old' }, zone: { id: 'z1' } });
  });

  it('a dead token never gives none: blocked with its label, unless a working one has the zone', async () => {
    await add('dead', 't1', 1, 'Old account');
    await add('ok', 't2', 2);
    byToken.t1 = () => {
      throw new HttpError(401, '{"success":false}', 'https://api.cloudflare.com/client/v4/zones');
    };
    byToken.t2 = [zone('z2', 'b.org')];
    const r = new ZoneResolver(conns, client);
    expect(await r.resolve('a.com')).toEqual({ kind: 'blocked', label: 'Old account' });
    expect(await r.resolve('b.org')).toMatchObject({ kind: 'found', connection: { id: 'ok' } });
  });

  it('a transient error goes to the engine, not to blocked', async () => {
    await add('c1', 't1', 1);
    byToken.t1 = () => {
      throw new TransientError('HTTP 503');
    };
    await expect(new ZoneResolver(conns, client).resolve('a.com')).rejects.toBeInstanceOf(TransientError);
  });

  it('lists each connection once for many domains until forget() or the TTL', async () => {
    await add('c1', 't1', 1);
    byToken.t1 = [zone('z1', 'a.com')];
    let now = 0;
    const r = new ZoneResolver(conns, client, () => now);
    for (const d of ['a.com', 'b.com', 'c.a.com']) await r.resolve(d);
    expect(listed).toEqual(['t1']);
    r.forget();
    await r.resolve('a.com');
    now = 11 * 60_000;
    await r.resolve('a.com');
    expect(listed).toEqual(['t1', 't1', 't1']);
  });

  it('a list asked for before forget() and answered after it is used once, never kept (ADR-0007 p. 3)', async () => {
    await add('c1', 't1', 1);
    let answer: (z: Zone[]) => void = () => {};
    const slow = { listZones: () => new Promise<Zone[]>((res) => (answer = res)) } as unknown as CloudflareClient;
    const r = new ZoneResolver(conns, slow);
    const late = r.resolve('a.com'); // a preview's list, still on its way
    await new Promise((res) => setTimeout(res, 0));
    r.forget(); // a job added a.com meanwhile
    answer([]);
    expect(await late).toEqual({ kind: 'none' });
    let calls = 0;
    (slow as unknown as { listZones: () => Promise<Zone[]> }).listZones = async () => {
      calls++;
      return [zone('z9', 'a.com')];
    };
    expect(await r.resolve('a.com')).toMatchObject({ kind: 'found', zone: { id: 'z9' } });
    expect(calls).toBe(1);
  });
});
