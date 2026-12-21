/**
 * The vault's KDF worker (FR-VAULT-3, ADR-0017 p. 3): Argon2id takes ~1 s and 64 MiB — off the panel's
 * thread. One request per worker; the panel ends it after the answer.
 */

import { type KdfRequest, runKdf } from '@shared/vault/kdf-ops';

let last = 0;
self.onmessage = async (e: MessageEvent<KdfRequest>) => {
  const result = await runKdf(e.data, (done) => {
    // A few progress messages, not one per block.
    if (done - last >= 0.05 || done === 1) {
      last = done;
      self.postMessage({ op: 'progress', done });
    }
  });
  self.postMessage(result);
};
