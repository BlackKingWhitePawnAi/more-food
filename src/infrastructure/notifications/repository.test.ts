import 'fake-indexeddb/auto'
import {PlanningRepository} from '../planning/repository'
import Dexie from 'dexie'
import {afterEach,expect,it} from 'vitest'
import {MoreFoodDatabase} from '../catalogue/repository'
import {NotificationRepository} from './repository'
import {defaultNotificationSettings} from '../../domain/notifications'
import {exportPlanningBackup,inspectPlanningBackup,restorePlanningBackup} from '../backup/planningBackup'
const date='2026-12-28',now='2026-12-28T19:00:00.000Z',clock={localDate:date,minute:1140,now,active:true}
const dbs:MoreFoodDatabase[]=[]
function db(name='notifications-'+crypto.randomUUID()){const result=new MoreFoodDatabase(name);dbs.push(result);return result}
afterEach(async()=>{for(const d of dbs)d.close();for(const d of dbs.splice(0))await d.delete()})
async function goal(d:MoreFoodDatabase){await d.settings.put({id:'planning',shoppingWeekdays:[1],horizonDays:7,nutritionGoals:{mode:'manual',targets:{kcal:2000,proteinG:100,fatG:80,carbsG:220}}})}
it('atomically claims once across two database connections and preserves failure/read status',async()=>{
 const a=db(),b=db(a.name);await goal(a);const r1=new NotificationRepository(a,()=>now),r2=new NotificationRepository(b,()=>now)
 await r1.saveSettings({...defaultNotificationSettings(),systemEnabled:true})
 await r1.claimBackup(clock,true);await r1.finish('backup_reminder:first','shown')
 const [one,two]=await Promise.all([r1.claim(clock,true),r2.claim(clock,true)])
 expect([...one,...two]).toHaveLength(1)
 const row=(await r1.history()).find(row=>row.type==='calorie_deficit')!;expect(row.deliveryStatus).toBe('pending')
 await r2.finish(row.id,'failed');await r1.finish(row.id,'shown')
 expect((await r1.history()).find(row=>row.type==='calorie_deficit')?.deliveryStatus).toBe('failed')
 await r1.readAll();expect((await r2.history())[0]?.readAt).toBe(now)
 expect(await r2.claim(clock,true)).toEqual([])
})
it('v9 strict backup preserves notification history, merges local keys, skips pending and resets system opt-in',async()=>{
 const a=db(),b=db();await goal(a);await goal(b)
 const r1=new NotificationRepository(a,()=>now),r2=new NotificationRepository(b,()=>now)
 await r1.saveSettings({...defaultNotificationSettings(),systemEnabled:true})
 await r1.claimBackup(clock,true);await r1.finish('backup_reminder:first','shown')
 await r1.claim(clock,true)
 const backup=await exportPlanningBackup(a,now),preview=inspectPlanningBackup(backup)
 expect(preview.sourceVersion).toBe(18);expect(preview.data.notifications.find(row=>row.type==='calorie_deficit')?.deliveryStatus).toBe('pending')
 await r2.claim({...clock,localDate:'2026-12-27'},false);await r2.readAll()
 await restorePlanningBackup(b,backup)
 expect(await r2.history()).toHaveLength(3)
 expect((await r2.history()).find(x=>x.localDate===date&&x.type==='calorie_deficit')?.deliveryStatus).toBe('skipped')
 expect((await r2.settings()).systemEnabled).toBe(false)
 expect(await r2.claim(clock,true)).toEqual([])
 await restorePlanningBackup(b,backup);expect(await r2.history()).toHaveLength(3)
 const raw=JSON.parse(backup);raw.tables.notifications[0].dedupeKey='wrong'
 await expect(restorePlanningBackup(b,JSON.stringify(raw))).rejects.toThrow()
 expect(await r2.history()).toHaveLength(3)
 // Old v8 backup valid, notification fields forbidden and local dedupe kept.
 const legacy=JSON.parse(backup);legacy.schemaVersion=8;delete legacy.localePreference;delete legacy.tables.notifications;delete legacy.tables.notificationSettings
 expect(inspectPlanningBackup(JSON.stringify(legacy)).data.notifications).toEqual([])
 await restorePlanningBackup(b,JSON.stringify(legacy));expect(await r2.history()).toHaveLength(3)
 expect(await r2.claim(clock,true)).toEqual([])
})
it('real Dexie v7 additive migration keeps existing rows, initializes empty notification tables',async()=>{
 const current=db(),old=new Dexie(current.name)
 // Use exact old store schemas from declared current database, excluding only
 // the two new tables; no fixture read of IndexedDB internals.
 const schema=Object.fromEntries(current.tables.filter(t=>!['notifications','notificationSettings'].includes(t.name)).map(t=>[t.name,[t.schema.primKey.src,...t.schema.indexes.map(i=>i.src)].join(',')]))
 old.version(7).stores(schema);await old.open();await old.table('catalogueMeta').add({key:'seed:v1',value:'complete'});old.close()
 await current.open();expect(current.verno).toBe(8);expect(await current.catalogueMeta.get('seed:v1')).toEqual({key:'seed:v1',value:'complete'});expect(await current.notifications.count()).toBe(0)
})
it('same-day time rollback before due cannot create history; late forward check becomes history-only',async()=>{
 const a=db();await goal(a);const repo=new NotificationRepository(a,()=>now)
 await repo.saveSettings({...defaultNotificationSettings(),systemEnabled:true})
 expect(await repo.claim(clock,true,()=>true,()=>({...clock,minute:1139}))).toEqual([])
 expect(await repo.history()).toEqual([])
 // A queued request crossing from the shopping window into its late period
 // must not retain pending delivery status.
 const early={...clock,minute:540}
 await a.ingredients.add({id:'i',name:'Вода',nameNormalized:'вода',aliases:[],source:'manual',baseUnit:'g'})
 const n={known:0,knownItems:1,missingItems:0,status:'complete' as const,estimated:false}
 await a.mealPlans.add({id:'plan',recipeId:'r',date,status:'planned',cookServings:1,eatServings:0,snapshot:{title:'Вода',servings:1,items:[{ingredientId:'i',normalizedQty:1000,normalizedUnit:'g'}],perServing:{kcal:n,proteinG:n,fatG:n,carbsG:n}}})
 expect((await repo.claim(early,true,()=>true,()=>({...clock,minute:780})))[0]?.deliveryStatus).toBe('skipped')
})
it('decimal 30 percent row roundtrips; unsupported huge targets never poison own backup',async()=>{
 const a=db();await goal(a);const repo=new NotificationRepository(a,()=>now)
 await a.settings.update('planning',{nutritionGoals:{mode:'manual',targets:{kcal:1e20,proteinG:100,fatG:80,carbsG:220}}})
 expect(await repo.claim(clock,true)).toEqual([])
 expect(inspectPlanningBackup(await exportPlanningBackup(a,now)).data.notifications).toEqual([])
 await a.settings.update('planning',{nutritionGoals:{mode:'manual',targets:{kcal:1463.4,proteinG:100,fatG:80,carbsG:220}}})
 // Stored immutable nutrition total rather than current catalogue.
 const n={known:0,knownItems:1,missingItems:0,status:'complete' as const,estimated:false}
 const row={id:'c',date,actualDate:date,status:'cooked' as const,cookServings:0 as const,eatServings:1 as const,fromOutsideStock:true as const,snapshot:{title:'X',servings:1,items:[{ingredientId:'i',productId:'p',normalizedQty:1000,normalizedUnit:'g' as const}],perServing:{kcal:{...n,known:1024.38},proteinG:n,fatG:n,carbsG:n}}}
 await a.mealPlans.add(row)
 const claimed=await repo.claim(clock,false);expect(claimed).toHaveLength(1)
 // The notification wire codec must accept the exact decimal boundary.
 const {readNotificationBackup}=await import('../backup/notificationBackup')
 expect(readNotificationBackup({notifications:claimed,notificationSettings:[]}).notifications).toEqual(claimed)
})

