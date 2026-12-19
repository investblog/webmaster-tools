import { afterEach, expect, it, vi } from 'vitest';
import { coalesce } from '@/background/coalesce';

afterEach(() => {
  vi.useRealTimers();
});

it('a burst of calls fires once after the wait; a later call starts a new wait', () => {
  vi.useFakeTimers();
  const fn = vi.fn();
  const notify = coalesce(fn, 1000);
  notify();
  notify();
  vi.advanceTimersByTime(999);
  notify();
  expect(fn).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(fn).toHaveBeenCalledTimes(1); // the burst, counted from its first call
  notify();
  vi.advanceTimersByTime(1000);
  expect(fn).toHaveBeenCalledTimes(2);
});
