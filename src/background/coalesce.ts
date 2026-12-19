/**
 * Calls `fn` once, `ms` after the first of a burst of calls; calls during that wait join it. Used to tell
 * the panel about finished steps at most about once a second (§8): a tick may run many quick steps.
 */
export function coalesce(fn: () => void, ms: number): () => void {
  let pending = false;
  return () => {
    if (pending) return;
    pending = true;
    setTimeout(() => {
      pending = false;
      fn();
    }, ms);
  };
}
