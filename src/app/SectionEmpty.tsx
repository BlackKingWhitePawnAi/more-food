import { Icon } from './Icon'
import type { SectionId } from './navigation'
import styles from './App.module.css'

interface SectionEmptyProps {
  icon: SectionId
  title: string
  description: string
  detail: string
}

export function SectionEmpty({ icon, title, description, detail }: SectionEmptyProps) {
  return (
    <section className={styles.emptyCard} aria-label={title}>
      <div className={styles.emptyIcon}><Icon name={icon} size={34} /></div>
      <h2>{title}</h2>
      <p>{description}</p>
      <p className={styles.detail}>{detail}</p>
    </section>
  )
}