it('training weekday deficit compares the corresponding daily target and backup preserves schedule',async()=>{
 const a=db(),b=db(),planning=new PlanningRepository(a)
 await planning.applyNutritionProfile({sex:'male',ageYears:30,weightKg:80,heightCm:180,activity:'low',goal:'maintain',applicable:true,training:{weekdays:[1,4],activity:'high'}})
 const repo=new NotificationRepository(a,()=>now)
 const first=await repo.claim(clock,false)
 expect(first.find(n=>n.payload.type==='calorie_deficit')?.payload).toMatchObject({type:'calorie_deficit',targetKcal:3070.5})
 const next={...clock,localDate:'2026-12-29',now:'2026-12-29T19:00:00.000Z'}
 const second=await repo.claim(next,false)
 expect(second.find(n=>n.payload.type==='calorie_deficit')?.payload).toMatchObject({type:'calorie_deficit',targetKcal:2447.5})
 const text=await exportPlanningBackup(a,next.now)
 await restorePlanningBackup(b,text)
 expect((await new PlanningRepository(b).settings()).nutritionGoals).toEqual((await planning.settings()).nutritionGoals)
 const corrupt=JSON.parse(text);corrupt.tables.settings[0].nutritionGoals.profile.training.weekdays=[1,1]
 expect(()=>inspectPlanningBackup(JSON.stringify(corrupt))).toThrow()
})

