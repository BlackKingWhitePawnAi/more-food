import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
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

function NoticeHost({ notice, dismiss }: {notice:Notice;dismiss:()=>void}) {
  const [hovered,setHovered]=useState(false)
  const [focused,setFocused]=useState(false)
  const [dialog,setDialog]=useState<HTMLDialogElement|null>(()=>Array.from(document.querySelectorAll<HTMLDialogElement>('dialog[open]')).at(-1)??null)
  useEffect(()=>{
    const update=()=>setDialog(Array.from(document.querySelectorAll<HTMLDialogElement>('dialog[open]')).at(-1)??null)
    const observer=new MutationObserver(update)
    observer.observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['open']})
    return ()=>observer.disconnect()
  },[])
  useEffect(()=>{
    if(hovered||focused||notice.tone==='error') return
    const timeout=window.setTimeout(dismiss,4500)
    return ()=>window.clearTimeout(timeout)
  },[notice.id,notice.tone,hovered,focused,dismiss])
  const node=<div className={`${styles.host} ${dialog?styles.modalHost:''}`} data-notification-host
    onMouseEnter={()=>setHovered(true)} onMouseLeave={()=>setHovered(false)}
    onFocusCapture={()=>setFocused(true)} onBlurCapture={event=>{if(!event.currentTarget.contains(event.relatedTarget))setFocused(false)}}>
    <div className={`${styles.notice} ${styles[notice.tone]}`}>
      <span className={styles.icon}><Icon name={notice.tone==='success'?'check':notice.tone==='error'?'error':'info'} size={22}/></span>
      <div role={notice.tone==='error'?'alert':'status'}>{notice.message}</div>
      <IconButton icon="close" label="Закрыть уведомление" className={styles.dismiss} onClick={dismiss}/>
    </div>
  </div>
  return createPortal(node,dialog??document.body)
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
    {queue[0]&&<NoticeHost key={queue[0].id} notice={queue[0]} dismiss={dismiss}/>}
  </NotifyContext.Provider>
}
