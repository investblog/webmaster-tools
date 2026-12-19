/**
 * §8 «Сообщения»: the outcome of an action, or what blocks the next step, is the 301-ui form message
 * (`.panel.panel--compact.panel--{tone}`: a neutral surface, the tone in its border and tint); a counter
 * while typing or picking stays a plain (often muted) line. Errors (`.error`) and warnings (`.warning`)
 * share the recipe. A message overrides `.muted` (the panel rule is more specific), so a hint line can
 * become a message and back.
 */
export type Tone = 'success' | 'info' | 'warning' | 'danger';

const TONES: Tone[] = ['success', 'info', 'warning', 'danger'];

/** Sets the line's look: a message of `tone`, or (none) the line as it was made. */
export function setTone(line: HTMLElement, tone?: Tone): void {
  line.classList.toggle('panel', !!tone);
  line.classList.toggle('panel--compact', !!tone);
  for (const each of TONES) line.classList.toggle(`panel--${each}`, each === tone);
}

/** The line says `text` as a message of `tone` (an empty text hides it: `[role=status]:empty`). */
export function say(line: HTMLElement, text: string, tone?: Tone): void {
  setTone(line, tone);
  if (line.textContent !== text) line.textContent = text; // a live region: said once
}
