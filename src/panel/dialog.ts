/**
 * Confirmation dialog — the 301-ui `.dialog--warning` look on a native modal <dialog> (as the drawer:
 * the page behind is inert, Tab stays inside, Escape cancels). Text goes in as text, never as HTML.
 * Resolves true only on the confirm button; Escape, × and Cancel resolve false (`chooseWarning`: a
 * second way to go on, the answer named). Focus returns to the element that had it.
 */

import { el } from '@shared/dom';
import { t } from '@shared/i18n';
import { icon } from '@shared/icons';

let seq = 0;

export interface WarningDialog {
  title: string;
  intro?: string;
  items: string[];
  confirm: string;
  /** The button that says no — when "Cancel" would read as the action itself (cancelling a job). */
  dismiss?: string;
  /** The confirm button in the danger colour: it deletes or ends something for good. */
  danger?: boolean;
  /** A second way to go on, between confirm and cancel (`chooseWarning` says which was pressed). */
  alternative?: string;
}

export function confirmWarning(host: HTMLElement, spec: WarningDialog): Promise<boolean> {
  return chooseWarning(host, spec).then((answer) => answer === 'confirm');
}

/** As `confirmWarning`, with the answer named: Escape, × and Cancel give null. */
export function chooseWarning(host: HTMLElement, spec: WarningDialog): Promise<'confirm' | 'alternative' | null> {
  const titleId = `dialog-title-${++seq}`;
  const back = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const ok = el(
    'button',
    { type: 'button', class: `btn ${spec.danger ? 'btn--danger' : 'btn--primary'}`, 'data-confirm': '' },
    spec.confirm,
  );
  const alt = spec.alternative
    ? el('button', { type: 'button', class: 'btn btn--ghost', 'data-alternative': '' }, spec.alternative)
    : null;
  const cancel = el('button', { type: 'button', class: 'btn btn--ghost' }, spec.dismiss ?? t('actionCancel'));
  const close = el('button', { type: 'button', class: 'btn-icon', 'aria-label': t('actionClose') }, icon('close'));
  const root = el(
    'dialog',
    { class: 'dialog dialog--warning', 'aria-labelledby': titleId },
    el(
      'div',
      { class: 'dialog__header' },
      el('h2', { class: 'dialog__title', id: titleId }, ...[icon('warning'), ` ${spec.title}`]),
      close,
    ),
    el(
      'div',
      { class: 'dialog__body' },
      ...(spec.intro ? [el('p', {}, spec.intro)] : []),
      el('ul', { class: 'dialog__list' }, ...spec.items.map((item) => el('li', {}, item))),
    ),
    el('div', { class: 'dialog__footer' }, ok, ...(alt ? [alt] : []), cancel),
  );
  host.append(root);
  return new Promise((resolve) => {
    const done = (answer: 'confirm' | 'alternative' | null) => {
      if (root.open) root.close();
      root.remove();
      back?.focus();
      resolve(answer);
    };
    ok.addEventListener('click', () => done('confirm'));
    alt?.addEventListener('click', () => done('alternative'));
    cancel.addEventListener('click', () => done(null));
    close.addEventListener('click', () => done(null));
    // Escape: the native `cancel` event; the dialog closes itself, the answer is no.
    root.addEventListener('cancel', (e) => {
      e.preventDefault();
      done(null);
    });
    root.showModal();
    cancel.focus();
  });
}
