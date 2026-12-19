// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { say, setTone } from '../src/panel/note';

describe('§8 messages: say / setTone', () => {
  it('a tone makes the line a 301-ui form message; another tone replaces it; none takes it back', () => {
    const line = document.createElement('p');
    line.className = 'muted';
    say(line, 'found', 'success');
    expect(line.textContent).toBe('found');
    expect([...line.classList].sort()).toEqual(['muted', 'panel', 'panel--compact', 'panel--success']);
    say(line, 'lost some', 'warning');
    expect(line.classList.contains('panel--success')).toBe(false);
    expect(line.classList.contains('panel--warning')).toBe(true);
    setTone(line);
    expect([...line.classList]).toEqual(['muted']);
  });

  it('the same text is not set again: a live region says it once', () => {
    const line = document.createElement('p');
    say(line, 'same', 'info');
    const node = line.firstChild;
    say(line, 'same', 'info');
    expect(line.firstChild).toBe(node);
  });
});
