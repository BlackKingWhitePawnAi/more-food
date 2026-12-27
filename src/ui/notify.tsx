import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Icon } from '../app/Icon'
import { IconButton } from './components'
import styles from './notify.module.css'
import { enqueueNotice, type Notice, type NotificationTone } from './notificationQueue'
export type { NotificationTone } from './notificationQueue'

type Notify = (message:string, tone?:NotificationTone)=>void
const NotifyContext = createContext<Notify | undefined>(undefined)

export function useNotify(): Notify {
  const notify=useContext(NotifyContext)
  if(!notify) throw new Error('useNotify must be used inside NotifyProvider')
  return notify
}

/** Use modal state, rather than document order: modal top-layer order is open order. */
function isModal(dialog: HTMLDialogElement): boolean {
  try { return dialog.isConnected && dialog.matches(':modal') }
  catch { return dialog.isConnected && dialog.open }
}

function useNoticeTarget() {
  // React portals stay attached to this stable element. Moving it between
  // top-layer hosts does not remount (or repeat) the live-region contents.
  const [target] = useState(()=>{
    const node=document.createElement('div')
    node.style.display='contents'
    node.dataset.notificationTarget=''
    return node
  })
  useLayoutEffect(()=>{
    let stack=Array.from(document.querySelectorAll<HTMLDialogElement>('dialog[open]')).filter(isModal)
    function opened(dialog:HTMLDialogElement){
      stack=stack.filter(item=>item!==dialog)
      if(isModal(dialog))stack.push(dialog)
    }
    function refresh(){
      stack=stack.filter(isModal)
      const focused=document.activeElement?.closest<HTMLDialogElement>('dialog')
      // Native modal autofocus/focus trapping identifies the active dialog even
      // if reversed DOM order or a dialog was opened before observation.
      if(focused&&isModal(focused))opened(focused)
      const destination=stack.at(-1)??document.body
      if(target.parentElement!==destination)destination.appendChild(target)
    }
    const observer=new MutationObserver(records=>{
      for(const record of records){
        if(record.type==='attributes'&&record.target instanceof HTMLDialogElement){
          if(record.oldValue===null)opened(record.target)
          else if(!record.target.open)stack=stack.filter(item=>item!==record.target)
        }else if(record.type==='childList'){
          for(const node of record.addedNodes){
            if(node instanceof HTMLDialogElement&&isModal(node))opened(node)
            if(node instanceof Element&&node!==target){
              for(const dialog of node.querySelectorAll<HTMLDialogElement>('dialog[open]'))if(isModal(dialog))opened(dialog)
            }
          }
        }
      }
      refresh()
    })
    observer.observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['open'],attributeOldValue:true})
    document.addEventListener('focusin',refresh)
    document.addEventListener('close',refresh,true)
    refresh()
    return ()=>{
      observer.disconnect()
      document.removeEventListener('focusin',refresh)
      document.removeEventListener('close',refresh,true)
      target.remove()
    }
  },[target])
  return target
}

function NoticeHost({ notice, dismiss }: {notice:Notice|undefined;dismiss:()=>void}) {
  const target=useNoticeTarget()
  const [hovered,setHovered]=useState(false)
  const [focused,setFocused]=useState(false)
  useEffect(()=>{
    if(!notice||hovered||focused||notice.tone==='error') return
    const timeout=window.setTimeout(dismiss,4500)
    return ()=>window.clearTimeout(timeout)
  },[notice,hovered,focused,dismiss])
  function dismissCurrent(){
    setHovered(false)
    setFocused(false)
    dismiss()
  }
  // Both regions exist before the first notification. They are updated in
  // place, with the other region empty, rather than being keyed per notice.
  return createPortal(<>
    <div className={styles.srOnly} role={notice&&notice.tone!=='error'?'status':undefined} aria-live="polite" aria-atomic="true" data-live-polite>
      {notice&&notice.tone!=='error'?notice.message:''}
    </div>
    <div className={styles.srOnly} role={notice?.tone==='error'?'alert':undefined} aria-live="assertive" aria-atomic="true" data-live-assertive>
      {notice?.tone==='error'?notice.message:''}
    </div>
    <div className={styles.host} data-notification-host hidden={!notice}
      onMouseEnter={()=>setHovered(true)} onMouseLeave={()=>setHovered(false)}
      onFocusCapture={()=>setFocused(true)} onBlurCapture={event=>{if(!event.currentTarget.contains(event.relatedTarget))setFocused(false)}}>
      {notice&&<div className={`${styles.notice} ${styles[notice.tone]}`}>
        <span className={styles.icon}><Icon name={notice.tone==='success'?'check':notice.tone==='error'?'error':'info'} size={22}/></span>
        <div aria-hidden="true">{notice.message}</div>
        <IconButton icon="close" label="Закрыть уведомление" className={styles.dismiss} onClick={dismissCurrent}/>
      </div>}
    </div>
  </>,target)
}

export function NotifyProvider({ children }: {children:ReactNode}) {
  const [queue,setQueue]=useState<Notice[]>([])
  const counter=useRef(0)
  const notify=useCallback<Notify>((message,tone='success')=>{
    const trimmed=message.trim()
    if(!trimmed)return
    const notice={id:++counter.current,message:trimmed,tone}
    setQueue(current=>enqueueNotice(current,notice))
  },[])
  const dismiss=useCallback(()=>setQueue(current=>current.slice(1)),[])
  return <NotifyContext.Provider value={notify}>
    {children}
    <NoticeHost notice={queue[0]} dismiss={dismiss}/>
  </NotifyContext.Provider>
}
