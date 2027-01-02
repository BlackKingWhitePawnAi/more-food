import {OriginalLanguageBackupSettings} from '../features/settings/OriginalLanguageBackupSettings'
import {useLocale} from '../i18n/react'
import {message} from '../i18n/message'
import {LanguageSettings} from '../features/settings/LanguageSettings'
import {ErrorReportProvider} from '../features/diagnostics/ErrorReportProvider'
import {APP_VERSION} from './appVersion'
import {setDiagnosticRoute} from '../infrastructure/diagnostics/journal'
import { lazy, memo, startTransition, Suspense, useCallback, useEffect, useEffectEvent, useLayoutEffect, useReducer, useRef, useState } from 'react'
import {SectionPanel} from './SectionPanel'
import {SectionSkeleton} from '../ui/SectionSkeleton'
import { afterNavigationFrame, navigationReducer, initialNavigation, type NavigationSelection } from './navigationFrame'
import { flushSync } from 'react-dom'
import type { SectionId } from './navigation'
import { getSection, sections } from './navigation'
import { blocksAppUpdate, hasBusyAppOperation } from './updateGuard'
import { adjacentSection, installSectionSwipe } from './sectionSwipe'
import { Icon } from './Icon'
import { MealPlan } from '../features/meal-plan/MealPlan'
import { Shopping } from '../features/shopping/Shopping'
import { Recipes } from '../features/recipes/Recipes'
import { Products } from '../features/products/Products'
import { Analytics } from '../features/analytics/Analytics'
import { ShareApp } from '../features/settings/ShareApp'
import {ThemeSettings} from '../features/settings/ThemeSettings'
import { BackupSettings } from '../features/settings/BackupSettings'
import {DiagnosticsSettings} from "../features/settings/DiagnosticsSettings"
import {NutritionNormsSettings} from '../features/settings/NutritionNorms'
import { catalogue } from '../infrastructure/catalogue/repository'
import styles from './App.module.css'
import { usePwa } from '../infrastructure/pwa/usePwa'
import { Badge, Button, Card, IconButton, ExpansionItem } from '../ui/components'
import { OperationProvider, OperationScope, useOperationStore, useHasUnfinishedOperations,type OperationLocation } from './operations'
import { OperationFab } from '../ui/OperationFab'
import { NotifyProvider, useNotify } from '../ui/notify'
import {QuestionProvider} from '../ui/QuestionDialog'
import {Onboarding,pageTourSteps} from '../features/onboarding/Onboarding'
import {claimPageTour,freshTourEligible,initializePageTour,restartPageTour,skipAllPageTours,type TourPage} from '../features/onboarding/eligibility'
import {NotificationCenter,NotificationPermissionCue,NotificationSettingsPanel} from '../features/notifications/Notifications'
import {useLocalNotifications} from './useLocalNotifications'
import {validNotificationRoute,type NotificationRoute} from '../domain/notifications'
import {notifications} from '../infrastructure/notifications/repository'
import {trustedNotificationMessage} from '../infrastructure/notifications/system'
import {localToday} from '../infrastructure/planning/repository'

const DeveloperInspector = lazy(() => import('../features/settings/Inspector').then(module=>({default:module.Inspector})))

const SmartScannerFlow = lazy(() => import('../features/smart-scanner/SmartScannerFlow')
  .then(module => ({ default:module.SmartScannerFlow })))

const MapScreen=memo(lazy(()=>import('../features/map/MapScreen')))
const NotificationBell=memo(NotificationCenter)
const DayScreen=memo(MealPlan),StockScreen=memo(Shopping),RecipeScreen=memo(Recipes),ProductScreen=memo(Products),ChartScreen=memo(Analytics)


export default function App() { return <NotifyProvider><QuestionProvider><OperationProvider><ErrorReportProvider><AppShell /></ErrorReportProvider></OperationProvider></QuestionProvider></NotifyProvider> }

