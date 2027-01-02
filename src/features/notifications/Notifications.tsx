import {notificationFailureMessage} from '../../i18n/notificationFailure'
import {message} from '../../i18n/message'
import {useLocale} from '../../i18n/react'
import {formatCivilDate} from '../../i18n/translate'
import {localizedNotificationText} from '../../i18n/notificationText'
import {useEffect,useRef,useState} from 'react'
import {useLiveQuery} from 'dexie-react-hooks'
import {notifications} from '../../infrastructure/notifications/repository'
import {requestSystemPermission,systemPermission} from '../../infrastructure/notifications/system'
import {NOTIFICATION_TYPES,notificationRoute,validateNotificationSettings,type NotificationSettings,type NotificationRoute,type NotificationType} from '../../domain/notifications'
import {Badge,Button,Card,IconButton} from '../../ui/components'
import {Icon,type IconName} from '../../app/Icon'
import {useNotify} from '../../ui/notify'
import {trackAppOperation} from '../../app/updateGuard'
import styles from './Notifications.module.css'

const icons:Record<NotificationType,IconName>={shopping_needed:'shopping',expiring_today:'products',calorie_deficit:'analytics',backup_reminder:'download'}

export function NotificationCenter({disabled,onNavigate}:{disabled?:boolean;onNavigate:(route:NotificationRoute)=>void}){
 const {locale,t}=useLocale()
 const formatDate=(date:string)=>formatCivilDate(locale,date,{day:'2-digit',month:'2-digit',year:'numeric'})
 const formatTime=(timestamp:string)=>new Date(timestamp).toLocaleTimeString(locale,{hour:'2-digit',minute:'2-digit'})
 const history=useLiveQuery(()=>notifications.history(),[],[])
 const [optimistic,setOptimistic]=useState<Map<number,{keys:Set<string>;settledAt?:typeof history}>>(()=>new Map())
 const batchId=useRef(0)
 const latestHistory=useRef(history)
 const identity=(row:typeof history[number])=>JSON.stringify([row.id,row.createdAt])
 const pending=new Set([...optimistic.values()].flatMap(batch=>[...batch.keys]))
 const isUnread=(row:typeof history[number])=>!row.readAt&&!pending.has(identity(row))
 const unread=history.filter(isUnread).length
 // Keep optimistic state until the live query has observed persistence.
 // Never hide later arrivals (including a replacement with the same id).
 useEffect(()=>{
  latestHistory.current=history
  const read=new Set(history.filter(row=>row.readAt).map(row=>JSON.stringify([row.id,row.createdAt])))
  queueMicrotask(()=>{if(latestHistory.current!==history)return;setOptimistic(previous=>{
   const next=new Map<number,{keys:Set<string>;settledAt?:typeof history}>()
   let changed=false
   for(const [id,batch] of previous){
    const keys=batch.keys
    // A query emission after commit is authoritative even if a row was
    // deleted/restored before observation of its readAt.
    const authoritative=batch.settledAt!==undefined&&batch.settledAt!==history
    const remaining=new Set([...keys].filter(key=>!authoritative&&!read.has(key)))
    if(remaining.size!==keys.size)changed=true
    if(remaining.size)next.set(id,{...batch,keys:remaining})
    else changed=true
   }
   return changed?next:previous
  })})
 },[history,optimistic])
 const dialog=useRef<HTMLDialogElement>(null),trigger=useRef<HTMLDivElement>(null)
 const notify=useNotify()
 const [busy,setBusy]=useState(false),lock=useRef(false)
 function close(){dialog.current?.close()}
 async function readAll(){
  const id=++batchId.current
  const apply=(rows:readonly typeof history[number][])=>setOptimistic(previous=>{const next=new Map(previous),keys=new Set(rows.filter(row=>!row.readAt).map(identity));if(keys.size)next.set(id,{keys});else next.delete(id);return next})
  // Optimistic immediately for visible history; reconcile the authoritative
  // unread set inside the transaction. Auto-read never takes the navigation lock.
  apply(history)
  try{
   await trackAppOperation(()=>notifications.readAll(apply))
   const observed=latestHistory.current
   // If a competing restore removed/recreated a row before the live query
   // saw its committed readAt, reconcile that absence from an actual query.
   const persisted=await notifications.history().catch(()=>undefined)
   if(persisted){
    const read=new Set(persisted.filter(row=>row.readAt).map(identity))
    setOptimistic(previous=>{
     const batch=previous.get(id)
     if(!batch)return previous
     const keep=new Set([...batch.keys].filter(key=>read.has(key))),next=new Map(previous)
     if(keep.size)next.set(id,{keys:keep,settledAt:observed})
     else next.delete(id)
     return next
    })
   }else setOptimistic(previous=>{const batch=previous.get(id);return batch?new Map(previous).set(id,{...batch,settledAt:observed}):previous})
  }
  catch{
   setOptimistic(previous=>{const next=new Map(previous);next.delete(id);return next})
   notify(message('notifications.readError'),'error')
  }
 }
 function openCenter(){
  const element=dialog.current
  if(!element||element.open)return
  element.showModal()
  if(element.open)void readAll()
 }
 async function open(row:typeof history[number]){
  if(lock.current)return;lock.current=true;setBusy(true)
  try{
   await trackAppOperation(()=>notifications.read(row.id))
   close();onNavigate(notificationRoute(row))
  }catch{notify(message('notifications.openError'),'error')}
  finally{lock.current=false;setBusy(false)}
 }
 const dates=[...new Set(history.map(row=>row.localDate))].sort().reverse()
 return <>
  <div className={styles.bell} ref={trigger}>
   <IconButton data-testid="tour-notifications" icon="bell" variant="tonal" label={unread?t('notifications.unreadCount',{count:unread}):t('notifications.title')} disabled={disabled} onClick={openCenter}/>
   {unread>0&&<span className={styles.counter} aria-hidden="true">{unread>99?'99+':unread}</span>}
  </div>
  <dialog data-testid="notifications.dialog.root" ref={dialog} className={styles.dialog} aria-label={t('notifications.center')} onCancel={e=>{if(lock.current)e.preventDefault()}} onClose={()=>requestAnimationFrame(()=>trigger.current?.querySelector('button')?.focus({preventScroll:true}))}>
   <header className={styles.header}><h2>{t('notifications.title')}</h2><IconButton data-testid="notifications.dialog.close" icon="close" label={t('notifications.close')} disabled={busy} onClick={close}/></header>
   <Button data-testid="notifications.dialog.readAll" variant="tonal" icon="check" disabled={!unread||busy} onClick={()=>void readAll()}>{t('notifications.readAll')}</Button>
   {!history.length?<p className={styles.empty}>{t('notifications.empty')}</p>:dates.map(date=><section key={date} className={styles.group} aria-label={formatDate(date)}>
    <h3>{formatDate(date)}</h3>
    <ul className={styles.list}>{history.filter(row=>row.localDate===date).map(row=><li key={row.id}>
     <button data-testid="notifications.notifications.unread" type="button" className={styles.row} data-unread={isUnread(row)||undefined} disabled={busy} onClick={()=>void open(row)}>
      <Icon name={icons[row.type]} size={22}/><span className={styles.text}><strong>{localizedNotificationText(row.payload,locale).title}</strong><span>{localizedNotificationText(row.payload,locale).body}</span><small>{formatTime(row.createdAt)} · {row.deliveryStatus==='shown'?t('notifications.shown'):row.deliveryStatus==='failed'?t('notifications.failed'):row.deliveryStatus==='uncertain'?t('notifications.uncertain'):t('notifications.inApp')}</small></span>
      {isUnread(row)&&<span className={styles.dot} aria-label={t('notifications.unread')}/>}
     </button>
    </li>)}</ul>
   </section>)}
  </dialog>
 </>
}

