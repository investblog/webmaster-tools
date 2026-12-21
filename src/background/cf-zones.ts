/**
 * Which Cloudflare connection holds a domain's zone — ADR-0004 p. 6, FR-DOM-3 (`dns` step).
 *
 * Zones are listed once per connection and kept for a while, not looked up per domain: a 1000-domain
 * job must stay well under Cloudflare's 1200 requests per 5 minutes. The most specific zone wins; among
 * connections that see the same zone, the one where it is active (ADR-0006), then the oldest. A connection whose listing fails for any reason but a
 * transient one counts as dead: if no working connection has the zone, the answer is `blocked` naming
 * it — never `none`, which would send the domain to manual DNS while its zone may be in that account.
 * The caller pins the chosen connection id and zone in the item's result and never resolves that item
 * again; the token is not in the match (it would end up in the item, JOB_ITEMS and CSV) — the caller
 * reads it with `CloudflareConnections.get(id)` when it calls Cloudflare.
 */

import { RateLimitedError } from '@shared/rate';
import { type CloudflareClient, type Zone, zoneCandidates, zoneState } from '@/providers/cloudflare/client';
import { type CfConnection, type CloudflareConnections, credential } from '@/providers/cloudflare/connections';
import { HttpError, TransientError } from './errors';

/** FR-FIND-1: one connection's zones; null — the list could not be read (`error` says why). */
export interface CfListing {
  conn: CfConnection;
  zones: Zone[] | null;
  error?: string;
}

export type ZoneMatch =
  | { kind: 'found'; connection: { id: string; label: string }; zone: Zone }
  /** Every connection answered and none has the zone → `manual_dns`. */
  | { kind: 'none' }
  /** No connections at all, or a dead one (its label) → `blocked_cf`. */
  | { kind: 'blocked'; label?: string };

/** How long a connection's zone list is reused. */
const ZONES_TTL_MS = 10 * 60_000;

export class ZoneResolver {
  private readonly cache = new Map<string, { at: number; zones: Zone[] | null; error?: string }>();
  /** Bumped by `forget`: a list asked for before it is answered after it and must not be kept. */
  private generation = 0;

  constructor(
    private readonly connections: CloudflareConnections,
    private readonly client: CloudflareClient,
    private readonly now: () => number = Date.now,
  ) {}

  /** A connection was added, changed or removed: list zones again. */
  forget(): void {
    this.generation++;
    this.cache.clear();
  }

  async resolve(domain: string): Promise<ZoneMatch> {
    const conns = await this.connections.list();
    if (conns.length === 0) return { kind: 'blocked' };
    const lists: { conn: CfConnection; zones: Zone[] | null }[] = [];
    for (const conn of conns) lists.push({ conn, zones: await this.zones(conn) });
    for (const name of zoneCandidates(domain)) {
      const hits = lists.flatMap(({ conn, zones }) => {
        const zone = zones?.find((z) => z.name === name);
        return zone ? [{ conn, zone }] : [];
      });
      // ADR-0006 p. 1: a zone that serves the domain beats a pending or moved copy in another account.
      const hit = hits.find((h) => zoneState(h.zone) === 'active') ?? hits[0];
      if (hit) return { kind: 'found', connection: { id: hit.conn.id, label: hit.conn.label }, zone: hit.zone };
    }
    const dead = lists.find((l) => l.zones === null);
    return dead ? { kind: 'blocked', label: dead.conn.label } : { kind: 'none' };
  }

  /** FR-FIND-1: every connection's zones, oldest connection first; null with the reason — not readable. */
  async listings(): Promise<CfListing[]> {
    const out: CfListing[] = [];
    for (const conn of await this.connections.list()) {
      try {
        out.push({ conn, ...(await this.list(conn)) });
      } catch (e) {
        // A temporary error or our own limit: this connection is unread now (not kept), the others stand.
        if (!(e instanceof TransientError || e instanceof RateLimitedError)) throw e;
        out.push({ conn, zones: null, error: e.message });
      }
    }
    return out;
  }

  /** null = the token was refused (or lost its rights); transient and own-limiter errors go to the engine. */
  private async zones(conn: CfConnection): Promise<Zone[] | null> {
    return (await this.list(conn)).zones;
  }

  private async list(conn: CfConnection): Promise<{ zones: Zone[] | null; error?: string }> {
    const hit = this.cache.get(conn.id);
    if (hit && this.now() - hit.at < ZONES_TTL_MS) return hit;
    const asked = this.generation;
    let entry: { zones: Zone[] | null; error?: string };
    try {
      entry = { zones: await this.client.listZones(credential(conn)) };
    } catch (e) {
      if (e instanceof TransientError || e instanceof RateLimitedError) throw e;
      entry = { zones: null, error: e instanceof HttpError ? `HTTP ${e.status}` : String(e) };
    }
    // Asked before a `forget` (a zone was added meanwhile): used for this answer, never kept.
    if (asked === this.generation) this.cache.set(conn.id, { at: this.now(), ...entry });
    return entry;
  }
}
