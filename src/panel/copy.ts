import { el } from '@shared/dom';
import { t } from '@shared/i18n';
import { icon } from '@shared/icons';

/** How long the button shows that the value was copied (§8 "Копирование"). */
export const COPIED_MS = 1600;

/**
 * §8: an icon button that puts `value` on the clipboard. `what` names it ("Copy <what>"); for a moment
 * after the click the icon is a check and the name says "Copied" (or that the browser refused).
 */
export function copyButton(value: string, what: string): HTMLButtonElement {
  const name = t('actionCopy', what);
  const button = el(
    'button',
    { type: 'button', class: 'btn-icon copy-btn', 'aria-label': name, title: name },
    icon('copy'),
  );
  let timer: ReturnType<typeof setTimeout> | undefined;
  const show = (label: string, glyph: 'copy' | 'check', state?: string) => {
    button.setAttribute('aria-label', label);
    button.title = label;
    button.replaceChildren(icon(glyph));
    if (state) button.dataset.copied = state;
    else delete button.dataset.copied;
  };
  button.addEventListener('click', async () => {
    clearTimeout(timer);
    try {
      await navigator.clipboard.writeText(value);
      show(t('copyDone'), 'check', 'ok');
    } catch {
      show(t('copyFailed'), 'copy', 'error');
    }
    timer = setTimeout(() => show(name, 'copy'), COPIED_MS);
  });
  return button;
}

/** A value with its copy button on one line; a long value wraps, the button stays. */
export function copyable(value: string, what: string): HTMLSpanElement {
  return el('span', { class: 'copyable' }, el('span', { class: 'copyable__value' }, value), copyButton(value, what));
}
