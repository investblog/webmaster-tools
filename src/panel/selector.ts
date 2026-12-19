/**
 * Value selector — the 301-ui dropdown listbox in place of a native <select> (StyleGuide: "No native
 * <select>"). Select-like API: `value` (setting it fires nothing) and one `onChange`. Keyboard: Enter,
 * Space or ↓ opens; ↑/↓/Home/End move; Enter/Space pick; Escape closes the menu only (also inside a
 * modal <dialog>); Tab closes. Options are replaced only when they change and never while the menu is
 * open, so a refresh behind it does not drop the user's place.
 */

import { el } from '@shared/dom';
import { icon } from '@shared/icons';

export interface Option {
  value: string;
  label: string;
}

let seq = 0;

export function createSelector(labelledBy: string, onChange: (value: string) => void) {
  const id = `selector-${++seq}`;
  const current = el('span', { class: 'btn-chip__label' });
  const trigger = el(
    'button',
    {
      type: 'button',
      id: `${id}-trigger`,
      class: 'btn-chip btn-chip--dropdown dropdown__trigger',
      'aria-haspopup': 'listbox',
      'aria-expanded': 'false',
      'aria-labelledby': `${labelledBy} ${id}-trigger`,
    },
    current,
    icon('chevron-down', 'btn-chip__chevron'),
  );
  const menu = el('div', {
    class: 'dropdown__menu',
    role: 'listbox',
    id: `${id}-menu`,
    tabindex: '-1',
    'aria-labelledby': labelledBy,
  });
  trigger.setAttribute('aria-controls', menu.id);
  const root = el('div', { class: 'dropdown' }, trigger, menu);

  let options: Option[] = [];
  let value = '';
  let pending: Option[] | null = null;

  const rows = () => [...menu.querySelectorAll<HTMLButtonElement>('[role="option"]')];
  const isOpen = () => root.classList.contains('dropdown--open');

  function paint(): void {
    current.textContent = options.find((o) => o.value === value)?.label ?? '';
    for (const r of rows()) {
      const on = r.dataset.value === value;
      r.setAttribute('aria-selected', String(on));
      r.classList.toggle('dropdown__item--selected', on);
    }
  }

  function build(next: Option[]): void {
    options = next;
    menu.replaceChildren(
      ...next.map((o) => {
        const row = el(
          'button',
          { type: 'button', class: 'dropdown__item', role: 'option', 'data-value': o.value, tabindex: '-1' },
          o.label,
        );
        row.addEventListener('click', () => pick(o.value));
        return row;
      }),
    );
    if (!next.some((o) => o.value === value)) value = next[0]?.value ?? '';
    paint();
  }

  function open(): void {
    root.classList.add('dropdown--open');
    trigger.setAttribute('aria-expanded', 'true');
    (rows().find((r) => r.dataset.value === value) ?? rows()[0])?.focus();
  }

  /**
   * Closes the menu and applies options deferred while it was open. If that (or a pick) leaves a value
   * other than `before`, onChange fires once: the owner's view never keeps filtering by a value the
   * chip no longer shows.
   */
  function close(refocus: boolean, before = value): void {
    if (!isOpen()) return;
    root.classList.remove('dropdown--open');
    trigger.setAttribute('aria-expanded', 'false');
    if (refocus) trigger.focus();
    if (pending) {
      const next = pending;
      pending = null;
      build(next);
    }
    if (value !== before) onChange(value);
  }

  function pick(v: string): void {
    const before = value;
    value = v;
    paint();
    close(true, before);
  }

  trigger.addEventListener('click', () => (isOpen() ? close(true) : open()));
  trigger.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      open();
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
      // Close the menu, not the dialog around it: no default (cancel) and no bubbling.
      e.preventDefault();
      e.stopPropagation();
      // Mark for the dialog's `cancel` handler (drawer.ts) in case the engine still sends it.
      root.dataset.escaped = '1';
      setTimeout(() => delete root.dataset.escaped);
      close(true);
    } else if (e.key === 'Tab') {
      close(false);
    }
  });
  // A click elsewhere closes the menu.
  document.addEventListener('pointerdown', (e) => {
    if (isOpen() && !root.contains(e.target as Node)) close(false);
  });

  return {
    root,
    get value() {
      return value;
    },
    set value(v: string) {
      value = options.some((o) => o.value === v) ? v : (options[0]?.value ?? '');
      paint();
    },
    get isOpen() {
      return isOpen();
    },
    /** Close the menu (e.g. its drawer closed), applying deferred options. */
    close() {
      close(false);
    },
    /** Replace the options when they differ; while the menu is open, wait until it closes. */
    setOptions(next: Option[]) {
      // Compare with what will be shown once the menu closes (A → B → A while open must end at A).
      const target = pending ?? options;
      const same =
        next.length === target.length &&
        next.every((o, i) => o.value === target[i]?.value && o.label === target[i]?.label);
      if (same) return;
      if (isOpen()) pending = next;
      else build(next);
    },
  };
}