it('backup reminder claims first once across tabs, promotes after permission and schedules without auto export',async()=>{
 const a=db(),b=db(a.name);let time=now
 const r1=new NotificationRepository(a,()=>time),r2=new NotificationRepository(b,()=>time)
 const [one,two]=await Promise.all([r1.claimBackup(clock,false),r2.claimBackup(clock,false)])
 expect([...one,...two]).toHaveLength(1)
 expect((await r1.history())[0]).toMatchObject({id:'backup_reminder:first',deliveryStatus:'not_requested'})
 await r1.saveSettings({...defaultNotificationSettings(),systemEnabled:true})
 const [three,four]=await Promise.all([r1.claimBackup(clock,true),r2.claimBackup(clock,true)])
 expect([...three,...four]).toHaveLength(1)
 await r1.finish('backup_reminder:first','shown')
 await r1.saveBackupSchedule({enabled:true,days:7,time:'09:00'})
 const schedule=(await r1.settings()).backupSchedule!
 expect(schedule.nextDate).not.toBeNull()
 const due=schedule.nextDate!
 expect(await r1.claimBackup({...clock,localDate:due,minute:539},false)).toEqual([])
 const next={...clock,localDate:due,minute:540,now:due+'T09:00:00.000Z'}
 const claimed=await Promise.all([r1.claimBackup(next,false),r2.claimBackup(next,false)])
 expect(claimed.flat()).toHaveLength(1)
 expect((await r1.settings()).backupSchedule?.lastExportAt).toBeUndefined()
 time=next.now;await r1.markBackupExported(time)
 expect((await r1.settings()).backupSchedule?.lastExportAt).toBe(time)
 await r1.saveBackupSchedule({enabled:false,days:7,time:'09:00'})
 expect((await r1.settings()).backupSchedule?.nextDate).toBeNull()
 expect(await r1.claimBackup({...next,localDate:'2027-02-01'},true)).toEqual([])
 const copied=await exportPlanningBackup(a,time)
 const preview=inspectPlanningBackup(copied)
 expect(preview.sourceVersion).toBe(18)
 expect(preview.data.notificationSettings[0]?.backupSchedule?.lastExportAt).toBe(time)
 const malformed=JSON.parse(copied);malformed.tables.notificationSettings[0].backupSchedule.days=0
 expect(()=>inspectPlanningBackup(JSON.stringify(malformed))).toThrow()
 const old=JSON.parse(copied);old.schemaVersion=12;delete old.localePreference
 expect(()=>inspectPlanningBackup(JSON.stringify(old))).toThrow()
 const target=db();await restorePlanningBackup(target,copied)
 expect((await new NotificationRepository(target).settings()).backupSchedule?.lastExportAt).toBe(time)
 expect((await new NotificationRepository(target).history()).filter(row=>row.id==='backup_reminder:first')).toHaveLength(1)
})


