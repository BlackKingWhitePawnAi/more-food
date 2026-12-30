import {useEffect,useRef,useState} from 'react'
import {useLiveQuery} from 'dexie-react-hooks'
import {notifications} from '../../infrastructure/notifications/repository'
import {requestSystemPermission,systemPermission} from '../../infrastructure/notifications/system'
import {NOTIFICATION_TYPES,notificationRoute,validateNotificationSettings,type NotificationSettings,type NotificationRoute,type NotificationType,type NotificationRuleType} from '../../domain/notifications'
import {Badge,Button,Card,IconButton} from '../../ui/components'
import {Icon,type IconName} from '../../app/Icon'
import {useNotify} from '../../ui/notify'
import {trackAppOperation} from '../../app/updateGuard'
import styles from './Notifications.module.css'

const labels:Record<NotificationRuleType,string>={shopping_needed:'Покупки',expiring_today:'Сроки годности',calorie_deficit:'Калории'}
const icons:Record<NotificationType,IconName>={shopping_needed:'shopping',expiring_today:'products',calorie_deficit:'analytics',backup_reminder:'download'}
const formatDate=(date:string)=>date.split('-').reverse().join('.')
const formatTime=(timestamp:string)=>new Date(timestamp).toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit'})

export function NotificationCenter({disabled,onNavigate}:{disabled?:boolean;onNavigate:(route:NotificationRoute)=>void}){
 const history=useLiveQuery(()=>notifications.history(),[],[])
 const unread=history.filter(row=>!row.readAt).length
 const dialog=useRef<HTMLDialogElement>(null),trigger=useRef<HTMLDivElement>(null)
 const notify=useNotify()
 const [busy,setBusy]=useState(false),lock=useRef(false)
 function close(){dialog.current?.close()}
 async function readAll(){
  if(lock.current)return;lock.current=true;setBusy(true)
  try{await trackAppOperation(()=>notifications.readAll())}catch{notify('Не удалось отметить уведомления.','error')}
  finally{lock.current=false;setBusy(false)}
 }
 async function open(row:typeof history[number]){
  if(lock.current)return;lock.current=true;setBusy(true)
  try{
   await trackAppOperation(()=>notifications.read(row.id))
   close();onNavigate(notificationRoute(row))
  }catch{notify('Не удалось открыть уведомление.','error')}
  finally{lock.current=false;setBusy(false)}
 }
 const dates=[...new Set(history.map(row=>row.localDate))].sort().reverse()
 return <>
  <div className={styles.bell} ref={trigger}>
   <IconButton data-testid="tour-notifications" icon="bell" variant="tonal" label={unread?'Уведомления, непрочитанных: '+(unread>99?'99+':unread):'Уведомления'} disabled={disabled} onClick={()=>{if(!dialog.current?.open)dialog.current?.showModal()}}/>
   {unread>0&&<span className={styles.counter} aria-hidden="true">{unread>99?'99+':unread}</span>}
  </div>
  <dialog ref={dialog} className={styles.dialog} aria-label="Центр уведомлений" onCancel={e=>{if(lock.current)e.preventDefault()}} onClose={()=>requestAnimationFrame(()=>trigger.current?.querySelector('button')?.focus({preventScroll:true}))}>
   <header className={styles.header}><h2>Уведомления</h2><IconButton icon="close" label="Закрыть уведомления" disabled={busy} onClick={close}/></header>
   <Button variant="tonal" icon="check" disabled={!unread||busy} onClick={()=>void readAll()}>Прочитать все</Button>
   {!history.length?<p className={styles.empty}>Уведомлений пока нет</p>:dates.map(date=><section key={date} className={styles.group} aria-label={formatDate(date)}>
    <h3>{formatDate(date)}</h3>
    <ul className={styles.list}>{history.filter(row=>row.localDate===date).map(row=><li key={row.id}>
     <button type="button" className={styles.row} data-unread={!row.readAt||undefined} disabled={busy} onClick={()=>void open(row)}>
      <Icon name={icons[row.type]} size={22}/><span className={styles.text}><strong>{row.title}</strong><span>{row.body}</span><small>{formatTime(row.createdAt)} · {row.deliveryStatus==='shown'?'Показ запрошен':row.deliveryStatus==='failed'?'Не удалось показать':row.deliveryStatus==='uncertain'?'Статус показа неизвестен':'В приложении'}</small></span>
      {!row.readAt&&<span className={styles.dot} aria-label="Непрочитано"/>}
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
    notify('Системные уведомления включены.')
   }else notify('Системные уведомления недоступны. История остаётся в приложении.','info')
  }catch{notify('Не удалось изменить системные уведомления.','error')}
  finally{requesting.current=false}
 }
 // Once inserted, preserve the exact layout slot whenever it is unsafe to
 // remove. Visibility/inert disable the cue without shifting a scrolled page.
 if(!offered)return null
 const inactive=blocked||dismissed||!eligible
 return <Card variant="outlined" className={styles.permissionCue} aria-label="Разрешение уведомлений" inert={inactive} aria-hidden={inactive||undefined} data-testid="notification-permission-slot" data-inactive={inactive||undefined}>
  <div className={styles.permissionCopy}>
   <span className={styles.permissionIcon}><Icon name="bell" size={24}/></span>
   <div><h2>Включить уведомления?</h2><p>Начните с резервной копии; затем напоминания о покупках, сроках годности и целях питания.</p></div>
  </div>
  <div className={styles.permissionActions}><Button variant="text" onClick={()=>setDismissed(true)}>Позже</Button><Button onClick={()=>void enable()}>Разрешить</Button></div>
 </Card>
}

function SettingsEditor({settings}:{settings:NotificationSettings}){
 const firstBackup=useLiveQuery(()=>notifications.db.notifications.get('backup_reminder:first'),[])
 const [draft,setDraft]=useState(settings),[busy,setBusy]=useState(false)
 const permission=systemPermission()
 const notify=useNotify()
 async function save(){
  if(busy)return;setBusy(true)
  try{
   const current=await notifications.settings()
   await trackAppOperation(()=>notifications.saveSettings(validateNotificationSettings({...draft,systemEnabled:current.systemEnabled})))
   notify('Настройки уведомлений сохранены.')
  }catch(e){notify(e instanceof Error?e.message:'Не удалось сохранить настройки.','error')}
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
   if(result!=='granted'&&result!=='disabled')notify('Системные уведомления недоступны. История остаётся в приложении.','info')
  }catch{notify('Не удалось изменить системные уведомления.','error')}
  finally{setBusy(false)}
 }
 return <Card variant="outlined" className={styles.settings} aria-label="Настройки уведомлений">
  <h3>Уведомления</h3>
  <label className={styles.check}><input type="checkbox" checked={draft.enabled} disabled={busy} onChange={e=>setDraft({...draft,enabled:e.target.checked})}/>Напоминания</label>
  {NOTIFICATION_TYPES.map(type=><div className={styles.rule} key={type}>
   <label className={styles.check}><input type="checkbox" disabled={busy} checked={draft.perType[type].enabled} onChange={e=>setDraft({...draft,perType:{...draft.perType,[type]:{...draft.perType[type],enabled:e.target.checked}}})}/>{labels[type]}</label>
   <label className={styles.timeField}><span aria-hidden="true" className={styles.timeLabel}>Время</span><input type="time" aria-label={'Время: '+labels[type].toLowerCase()} required disabled={busy} value={draft.perType[type].time} onChange={e=>setDraft({...draft,perType:{...draft.perType,[type]:{...draft.perType[type],time:e.target.value}}})}/></label>
  </div>)}
  <Button variant="tonal" disabled={busy} onClick={()=>void save()}>Сохранить напоминания</Button>
  <div className={styles.system}><Badge tone={settings.systemEnabled&&permission==='granted'?'success':'neutral'}>{settings.systemEnabled&&permission==='granted'?'Системные включены':'Только в приложении'}</Badge><Button variant="text" disabled={busy} onClick={()=>void enableSystem()}>{settings.systemEnabled?'Отключить системные':'Разрешить системные уведомления'}</Button></div>
  <p className={styles.hint}>В закрытом приложении доставка не гарантируется.</p>
  {firstBackup?.deliveryStatus==='uncertain'&&<p className={styles.hint}>Статус первого системного напоминания неизвестен. Чтобы не дублировать его, последующие напоминания остаются в приложении.</p>}
 </Card>
}
export function NotificationSettingsPanel(){
 const settings=useLiveQuery(()=>notifications.settings(),[])
 if(!settings)return <p role="status">Загрузка настроек уведомлений…</p>
 return <SettingsEditor key={JSON.stringify([settings.enabled,settings.perType])} settings={settings}/>
}
