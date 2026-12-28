import {useRef,useState} from 'react'
import {useLiveQuery} from 'dexie-react-hooks'
import {notifications} from '../../infrastructure/notifications/repository'
import {requestSystemPermission,systemPermission} from '../../infrastructure/notifications/system'
import {NOTIFICATION_TYPES,notificationRoute,validateNotificationSettings,type NotificationSettings,type NotificationRoute,type NotificationType} from '../../domain/notifications'
import {Badge,Button,Card,IconButton} from '../../ui/components'
import {Icon,type IconName} from '../../app/Icon'
import {useNotify} from '../../ui/notify'
import {trackAppOperation} from '../../app/updateGuard'
import styles from './Notifications.module.css'

const labels:Record<NotificationType,string>={shopping_needed:'Покупки',expiring_today:'Сроки годности',calorie_deficit:'Калории'}
const icons:Record<NotificationType,IconName>={shopping_needed:'shopping',expiring_today:'products',calorie_deficit:'analytics'}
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
      <Icon name={icons[row.type]} size={22}/><span className={styles.text}><strong>{row.title}</strong><span>{row.body}</span><small>{formatTime(row.createdAt)} · {row.deliveryStatus==='shown'?'Показ запрошен':row.deliveryStatus==='failed'?'Не удалось показать':'В приложении'}</small></span>
      {!row.readAt&&<span className={styles.dot} aria-label="Непрочитано"/>}
     </button>
    </li>)}</ul>
   </section>)}
  </dialog>
 </>
}

function SettingsEditor({settings}:{settings:NotificationSettings}){
 const [draft,setDraft]=useState(settings),[busy,setBusy]=useState(false),[permission,setPermission]=useState(systemPermission)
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
   const result=settings.systemEnabled?'disabled':await requestSystemPermission()
   setPermission(systemPermission())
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
 </Card>
}
export function NotificationSettingsPanel(){
 const settings=useLiveQuery(()=>notifications.settings(),[])
 if(!settings)return <p role="status">Загрузка настроек уведомлений…</p>
 return <SettingsEditor key={JSON.stringify([settings.enabled,settings.perType])} settings={settings}/>
}