// A versioned marker is written before presenting the automatic cue. If
// storage is unavailable, fail closed rather than showing it on every launch.
const permissionCueKey='more-food:notification-permission:v1'
function markPermissionCue():boolean{
 try{
  if(window.localStorage.getItem(permissionCueKey)!==null)return false
  window.localStorage.setItem(permissionCueKey,'seen')
  return true
 }catch{return false}
}

/** Inline first-launch invitation, never an unsolicited native prompt. The
 * platform needs an explicit user activation to request its permission. */
export function NotificationPermissionCue({blocked=false}:{blocked?:boolean}){
 const {t}=useLocale()
 const settings=useLiveQuery(()=>notifications.settings(),[])
 const [offered,setOffered]=useState(false),[dismissed,setDismissed]=useState(false)
 const checked=useRef(false),requesting=useRef(false)
 const notify=useNotify()
 const eligible=Boolean(settings?.enabled&&!settings.systemEnabled&&systemPermission()==='default'&&typeof Notification.requestPermission==='function')
 useEffect(()=>{
  if(!settings||(!offered&&checked.current))return
  // Only insert or retire a flow slot at the actual page top, never while
  // the user is in a native dialog, viewing a guide spacer, or mid-operation.
  // A pending first offer retries on return to the top/closing the dialog.
  let first=0,second=0
  const schedule=()=>{
   if(first||second)return
   first=requestAnimationFrame(()=>{first=0;second=requestAnimationFrame(()=>{
    second=0
    if(blocked||window.scrollY>0||document.querySelector('dialog[open]'))return
    if(offered){if(dismissed||!eligible)setOffered(false);return}
    if(checked.current)return
    checked.current=true
    if(eligible&&systemPermission()==='default'&&typeof Notification.requestPermission==='function'&&markPermissionCue())setOffered(true)
   })})
  }
  const observer=new MutationObserver(schedule)
  observer.observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['open']})
  document.addEventListener('close',schedule,true)
  window.addEventListener('scroll',schedule,{passive:true})
  schedule()
  return()=>{
   cancelAnimationFrame(first);cancelAnimationFrame(second);observer.disconnect()
   document.removeEventListener('close',schedule,true);window.removeEventListener('scroll',schedule)
  }
 },[settings,blocked,offered,dismissed,eligible])
 async function enable(){
  if(requesting.current)return
  requesting.current=true
  // No await before requestSystemPermission: keep the user's activation.
  const request=requestSystemPermission()
  setDismissed(true)
  try{
   const result=await request
   if(result==='granted'){
    const current=await notifications.settings()
    await trackAppOperation(()=>notifications.saveSettings({...current,systemEnabled:true}))
    notify(message('notifications.systemEnabled'))
   }else notify(message('notifications.systemUnavailable'),'info')
  }catch{notify(message('notifications.systemError'),'error')}
  finally{requesting.current=false}
 }
 // Once inserted, preserve the exact layout slot whenever it is unsafe to
 // remove. Visibility/inert disable the cue without shifting a scrolled page.
 if(!offered)return null
 const inactive=blocked||dismissed||!eligible
 return <Card variant="outlined" className={styles.permissionCue} aria-label={t('notifications.permission')} inert={inactive} aria-hidden={inactive||undefined} data-testid="notification-permission-slot" data-inactive={inactive||undefined}>
  <div className={styles.permissionCopy}>
   <span className={styles.permissionIcon}><Icon name="bell" size={24}/></span>
   <div><h2>{t('notifications.enableQuestion')}</h2><p>{t('notifications.permissionHint')}</p></div>
  </div>
  <div className={styles.permissionActions}><Button data-testid="notifications.notifications.later" variant="text" onClick={()=>setDismissed(true)}>{t('notifications.later')}</Button><Button data-testid="notifications.notifications.allow" onClick={()=>void enable()}>{t('notifications.allow')}</Button></div>
 </Card>
}