function AppShell() {
  const {t,locale}=useLocale()
  const operations=useOperationStore()
  const pwa = usePwa()
  const notify = useNotify()
  const [developerMode,setDeveloperMode]=useState(false)
  const [backupBusy,setBackupBusy] = useState(false)
  const [languageBackupBusy,setLanguageBackupBusy]=useState(false)
  const [notificationFilter,setNotificationFilter]=useState<NotificationRoute>()
  const [updateBlocked,setUpdateBlocked] = useState(false)
  const [{selection:navigation,revealedIntent,visited},dispatchNavigation]=useReducer(navigationReducer,initialNavigation)
  const {id:activeSection,motion,intent}=navigation
  const latestNavigation=useRef(navigation)
  const sectionPending=revealedIntent!==intent
  const [mapOpen,setMapOpen]=useState(false),[mapVisited,setMapVisited]=useState(false),returnScroll=useRef(0),restoreScroll=useRef<number|null>(null)
  const mountedSections=mapOpen||sectionPending||visited.includes(activeSection)?visited:[...visited,activeSection]
  // Retain only panels that actually committed. A discarded concurrent
  // render must not leave a hidden heavy screen in the visited set.
  const retainPanel=useCallback((node:HTMLDivElement|null)=>{
    if(node?.dataset.section)dispatchNavigation({type:'retain',id:node.dataset.section as SectionId})
  },[])
  const tourPage:TourPage=mapOpen?'map':activeSection
  const [tour,setTour]=useState<{page:TourPage;returnFocus:HTMLElement|null;auto:boolean;instance:number}|null>(null)
  const tourInstance=useRef(0)
  const [tourSpace,setTourSpace]=useState<{page:TourPage;height:number}|null>(null)
  const [selectedDate,setSelectedDate]=useState(()=>localToday())
  const [scannerSection,setScannerSection]=useState<OperationLocation>()
  const scannerTrigger=useRef<HTMLButtonElement>(null)
  const scannerOpening=useRef(false)
  const mainRef=useRef<HTMLElement>(null)
  const shellRef=useRef<HTMLDivElement>(null)
  const sidebarRef=useRef<HTMLElement>(null)
  useEffect(()=>{
    const shell=shellRef.current,sidebar=sidebarRef.current
    if(!shell||!sidebar)return
    const mobile=window.matchMedia('(max-width:599px)')
    // Enlarged labels can need two rows. Measure actual navigation height so
    // main content and the operation FAB clear the rail, including safe area.
    const measure=()=>{
      if(mobile.matches)shell.style.setProperty('--mobile-nav-clearance',`max(var(--mobile-nav-base-clearance),calc(${Math.ceil(sidebar.getBoundingClientRect().height)}px + var(--space-2) - env(safe-area-inset-bottom)))`)
      else shell.style.removeProperty('--mobile-nav-clearance')
    }
    const observer=new ResizeObserver(measure)
    observer.observe(sidebar);mobile.addEventListener('change',measure);measure()
    return ()=>{observer.disconnect();mobile.removeEventListener('change',measure);shell.style.removeProperty('--mobile-nav-clearance')}
  },[])
  useEffect(()=>{
    if(!mapOpen)return
    const shell=shellRef.current,viewport=window.visualViewport
    if(!shell||!viewport)return
    const resize=()=>{shell.style.setProperty('--map-viewport-height',viewport.height+'px');shell.toggleAttribute('data-map-compact',viewport.height<600)}
    resize();viewport.addEventListener('resize',resize)
    return ()=>{viewport.removeEventListener('resize',resize);shell.style.removeProperty('--map-viewport-height');shell.removeAttribute('data-map-compact')}
  },[mapOpen])
  const unfinished=useHasUnfinishedOperations()
  useEffect(()=>{
    if(!unfinished)return
    const prevent=(event:BeforeUnloadEvent)=>{event.preventDefault();event.returnValue=""}
    window.addEventListener("beforeunload",prevent)
    return ()=>window.removeEventListener("beforeunload",prevent)
  },[unfinished])
  const mapHintCleanup=useRef<(()=>void)|null>(null)
  const highlightMap=useCallback(()=>{
    const button=mainRef.current?.querySelector<HTMLButtonElement>('button[data-testid="tour-map"]')
    if(!button||button.disabled)return
    mapHintCleanup.current?.()
    button.setAttribute('data-map-highlight','true')
    const box=button.getBoundingClientRect()
    if(box.top<0||box.bottom>window.innerHeight)button.scrollIntoView({block:'nearest',behavior:'instant'})
    button.focus({preventScroll:true})
    // Restart only our own decoration, never replace the real header control.
    const animation=window.matchMedia('(prefers-reduced-motion: reduce)').matches?null:button.animate(
      [{boxShadow:'var(--shadow-map-highlight)',offset:0},{boxShadow:'var(--shadow-map-highlight-expanded)',offset:.5},{boxShadow:'var(--shadow-map-highlight)',offset:1}],
      {duration:650,iterations:2,easing:'ease-in-out'})
    const timer=window.setTimeout(()=>{button.removeAttribute('data-map-highlight');mapHintCleanup.current=null},2400)
    mapHintCleanup.current=()=>{window.clearTimeout(timer);animation?.cancel();button.removeAttribute('data-map-highlight');mapHintCleanup.current=null}
  },[])
  useEffect(()=>()=>mapHintCleanup.current?.(),[activeSection,mapOpen])
  useLayoutEffect(()=>{if(!mapOpen&&restoreScroll.current!==null){const y=restoreScroll.current;restoreScroll.current=null;window.scrollTo(0,y)}},[mapOpen])
  const closeMap=useCallback(()=>{
    if(hasBusyAppOperation()||pwa.updating)return
    setTour(null);setTourSpace(null);operations.suspendSection('map');restoreScroll.current=returnScroll.current;setMapOpen(false)
  },[operations,pwa.updating])
  const openMap=useCallback(()=>{
    if(mapOpen||pwa.updating)return
    if(hasBusyAppOperation()){notify(message('shell.waitOperation'),'info');return}
    setTour(null);setTourSpace(null);operations.suspendSection(activeSection);returnScroll.current=window.scrollY;setMapVisited(true);setMapOpen(true);window.scrollTo(0,0)
  },[mapOpen,pwa.updating,notify,operations,activeSection])
  const navigate=useCallback((next:SectionId,swiped=false,immediate=false)=>{
    if(pwa.updating)return
    const current=latestNavigation.current
    if(next===current.id&&!mapOpen){
      if(immediate)dispatchNavigation({type:'reveal',intent:current.intent})
      return
    }
    if(hasBusyAppOperation()){notify(message('shell.waitBeforeNavigation'),'info');return}
    if(mapOpen){if(next===current.id){closeMap();if(immediate)dispatchNavigation({type:'reveal',intent:current.intent});return}operations.suspendSection('map');setMapOpen(false)}
    else operations.suspendSection(current.id)
    setTour(null);setTourSpace(null)
    const forward=sections.findIndex(item=>item.id===next)>sections.findIndex(item=>item.id===current.id)
    const selection:NavigationSelection={id:next,motion:forward?'forward':'backward',intent:current.intent+1}
    latestNavigation.current=selection
    dispatchNavigation({type:'select',selection,immediate})
    window.scrollTo(0,0)
    if(swiped)mainRef.current?.focus({preventScroll:true})
  },[mapOpen,closeMap,pwa.updating,notify,operations])
  const navigateShopping=useCallback(()=>navigate('shopping'),[navigate])
  // Publish the tab/heading and hide the old panel in the urgent commit.
  // Wait for a paint opportunity before mounting/revealing the heavy tree.
  // A newer intent cancels even a previously scheduled transition.
  useEffect(()=>{
    if(!sectionPending||mapOpen)return
    return afterNavigationFrame(callback=>requestAnimationFrame(callback),frame=>cancelAnimationFrame(frame),()=>{
      if(latestNavigation.current.intent!==navigation.intent)return
      startTransition(()=>dispatchNavigation({type:'reveal',intent:navigation.intent}))
    })
  },[navigation,sectionPending,mapOpen])
  const settingsDialog = useRef<HTMLDialogElement>(null)
  const settingsTrigger=useRef<HTMLElement|null>(null)
  function tourBlocked(){
    return pwa.updating||backupBusy||scannerOpening.current||Boolean(scannerSection)||operations.hasUnfinished()||hasBusyAppOperation()||Boolean(document.querySelector('dialog[open]'))
  }
  function startTour(trigger:HTMLElement|null){
    if(tourBlocked()){notify(message('shell.finishOpen'),'info');return}
    try{restartPageTour(window.localStorage,tourPage)}catch{/* explicit replay remains available */}
    setTourSpace(null);setTour({page:tourPage,returnFocus:trigger,auto:false,instance:++tourInstance.current})
  }
  const autoTour=useEffectEvent(()=>{
    if(tourBlocked())return
    try{
      if(claimPageTour(window.localStorage,tourPage)){setTourSpace(null);setTour({page:tourPage,returnFocus:null,auto:true,instance:++tourInstance.current})}
    }catch{/* storage unavailable: do not repeat automatically */}
  })
  // Replacing the inline coach with nothing while a dialog opens moves every
  // control beneath it before the native scroll lock can hold the viewport.
  // Retire its exact flow slot while the page is scrolled; it is released on
  // navigation or when the person scrolls all the way back to the page top.
  const dismissTour=useCallback(()=>{
    const coach=mainRef.current?.querySelector<HTMLElement>('[data-testid="page-onboarding"]')
    if(coach){
      const height=coach.getBoundingClientRect().height
      if(window.scrollY>0&&height>0)setTourSpace({page:tourPage,height})
      else setTourSpace(null)
    }
    setTour(null)
  },[tourPage])
  useEffect(()=>{
    if(!tourSpace)return
    let previousY=window.scrollY
    const release=()=>{
      const y=window.scrollY
      // Ignore modal lock/restoration and downward scrolling; never collapse
      // the background underneath a form or its follow-up question.
      // Intermediate scroll positions can be measured just before a click.
      // Collapsing here would reintroduce a race with opening the next dialog.
      if(y<=0&&y<previousY&&!document.querySelector('dialog[open]'))setTourSpace(null)
      previousY=y
    }
    window.addEventListener('scroll',release,{passive:true})
    return()=>window.removeEventListener('scroll',release)
  },[tourSpace])
  function skipAllTours(){
    try{skipAllPageTours(window.localStorage)}catch{/* current coach still closes */}
    setTour(null);setTourSpace(null)
  }
  // Coach marks never block page controls and disappear when the person
  // intentionally operates the application outside the coach or opens a dialog.
  useEffect(()=>{
    if(!tour)return
    const dismiss=(event:MouseEvent)=>{
      const target=event.target
      if(target instanceof Element&&!target.closest('[data-testid="page-onboarding"]')&&target.closest('button,input,select,textarea,a,summary,[role="button"]'))dismissTour()
    }
    const observer=new MutationObserver(()=>{
      if(document.querySelector('dialog[open]'))dismissTour()
    })
    observer.observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['open']})
    document.addEventListener('click',dismiss,true)
    return()=>{observer.disconnect();document.removeEventListener('click',dismiss,true)}
  },[tour,dismissTour])
  useEffect(()=>{
    if(!tour||(!scannerSection&&!pwa.updating&&!unfinished&&!backupBusy))return
    // Keep it in the render tree until dismissal has measured the flow slot.
    const frame=requestAnimationFrame(dismissTour)
    return()=>cancelAnimationFrame(frame)
  },[tour,scannerSection,pwa.updating,unfinished,backupBusy,dismissTour])
  const openSettings=useCallback((event:React.MouseEvent<HTMLButtonElement>)=>{
    if(hasBusyAppOperation()){notify(message('shell.waitCurrent'),'info');return}
    settingsTrigger.current=event.currentTarget
    settingsDialog.current?.showModal()
  },[notify])
  const openNutritionSettings=useCallback((event:React.MouseEvent<HTMLButtonElement>)=>{
    openSettings(event)
    if(settingsDialog.current?.open)requestAnimationFrame(()=>settingsDialog.current?.querySelector('[data-testid="nutrition-settings-panel"]')?.scrollIntoView({block:'nearest'}))
  },[openSettings])
  const clearNotificationFilter=useCallback(()=>setNotificationFilter(undefined),[])
  const [revision, setRevision] = useState(0)
  const [backupSession, setBackupSession] = useState(0)
  const [database, setDatabase] = useState<{ ready: boolean; failed?:boolean }>({ ready: false })
  useEffect(() => {
    let stopped = false
    void catalogue.initialize().then(async () => {
      const eligible=await freshTourEligible(catalogue.db)
      if(!stopped){try{initializePageTour(window.localStorage,eligible)}catch{/* storage disabled */}setDatabase({ready:true})}
    }).catch(() => {
      if (!stopped) setDatabase({ ready: false, failed:true })
    })
    return () => { stopped = true }
  }, [])
  // Schedule only on entering a section (including the initial landing after
  // data initialization), not after every operation or render.
  useEffect(()=>{
    if(!database.ready||sectionPending&&!mapOpen)return
    const frame=requestAnimationFrame(()=>autoTour())
    return ()=>cancelAnimationFrame(frame)
  },[database.ready,tourPage,sectionPending,mapOpen])
  useLocalNotifications(database.ready,backupBusy||pwa.updating)
  const notificationOpen=useEffectEvent((route:NotificationRoute)=>{
    if(!database.ready||pwa.updating||scannerOpening.current||hasBusyAppOperation()||document.querySelector('dialog[open]')){notify(message('shell.openNotificationAfter'),'info');return}
    if(route.type==='backup_reminder'){settingsDialog.current?.showModal();requestAnimationFrame(()=>settingsDialog.current?.querySelector('#backup-heading')?.scrollIntoView({block:'start'}))}
    else if(route.type==='calorie_deficit'){setSelectedDate(route.date);navigate('meal-plan')}
    else {setNotificationFilter(route);navigate('shopping')}
    void notifications.read(route.id).catch(()=>{})
  })
  useEffect(()=>{
    if(!database.ready)return
    const frame=requestAnimationFrame(()=>{
      const params=new URLSearchParams(location.search),route={type:params.get('notificationType'),date:params.get('notificationDate'),id:params.get('notificationId')}
      if(validNotificationRoute(route)){
        params.delete('notificationType');params.delete('notificationDate');params.delete('notificationId')
        history.replaceState(history.state,'',location.pathname+(params.size?'?'+params.toString():'')+location.hash)
        notificationOpen(route)
      }
    })
    let stopped=false
    const receive=async(event:MessageEvent)=>{
      if(event.data?.kind!=='more-food-notification'||!validNotificationRoute(event.data.route)||!navigator.serviceWorker)return
      const route=event.data.route
      if(await trustedNotificationMessage(event.source,navigator.serviceWorker,document.baseURI)&&!stopped)notificationOpen(route)
    }
    navigator.serviceWorker?.addEventListener('message',receive)
    return()=>{stopped=true;cancelAnimationFrame(frame);navigator.serviceWorker?.removeEventListener('message',receive)}
  },[database.ready])
  const openNotification=useCallback((route:NotificationRoute)=>{
    if(!database.ready||pwa.updating||scannerOpening.current||hasBusyAppOperation()){notify(message('shell.finishCurrent'),'info');return}
    if(route.type==='backup_reminder'){settingsDialog.current?.showModal();requestAnimationFrame(()=>settingsDialog.current?.querySelector('#backup-heading')?.scrollIntoView({block:'start'}))}
    else if(route.type==='calorie_deficit'){setSelectedDate(route.date);navigate('meal-plan')}
    else {setNotificationFilter(route);navigate('shopping')}
  },[database.ready,pwa.updating,notify,navigate])
  useEffect(()=>{
    const main=mainRef.current
    if(!main||!database.ready||pwa.updating||mapOpen)return
    return installSectionSwipe(main,direction=>{
      const next=adjacentSection(latestNavigation.current.id,direction)
      if(next)navigate(next,true)
    })
  },[database.ready,navigate,pwa.updating,mapOpen])
  useEffect(()=>setDiagnosticRoute(mapOpen?'map':activeSection),[mapOpen,activeSection])
  const sectionLabel=t(mapOpen?'nav.map':getSection(activeSection).labelKey)
  function resume(sectionId:OperationLocation,id:string){
    if(hasBusyAppOperation()||pwa.updating){notify(message('shell.waitCurrent'),"info");return}
    // Commit the active section before opening native top layers; do not queue
    // a stale resume behind a second navigation event.
    flushSync(()=>sectionId==='map'?openMap():navigate(sectionId,false,true))
    operations.resume(id)
  }
  return (
    <div ref={shellRef} className={styles.shell} data-ready-fab-root data-map-open={mapOpen||undefined}>
      <a data-testid="shell.app.skip" className={styles.skipLink} href="#main-content">{t('shell.skip')}</a>
      <aside ref={sidebarRef} className={styles.sidebar} inert={pwa.updating||mapOpen}>
        <div className={styles.brand}>
          <div className={styles.brandIcon}><Icon name="brand" size={28} /></div>
          <div><strong>More Food</strong><small>{t('shell.tagline')}</small></div>
        </div>
        <nav className={styles.navigation} data-testid="main-navigation" aria-label={t('nav.main')}>
          {sections.map(({ id, labelKey, testId }) => (
            <button type="button" className={styles.navItem} key={id}
              data-testid={testId} aria-current={!mapOpen&&activeSection === id ? 'page' : undefined}
              onClick={() => navigate(id)}>
              <span className={styles.navIcon}><Icon name={id} size={24} /></span><span className={styles.navLabel}>{t(labelKey)}</span>
            </button>
          ))}
        </nav>
        <button type="button" className={styles.desktopSettings} data-testid="tour-settings" onClick={openSettings}>
          <span className={styles.navIcon}><Icon name="settings" size={22} /></span><span className={styles.navLabel}>{t('nav.settings')}</span>
        </button>
      </aside>

      <main ref={mainRef} className={styles.main} id="main-content" tabIndex={-1}>
        <header className={styles.header} inert={pwa.updating}>
          <div className={styles.headerCopy} data-testid="tour-page-heading">
            <h1 data-testid={mapOpen?'tour-map':activeSection==='meal-plan'?'tour-calendar-title':undefined}>{sectionLabel}</h1>
          </div>
          <div className={styles.headerActions}>
            <NotificationBell disabled={!database.ready||pwa.updating||Boolean(scannerSection)} onNavigate={openNotification}/>
            <IconButton icon="scanner" label={t('shell.scanner')} variant="tonal" data-testid="tour-scanner"
              disabled={!database.ready || Boolean(scannerSection)}
              onClick={event => {
                if (hasBusyAppOperation()) return
                scannerOpening.current=true
                scannerTrigger.current=event.currentTarget
                setScannerSection(mapOpen?'map':activeSection)
              }} />
            <IconButton data-testid={mapOpen?"header.map.back":"tour-map"} icon={mapOpen?'back':'map'} label={t(mapOpen?'nav.back':'nav.map')} variant="tonal" disabled={!database.ready} onClick={mapOpen?closeMap:openMap}/>
            <IconButton icon="settings" label={t('nav.settings')} variant="tonal" data-testid="tour-settings" className={styles.mobileSettings}
              onClick={openSettings} />
          </div>
        </header>
        <div className={styles.contentSheet} data-testid="main-content-sheet">
        <div className={pwa.online&&pwa.state==='ready'?styles.overviewReady:styles.overview}>
          <Badge icon={pwa.online?'cloud-done':'offline'} tone={pwa.state==='ready'||pwa.state==='waiting'?'success':'neutral'} data-testid="pwa-status" aria-live="polite">{pwa.state==='ready'||pwa.state==='waiting' ? t(pwa.online?'pwa.ready':'pwa.offline') : t(pwa.state==='checking'?'pwa.preparing':pwa.state==='unsupported'?'pwa.unsupported':'pwa.failed')}</Badge>
        </div>
        {tour?.page===tourPage
          ? <Onboarding key={tour.instance} pageTitle={sectionLabel} steps={pageTourSteps[tour.page]} auto={tour.auto} returnFocus={tour.returnFocus} onClose={()=>{setTour(null);setTourSpace(null)}} onSkipAll={skipAllTours}/>
          : tourSpace?.page===tourPage&&<div style={{height:tourSpace.height,flexShrink:0}} aria-hidden="true" data-testid="dismissed-tour-space"/>}
        {database.ready&&<NotificationPermissionCue blocked={Boolean(tour)||tourSpace?.page===tourPage||Boolean(scannerSection)||pwa.updating||unfinished||backupBusy}/>}
        {(pwa.state==='waiting'||pwa.updating||pwa.updateError) && <section className={styles.update} aria-label={t('pwa.update')}>
          <p>{t('pwa.updateMessage')}</p>
          <Button data-testid="shell.app.updateNow" icon="download" disabled={pwa.updating} onClick={()=>{
            if(!database.ready||!mainRef.current||(operations.hasUnfinished()||blocksAppUpdate(mainRef.current))){setUpdateBlocked(true);return}
            setUpdateBlocked(false);void pwa.update()
          }}>{t(pwa.updating?'pwa.updating':'pwa.updateNow')}</Button>
          <p aria-live="polite">{pwa.updating?t('pwa.checkingWindows'):updateBlocked?t('pwa.blocked'):pwa.updateError?(pwa.updateError.kind==='peers'?t('pwa.errorPeers',{count:pwa.updateError.count}):t(pwa.updateError.kind==='unavailable'?'pwa.errorUnavailable':pwa.updateError.kind==='timeout'?'pwa.errorTimeout':pwa.updateError.kind==='unsupported'?'pwa.errorUnsupported':'pwa.errorLaunch')):''}</p>
        </section>}
        {database.ready ? <>
          {sectionPending&&!mapOpen&&<SectionSkeleton section={activeSection} label={t('shell.loadingData')} testId="section-pending"/>}
          {mountedSections.map(id=>{
            const visible=!mapOpen&&!sectionPending&&id===activeSection
            return <SectionPanel key={id} id={id} visible={visible} motion={motion} blocked={pwa.updating} label={t('shell.loadingData')} onRetain={retainPanel}>
              <OperationScope section={id} active={visible}>
                {id==='meal-plan'?<DayScreen key={revision} selectedDate={selectedDate} onSelectedDateChange={setSelectedDate} onOpenNutritionSettings={openNutritionSettings}/>:id==='shopping'?<StockScreen key={revision} notificationFilter={notificationFilter} onClearNotificationFilter={clearNotificationFilter}/>:id==='recipes'?<RecipeScreen key={revision} onHighlightMap={highlightMap}/>:id==='products'?<ProductScreen key={revision}/>:<ChartScreen key={revision}/>}
              </OperationScope>
            </SectionPanel>
          })}
        </> : database.failed?<p role="alert">{t('shell.loadFailed')}</p>:<SectionSkeleton section={activeSection} label={t('shell.loadingData')} testId="section-data-skeleton"/>}
        {database.ready&&mapVisited&&<div className={styles.mapScreenTransition} hidden={!mapOpen} inert={!mapOpen||pwa.updating} data-no-swipe><OperationScope section="map" active={mapOpen}><Suspense fallback={<p role="status">{t('shell.loadingMap')}</p>}><MapScreen key={revision} active={mapOpen} onShopping={navigateShopping}/></Suspense></OperationScope></div>}
        </div>
      </main>
      <OperationFab onResume={resume} disabled={pwa.updating}/>
      {scannerSection && <OperationScope section={scannerSection} active={scannerSection===(mapOpen?'map':activeSection)}>
        <Suspense fallback={<p role="status">{t('shell.openingScanner')}</p>}>
          <SmartScannerFlow trigger={scannerTrigger} onClose={() => {scannerOpening.current=false;setScannerSection(undefined)}} />
        </Suspense>
      </OperationScope>}

      <dialog data-testid="settings.dialog.root" ref={settingsDialog} className={styles.dialog} aria-labelledby="settings-title" onCancel={event=>{if(backupBusy||languageBackupBusy||hasBusyAppOperation(event.currentTarget))event.preventDefault()}} onSubmit={event=>{if(backupBusy||languageBackupBusy||hasBusyAppOperation(event.currentTarget))event.preventDefault()}} onClose={() => setBackupSession(value => value + 1)}>
        <header className={styles.dialogHeader}>
          <h2 id="settings-title">{t('nav.settings')}</h2>
          <form method="dialog">
            <IconButton data-testid="settings.dialog.close" type="submit" icon="close" label={t('settings.close')} disabled={backupBusy||languageBackupBusy} />
          </form>
        </header>
        <Card variant="outlined" className={styles.settingsCard} aria-label={t('settings.installOffline')}>
          <div className={styles.settingsHeading}><h3>{t('settings.installTitle')}</h3><Badge tone={pwa.installed ? "success" : "info"}>{t(pwa.installed?'settings.installed':'settings.inBrowser')}</Badge></div>
          {!pwa.installed && <>
            {pwa.canInstall && <Button data-testid="shell.app.install" icon="download" onClick={() => void pwa.install()}>{t('settings.install')}</Button>}
            <ExpansionItem data-testid="shell.app.installPhone" heading={<>{t('settings.installPhone')}</>}><p>{t('settings.installInstructions')}</p></ExpansionItem>
          </>}
          <Badge icon={pwa.online ? "cloud-done" : "offline"} tone={pwa.state==="ready"||pwa.state==="waiting" ? "success" : "neutral"}>{t(pwa.state==='ready'||pwa.state==='waiting'?'pwa.ready':pwa.state==='unsupported'?'settings.offlineUnsupported':pwa.state==='checking'?'settings.offlinePreparing':'settings.offlineNotReady')}</Badge><ExpansionItem data-testid="shell.app.offlineWorks" heading={<>{t('settings.offlineWorks')}</>}><p>{t('settings.offlineDescription')}</p></ExpansionItem>
        </Card>
        <LanguageSettings/>
        <ThemeSettings/>
        <Card variant="outlined" className={styles.settingsCard}><h3>{t('inspector.title')}</h3><Button data-testid="settings.inspector.enable" variant="tonal" aria-pressed={developerMode} onClick={()=>setDeveloperMode(v=>!v)}>{t(developerMode?'inspector.disable':'inspector.enable')}</Button></Card>
        {database.ready&&<NotificationSettingsPanel/>}
        {database.ready&&<NutritionNormsSettings key={'norms-'+backupSession}/> }
        <DiagnosticsSettings/>
        {database.ready && <BackupSettings key={backupSession} db={catalogue.db} onBusyChange={setBackupBusy} restoreBlocked={unfinished} canRestore={()=>!operations.hasUnfinished()} onRestored={() => setRevision(value => value + 1)} />}
        {database.ready&&<OriginalLanguageBackupSettings disabled={backupBusy} onBusyChange={setLanguageBackupBusy}/>}
        <Card variant="outlined" className={styles.settingsCard}><h3>{t('settings.about')}</h3><p data-testid="app-version" className={styles.footer}>{t('settings.version',{version:APP_VERSION})}</p><ShareApp key={backupSession}/><Button data-testid="settings.dialog.repeatTour" variant="tonal" disabled={!database.ready||unfinished||backupBusy||languageBackupBusy||pwa.updating||Boolean(scannerSection)} onClick={()=>{
          if(scannerOpening.current||operations.hasUnfinished()||hasBusyAppOperation())return
          settingsDialog.current?.close();const trigger=settingsTrigger.current;requestAnimationFrame(()=>startTour(trigger))
        }}>{t('settings.repeatTour')}</Button><p>{t('settings.shoppingDays')}</p><a data-testid="shell.app.licenses" href={import.meta.env.BASE_URL + (locale==='en'?'licenses/en.html':'licenses/index.html')} target="_blank" rel="noopener noreferrer">{t('settings.licenses')}</a></Card>
        <form method="dialog"><Button data-testid="settings.dialog.done" type="submit" disabled={backupBusy||languageBackupBusy}>{t('settings.done')}</Button></form>
      </dialog>
      {developerMode&&<Suspense fallback={null}><DeveloperInspector onExit={()=>setDeveloperMode(false)}/></Suspense>}
    </div>
  )
}
