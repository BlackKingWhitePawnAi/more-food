// Track user operations synchronously until their promises settle. Unlike DOM
// markers this survives an incidental unmount (e.g. a refreshed live query).
let pending = 0
export async function trackAppOperation<T>(action: () => Promise<T>): Promise<T> {
  pending++
  try { return await action() } finally { pending-- }
}

function visible(el: Element): boolean {
  return !el.closest('[hidden], [inert]') && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden'
}

export function hasPendingAppOperation():boolean { return pending > 0 }

export function hasBusyAppOperation(root: ParentNode = document): boolean {
  return pending > 0 || Array.from(root.querySelectorAll('[aria-busy="true"]')).some(visible)
}

/** A refresh is stronger than a swipe: any visible editor, draft, modal or
 * in-flight operation blocks it. Passive calendar controls aren't editors. */
export function blocksAppUpdate(main: HTMLElement): boolean {
  if (hasBusyAppOperation() || document.querySelector('dialog[open], [role="dialog"][aria-modal="true"]')) return true
  return Array.from(main.querySelectorAll('form:not([data-swipe-passive]), [data-no-swipe], [role="listbox"]')).some(visible)
}
