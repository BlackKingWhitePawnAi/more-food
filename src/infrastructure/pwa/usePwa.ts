import {beginDiagnostic,diagnose,setDiagnosticWorker,setDiagnosticPwaState} from '../diagnostics/journal'
import { useEffect, useRef, useState } from 'react'

interface InstallPrompt extends Event {
  prompt(): Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}
export type PwaState = 'checking' | 'ready' | 'unsupported' | 'unavailable' | 'waiting'
const manualUpdate = 'Сохраните формы, закройте все окна и вкладки More Food, затем откройте приложение снова.'

// Wait for both the worker's acknowledgement and the exact requested controller.
// The service worker script URL stays identical between releases.
function activateWaitingWorker(waiting: ServiceWorker): Promise<string | undefined> {
  return new Promise(resolve => {
    const channel = new MessageChannel()
    let accepted = false, changed = false, finished = false
    function finish(message?: string) {
      if (finished) return
      finished = true
      clearTimeout(timer)
      navigator.serviceWorker.removeEventListener('controllerchange', controllerChanged)
      channel.port1.close()
      resolve(message)
    }
    function maybeDone() { if (accepted && changed) finish() }
    function controllerChanged() {
      changed = navigator.serviceWorker.controller === waiting
      maybeDone()
    }
    const timer = window.setTimeout(() => finish('Не удалось подтвердить обновление. ' + manualUpdate), 12000)
    navigator.serviceWorker.addEventListener('controllerchange', controllerChanged)
    channel.port1.onmessage = event => {
      const data = event.data
      if (data?.status === 'blocked' && Number.isSafeInteger(data.count) && data.count > 1) {
        finish('Открыто окон и вкладок More Food: ' + data.count + '. Сохраните изменения в остальных окнах и закройте их, затем повторите обновление.')
      } else if (data?.status === 'accepted') {
        accepted = true
        controllerChanged()
      } else finish('Эта версия не поддерживает безопасное обновление из окна. ' + manualUpdate)
    }
    try { waiting.postMessage({type:'MORE_FOOD_ACTIVATE_SINGLE_CLIENT_V1'}, [channel.port2]) }
    catch { finish('Не удалось запустить обновление. ' + manualUpdate) }
  })
}

