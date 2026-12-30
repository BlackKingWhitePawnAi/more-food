import {useLocale} from '../i18n/react'
import {message} from '../i18n/message'
import {useEffect,useId,useRef,type ReactNode} from 'react'
import {createPortal} from 'react-dom'
import {hasBusyAppOperation,hasPendingAppOperation} from '../app/updateGuard'
import {OperationBoundary,useInlineOperation,type OperationDetails} from '../app/operations'
import {IconButton} from './components'
import {useNotify} from './notify'
import {discardDraftQuestion,useQuestion} from './QuestionDialog'
import {draftSnapshot,hasDraftMarker} from './draftSnapshot'
import styles from './EntityDialogShell.module.css'

type FocusRef={readonly current:HTMLElement|null}
interface Props {
  title:string
  onCancel:()=>void
  children:ReactNode|((close:()=>void,closeTo:(next:()=>void)=>void)=>ReactNode)
  returnFocusRef?:FocusRef
  fallbackFocusRef?:FocusRef
  initialFocusSelector?:string
  focusSelector?:string
  portal?:boolean
  closeLabel?:string
  beforeClose?:()=>boolean
  /** Explicit override for a mounted sub-stage; undefined uses control snapshot. */
  dirtyOnClose?:boolean|((dialog:HTMLDialogElement)=>boolean|undefined)
  operation?:OperationDetails & {enabled?:boolean}
}

/** The caller owns form state; minimizing closes only native top layers. */
export function EntityDialogShell({title,onCancel,children,returnFocusRef,fallbackFocusRef,
  initialFocusSelector,focusSelector,portal=true,closeLabel,beforeClose,dirtyOnClose,operation}:Props){
  const {t}=useLocale()
  const dialogRef=useRef<HTMLDialogElement>(null)
  const headingRef=useRef<HTMLHeadingElement>(null)
  const titleId=useId(),dialogId=titleId+"-dialog"
  const focus=useRef({returnFocusRef,fallbackFocusRef,initialFocusSelector,active:document.activeElement})
  const notify=useNotify(),ask=useQuestion()
  const initialSnapshot=useRef<string|undefined>(undefined),closing=useRef(false)
  const registration=useInlineOperation({
    label:title,dirty:true,...operation,onCancel,
    onSuspend:()=>{
      operation?.onSuspend?.()
      dialogRef.current?.close()
    },
    onResume:()=>{
      const dialog=dialogRef.current
      if(dialog&&!dialog.open){dialog.showModal();headingRef.current?.focus({preventScroll:true})}
    },
  })
  useEffect(()=>{
    const dialog=dialogRef.current
    if(!dialog)return
    if(registration.visible&&!dialog.open)dialog.showModal()
    // Async loading may mount the first actual controls after the shell opens.
    // Capture their initial values before a user event can edit them.
    function capture(){const value=draftSnapshot(dialog!);if(initialSnapshot.current===undefined&&value!=='[]')initialSnapshot.current=value}
    capture()
    const observer=new MutationObserver(capture);observer.observe(dialog,{childList:true,subtree:true})
    const savedFocus=focus.current
    const initial=savedFocus.initialFocusSelector
    if(dialog.open)(initial?dialog.querySelector<HTMLElement>(initial)??headingRef.current:headingRef.current)?.focus({preventScroll:true})
    return ()=>{
      observer.disconnect()
      if(dialog.open)dialog.close()
      requestAnimationFrame(()=>{
        if(dialog.isConnected&&dialog.open)return
        const {returnFocusRef,fallbackFocusRef,active}=savedFocus
        const target=[returnFocusRef?.current,fallbackFocusRef?.current,active].find(el=>el instanceof HTMLElement&&el.isConnected&&!el.matches(':disabled')&&!el.closest('[hidden],[inert],dialog:not([open])'))
        if(target instanceof HTMLElement)target.focus({preventScroll:true})
      })
    }
  // Presentation is controlled imperatively by the registered stack, not by rerenders.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[])
  useEffect(()=>{
    if(focusSelector&&dialogRef.current?.open)(dialogRef.current.querySelector<HTMLElement>(focusSelector)??headingRef.current)?.focus({preventScroll:true})
  },[focusSelector])
  // A contextual mode change follows the same draft-discard and busy guards
  // as cancellation, but its successful continuation can open another form.
  async function closeTo(next:()=>void){
    const dialog=document.getElementById(dialogId)
    if(!(dialog instanceof HTMLDialogElement)||!dialog.open||closing.current)return
    if(hasBusyAppOperation(dialog)){notify(message('dialog.waitOperation'),'info');return}
    closing.current=true
    try{
      const override=typeof dirtyOnClose==='function'?dirtyOnClose(dialog):dirtyOnClose
      const dirty=override??(hasDraftMarker(dialog)||initialSnapshot.current!==undefined&&draftSnapshot(dialog)!==initialSnapshot.current)
      if(dirty&&!await ask(discardDraftQuestion))return
      if(!dialog.isConnected||!dialog.open||hasBusyAppOperation(dialog))return
      if(beforeClose?.()===false)return
      dialog.close();next()
    }finally{closing.current=false}
  }
  function close(){void closeTo(onCancel)}
  function minimize(){
    if(hasPendingAppOperation()){notify(message('dialog.waitSave'),'info');return}
    registration.minimize()
  }
  const element=<dialog id={dialogId} ref={dialogRef} className={styles.dialog} aria-labelledby={titleId}
    onCancel={event=>{event.preventDefault();event.stopPropagation();close()}} onSubmit={event=>event.stopPropagation()}>
    <header className={styles.header}><h2 id={titleId} ref={headingRef} tabIndex={-1}>{title}</h2>
      <div className={styles.headerActions}>
        {registration.managed&&<IconButton icon="minimize" label={t('dialog.minimize')} onClick={minimize}/>}
        <IconButton icon="close" label={closeLabel??t('dialog.close')} onClick={close}/>
      </div></header>
    {/* Render props receive close as an event handler; they never invoke it during render. */}
    {/* eslint-disable-next-line react-hooks/refs */}
    {registration.managed?<OperationBoundary id={registration.id}>{typeof children==='function'?children(close,next=>void closeTo(next)):children}</OperationBoundary>:typeof children==='function'?children(close,next=>void closeTo(next)):children}
  </dialog>
  return portal?createPortal(element,document.body):element
}
