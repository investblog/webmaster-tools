// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createSelector, type Option } from '@/panel/selector';

const A: Option[] = [
  { value: '', label: 'All' },
  { value: 'done', label: 'Done' },
  { value: 'failed', label: 'Failed' },
];

function setup(options = A) {
  const label = document.createElement('span');
  label.id = 'lbl';
  const onChange = vi.fn();
  const s = createSelector('lbl', onChange);
  document.body.append(label, s.root);
  s.setOptions(options);
  const trigger = s.root.querySelector<HTMLButtonElement>('.dropdown__trigger') as HTMLButtonElement;
  const menu = s.root.querySelector<HTMLElement>('[role="listbox"]') as HTMLElement;
  const rows = () => [...menu.querySelectorAll<HTMLButtonElement>('[role="option"]')];
  const key = (target: HTMLElement, k: string) => {
    const e = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true });
    target.dispatchEvent(e);
    return e;
  };
  return { s, onChange, trigger, menu, rows, key };
}

afterEach(() => {
  document.body.replaceChildren();
});

describe('createSelector — 301-ui listbox in place of <select>', () => {
  it('names the trigger and the listbox by the visible label, marks the selected option', () => {
    const { trigger, menu, rows } = setup();
    expect(trigger.getAttribute('aria-haspopup')).toBe('listbox');
    expect(trigger.getAttribute('aria-labelledby')).toBe(`lbl ${trigger.id}`);
    expect(trigger.getAttribute('aria-controls')).toBe(menu.id);
    expect(menu.getAttribute('aria-labelledby')).toBe('lbl');
    expect(rows().map((r) => r.getAttribute('aria-selected'))).toEqual(['true', 'false', 'false']);
    expect(trigger.textContent).toBe('All');
  });

  it('ArrowDown opens and focuses the selected option; arrows and End move focus', () => {
    const { s, trigger, rows, key } = setup();
    key(trigger, 'ArrowDown');
    expect(s.isOpen).toBe(true);
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement).toBe(rows()[0]);
    key(rows()[0] as HTMLElement, 'ArrowDown');
    expect(document.activeElement).toBe(rows()[1]);
    key(rows()[1] as HTMLElement, 'End');
    expect(document.activeElement).toBe(rows()[2]);
    key(rows()[2] as HTMLElement, 'ArrowDown'); // clamps at the end
    expect(document.activeElement).toBe(rows()[2]);
  });

  it('picking an option closes, refocuses the trigger and fires onChange once', () => {
    const { s, onChange, trigger, rows } = setup();
    trigger.click();
    rows()[2]?.click();
    expect(s.isOpen).toBe(false);
    expect(s.value).toBe('failed');
    expect(trigger.textContent).toBe('Failed');
    expect(document.activeElement).toBe(trigger);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith('failed');
    trigger.click();
    rows()[2]?.click(); // same value again: no change event
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('Escape closes only the menu: default prevented, the event does not reach the dialog', () => {
    const { s, trigger, rows, key } = setup();
    const outer = vi.fn();
    document.addEventListener('keydown', outer);
    trigger.click();
    const e = key(rows()[0] as HTMLElement, 'Escape');
    document.removeEventListener('keydown', outer);
    expect(e.defaultPrevented).toBe(true);
    expect(outer).not.toHaveBeenCalled();
    expect(s.isOpen).toBe(false);
    expect(document.activeElement).toBe(trigger);
  });

  it('setting value does not fire onChange', () => {
    const { s, onChange } = setup();
    s.value = 'done';
    expect(s.value).toBe('done');
    s.value = 'gone';
    expect(s.value).toBe('');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('options that arrive while open wait; on close a vanished value resets and onChange fires', () => {
    const { s, onChange, trigger, rows } = setup();
    s.value = 'failed';
    trigger.click();
    s.setOptions([A[0] as Option, A[1] as Option]); // 'failed' is gone
    expect(rows()).toHaveLength(3); // the open menu keeps its rows
    expect(s.value).toBe('failed');
    s.close();
    expect(rows()).toHaveLength(2);
    expect(s.value).toBe('');
    expect(trigger.textContent).toBe('All');
    expect(onChange).toHaveBeenCalledExactlyOnceWith('');
  });

  it('A → B → A while open ends at A, with no change', () => {
    const { s, onChange, trigger, rows } = setup();
    s.value = 'failed';
    trigger.click();
    s.setOptions([A[0] as Option]);
    s.setOptions(A);
    s.close();
    expect(rows()).toHaveLength(3);
    expect(s.value).toBe('failed');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('a pointerdown outside closes the menu', () => {
    const { s, trigger } = setup();
    trigger.click();
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    expect(s.isOpen).toBe(false);
  });
});
