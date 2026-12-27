import {useEffect,useId,useRef,type ReactNode} from 'react'
import {createPortal} from 'react-dom'
import {hasBusyAppOperation} from '../app/updateGuard'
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
  /** Change only when the internal view changes (e.g. entering/leaving OCR). */
  focusSelector?:string
  portal?:boolean
  closeLabel?:string
  beforeClose?:()=>boolean
}

/** One native top-layer shell; the caller owns form state and writes.
 * The shell never creates records and does not discard a pending operation. */
export function EntityDialogShell({title,onCancel,children,returnFocusRef,fallbackFocusRef,
  initialFocusSelector,focusSelector,portal=true,closeLabel='Закрыть диалог',beforeClose}:Props){
  const dialogRef=useRef<HTMLDialogElement>(null)
  const headingRef=useRef<HTMLHeadingElement>(null)
  const titleId=useId(),dialogId=titleId+"-dialog"
  const focus=useRef({returnFocusRef,fallbackFocusRef,initialFocusSelector,active:document.activeElement})
  const notify=useNotify()
  useEffect(()=>{
    const dialog=dialogRef.current
    if(!dialog)return
    if(!dialog.open)dialog.showModal()
    const savedFocus=focus.current
    const initial=savedFocus.initialFocusSelector
    ;(initial?dialog.querySelector<HTMLElement>(initial)??headingRef.current:headingRef.current)?.focus({preventScroll:true})
    return ()=>{
      if(dialog.open)dialog.close()
      requestAnimationFrame(()=>{
        if(dialog.isConnected&&dialog.open)return
        const {returnFocusRef,fallbackFocusRef,active}=savedFocus
        const target=[returnFocusRef?.current,fallbackFocusRef?.current,active].find(el=>el instanceof HTMLElement&&el.isConnected&&!el.matches(':disabled'))
        if(target instanceof HTMLElement)target.focus({preventScroll:true})
      })
    }
  },[])
  useEffect(()=>{
    if(focusSelector)(dialogRef.current?.querySelector<HTMLElement>(focusSelector)??headingRef.current)?.focus({preventScroll:true})
  },[focusSelector])
  function close(){
    const dialog=document.getElementById(dialogId)
    if(!(dialog instanceof HTMLDialogElement)||!dialog.open)return
    if(hasBusyAppOperation(dialog)){notify('Дождитесь завершения операции или отмените её.','info');return}
    if(beforeClose?.()===false)return
    dialog.close();onCancel()
  }
  const element=<dialog id={dialogId} ref={dialogRef} className={styles.dialog} aria-labelledby={titleId}
    onCancel={event=>{event.preventDefault();event.stopPropagation();close()}} onSubmit={event=>event.stopPropagation()}>
    <header className={styles.header}><h2 id={titleId} ref={headingRef} tabIndex={-1}>{title}</h2>
      <IconButton icon="close" label={closeLabel} onClick={close}/></header>
    {typeof children==='function'?children(close):children}
  </dialog>
  return portal?createPortal(element,document.body):element
}