function SettingsEditor({settings}:{settings:NotificationSettings}){
 const firstBackup=useLiveQuery(()=>notifications.db.notifications.get('backup_reminder:first'),[])
 const {locale,t}=useLocale()
 const [draft,setDraft]=useState(settings),[busy,setBusy]=useState(false)
 const permission=systemPermission()
 const notify=useNotify()
 async function save(){
  if(busy)return;setBusy(true)
  try{
   const current=await notifications.settings()
   await trackAppOperation(()=>notifications.saveSettings(validateNotificationSettings({...draft,systemEnabled:current.systemEnabled})))
   notify(message('notifications.settingsSaved'))
  }catch(e){notify(notificationFailureMessage(e)??message('notifications.settingsError'),'error')}
  finally{setBusy(false)}
 }
 async function enableSystem(){
  if(busy)return;setBusy(true)
  try{
   // Permission prompt directly inside the explicit user click.
   if(!settings.systemEnabled)markPermissionCue()
   const result=settings.systemEnabled?'disabled':await requestSystemPermission()
   const current=await notifications.settings()
   await trackAppOperation(()=>notifications.saveSettings({...current,systemEnabled:result==='granted'}))
   if(result!=='granted'&&result!=='disabled')notify(message('notifications.systemUnavailable'),'info')
  }catch{notify(message('notifications.systemError'),'error')}
  finally{setBusy(false)}
 }
 return <Card variant="outlined" className={styles.settings} aria-label={t('notifications.settings')}>
  <h3>{t('notifications.title')}</h3>
  <label className={styles.check}><input data-testid="notifications.notifications.reminders" type="checkbox" checked={draft.enabled} disabled={busy} onChange={e=>setDraft({...draft,enabled:e.target.checked})}/>{t('notifications.reminders')}</label>
  {NOTIFICATION_TYPES.map(type=><div className={styles.rule} key={type}>
   <label className={styles.check}><input data-testid="settings.notifications.typeEnabled" type="checkbox" disabled={busy} checked={draft.perType[type].enabled} onChange={e=>setDraft({...draft,perType:{...draft.perType,[type]:{...draft.perType[type],enabled:e.target.checked}}})}/>{t(`notifications.label.${type}`)}</label>
   <label className={styles.timeField}><span aria-hidden="true" className={styles.timeLabel}>{t('notifications.time')}</span><input data-testid="notifications.notifications.timeFor" type="time" aria-label={t('notifications.timeFor',{name:t(`notifications.label.${type}`).toLocaleLowerCase(locale)})} required disabled={busy} value={draft.perType[type].time} onChange={e=>setDraft({...draft,perType:{...draft.perType,[type]:{...draft.perType[type],time:e.target.value}}})}/></label>
  </div>)}
  <Button data-testid="settings.notifications.save" variant="tonal" disabled={busy} onClick={()=>void save()}>{t('notifications.saveReminders')}</Button>
  <div className={styles.system}><Badge tone={settings.systemEnabled&&permission==='granted'?'success':'neutral'}>{settings.systemEnabled&&permission==='granted'?t('notifications.systemOn'):t('notifications.onlyInApp')}</Badge><Button data-testid="notifications.notifications.allowSystem" variant="text" disabled={busy} onClick={()=>void enableSystem()}>{settings.systemEnabled?t('notifications.disableSystem'):t('notifications.allowSystem')}</Button></div>
  <p className={styles.hint}>{t('notifications.closedHint')}</p>
  {firstBackup?.deliveryStatus==='uncertain'&&<p className={styles.hint}>{t('notifications.backupUncertain')}</p>}
 </Card>
}
export function NotificationSettingsPanel(){
 const {t}=useLocale()
 const settings=useLiveQuery(()=>notifications.settings(),[])
 if(!settings)return <p role="status">{t('notifications.loading')}</p>
 return <SettingsEditor key={JSON.stringify([settings.enabled,settings.perType])} settings={settings}/>
}
