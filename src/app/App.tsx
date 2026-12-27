import { useRef, useState } from 'react'
import type { SectionId } from './navigation'
import { defaultSection, getSection, sections } from './navigation'
import { Icon } from './Icon'
import { MealPlan } from '../features/meal-plan/MealPlan'
import { Shopping } from '../features/shopping/Shopping'
import { Recipes } from '../features/recipes/Recipes'
import { Products } from '../features/products/Products'
import styles from './App.module.css'

const screens = {
  'meal-plan': MealPlan,
  shopping: Shopping,
  recipes: Recipes,
  products: Products,
} satisfies Record<SectionId, () => React.JSX.Element>

export default function App() {
  const [activeSection, setActiveSection] = useState<SectionId>(defaultSection)
  const settingsDialog = useRef<HTMLDialogElement>(null)
  const section = getSection(activeSection)
  const Screen = screens[activeSection]
  return (
    <div className={styles.shell}>
      <a className={styles.skipLink} href="#main-content">Перейти к содержимому</a>
      <aside className={styles.sidebar}>
        <div className={styles.brand}>
          <div className={styles.brandIcon}><Icon name="brand" size={28} /></div>
          <div><strong>More Food</strong><small>Питание без лишнего</small></div>
        </div>
        <nav className={styles.navigation} aria-label="Основная навигация">
          {sections.map(({ id, label }) => (
            <button type="button" className={styles.navItem} key={id}
              aria-current={activeSection === id ? 'page' : undefined}
              onClick={() => setActiveSection(id)}>
              <Icon name={id} size={23} /><span>{label}</span>
            </button>
          ))}
        </nav>
        <button type="button" className={styles.desktopSettings} onClick={() => settingsDialog.current?.showModal()}>
          <Icon name="settings" size={22} /> Настройки
        </button>
      </aside>

      <main className={styles.main} id="main-content" tabIndex={-1}>
        <header className={styles.header}>
          <div>
            <p className={styles.eyebrow}>More Food</p>
            <h1>{section.label}</h1>
            <p className={styles.subtitle}>{section.subtitle}</p>
          </div>
          <button type="button" className={styles.mobileSettings} aria-label="Настройки"
            onClick={() => settingsDialog.current?.showModal()}>
            <Icon name="settings" />
          </button>
        </header>
        <div className={styles.overview}>
          <span className={styles.tag}>Локальная версия</span>
          <span>Каталог и рецепты</span>
        </div>
        <Screen />
        <footer className={styles.footer}>More Food — личное планирование без аккаунта и обязательного сервера.</footer>
      </main>

      <dialog ref={settingsDialog} className={styles.dialog} aria-labelledby="settings-title">
        <header className={styles.dialogHeader}>
          <h2 id="settings-title">Настройки</h2>
          <form method="dialog">
            <button type="submit" className={styles.iconButton} aria-label="Закрыть настройки"><Icon name="close" /></button>
          </form>
        </header>
        <p>Приложение проектируется для хранения данных в браузере без аккаунта. Каталог продуктов сохраняется локально. Дни закупок и резервное копирование будут подключены на следующих этапах.</p>
        <form method="dialog"><button className={styles.closeButton}>Готово</button></form>
      </dialog>
    </div>
  )
}
