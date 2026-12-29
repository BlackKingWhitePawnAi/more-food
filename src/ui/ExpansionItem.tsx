import {useId,type DetailsHTMLAttributes,type ReactNode} from 'react'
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

/** Controlled disclosure for top-level sections with optional independent
 * header actions. The disclosure button owns the entire remaining header;
 * accessory buttons are real siblings, never nested interactive controls. */
export function SectionExpansionItem({title,heading,open,onToggle,action,children,headerTestId,description}:{
  title:string;heading:ReactNode;open:boolean;onToggle:()=>void;action?:ReactNode;children:ReactNode;headerTestId?:string;description?:string
}){
  const panelId=useId()
  return <section className={styles.sectionItem} aria-label={title} data-expansion-item data-expanded={open}>
    <div className={styles.sectionHeader}>
      <h2 className={styles.sectionTitle}><button type="button" className={styles.sectionButton} aria-label={title} aria-describedby={description?panelId+'-description':undefined} aria-expanded={open} aria-controls={panelId} onClick={onToggle} data-testid={headerTestId}>
        <span className={styles.label}>{heading}</span><span className={styles.chevron} data-expansion-chevron aria-hidden="true"><Icon name="chevron" size={20}/></span>
      </button></h2>
      {action}{description&&<span id={panelId+'-description'} hidden>{description}</span>}
    </div>
    <div id={panelId} className={styles.sectionContent} hidden={!open}>{open&&children}</div>
  </section>
}
