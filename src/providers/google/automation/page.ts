/**
 * ADR-0009 p. 7: how the content script acts on the live GSC page — the only code that types and clicks.
 * Typing as measured live (2026-12-13, docs/research/gsc-ui.md): the value through the input's own
 * setter, an `input` event, then Enter. The synthetic click works on the live page (the panel run of
 * 2026-12-13: 10 requests from the content script); should Google start to ignore it, `press` is the fix.
 */

import type { Page } from './indexing-loop';
import { isVisible } from './selectors';

const valueSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;

export function typeUrl(input: HTMLInputElement, url: string): void {
  input.focus();
  // The page's framework tracks the value through the prototype setter; a plain assignment may be missed.
  if (valueSetter) valueSetter.call(input, url);
  else input.value = url;
  input.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: url }));
  for (const type of ['keydown', 'keypress', 'keyup'])
    input.dispatchEvent(
      new KeyboardEvent(type, { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true }),
    );
}

export function pressControl(el: HTMLElement): void {
  const r = el.getBoundingClientRect();
  const at = {
    bubbles: true,
    cancelable: true,
    composed: true,
    clientX: r.x + r.width / 2,
    clientY: r.y + r.height / 2,
  };
  el.dispatchEvent(new PointerEvent('pointerdown', at));
  el.dispatchEvent(new MouseEvent('mousedown', at));
  el.dispatchEvent(new PointerEvent('pointerup', at));
  el.dispatchEvent(new MouseEvent('mouseup', at));
  el.click();
}

export function livePage(): Page {
  return { href: () => location.href, doc: document, visible: isVisible, type: typeUrl, press: pressControl };
}
