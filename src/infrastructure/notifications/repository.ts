import type {MoreFoodDatabase} from '../catalogue/repository'
import {catalogue} from '../catalogue/repository'
import {forecastProduct} from '../planning/repository'
import {projectCookingOccurrences} from '../../domain/recurrence'
import {defaultNotificationSettings,evaluateNotifications,validateNotificationSettings,type NotificationClock,type NotificationSettings,type NotificationRecord,type DeliveryStatus} from '../../domain/notifications'
import {notificationSnapshot} from '../../domain/notifications/snapshot'
import type {ForecastProduct} from '../../domain/forecast'

export class NotificationRepository{
 constructor(readonly db:MoreFoodDatabase,private readonly now=()=>new Date().toISOString()){}
 async settings(){return (await this.db.notificationSettings.get('notifications'))??defaultNotificationSettings()}
 async saveSettings(settings:NotificationSettings){await this.db.notificationSettings.put(validateNotificationSettings(settings))}
 history(){return this.db.notifications.orderBy('createdAt').reverse().toArray()}
 async read(id:string){await this.db.transaction('rw',this.db.notifications,async()=>{
  const row=await this.db.notifications.get(id);if(row&&!row.readAt)await this.db.notifications.update(id,{readAt:this.now()})
 })}
 async readAll(){await this.db.transaction('rw',this.db.notifications,async()=>{
  const now=this.now();for(const row of await this.db.notifications.toArray())if(!row.readAt)await this.db.notifications.update(row.id,{readAt:now})
 })}
 /** Serialize snapshot, eligibility and unique insertion across tabs. A
  * pending claim belongs only to the caller that INSERTED it; never retry
  * existing pending rows after a crash, restore or another tab's check. */
 async claim(clock:NotificationClock,systemAvailable:boolean):Promise<NotificationRecord[]>{
  if(!clock.active)return []
  const db=this.db
  return db.transaction('rw',[db.notificationSettings,db.notifications,db.settings,db.ingredients,db.products,db.stockLots,db.cookedBatches,db.mealPlans,db.cookingSeries],async()=>{
   const settings=await this.settings();if(!settings.enabled)return []
   const [ingredients,products,stock,batches,existing,series,planningSettings]=await Promise.all([db.ingredients.toArray(),db.products.toArray(),db.stockLots.toArray(),db.cookedBatches.toArray(),db.mealPlans.toArray(),db.cookingSeries.toArray(),db.settings.get('planning')])
   let forecastProducts:ForecastProduct[]|undefined
   try{forecastProducts=products.map(p=>{const i=ingredients.find(i=>i.id===p.ingredientId);if(!i)throw Error('Missing ingredient');return forecastProduct(p,i)})}catch{/* invalid shopping data */}
   let projected:typeof existing=[]
   try{projected=projectCookingOccurrences(series,existing,clock.localDate,clock.localDate,clock.localDate) as typeof existing}catch{forecastProducts=undefined}
   const snapshot=notificationSnapshot({date:clock.localDate,meals:[...existing,...projected],stock,batches,products,ingredients,forecastProducts,targetKcal:planningSettings?.nutritionGoals?.targets.kcal})
   const inserted:NotificationRecord[]=[]
   for(const row of evaluateNotifications(clock,settings,snapshot,systemAvailable)){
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