it('ordinary and scheduled system claims wait for a confirmed first backup; retry definite failure only and protect attempt ownership',async()=>{
 const a=db(),b=db(a.name);await goal(a)
 const r1=new NotificationRepository(a,()=>now),r2=new NotificationRepository(b,()=>now)
 await r1.saveSettings({...defaultNotificationSettings(),systemEnabled:true})
 expect((await r1.claim(clock,true))[0]?.deliveryStatus).toBe('not_requested')
 const first=(await r1.claimBackup(clock,true))[0]!
 await r1.finish(first.id,'failed',first.createdAt)
 expect(await r1.claimBackup(clock,true)).toEqual([])
 const later={...clock,now:'2026-12-28T19:00:31.000Z'}
 const [one,two]=await Promise.all([r1.claimBackup(later,true),r2.claimBackup(later,true)])
 const retry=[...one,...two][0]!
 expect([...one,...two]).toHaveLength(1)
 await r1.finish(first.id,'skipped',first.createdAt)
 expect((await a.notifications.get(first.id))?.deliveryStatus).toBe('pending')
 await r1.finish(retry.id,'shown',retry.createdAt)
 const tomorrow={...clock,localDate:'2026-12-29',now:'2026-12-29T19:00:00.000Z'}
 expect((await r1.claim(tomorrow,true))[0]?.deliveryStatus).toBe('pending')
})
it('uncertain first claim remains history-only after stale/crash or restore; scheduled and ordinary still appear in-app',async()=>{
 const a=db();await goal(a);const repo=new NotificationRepository(a,()=>now)
 await repo.saveSettings({...defaultNotificationSettings(),systemEnabled:true})
 await repo.saveBackupSchedule({enabled:true,days:1,time:'09:00'})
 const first=(await repo.claimBackup(clock,true))[0]!
 const later={...clock,now:'2026-12-28T19:06:00.000Z'}
 await repo.claimBackup(later,true)
 expect((await a.notifications.get(first.id))?.deliveryStatus).toBe('uncertain')
 const tomorrow={...clock,localDate:'2026-12-29',now:'2026-12-29T19:00:00.000Z'}
 const due=await repo.claimBackup(tomorrow,true)
 expect(due[0]).toMatchObject({type:'backup_reminder',deliveryStatus:'not_requested'})
 expect((await repo.claim(tomorrow,true))[0]?.deliveryStatus).toBe('not_requested')
 expect(await repo.claimBackup(tomorrow,true)).toEqual([])
 const b=db();await restorePlanningBackup(b,await exportPlanningBackup(a,now))
 expect((await b.notifications.get(first.id))?.deliveryStatus).toBe('uncertain')
 const c=db(),other=new NotificationRepository(c,()=>now)
 await other.saveSettings({...defaultNotificationSettings(),systemEnabled:true})
 await other.claimBackup(clock,true)
 await restorePlanningBackup(b,await exportPlanningBackup(c,now))
 expect((await b.notifications.get(first.id))?.deliveryStatus).toBe('uncertain')
})

it('a due scheduled in-app notice is not starved by repeated first backup failures',async()=>{
 const a=db(),repo=new NotificationRepository(a,()=>now)
 await repo.saveSettings({...defaultNotificationSettings(),systemEnabled:true})
 await repo.saveBackupSchedule({enabled:true,days:1,time:'09:00'})
 const first=(await repo.claimBackup(clock,true))[0]!
 await repo.finish(first.id,'failed',first.createdAt)
 const due=(await repo.settings()).backupSchedule!.nextDate!
 const date={...clock,localDate:due,minute:540,now:due+'T09:00:00.000Z'}
 const both=await repo.claimBackup(date,true)
 expect(both).toMatchObject([{id:first.id,deliveryStatus:'pending'},{id:'backup_reminder:'+due,deliveryStatus:'not_requested'}])
 await repo.finish(first.id,'failed',date.now)
 const retry=await repo.claimBackup({...date,now:due+'T09:00:30.000Z'},true)
 expect(retry).toHaveLength(1);expect(retry[0]?.id).toBe(first.id)
 expect((await repo.history()).filter(r=>r.id==='backup_reminder:'+due)).toHaveLength(1)
})

it('readAll observes the transaction snapshot once and never changes prior readAt or later arrivals',async()=>{
 const d=db(),repo=new NotificationRepository(d,()=>now)
 const rows=await repo.claimBackup(clock,false)
 const first=rows[0]!
 const existing={...first,id:'prior',dedupeKey:'prior',readAt:'2026-12-28T18:00:00.000Z'}
 await d.notifications.add(existing)
 const late={...first,id:'late',dedupeKey:'late'}
 let seen:string[]=[]
 const read=repo.readAll(snapshot=>{seen=snapshot.map(row=>row.id)})
 // An independent connection queues the insertion after the read transaction.
 const other=db(d.name)
 await Promise.all([read,other.notifications.add(late)])
 expect(seen).toEqual([first.id])
 expect(await d.notifications.get(first.id)).toEqual({...first,readAt:now})
 expect(await d.notifications.get(existing.id)).toEqual(existing)
 expect(await d.notifications.get(late.id)).toEqual(late)
})