export function usePwa() {
  const registrationRef = useRef<ServiceWorkerRegistration | undefined>(undefined)
  const updatingRef = useRef(false)
  const [updating, setUpdating] = useState(false)
  const [updateMessage, setUpdateMessage] = useState('')
  const [state, setState] = useState<PwaState>('checking')
  const [online, setOnline] = useState(() => navigator.onLine)
  const [invite, setInvite] = useState<InstallPrompt>()
  const [installed, setInstalled] = useState(() => window.matchMedia('(display-mode: standalone)').matches ||
    (navigator as Navigator & {standalone?:boolean}).standalone === true)
  useEffect(() => {
    let stopped = false
    let registration: ServiceWorkerRegistration | undefined
    const watched = new Set<ServiceWorker>()
    let activeBuildWorker:ServiceWorker|null= null,waitingBuildWorker:ServiceWorker|null=null
    function inspectWorker(worker:ServiceWorker|null,which:'active'|'available'){
      if(which==='active'){if(worker===activeBuildWorker)return;activeBuildWorker=worker}
      else{if(worker===waitingBuildWorker)return;waitingBuildWorker=worker}
      setDiagnosticWorker(which,null)
      if(!worker)return
      const channel=new MessageChannel(),timer=setTimeout(()=>channel.port1.close(),1500)
      channel.port1.onmessage=event=>{
        clearTimeout(timer);channel.port1.close()
        if(!stopped&&worker===(which==='active'?activeBuildWorker:waitingBuildWorker))setDiagnosticWorker(which,event.data)
      }
      try{worker.postMessage({type:'MORE_FOOD_DIAGNOSTIC_BUILD_V2'},[channel.port2])}catch{clearTimeout(timer);channel.port1.close()}
    }
    const refresh = () => {
      if (stopped || !registration) return
      inspectWorker(navigator.serviceWorker.controller,'active');inspectWorker(registration.waiting,'available')
      if ((registration.waiting || registration.installing?.state==='installed') && navigator.serviceWorker.controller) setState('waiting')
      else if (registration.active && navigator.serviceWorker.controller?.scriptURL === registration.active.scriptURL) setState('ready')
      else setState('checking')
    }
    const workerChanged = () => {
      if (!stopped && !registration?.active && [...watched].some(w=>w.state==='redundant')) setState('unavailable')
      else refresh()
    }
    const checkWorker = () => {
      if (registration?.installing && !watched.has(registration.installing)) {
        watched.add(registration.installing)
        registration.installing.addEventListener('statechange', workerChanged)
      }
      refresh()
    }
    const updateNetwork = () => setOnline(navigator.onLine)
    const onPrompt = (event:Event) => { event.preventDefault(); setInvite(event as InstallPrompt) }
    const onInstalled = () => { setInstalled(true); setInvite(undefined) }
    window.addEventListener('online', updateNetwork)
    window.addEventListener('offline', updateNetwork)
    window.addEventListener('beforeinstallprompt',onPrompt)
    window.addEventListener('appinstalled',onInstalled)
    if (!import.meta.env.PROD || !('serviceWorker' in navigator) || !window.isSecureContext) {
      // Async to obey effect/state lifecycle, not a build-time promise of installation.
      queueMicrotask(() => { if (!stopped) setState('unsupported') })
    } else {
      const script = new URL('sw.js', document.baseURI)
      navigator.serviceWorker.addEventListener('controllerchange', refresh)
      const scope = new URL('./',document.baseURI).href
      const observe = (result:ServiceWorkerRegistration) => {
        if (stopped) return
        if(registration!==result) registration?.removeEventListener('updatefound',checkWorker)
        registration=result
        registrationRef.current=result
        result.addEventListener('updatefound',checkWorker)
        checkWorker()
      }
      void diagnose('pwa','check',async()=>{
        const existing=await navigator.serviceWorker.getRegistration(scope)
        if (stopped) return
        if(existing?.scope===scope) observe(existing)
        if(existing?.scope===scope && existing.active && !navigator.onLine) return
        observe(await navigator.serviceWorker.register(script.href,{scope,updateViaCache:'none'}))
      }).catch(() => {
        if (!stopped) {
          if(registration?.active && navigator.serviceWorker.controller?.scriptURL===registration.active.scriptURL) refresh()
          else setState('unavailable')
        }
      })
    }
    return () => {
      stopped=true
      registrationRef.current=undefined
      registration?.removeEventListener('updatefound',checkWorker)
      for(const worker of watched) worker.removeEventListener('statechange',workerChanged)
      navigator.serviceWorker?.removeEventListener('controllerchange',refresh)
      window.removeEventListener('online',updateNetwork)
      window.removeEventListener('offline',updateNetwork)
      window.removeEventListener('beforeinstallprompt',onPrompt)
      window.removeEventListener('appinstalled',onInstalled)
    }
  },[])
  useEffect(()=>setDiagnosticPwaState(state),[state])
  async function install() {
    if (!invite) return
    setInvite(undefined)
    const finish=beginDiagnostic('pwa','install')
    try { await invite.prompt(); const choice=await invite.userChoice;finish(choice.outcome==='accepted'?'success':'cancelled') } catch { finish('error','unavailable');/* manual instructions remain */ }
  }
  async function update() {
    if (updatingRef.current) return
    const finish=beginDiagnostic('pwa','update')
    const registration = registrationRef.current
    const waiting = registration?.waiting
    const expectedScope = new URL('./', document.baseURI).href
    if (!waiting || registration.scope !== expectedScope ||
        navigator.serviceWorker.controller !== registration.active || waiting.state !== 'installed') {
      finish('error','unavailable')
      setUpdateMessage('Обновление пока недоступно. ' + manualUpdate)
      return
    }
    updatingRef.current = true
    setUpdating(true)
    setUpdateMessage('')
    const message = await activateWaitingWorker(waiting)
    if (message === undefined) {
      // Only this explicitly consenting, still locked window reloads.
      finish('success')
      window.location.reload()
      return
    }
    finish('error','unavailable')
    updatingRef.current = false
    setUpdating(false)
    setUpdateMessage(message)
  }
  return {state,online,installed,canInstall:!installed&&!!invite,install,update,updating,updateMessage}
}
