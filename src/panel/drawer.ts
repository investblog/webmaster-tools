/**
 * Drawer — the 301-ui side overlay (styles: sidepanel/style.css), built on a modal <dialog>: the page
 * behind is inert, Tab stays inside, Escape closes (native `cancel`). One node, mounted once and
 * reused: the content is refilled, never rebuilt, so list refreshes behind it do not replay the slide-in.
 * The backdrop strip to the left and × close it too; focus returns to the opener, or to `fallback`.
 */

import { el } from '@shared/dom';
import { t } from '@shared/i18n';
import { icon } from '@shared/icons';

let seq = 0;

export interface Drawer {
  root: HTMLDialogElement;
  title: HTMLElement;
  subtitle: HTMLElement;
  body: HTMLElement;
  footer: HTMLElement;
  /** `opener` is looked up on close: the list behind may have re-rendered the button meanwhile. */
  open(opener: () => HTMLElement | null): void;
  close(): void;
  readonly isOpen: boolean;
}

export function createDrawer(onClose: () => void, fallback: () => HTMLElement | null): Drawer {
  const titleId = `drawer-title-${++seq}`;
  const title = el('h2', { class: 'drawer__title', id: titleId });
  const subtitle = el('p', { class: 'drawer__subtitle' });
  const closeButton = el(
    'button',
    { type: 'button', class: 'btn-icon', 'aria-label': t('actionClose') },
    icon('close'),
  );
  const body = el('div', { class: 'drawer__body' });
  const footer = el('div', { class: 'drawer__footer' });
  const root = el(
    'dialog',
    { class: 'drawer', 'aria-labelledby': titleId },
    el(
      'div',
      { class: 'drawer__panel' },
      el('div', { class: 'drawer__header' }, el('div', {}, title, subtitle), closeButton),
      body,
      footer,
    ),
  );
  let opener: () => HTMLElement | null = () => null;

  const drawer: Drawer = {
    root,
    title,
    subtitle,
    body,
    footer,
    open(from) {
      opener = from;
      if (!root.open) root.showModal();
      closeButton.focus();
    },
    close() {
      if (root.open) root.close(); // → 'close' event below
    },
    get isOpen() {
      return root.open;
    },
  };
  root.addEventListener('close', () => {
    onClose();
    (opener() ?? fallback())?.focus();
    opener = () => null;
  });
  // Escape that closed a selector menu inside must not also close the drawer.
  root.addEventListener('cancel', (e) => {
    if (root.querySelector('.dropdown--open, [data-escaped]')) e.preventDefault();
  });
  closeButton.addEventListener('click', () => drawer.close());
  // A click on the dialog box itself (not the panel inside it) is a click on the backdrop strip.
  root.addEventListener('click', (e) => {
    if (e.target === root) drawer.close();
  });
  return drawer;
}
