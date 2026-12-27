import { useCallback, useEffect, useRef, useState } from 'react'
import type { SectionId } from './navigation'
import { defaultSection, getSection, sections } from './navigation'
import { blocksAppUpdate, hasBusyAppOperation } from './updateGuard'
import { adjacentSection, installSectionSwipe } from './sectionSwipe'
import { Icon } from './Icon'
import { MealPlan } from '../features/meal-plan/MealPlan'
import { Shopping } from '../features/shopping/Shopping'
import { Recipes } from '../features/recipes/Recipes'
import { Products } from '../features/products/Products'
import { BackupSettings } from '../features/settings/BackupSettings'
import { catalogue } from '../infrastructure/catalogue/repository'
import styles from './App.module.css'
import { usePwa } from '../infrastructure/pwa/usePwa'
import { Badge, Button, Card, IconButton } from '../ui/components'
import { NotifyProvider, useNotify } from '../ui/notify'

const screens = {
  'meal-plan': MealPlan,
  shopping: Shopping,
  recipes: Recipes,
  products: Products,
} satisfies Record<SectionId, () => React.JSX.Element>

export default function App() { return <NotifyProvider><AppShell /></NotifyProvider> }

function AppShell() {
  const pwa = usePwa()
  const notify = useNotify()
  const [backupBusy,setBackupBusy] = useState(false)
  const [updateBlocked,setUpdateBlocked] = useState(false)
  const [{id:activeSection,motion},setNavigation] = useState<{id:SectionId;motion:'forward'|'backward'|'none'}>({id:defaultSection,motion:'none'})
  const mainRef=useRef<HTMLElement>(null)
  const navigate=useCallback((next:SectionId,swiped=false)=>{
    if(next===activeSection||pwa.updating)return
    if(hasBusyAppOperation()){notify('Дождитесь завершения текущей операции перед переходом.','info');return}
    const forward=sections.findIndex(item=>item.id===next)>sections.findIndex(item=>item.id===activeSection)
    setNavigation({id:next,motion:forward?'forward':'backward'})
    window.scrollTo(0,0)
    if(swiped)mainRef.current?.focus({preventScroll:true})
  },[activeSection,pwa.updating,notify])
  const settingsDialog = useRef<HTMLDialogElement>(null)
  const openSettings=()=>{
    if(hasBusyAppOperation()){notify('Дождитесь завершения текущей операции.','info');return}
    settingsDialog.current?.showModal()
  }
  const [revision, setRevision] = useState(0)
  const [backupSession, setBackupSession] = useState(0)
  const [database, setDatabase] = useState<{ ready: boolean; error?: string }>({ ready: false })
  useEffect(() => {
    let stopped = false
    void catalogue.initialize().then(() => { if (!stopped) setDatabase({ ready: true }) }).catch((error: unknown) => {
      if (!stopped) setDatabase({ ready: false, error: error instanceof Error ? error.message : 'Не удалось открыть хранилище.' })
    })
    return () => { stopped = true }
  }, [])
  useEffect(()=>{
    const main=mainRef.current
    if(!main||!database.ready||pwa.updating)return
    return installSectionSwipe(main,direction=>{
      const next=adjacentSection(activeSection,direction)
      if(next)navigate(next,true)
    })
  },[activeSection,database.ready,navigate,pwa.updating])
  const section = getSection(activeSection)
  const Screen = screens[activeSection]
  return (
    <div className={styles.shell}>
      <a className={styles.skipLink} href="#main-content">Перейти к содержимому</a>
      <aside className={styles.sidebar} inert={pwa.updating}>
        <div className={styles.brand}>
          <div className={styles.brandIcon}><Icon name="brand" size={28} /></div>
          <div><strong>More Food</strong><small>Питание без лишнего</small></div>
        </div>
        <nav className={styles.navigation} aria-label="Основная навигация">
          {sections.map(({ id, label }) => (
            <button type="button" className={styles.navItem} key={id}
              aria-current={activeSection === id ? 'page' : undefined}
              onClick={() => navigate(id)}>
              <span className={styles.navIcon}><Icon name={id} size={24} /></span><span className={styles.navLabel}>{label}</span>
            </button>
          ))}
        </nav>
        <button type="button" className={styles.desktopSettings} onClick={openSettings}>
          <span className={styles.navIcon}><Icon name="settings" size={22} /></span><span className={styles.navLabel}>Настройки</span>
        </button>
      </aside>

      <main ref={mainRef} className={styles.main} id="main-content" tabIndex={-1}>
        <header className={styles.header} inert={pwa.updating}>
          <div>
            <p className={styles.eyebrow}>More Food</p>
            <h1>{section.label}</h1>
            <p className={styles.subtitle}>{section.subtitle}</p>
          </div>
          <IconButton icon="settings" label="Настройки" variant="tonal" className={styles.mobileSettings}
            onClick={openSettings} />
        </header>
        <div className={styles.overview}>
          <Badge icon="check" tone="info">Локальная версия</Badge>
          <Badge icon={pwa.online?'cloud-done':'offline'} tone={pwa.state==='ready'||pwa.state==='waiting'?'success':'neutral'} data-testid="pwa-status" aria-live="polite">{pwa.state==='ready'||pwa.state==='waiting' ? (pwa.online?'Офлайн-доступ готов':'Без сети · данные локально') : pwa.state==='checking'?'Подготовка офлайн-доступа…':pwa.state==='unsupported'?'Офлайн-запуск недоступен в этом режиме':'Не удалось подготовить офлайн-запуск'}</Badge>
        </div>
        {(pwa.state==='waiting'||pwa.updating||pwa.updateMessage) && <section className={styles.update} aria-label="Обновление приложения">
          <p>Доступно обновление. Сохраните незавершённые формы. Приложение обновится только после вашего подтверждения.</p>
          <Button icon="download" disabled={pwa.updating} onClick={()=>{
            if(!database.ready||!mainRef.current||blocksAppUpdate(mainRef.current)){setUpdateBlocked(true);return}
            setUpdateBlocked(false);void pwa.update()
          }}>{pwa.updating?'Обновление…':'Обновить сейчас'}</Button>
          <p aria-live="polite">{pwa.updating?'Проверяем открытые окна и применяем обновление…':updateBlocked?'Сначала сохраните или отмените открытые формы и дождитесь завершения операций.':pwa.updateMessage}</p>
        </section>}
        {database.ready ? <div key={activeSection} className={styles.screenTransition} data-no-swipe={pwa.updating||undefined} inert={pwa.updating} data-section-motion={motion}><Screen key={revision} /></div> : <p role={database.error ? 'alert' : 'status'}>{database.error ?? 'Загрузка локального хранилища…'}</p>}
        <footer className={styles.footer}>More Food — личное планирование без аккаунта и обязательного сервера.</footer>
      </main>

      <dialog ref={settingsDialog} className={styles.dialog} aria-labelledby="settings-title" onCancel={event=>{if(backupBusy||hasBusyAppOperation(event.currentTarget))event.preventDefault()}} onSubmit={event=>{if(backupBusy||hasBusyAppOperation(event.currentTarget))event.preventDefault()}} onClose={() => setBackupSession(value => value + 1)}>
        <header className={styles.dialogHeader}>
          <h2 id="settings-title">Настройки</h2>
          <form method="dialog">
            <IconButton type="submit" icon="close" label="Закрыть настройки" disabled={backupBusy} />
          </form>
        </header>
        <Badge tone="success" icon="offline">Данные на устройстве</Badge>
        <Card className={styles.settingsCard} aria-label="Установка и офлайн-доступ">
          <div className={styles.settingsHeading}><h3>Установка приложения</h3><Badge tone={pwa.installed ? "success" : "info"}>{pwa.installed ? "Установлено" : "Веб-приложение"}</Badge></div>
          {pwa.installed ? <p>More Food открыт как установленное приложение.</p> : <>
            {pwa.canInstall && <Button icon="download" onClick={() => void pwa.install()}>Установить More Food</Button>}
            <details><summary>Как установить на телефон</summary><p>Android: меню Chrome → «Установить приложение». iPhone: Safari → Поделиться → На экран «Домой».</p></details>
          </>}
          <Badge icon={pwa.online ? "cloud-done" : "offline"} tone={pwa.state==="ready"||pwa.state==="waiting" ? "success" : "neutral"}>{pwa.state==="ready"||pwa.state==="waiting" ? "Офлайн-доступ готов" : pwa.state==="unsupported" ? "Офлайн-запуск недоступен" : pwa.state==="checking" ? "Подготовка офлайн-доступа" : "Офлайн-доступ не готов"}</Badge><details><summary>Что работает без сети</summary><p>Каталог, рецепты, рацион, закупки и резервные копии. Сканеру и OCR при первом запуске или после обновления может потребоваться сеть.</p></details>
        </Card>
        {database.ready && <BackupSettings key={backupSession} db={catalogue.db} onBusyChange={setBackupBusy} onRestored={() => setRevision(value => value + 1)} />}
        <Card className={styles.settingsCard}><h3>О приложении</h3><p>Дни закупок настраиваются в разделе «Закупки».</p><a href={import.meta.env.BASE_URL + 'licenses/index.html'} target="_blank" rel="noopener noreferrer">Лицензии и источники</a></Card>
        <form method="dialog"><Button type="submit" disabled={backupBusy}>Готово</Button></form>
      </dialog>
    </div>
  )
}
