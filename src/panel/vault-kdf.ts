/**
 * Runs one KDF request in a fresh worker (FR-VAULT-3) and ends it: the password does not outlive the
 * answer. `signal` ends it early (the drawer closed or another view opened): the result is then an error.
 */

import type { KdfRequest, KdfResult } from '@shared/vault/kdf-ops';

export type KdfRunner = (
  req: KdfRequest,
  progress?: (done: number) => void,
  signal?: AbortSignal,
) => Promise<KdfResult>;

export const workerKdf: KdfRunner = (req, progress, signal) =>
  new Promise((resolve) => {
    if (signal?.aborted) {
      resolve({ op: 'error', error: 'failed', detail: 'aborted' });
      return;
    }
    const worker = new Worker(new URL('./vault.worker.ts', import.meta.url), { type: 'module' });
    const done = (r: KdfResult) => {
      worker.terminate();
      signal?.removeEventListener('abort', aborted);
      resolve(r);
    };
    const aborted = () => done({ op: 'error', error: 'failed', detail: 'aborted' });
    signal?.addEventListener('abort', aborted);
    worker.onmessage = (e: MessageEvent<KdfResult | { op: 'progress'; done: number }>) => {
      if (e.data.op === 'progress') progress?.(e.data.done);
      else done(e.data);
    };
    worker.onerror = (e) => {
      e.preventDefault();
      done({ op: 'error', error: 'failed', detail: e.message });
    };
    worker.postMessage(req);
  });
