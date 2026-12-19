// @vitest-environment happy-dom
// §8 «Копирование»: the icon button puts its value on the clipboard and says so for a moment.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { COPIED_MS, copyable, copyButton } from '@/panel/copy';

let writeText: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.useFakeTimers();
  writeText = vi.fn(async () => {});
  vi.stubGlobal('browser', {
    i18n: { getMessage: (key: string, subs?: string[]) => [key, ...(subs ?? [])].join(':') },
  });
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const glyph = (b: HTMLElement) => b.querySelector('use')?.getAttribute('href');
const click = async (b: HTMLElement) => {
  b.click();
  await vi.advanceTimersByTimeAsync(0);
};

describe('copy button', () => {
  it('copies the value, shows a check and "Copied", then goes back', async () => {
    const b = copyButton('chad.ns.cloudflare.com', 'chad.ns.cloudflare.com');
    expect(b.getAttribute('aria-label')).toBe('actionCopy:chad.ns.cloudflare.com');
    expect(b.type).toBe('button');
    expect(glyph(b)).toBe('/icons-sprite.svg#i-copy');
    await click(b);
    expect(writeText).toHaveBeenCalledWith('chad.ns.cloudflare.com');
    expect(b.getAttribute('aria-label')).toBe('copyDone');
    expect(b.dataset.copied).toBe('ok');
    expect(glyph(b)).toBe('/icons-sprite.svg#i-check');
    await vi.advanceTimersByTimeAsync(COPIED_MS);
    expect(b.getAttribute('aria-label')).toBe('actionCopy:chad.ns.cloudflare.com');
    expect(b.dataset.copied).toBeUndefined();
    expect(glyph(b)).toBe('/icons-sprite.svg#i-copy');
  });

  it('a refusal is said, not hidden', async () => {
    writeText.mockRejectedValueOnce(new DOMException('denied', 'NotAllowedError'));
    const b = copyButton('x', 'TXT');
    await click(b);
    expect(b.getAttribute('aria-label')).toBe('copyFailed');
    expect(b.dataset.copied).toBe('error');
  });

  it('a second click within the moment keeps "Copied" for its own full moment', async () => {
    const b = copyButton('x', 'TXT');
    await click(b);
    await vi.advanceTimersByTimeAsync(COPIED_MS - 100);
    await click(b);
    await vi.advanceTimersByTimeAsync(200);
    expect(b.getAttribute('aria-label')).toBe('copyDone');
  });

  it('copyable: the value and its button on one line', () => {
    const line = copyable('google-site-verification=abc', 'TXT');
    expect(line.querySelector('.copyable__value')?.textContent).toBe('google-site-verification=abc');
    expect(line.querySelector('button')?.getAttribute('aria-label')).toBe('actionCopy:TXT');
  });
});
