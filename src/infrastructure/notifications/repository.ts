import {nutritionTargetsForDate} from '../../domain/nutrition/targets'
import {diagnoseMutation,diagnoseTransaction} from '../diagnostics/mutation'
import type {MoreFoodDatabase} from '../catalogue/repository'
import {catalogue} from '../catalogue/repository'
import {forecastProduct} from '../planning/repository'
import {projectCookingOccurrences} from '../../domain/recurrence'
import {defaultNotificationSettings,evaluateNotifications,validateNotificationSettings,NOTIFICATION_TYPES,notificationKey,windowFor,type NotificationClock,type NotificationSettings,type NotificationRecord,type DeliveryStatus} from '../../domain/notifications'
import {notificationSnapshot} from '../../domain/notifications/snapshot'
import type {ForecastProduct} from '../../domain/forecast'

export class NotificationRepository{
 constructor(readonly db:MoreFoodDatabase,private readonly now=()=>new Date().toISOString()){}
 async settings(){return (await this.db.notificationSettings.get('notifications'))??defaultNotificationSettings()}
 async saveSettings(settings:NotificationSettings){return diagnoseMutation('settings','saveNotifications',async()=>{await this.db.notificationSettings.put(validateNotificationSettings(settings))})}
 history(){return this.db.notifications.orderBy('createdAt').reverse().toArray()}
 async read(id:string){return diagnoseMutation('settings','readNotification',async(_setContext,trace)=>{await diagnoseTransaction(trace,()=>this.db.transaction('rw',this.db.notifications,async()=>{
  const row=await this.db.notifications.get(id);if(row&&!row.readAt){const now=this.now();await this.db.notifications.update(id,{readAt:now<row.createdAt?row.createdAt:now})}
 }))})}
 async readAll(){return diagnoseMutation('settings','readAllNotifications',async(_setContext,trace)=>{await diagnoseTransaction(trace,()=>this.db.transaction('rw',this.db.notifications,async()=>{
  const now=this.now();for(const row of await this.db.notifications.toArray())if(!row.readAt)await this.db.notifications.update(row.id,{readAt:now<row.createdAt?row.createdAt:now})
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
   for(const row of evaluateNotifications(latest,settings,snapshot,systemAvailable)){
    if(await db.notifications.get(row.id))continue
    await db.notifications.add(row);inserted.push(row)
   }
   return inserted
  })
 }
 async finish(id:string,status:Extract<DeliveryStatus,'shown'|'failed'|'skipped'>){
  await this.db.transaction('rw',this.db.notifications,async()=>{
   const row=await this.db.notifications.get(id);if(row?.deliveryStatus==='pending')await this.db.notifications.update(id,{deliveryStatus:status})
  })
 }
}
export const notifications=new NotificationRepository(catalogue.db)
