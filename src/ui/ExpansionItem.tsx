import type { DetailsHTMLAttributes, ReactNode } from 'react'
import { Icon } from '../app/Icon'
import styles from './ExpansionItem.module.css'

type ExpansionItemProps = DetailsHTMLAttributes<HTMLDetailsElement> & {
  heading: ReactNode
}

/** Keep the native disclosure semantics, focus, keyboard and open/toggle behavior. */
export function ExpansionItem({ heading, children, className = '', ...props }: ExpansionItemProps) {
  return <details {...props} className={`${styles.item} ${className}`} data-expansion-item>
    <summary className={styles.heading}>
      <span className={styles.label}>{heading}</span>
      <span className={styles.chevron} data-expansion-chevron aria-hidden="true">
        <Icon name="chevron" size={20} />
      </span>
    </summary>
    {children}
  </details>
}
