import {nutritionTargetsForDate} from '../../domain/nutrition/targets'
import {diagnoseMutation,diagnoseTransaction} from '../diagnostics/mutation'
import type {MoreFoodDatabase} from '../catalogue/repository'
import {catalogue} from '../catalogue/repository'
import {forecastProduct} from '../planning/repository'
import {projectCookingOccurrences} from '../../domain/recurrence'
import {defaultBackupSchedule,validateBackupSchedule,backupDue,backupAfterExport,backupReminder,FIRST_BACKUP_ID,nextBackupDate,localNotificationClock,type BackupSchedule,defaultNotificationSettings,evaluateNotifications,validateNotificationSettings,NOTIFICATION_TYPES,notificationKey,windowFor,type NotificationClock,type NotificationSettings,type NotificationRecord,type DeliveryStatus} from '../../domain/notifications'
import {notificationSnapshot} from '../../domain/notifications/snapshot'
import type {ForecastProduct} from '../../domain/forecast'

export class NotificationRepository{
 constructor(readonly db:MoreFoodDatabase,private readonly now=()=>new Date().toISOString()){}
 async settings(){return (await this.db.notificationSettings.get('notifications'))??defaultNotificationSettings()}
 async saveSettings(settings:NotificationSettings){return diagnoseMutation('settings','saveNotifications',async()=>{await this.db.transaction('rw',this.db.notificationSettings,async()=>{const current=await this.settings();await this.db.notificationSettings.put(validateNotificationSettings({...settings,...(current.backupSchedule?{backupSchedule:current.backupSchedule}:{})}))})})}
 /** Serialize backup settings independently of the regular notification editor. */
 async saveBackupSchedule(input:Pick<BackupSchedule,'enabled'|'days'|'time'>){
  return diagnoseMutation('settings','saveNotifications',()=>this.db.transaction('rw',this.db.notificationSettings,async()=>{
   const settings=await this.settings(),old=settings.backupSchedule??defaultBackupSchedule(),clock=localNotificationClock(new Date(this.now()),true)
   const nextDate=input.enabled?(old.enabled&&old.days===input.days?old.nextDate:nextBackupDate(clock.localDate,input.days)):null
   await this.db.notificationSettings.put({...settings,backupSchedule:validateBackupSchedule({...old,...input,nextDate})})
  }))
 }
 async markBackupExported(at=this.now()){
  return this.db.transaction('rw',this.db.notificationSettings,async()=>{
   const settings=await this.settings(),old=settings.backupSchedule??defaultBackupSchedule()
   if(old.lastExportAt&&old.lastExportAt>at)return
   await this.db.notificationSettings.put({...settings,backupSchedule:backupAfterExport(old,at)})
  })
 }
 /** First backup notice is a single durable history row. A previously in-app
  * only notice can be promoted when system delivery becomes available.
  * Definite failures may retry on a later eligible foreground check.
  * Uncertain pending claims are never retried after a crash. */
 async claimBackup(clock:NotificationClock,systemAvailable:boolean,isCurrent:()=>boolean=()=>true):Promise<NotificationRecord[]>{
  if(!clock.active||!isCurrent())return []
  return this.db.transaction('rw',this.db.notificationSettings,this.db.notifications,async()=>{
   const settings=await this.settings();if(!settings.enabled||!isCurrent())return []
   const system=settings.systemEnabled&&systemAvailable
   const inserted:NotificationRecord[]=[]
   let first=await this.db.notifications.get(FIRST_BACKUP_ID)
   if(!first){first=backupReminder(clock,true,system);await this.db.notifications.add(first);inserted.push(first)}
   else if(system&&(first.deliveryStatus==='not_requested'||(first.deliveryStatus==='failed'||first.deliveryStatus==='skipped')&&Date.parse(clock.now)-Date.parse(first.createdAt)>=30_000)){
    const {readAt,...previous}=first
    const promoted={...previous,createdAt:clock.now,localDate:clock.localDate,deliveryStatus:'pending' as const,...(readAt?{readAt:clock.now}:{})}
    await this.db.notifications.put(promoted);first=promoted;inserted.push(promoted)
   }
   // A stale claim may have reached the OS before a crash. Never replay
   // it; preserve ordinary reminders in-app until the first show is known.
   if(first.deliveryStatus==='pending'&&Date.parse(clock.now)-Date.parse(first.createdAt)>300_000){
    await this.db.notifications.update(first.id,{deliveryStatus:'uncertain'})
    first={...first,deliveryStatus:'uncertain'}
   }
   const schedule=settings.backupSchedule
   if(!schedule||!backupDue(schedule,clock))return inserted
   const row=backupReminder(clock,false,system&&first.deliveryStatus==='shown')
   if(!await this.db.notifications.get(row.id)){
    await this.db.notifications.add(row);inserted.push(row)
   }
   await this.db.notificationSettings.put({...settings,backupSchedule:{...schedule,nextDate:nextBackupDate(clock.localDate,schedule.days)}})
   return inserted
  })
 }
 history(){return this.db.notifications.orderBy('createdAt').reverse().toArray()}
 async read(id:string){return diagnoseMutation('settings','readNotification',async(_setContext,trace)=>{await diagnoseTransaction(trace,()=>this.db.transaction('rw',this.db.notifications,async()=>{
  const row=await this.db.notifications.get(id);if(row&&!row.readAt){const now=this.now();await this.db.notifications.update(id,{readAt:now<row.createdAt?row.createdAt:now})}
 }))})}
 /** Read a single transaction snapshot; arrivals queued afterwards remain unread.
  * The optional observer supplies exact identities for optimistic rendering. */
 async readAll(onSnapshot?:(rows:readonly NotificationRecord[])=>void){return diagnoseMutation('settings','readAllNotifications',async(_setContext,trace)=>{await diagnoseTransaction(trace,()=>this.db.transaction('rw',this.db.notifications,async()=>{
  const rows=(await this.db.notifications.toArray()).filter(row=>!row.readAt)
  onSnapshot?.(rows)
  const now=this.now();for(const row of rows)await this.db.notifications.update(row.id,{readAt:now<row.createdAt?row.createdAt:now})
 }))})}
 /** Serialize snapshot, eligibility and unique insertion across tabs. A
  * pending claim belongs only to the caller that INSERTED it; never retry
  * existing pending rows after a crash, restore or another tab's check. */
 async claim(clock:NotificationClock,systemAvailable:boolean,isCurrent:()=>boolean=()=>true,refreshClock:()=>NotificationClock=()=>clock):Promise<NotificationRecord[]>{
  if(!clock.active||!isCurrent())return []
  const db=this.db
  return db.transaction('rw',[db.notificationSettings,db.notifications,db.settings,db.ingredients,db.products,db.stockLots,db.cookedBatches,db.mealPlans,db.cookingSeries],async()=>{
   const settings=await this.settings();if(!settings.enabled)return []
   const due=NOTIFICATION_TYPES.filter(type=>settings.perType[type].enabled&&clock.minute>=windowFor(settings,type).start)
   if(!due.length||!(await Promise.all(due.map(type=>db.notifications.get(notificationKey(type,clock.localDate))))).some(row=>!row))return []
   const [ingredients,products,stock,batches,existing,series,planningSettings]=await Promise.all([db.ingredients.toArray(),db.products.toArray(),db.stockLots.toArray(),db.cookedBatches.toArray(),db.mealPlans.toArray(),db.cookingSeries.toArray(),db.settings.get('planning')])
   let forecastProducts:ForecastProduct[]|undefined
   try{forecastProducts=products.map(p=>{const i=ingredients.find(i=>i.id===p.ingredientId);if(!i)throw Error('Missing ingredient');return forecastProduct(p,i)})}catch{/* invalid shopping data */}
   let projected:typeof existing=[]
   try{projected=projectCookingOccurrences(series,existing,clock.localDate,clock.localDate,clock.localDate) as typeof existing}catch{forecastProducts=undefined}
   const snapshot=notificationSnapshot({date:clock.localDate,meals:[...existing,...projected],stock,batches,products,ingredients,forecastProducts,targetKcal:nutritionTargetsForDate(planningSettings?.nutritionGoals,clock.localDate)?.kcal})
   if(!isCurrent())return []
   const latest=refreshClock()
   if(!latest.active||latest.localDate!==clock.localDate||latest.minute<clock.minute)return []
   const inserted:NotificationRecord[]=[]
   const first=await db.notifications.get(FIRST_BACKUP_ID)
   for(const row of evaluateNotifications(latest,settings,snapshot,systemAvailable&&first?.deliveryStatus==='shown')){
    if(await db.notifications.get(row.id))continue
    await db.notifications.add(row);inserted.push(row)
   }
   return inserted
  })
 }
 async finish(id:string,status:Extract<DeliveryStatus,'shown'|'failed'|'skipped'>,expectedCreatedAt?:string){
  await this.db.transaction('rw',this.db.notifications,async()=>{
   const row=await this.db.notifications.get(id);if(row?.deliveryStatus==='pending'&&(!expectedCreatedAt||row.createdAt===expectedCreatedAt))await this.db.notifications.update(id,{deliveryStatus:status})
  })
 }
}
export const notifications=new NotificationRepository(catalogue.db)
