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
 const [one,two]=await Promise.all([r1.claim(clock,true),r2.claim(clock,true)])
 expect([...one,...two]).toHaveLength(1)
 const row=(await r1.history())[0]!;expect(row.deliveryStatus).toBe('pending')
 await r2.finish(row.id,'failed');await r1.finish(row.id,'shown')
 expect((await r1.history())[0]?.deliveryStatus).toBe('failed')
 await r1.readAll();expect((await r2.history())[0]?.readAt).toBe(now)
 expect(await r2.claim(clock,true)).toEqual([])
})
it('v9 strict backup preserves notification history, merges local keys, skips pending and resets system opt-in',async()=>{
 const a=db(),b=db();await goal(a);await goal(b)
 const r1=new NotificationRepository(a,()=>now),r2=new NotificationRepository(b,()=>now)
 await r1.saveSettings({...defaultNotificationSettings(),systemEnabled:true})
 await r1.claim(clock,true)
 const backup=await exportPlanningBackup(a,now),preview=inspectPlanningBackup(backup)
 expect(preview.sourceVersion).toBe(13);expect(preview.data.notifications[0]?.deliveryStatus).toBe('pending')
 await r2.claim({...clock,localDate:'2026-12-27'},false);await r2.readAll()
 await restorePlanningBackup(b,backup)
 expect(await r2.history()).toHaveLength(2)
 expect((await r2.history()).find(x=>x.localDate===date)?.deliveryStatus).toBe('skipped')
 expect((await r2.settings()).systemEnabled).toBe(false)
 expect(await r2.claim(clock,true)).toEqual([])
 await restorePlanningBackup(b,backup);expect(await r2.history()).toHaveLength(2)
 const raw=JSON.parse(backup);raw.tables.notifications[0].dedupeKey='wrong'
 await expect(restorePlanningBackup(b,JSON.stringify(raw))).rejects.toThrow()
 expect(await r2.history()).toHaveLength(2)
 // Old v8 backup valid, notification fields forbidden and local dedupe kept.
 const legacy=JSON.parse(backup);legacy.schemaVersion=8;delete legacy.tables.notifications;delete legacy.tables.notificationSettings
 expect(inspectPlanningBackup(JSON.stringify(legacy)).data.notifications).toEqual([])
 await restorePlanningBackup(b,JSON.stringify(legacy));expect(await r2.history()).toHaveLength(2)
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
 expect(preview.sourceVersion).toBe(13)
 expect(preview.data.notificationSettings[0]?.backupSchedule?.lastExportAt).toBe(time)
 const malformed=JSON.parse(copied);malformed.tables.notificationSettings[0].backupSchedule.days=0
 expect(()=>inspectPlanningBackup(JSON.stringify(malformed))).toThrow()
 const old=JSON.parse(copied);old.schemaVersion=12
 expect(()=>inspectPlanningBackup(JSON.stringify(old))).toThrow()
 const target=db();await restorePlanningBackup(target,copied)
 expect((await new NotificationRepository(target).settings()).backupSchedule?.lastExportAt).toBe(time)
 expect((await new NotificationRepository(target).history()).filter(row=>row.id==='backup_reminder:first')).toHaveLength(1)
})
