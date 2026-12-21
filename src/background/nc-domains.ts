/**
 * Which Namecheap connection holds a domain — FR-DOM-12, ADR-0016 p. 4. Each connection's domain list is
 * read once (pages of 100) and kept for 10 minutes, not asked per domain: Namecheap allows 50 calls a
 * minute per key. A list that fails for a reason other than a transient one (a refused key, an IP off the
 * whitelist, no host access) is kept as failed with its reason, so a job of many domains does not ask it
 * again and again; the preview names it, the step logs it.
 */

import { RateLimitedError } from '@shared/rate';
import { type NamecheapClient, NamecheapError } from '@/providers/namecheap/client';
import { type NamecheapConnections, type NcConnection, ncCredential } from '@/providers/namecheap/connections';
import { TransientError } from './errors';

const LIST_TTL_MS = 10 * 60_000;

export interface NcListing {
  conn: NcConnection;
  /** null: the list could not be read (`error` says why). */
  names: Set<string> | null;
  error?: string;
}

export interface NcMatch {
  /** The connection whose account has the domain, if any. */
  found?: NcConnection;
  /** Labels and reasons of the connections whose list failed. */
  failed: { label: string; error: string }[];
}

export class NamecheapDomains {
  private readonly cache = new Map<string, { at: number; names: Set<string> | null; error?: string }>();
  /** Bumped by `forget`: a list asked for before it must not be kept. */
  private generation = 0;

  constructor(
    private readonly connections: Pick<NamecheapConnections, 'list'>,
    private readonly client: Pick<NamecheapClient, 'listDomains'>,
    private readonly now: () => number = Date.now,
  ) {}

  /** A connection was added, changed or removed, or the host was granted: read the lists again. */
  forget(): void {
    this.generation++;
    this.cache.clear();
  }

  /** Every connection's list, oldest connection first. Transient errors and our limiter go to the caller. */
  async listings(): Promise<NcListing[]> {
    const out: NcListing[] = [];
    for (const conn of await this.connections.list()) out.push({ conn, ...(await this.list(conn)) });
    return out;
  }

  async find(domain: string): Promise<NcMatch> {
    const d = domain.toLowerCase();
    const failed: NcMatch['failed'] = [];
    for (const l of await this.listings()) {
      if (l.names?.has(d)) return { found: l.conn, failed };
      if (!l.names) failed.push({ label: l.conn.label, error: l.error ?? '' });
    }
    return { failed };
  }

  private async list(conn: NcConnection): Promise<{ names: Set<string> | null; error?: string }> {
    const hit = this.cache.get(conn.id);
    if (hit && this.now() - hit.at < LIST_TTL_MS) return hit;
    const asked = this.generation;
    let entry: { names: Set<string> | null; error?: string };
    try {
      entry = { names: new Set(await this.client.listDomains(ncCredential(conn))) };
    } catch (e) {
      if (e instanceof TransientError || e instanceof RateLimitedError) throw e;
      entry = { names: null, error: e instanceof NamecheapError ? `${e.code} ${e.text}` : String(e) };
    }
    if (asked === this.generation) this.cache.set(conn.id, { at: this.now(), ...entry });
    return entry;
  }
}
