import {useEffect,useId,useRef,type ReactNode} from 'react'
import {createPortal} from 'react-dom'
import {hasBusyAppOperation,hasPendingAppOperation} from '../app/updateGuard'
import {OperationBoundary,useInlineOperation,type OperationDetails} from '../app/operations'
import {IconButton} from './components'
import {useNotify} from './notify'
import styles from './EntityDialogShell.module.css'

type FocusRef={readonly current:HTMLElement|null}
interface Props {
  title:string
  onCancel:()=>void
  children:ReactNode|((close:()=>void)=>ReactNode)
  returnFocusRef?:FocusRef
  fallbackFocusRef?:FocusRef
  initialFocusSelector?:string
  focusSelector?:string
  portal?:boolean
  closeLabel?:string
  beforeClose?:()=>boolean
  operation?:OperationDetails & {enabled?:boolean}
}

/** The caller owns form state; minimizing closes only native top layers. */
export function EntityDialogShell({title,onCancel,children,returnFocusRef,fallbackFocusRef,
  initialFocusSelector,focusSelector,portal=true,closeLabel='Закрыть диалог',beforeClose,operation}:Props){
  const dialogRef=useRef<HTMLDialogElement>(null)
  const headingRef=useRef<HTMLHeadingElement>(null)
  const titleId=useId(),dialogId=titleId+"-dialog"
  const focus=useRef({returnFocusRef,fallbackFocusRef,initialFocusSelector,active:document.activeElement})
  const notify=useNotify()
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
    const savedFocus=focus.current
    const initial=savedFocus.initialFocusSelector
    if(dialog.open)(initial?dialog.querySelector<HTMLElement>(initial)??headingRef.current:headingRef.current)?.focus({preventScroll:true})
    return ()=>{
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
  function close(){
    const dialog=document.getElementById(dialogId)
    if(!(dialog instanceof HTMLDialogElement)||!dialog.open)return
    if(hasBusyAppOperation(dialog)){notify('Дождитесь завершения операции или отмените её.','info');return}
    if(beforeClose?.()===false)return
    dialog.close();onCancel()
  }
  function minimize(){
    if(hasPendingAppOperation()){notify('Дождитесь завершения сохранения.','info');return}
    registration.minimize()
    requestAnimationFrame(()=>document.querySelector<HTMLElement>("[data-operation-fab-trigger]")?.focus({preventScroll:true}))
  }
  const element=<dialog id={dialogId} ref={dialogRef} className={styles.dialog} aria-labelledby={titleId}
    onCancel={event=>{event.preventDefault();event.stopPropagation();close()}} onSubmit={event=>event.stopPropagation()}>
    <header className={styles.header}><h2 id={titleId} ref={headingRef} tabIndex={-1}>{title}</h2>
      <div className={styles.headerActions}>
        {registration.managed&&<IconButton icon="minimize" label="Свернуть" onClick={minimize}/>}
        <IconButton icon="close" label={closeLabel} onClick={close}/>
      </div></header>
    {registration.managed?<OperationBoundary id={registration.id}>{typeof children==='function'?children(close):children}</OperationBoundary>:typeof children==='function'?children(close):children}
  </dialog>
  return portal?createPortal(element,document.body):element
}
