import 'fake-indexeddb/auto'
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
 expect(preview.sourceVersion).toBe(9);expect(preview.data.notifications[0]?.deliveryStatus).toBe('pending')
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
