import {
  blockOf,
  isVisible,
  resourceOf,
  SEL,
  type UiElement,
  type UiLanguage,
  uiLanguage,
  type Visible,
  visibleAll,
} from './selectors';

/**
 * FR-IDX-4, at the start: the tab shows a property with one inspection field. Anything else and the job
 * does not begin. The language is not checked (owner, 2026-12-19): the loop goes by the structure; only
 * the quota and refusal titles (FR-IDX-8) and "Validate fix" (FR-IDX-12) need a captured language —
 * `language` is null in another one, `lang` names it (primary subtag).
 */
export type StartCheck =
  | { ok: true; resource: string; language: UiLanguage | null; lang: string; searchInput: HTMLInputElement }
  | { ok: false; reason: 'no_resource' }
  | { ok: false; reason: 'ui_changed'; element: UiElement };

export function checkStart(doc: Document, href: string, visible: Visible = isVisible): StartCheck {
  const resource = resourceOf(href);
  if (!resource) return { ok: false, reason: 'no_resource' };
  const lang = doc.documentElement.lang.trim().toLowerCase().split('-')[0] ?? '';
  const inputs = visibleAll(doc, SEL.searchInput, visible);
  if (inputs.length !== 1 || !(inputs[0] instanceof HTMLInputElement)) {
    return { ok: false, reason: 'ui_changed', element: 'searchInput' };
  }
  return { ok: true, resource, language: uiLanguage(lang), lang, searchInput: inputs[0] };
}

/**
 * FR-IDX-4, after an inspection: one visible request block with one visible button; with `id`, the block
 * must be that inspection's (ADR-0009 p. 4.3) — never a block left from the one before.
 */
export type ResultCheck =
  | { ok: true; button: HTMLElement }
  | { ok: false; reason: 'ui_changed'; element: 'requestBlock' | 'requestButton' };

export function checkResult(root: ParentNode, visible: Visible = isVisible, id?: string): ResultCheck {
  const blocks = visibleAll(root, SEL.requestBlock, visible);
  const block = blocks[0];
  if (blocks.length !== 1 || !block || (id !== undefined && !blockOf(block, id)))
    return { ok: false, reason: 'ui_changed', element: 'requestBlock' };
  const buttons = visibleAll(block, SEL.requestButton, visible);
  if (buttons.length !== 1 || !(buttons[0] instanceof HTMLElement)) {
    return { ok: false, reason: 'ui_changed', element: 'requestButton' };
  }
  return { ok: true, button: buttons[0] };
}
