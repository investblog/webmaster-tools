/**
 * "Find" — FR-FIND-1…4: every domain the Cloudflare and Namecheap connections see, and where it lives.
 * Built from the jobs' own 10-minute lists (`ZoneResolver`, `NamecheapDomains`). The answer carries
 * labels, account names and IDs only — never a token or a key (NFR-SEC-1).
 */

import type { FindList, FindRow, FindZone } from '@shared/messaging';
import { zoneState } from '@/providers/cloudflare/client';
import { NC_NO_ACCESS } from '@/providers/namecheap/client';
import type { CfListing } from './cf-zones';
import type { NcListing } from './nc-domains';

export async function findList(cf: () => Promise<CfListing[]>, nc?: () => Promise<NcListing[]>): Promise<FindList> {
  const rows = new Map<string, FindRow>();
  const row = (name: string): FindRow => {
    const domain = name.toLowerCase();
    let r = rows.get(domain);
    if (!r) {
      r = { domain, cloudflare: [], namecheap: [] };
      rows.set(domain, r);
    }
    return r;
  };
  const failed: FindList['failed'] = [];

  // Two connections into one account see the same zone: one entry per zone ID, with both labels.
  const seen = new Map<string, FindZone>();
  for (const l of await cf()) {
    if (!l.zones) {
      failed.push({ provider: 'cloudflare', label: l.conn.label, error: l.error ?? '' });
      continue;
    }
    for (const z of l.zones) {
      const known = seen.get(z.id);
      if (known) {
        if (!known.connections.includes(l.conn.label)) known.connections.push(l.conn.label);
        continue;
      }
      const state = zoneState(z);
      const entry: FindZone = {
        ...(z.account ? { account: { id: z.account.id, name: z.account.name } } : {}),
        connections: [l.conn.label],
        state,
        ...(state === 'ns_pending' ? { nameServers: z.name_servers ?? [] } : {}),
      };
      seen.set(z.id, entry);
      row(z.name).cloudflare.push(entry);
    }
  }

  if (nc) {
    let listings: NcListing[] = [];
    try {
      listings = await nc();
    } catch (e) {
      // FR-FIND-3: a temporary error or our own limit at Namecheap does not hide the Cloudflare rows.
      failed.push({ provider: 'namecheap', label: 'Namecheap', error: e instanceof Error ? e.message : String(e) });
    }
    for (const l of listings) {
      if (!l.names) {
        const access = l.error?.startsWith(`${NC_NO_ACCESS} `);
        failed.push({
          provider: 'namecheap',
          label: l.conn.label,
          error: l.error ?? '',
          ...(access ? { access: true as const } : {}),
        });
        continue;
      }
      for (const name of l.names) {
        const r = row(name);
        if (!r.namecheap.some((n) => n.id === l.conn.id)) r.namecheap.push({ id: l.conn.id, label: l.conn.label });
      }
    }
  }

  // The zone that serves the domain first (ADR-0006): the others are leftovers to clean up.
  for (const r of rows.values())
    r.cloudflare.sort((a, b) => Number(b.state === 'active') - Number(a.state === 'active'));
  return { rows: [...rows.values()].sort((a, b) => (a.domain < b.domain ? -1 : a.domain > b.domain ? 1 : 0)), failed };
}
