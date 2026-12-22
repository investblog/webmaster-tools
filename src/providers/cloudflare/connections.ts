/**
 * Cloudflare connections — ADR-0004, FR-SET-3/5: every saved token is one record `cf:<token id>` in the
 * background-only `secrets` store (IndexedDB), kept across restarts. Token, account ID and label live in
 * one record, so writing one connection never touches another. The panel gets `CfConnectionInfo` only.
 */

import type { CfConnectionInfo } from '@shared/messaging';
import type { SecretStore } from '@/background/store';
import type { CfCredential } from './client';

const PREFIX = 'cf:';

export interface CfConnection extends CfConnectionInfo {
  token: string;
  /**
   * ADR-0005 p. 8, background only: for a token without `accountId`, the one account all its zones are
   * in; `""` when they span several. Absent: not known yet. Not `accountId`, which picks the verify path.
   */
  zonesAccount?: string;
}

export class CloudflareConnections {
  constructor(private readonly secrets: SecretStore) {}

  /** Oldest first: when two connections see one zone, the older one wins (ADR-0004, p. 6). */
  async list(): Promise<CfConnection[]> {
    const all = await this.secrets.values<CfConnection>(PREFIX);
    return all.sort((a, b) => a.addedAt - b.addedAt || a.id.localeCompare(b.id));
  }

  /** What the panel may see: no tokens (NFR-SEC-1). */
  async info(): Promise<CfConnectionInfo[]> {
    return (await this.list()).map(({ id, label, accountId, zonesAccount, addedAt }) => {
      const account = accountId || zonesAccount;
      return { id, label, accountId, ...(account ? { account } : {}), addedAt };
    });
  }

  get(id: string): Promise<CfConnection | undefined> {
    return this.secrets.get<CfConnection>(PREFIX + id);
  }

  /** Keeps a token the caller has already verified; `id` is Cloudflare's token id. */
  save(conn: CfConnection): Promise<void> {
    return this.secrets.set(PREFIX + conn.id, conn);
  }

  /** FR-SET-6: the connections whose id is not here yet, in one transaction; returns how many were added. */
  async addMissing(conns: CfConnection[]): Promise<number> {
    const once = [...new Map(conns.map((c) => [c.id, c])).values()]; // an id twice in a file counts once
    return (await this.secrets.addMissing(once.map((c) => [PREFIX + c.id, c]))).length;
  }

  /** In one transaction: a `zonesAccount` found meanwhile is not lost to a stale copy. */
  async setLabel(id: string, label: string): Promise<void> {
    const next = await this.secrets.update<CfConnection>(PREFIX + id, (c) => c && { ...c, label });
    if (!next) throw new Error('No such Cloudflare connection');
  }

  /** Records what `zonesAccount` was found to be; a connection removed meanwhile stays removed. */
  async setZonesAccount(id: string, account: string): Promise<void> {
    await this.secrets.update<CfConnection>(PREFIX + id, (c) => c && { ...c, zonesAccount: account });
  }

  remove(id: string): Promise<void> {
    return this.secrets.delete(PREFIX + id);
  }
}

export function credential(conn: CfConnection): CfCredential {
  return { token: conn.token, accountId: conn.accountId };
}
