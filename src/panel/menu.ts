/**
 * Action menu — a button that opens a list of actions (WAI-ARIA menu button), on the 301-ui dropdown
 * styles the value selector uses (selector.ts). Unlike the selector it keeps no value: every pick runs
 * `onPick`, the same item twice included. A disabled item stays in the list and in keyboard reach
 * (with its note, e.g. "soon"), but picking it does nothing. Keyboard: Enter, Space or ↓ opens;
 * ↑/↓/Home/End move; Enter/Space pick; Escape closes and returns to the button; Tab closes.
 */

import { el } from '@shared/dom';
import { type IconName, icon, withIcon } from '@shared/icons';

export interface MenuItem {
  id: string;
  label: string;
  glyph?: IconName;
  /** Shown, not pickable; `note` says why. */
  disabled?: boolean;
  note?: string;
}

let seq = 0;

export function createMenu(label: string, glyph: IconName, items: MenuItem[], onPick: (id: string) => void) {
  const id = `menu-${++seq}`;
  const trigger = el(
    'button',
    {
      type: 'button',
      id: `${id}-trigger`,
      class: 'btn btn--primary dropdown__trigger',
      'aria-haspopup': 'menu',
      'aria-expanded': 'false',
      'aria-controls': `${id}-menu`,
    },
    ...withIcon(glyph, label),
    icon('chevron-down', 'btn-chip__chevron'),
  );
  const menu = el('div', {
    class: 'dropdown__menu',
    role: 'menu',
    id: `${id}-menu`,
    tabindex: '-1',
    'aria-labelledby': trigger.id,
  });
  const root = el('div', { class: 'dropdown' }, trigger, menu);

  menu.append(
    ...items.map((item) => {
      const row = el(
        'button',
        { type: 'button', class: 'dropdown__item', role: 'menuitem', 'data-id': item.id, tabindex: '-1' },
        ...(item.glyph ? withIcon(item.glyph, item.label) : [item.label]),
        ...(item.note ? [el('span', { class: 'dropdown__note' }, item.note)] : []),
      );
      // aria-disabled, not `disabled`: the item stays focusable, so the list reads the same to everyone.
      if (item.disabled) row.setAttribute('aria-disabled', 'true');
      row.addEventListener('click', () => pick(item));
      return row;
    }),
  );

  const rows = () => [...menu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')];
  const isOpen = () => root.classList.contains('dropdown--open');

  /** `last`: ↑ opens on the last item (WAI-ARIA menu button). */
  function open(last = false): void {
    root.classList.add('dropdown--open');
    trigger.setAttribute('aria-expanded', 'true');
    const list = rows();
    list[last ? list.length - 1 : 0]?.focus();
  }

  function close(refocus: boolean): void {
    if (!isOpen()) return;
    root.classList.remove('dropdown--open');
    trigger.setAttribute('aria-expanded', 'false');
    if (refocus) trigger.focus();
  }

  function pick(item: MenuItem): void {
    if (item.disabled) return;
    // Focus goes back to the button first: what the pick opens (a drawer) returns focus there too.
    close(true);
    onPick(item.id);
  }

  trigger.addEventListener('click', () => (isOpen() ? close(true) : open()));
  trigger.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      open(e.key === 'ArrowUp');
    }
  });
  menu.addEventListener('keydown', (e) => {
    const list = rows();
    const at = list.indexOf(document.activeElement as HTMLButtonElement);
    const move = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: list.length - 1 }[e.key];
    if (move !== undefined) {
      e.preventDefault();
      list[Math.max(0, Math.min(list.length - 1, move))]?.focus();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close(true);
    } else if (e.key === 'Tab') {
      close(false);
    }
  });
  document.addEventListener('pointerdown', (e) => {
    if (isOpen() && !root.contains(e.target as Node)) close(false);
  });

  return {
    root,
    trigger,
    get isOpen() {
      return isOpen();
    },
  };
}
