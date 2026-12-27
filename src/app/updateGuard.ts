/** A refresh is stronger than a swipe: any visible editor, draft, modal or
 * in-flight operation blocks it. Passive calendar controls aren't editors. */
export function blocksAppUpdate(main: HTMLElement): boolean {
  if (document.querySelector('dialog[open], [role="dialog"][aria-modal="true"]')) return true
  return Array.from(main.querySelectorAll('form:not([data-swipe-passive]), [data-no-swipe], [role="listbox"], [aria-busy="true"]'))
    .some(el => !el.closest('[hidden], [inert]') && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden')
}
