import {useEffect} from 'react'
import {liveQuery} from 'dexie'
import {localNotificationClock,windowFor,FIRST_BACKUP_ID,type NotificationRuleType} from '../domain/notifications'
import {notifications} from '../infrastructure/notifications/repository'
import {activeNotificationRegistration,showLocalNotification,systemPermission} from '../infrastructure/notifications/system'

/** Stage A only: an active, foreground page evaluates real local time. The
 * worker is used for presentation/click handling, not a background timer. */
export function useLocalNotifications(ready:boolean,blocked:boolean){
 useEffect(()=>{
  if(!ready||blocked)return
  let stopped=false,busy=false,queued=false
  const active=()=>!stopped&&document.visibilityState==='visible'&&document.hasFocus()
  const zone=()=>Intl.DateTimeFormat().resolvedOptions().timeZone
  async function check(){
   if(!active())return
   if(busy){queued=true;return}
   busy=true
   try{
    const clock=localNotificationClock(new Date(),true),timezone=zone()
    const refreshClock=()=>localNotificationClock(new Date(),active())
    const current=()=>{const latest=refreshClock();return latest.active&&zone()===timezone&&latest.localDate===clock.localDate&&latest.minute>=clock.minute}
    const registration=await activeNotificationRegistration()
    if(!current())return
    const backupRows=await notifications.claimBackup(clock,Boolean(registration),current)
    for(const row of backupRows){
     if(row.deliveryStatus!=='pending')continue
     try{
      const settings=await notifications.settings(),verified=await activeNotificationRegistration(),persisted=await notifications.db.notifications.get(row.id)
      const schedule=settings.backupSchedule
      if(persisted?.deliveryStatus!=='pending'||persisted.createdAt!==row.createdAt||row.payload.type==='backup_reminder'&&!row.payload.first&&(!schedule?.enabled||Boolean(schedule.lastExportAt&&schedule.lastExportAt>=row.createdAt))||!verified||!current()||!settings.enabled||!settings.systemEnabled||systemPermission()!=='granted'){
       await notifications.finish(row.id,'skipped');continue
      }
      await showLocalNotification(verified,row);await notifications.finish(row.id,'shown')
     }catch{await notifications.finish(row.id,'failed').catch(()=>{})}
    }
    const first=await notifications.db.notifications.get(FIRST_BACKUP_ID)
    if(first?.deliveryStatus==='pending')return
    const rows=await notifications.claim(clock,Boolean(registration),current,refreshClock)
    for(const row of rows){
     if(row.deliveryStatus!=='pending')continue
     try{
      const settings=await notifications.settings(),window=windowFor(settings,row.type as NotificationRuleType)
      const persisted=await notifications.db.notifications.get(row.id),verifiedRegistration=await activeNotificationRegistration(),latest=refreshClock()
      if(!verifiedRegistration||!current()||!settings.enabled||!settings.systemEnabled||!settings.perType[row.type as NotificationRuleType].enabled||
        systemPermission()!=='granted'||latest.minute<window.start||latest.minute>=window.end||persisted?.deliveryStatus!=='pending'||persisted.createdAt!==row.createdAt){
       await notifications.finish(row.id,'skipped');continue
      }
      await showLocalNotification(verifiedRegistration,row)
      await notifications.finish(row.id,'shown')
     }catch{await notifications.finish(row.id,'failed').catch(()=>{})}
    }
   }catch{/* Incomplete/unavailable local data: no misleading reminder. */}
   finally{busy=false;if(queued){queued=false;void check()}}
  }
  const trigger=()=>{void check()}
  // Read-only liveQuery subscribes to relevant factual changes (including
  // actual correction, goals, and expiry). Never write inside observability.
  const db=notifications.db
  const subscription=liveQuery(async()=>{
   await Promise.all([db.notificationSettings.toArray(),db.settings.toArray(),db.ingredients.toArray(),db.products.toArray(),db.stockLots.toArray(),db.cookedBatches.toArray(),db.mealPlans.toArray(),db.cookingSeries.toArray()])
  }).subscribe({next:trigger,error:()=>{}})
  const timer=window.setInterval(trigger,30_000)
  window.addEventListener('focus',trigger);window.addEventListener('pageshow',trigger);document.addEventListener('visibilitychange',trigger)
  trigger()
  return()=>{stopped=true;subscription.unsubscribe();window.clearInterval(timer);window.removeEventListener('focus',trigger);window.removeEventListener('pageshow',trigger);document.removeEventListener('visibilitychange',trigger)}
 },[ready,blocked])
}
