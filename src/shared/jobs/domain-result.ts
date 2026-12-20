/** What a domain job item keeps in `result` — docs/spec.md FR-DOM-3/8, ADR-0006. Read by the report too. */

export type DnsWait = 'waiting_dns' | 'manual_dns';
/**
 * Why an item waits; the report shows it (ADR-0006). `zone_limit` (FR-DOM-9): Cloudflare adds no zone to
 * the account until a pending one is active — `zone_create` is repeated on the schedule.
 */
export type WaitReason = 'no_zone' | 'ns_pending' | 'zone_moved' | 'zone_not_authoritative' | 'zone_limit';

/** What a domain item keeps in `result` (FR-DOM-3, FR-DOM-8). */
export interface DomainResult {
  /** The TXT value from getToken, as is. */
  txt?: string;
  /** The chosen Cloudflare connection and zone; later steps use only these (ADR-0004 p. 6). */
  cf?: { connectionId: string; label: string; zoneId: string; zone: string };
  recordId?: string;
  wait?: DnsWait;
  reason?: WaitReason | null;
  /** The nameservers the registrar must point to (`ns_pending`). */
  nameServers?: string[];
  /** Checks done since the wait began: the position in the FR-DOM-4 schedule. */
  checks?: number;
  /**
   * ADR-0007: the id of the zone `zone_create` made or found. While `cf` still pins it, `dns` uses it
   * (not the resolver) and the report shows its nameservers; a later pin to another zone ends both.
   */
  zoneCreated?: string;
  /** Place of the `sites.add` answer in the worker's request order: `confirm` trusts only a list asked for after it. */
  addSeq?: number;
  /** `confirm` found no ownership once and sent the item to `add` again. */
  readded?: boolean;
}
