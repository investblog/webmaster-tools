/**
 * Namecheap connections — FR-SET-3c, ADR-0016: every saved key is one record `nc:<user>` (lower case) in
 * the background-only `secrets` store (IndexedDB, ADR-0003), as Cloudflare tokens are. The panel gets
 * `NcConnectionInfo` only: never the key.
 */

import type { NcConnectionInfo } from '@shared/messaging';
import type { SecretStore } from '@/background/store';
import type { NcCredential } from './client';

const PREFIX = 'nc:';

export interface NcConnection extends NcConnectionInfo {
  key: string;
  /** Sent as `ClientIp` (ADR-0016 p. 3). */
  clientIp: string;
}

export const connectionId = (user: string): string => user.trim().toLowerCase();

export class NamecheapConnections {
  constructor(private readonly secrets: SecretStore) {}

  /** Oldest first: a domain seen by two accounts goes to the older connection. */
  async list(): Promise<NcConnection[]> {
    const all = await this.secrets.values<NcConnection>(PREFIX);
    return all.sort((a, b) => a.addedAt - b.addedAt || a.id.localeCompare(b.id));
  }

  /** What the panel may see: no keys (NFR-SEC-1). */
  async info(): Promise<NcConnectionInfo[]> {
    return (await this.list()).map(({ id, user, label, addedAt }) => ({ id, user, label, addedAt }));
  }

  get(id: string): Promise<NcConnection | undefined> {
    return this.secrets.get<NcConnection>(PREFIX + id);
  }

  /** Keeps a key the caller has already checked. */
  save(conn: NcConnection): Promise<void> {
    return this.secrets.set(PREFIX + conn.id, conn);
  }

  /** FR-SET-6: the connections whose user is not here yet, in one transaction; how many were added. */
  async addMissing(conns: NcConnection[]): Promise<number> {
    const once = [...new Map(conns.map((c) => [c.id, c])).values()];
    return (await this.secrets.addMissing(once.map((c) => [PREFIX + c.id, c]))).length;
  }

  async setLabel(id: string, label: string): Promise<void> {
    const next = await this.secrets.update<NcConnection>(PREFIX + id, (c) => c && { ...c, label });
    if (!next) throw new Error('No such Namecheap connection');
  }

  remove(id: string): Promise<void> {
    return this.secrets.delete(PREFIX + id);
  }
}

export function ncCredential(conn: NcConnection): NcCredential {
  return { user: conn.user, key: conn.key, clientIp: conn.clientIp };
}
