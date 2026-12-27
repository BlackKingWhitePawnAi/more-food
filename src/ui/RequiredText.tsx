import type { ReactNode } from 'react'

/** Native required/owning-field validation provides the accessible requirement;
 * the small mark is visual and must not alter the label's accessible name. */
export function RequiredMark(){return <span aria-hidden="true" className="mf-required-mark"/>}
export function RequiredText({children}:{children:ReactNode}){return <span>{children}<RequiredMark/></span>}
