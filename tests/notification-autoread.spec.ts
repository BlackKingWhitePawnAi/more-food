import {test,expect,type Page} from '@playwright/test'
const now='2026-12-29T12:00:00.000Z',old='2026-12-28T12:00:00.000Z'
function row(id:string,createdAt=old,readAt?:string){return {id,dedupeKey:id,type:'backup_reminder',localDate:createdAt.slice(0,10),createdAt,title:'Резервная копия',body:'Тест',payload:{type:'backup_reminder',first:false},deliveryStatus:'not_requested',...(readAt?{readAt}:{})}}
async function write(page:Page,rows:ReturnType<typeof row>[],reset=false){await page.evaluate(({rows,reset})=>new Promise<void>((resolve,reject)=>{
 const open=indexedDB.open('more-food');open.onerror=()=>reject(open.error);open.onsuccess=()=>{const db=open.result,tx=db.transaction(['notifications','notificationSettings'],'readwrite'),store=tx.objectStore('notifications')
 if(reset){store.clear();tx.objectStore('notificationSettings').put({id:'notifications',enabled:false,systemEnabled:false,perType:{shopping_needed:{enabled:false,time:'10:00'},expiring_today:{enabled:false,time:'10:00'},calorie_deficit:{enabled:false,time:'20:00'},backup_reminder:{enabled:false,time:'10:00'}}})}
 for(const row of rows)store.put(row)
 tx.oncomplete=()=>{db.close();resolve()};tx.onerror=()=>{db.close();reject(tx.error)}
 }
}),{rows,reset})
 // Native IDB fixture writes bypass Dexie's mutation publisher. Mirror its
 // storage invalidation event so the actual live query observes the fixture.
 await page.evaluate(()=>{const range={d:1,from:-Infinity,to:[[]]};dispatchEvent(new CustomEvent('x-storagemutated-1',{detail:{'idb://more-food/notifications/':range,'idb://more-food/notifications/createdAt':range}}))})
}
async function history(page:Page){return page.evaluate(()=>new Promise<ReturnType<typeof row>[]>((resolve,reject)=>{
 const open=indexedDB.open('more-food');open.onerror=()=>reject(open.error);open.onsuccess=()=>{const db=open.result,tx=db.transaction('notifications','readonly'),req=tx.objectStore('notifications').getAll();tx.oncomplete=()=>{db.close();resolve(req.result)};tx.onerror=()=>{db.close();reject(tx.error)}}
}))}
async function setup(page:Page,locale:'en'|'ru'){
 await page.clock.setFixedTime(new Date(now))
 await page.addInitScript(locale=>{localStorage.setItem('more-food:locale:v1',JSON.stringify({version:1,mode:'manual',locale}));localStorage.setItem('more-food:onboarding:v2',JSON.stringify({version:2,enabled:false,seen:[]}))},locale)
 await page.goto('./');await expect(page.getByTestId('tour-notifications')).toBeEnabled()
 await write(page,[row('a'),row('b',now),row('c',old,old)],true)
 await page.reload()
 await expect(page.getByTestId('tour-notifications')).toHaveAccessibleName(/2/)
}
for(const locale of ['ru','en'] as const)test(`actual notification open marks snapshot once, preserves previous read and late arrivals (${locale})`,async({page})=>{
 await setup(page,locale)
 const before=await history(page),bell=page.getByTestId('tour-notifications')
 expect(before.filter(r=>!r.readAt)).toHaveLength(2)
 await page.evaluate(()=>{const put=IDBObjectStore.prototype.put;Reflect.set(window,'readWrites',0);IDBObjectStore.prototype.put=function(...args:Parameters<IDBObjectStore['put']>){if(this.name==='notifications'&&args[0]?.readAt)Reflect.set(window,'readWrites',Number(Reflect.get(window,'readWrites'))+1);return put.apply(this,args)}})
 await bell.click()
 const center=page.getByTestId('notifications.dialog.root')
 await expect(center).toBeVisible()
 await expect(center.locator('[data-unread]')).toHaveCount(0)
 await expect.poll(()=>history(page)).toEqual(before.map(r=>({...r,readAt:r.readAt??now})))
 const late=row('d',now)
 await write(page,[late])
 await expect(center.locator('[data-unread]')).toHaveCount(1)
 expect((await history(page)).find(r=>r.id==='d')).toEqual(late)
 await center.getByTestId('notifications.dialog.close').click()
 await expect(bell).toBeFocused()
 await expect(bell).toHaveAccessibleName(/1/)
 await page.clock.setFixedTime(new Date('2026-12-29T13:00:00.000Z'))
 await bell.click()
 await expect.poll(()=>history(page)).toEqual([...before.map(r=>({...r,readAt:r.readAt??now})),{...late,readAt:'2026-12-29T13:00:00.000Z'}])
 await expect(center.locator('[data-unread]')).toHaveCount(0)
 await center.getByTestId('notifications.dialog.close').click()
 await bell.click()
 await expect(center.locator('[data-unread]')).toHaveCount(0)
 expect(await page.evaluate(()=>Reflect.get(window,'readWrites'))).toBe(3)
})
test('failed automatic read rolls back badge and rows, keeps close and retry available',async({page})=>{
 await setup(page,'ru');const before=await history(page),bell=page.getByTestId('tour-notifications')
 await page.evaluate(()=>{const put=IDBObjectStore.prototype.put;let writes=0;IDBObjectStore.prototype.put=function(...args:Parameters<IDBObjectStore['put']>){if(this.name==='notifications'&&++writes===2)throw new DOMException('test','QuotaExceededError');return put.apply(this,args)};Reflect.set(window,'restoreNotificationPut',()=>{IDBObjectStore.prototype.put=put})})
 await bell.click()
 const center=page.getByTestId('notifications.dialog.root')
 await expect(page.getByRole('alert')).toContainText('Не удалось отметить уведомления.')
 await expect(center.locator('[data-unread]')).toHaveCount(2)
 expect(await history(page)).toEqual(before)
 await center.getByTestId('notifications.dialog.close').click()
 await expect(bell).toBeFocused();await expect(bell).toHaveAccessibleName(/2/)
 await page.evaluate(()=>Reflect.get(window,'restoreNotificationPut')())
 await bell.click()
 await expect.poll(()=>history(page)).toEqual(before.map(r=>({...r,readAt:r.readAt??now})))
 await expect(center.locator('[data-unread]')).toHaveCount(0)
})
test('inspecting bell copies ID without marking history; Interact opens and reads',async({page,isMobile})=>{
 await page.addInitScript(()=>Object.defineProperty(navigator,'clipboard',{value:{writeText:(value:string)=>{Reflect.set(window,'inspectedNotification',value);return Promise.resolve()}}}))
 await setup(page,'ru');const before=await history(page)
 await page.getByTestId('tour-settings').filter({visible:true}).click()
 await page.getByTestId('settings.inspector.enable').click()
 const bar=page.locator('[data-inspector-toolbar]')
 if(isMobile)await bar.getByTestId('settings.inspector.move').click()
 await page.getByTestId('settings.dialog.close').click()
 await bar.getByRole('button',{name:'Инспекция',exact:true}).click()
 const bell=page.getByTestId('tour-notifications')
 if(isMobile)await bell.tap();else await bell.click()
 await expect.poll(()=>page.evaluate(()=>Reflect.get(window,'inspectedNotification'))).toContain('id=header.notifications.open')
 await expect(page.getByTestId('notifications.dialog.root')).toBeHidden()
 expect(await history(page)).toEqual(before)
 await bar.getByRole('button',{name:'Взаимодействие',exact:true}).click()
 await bell.click()
 await expect.poll(()=>history(page)).toEqual(before.map(r=>({...r,readAt:r.readAt??now})))
})
test('restoring the same unread identity after a committed read is not hidden by optimism',async({page})=>{
 await setup(page,'ru')
 const before=await history(page),unread=before.find(r=>!r.readAt)!
 await page.getByTestId('tour-notifications').click()
 await expect.poll(async()=> (await history(page)).every(r=>Boolean(r.readAt))).toBe(true)
 // A restore can recreate the exact same id and createdAt; it is a new
 // persisted unread state, not part of the earlier opening's batch.
 await write(page,[unread])
 const center=page.getByTestId('notifications.dialog.root')
 await expect(center.locator('[data-unread]')).toHaveCount(1)
 expect((await history(page)).find(r=>r.id===unread.id)).toEqual(unread)
 await center.getByTestId('notifications.dialog.readAll').click()
 await expect.poll(async()=> (await history(page)).every(r=>Boolean(r.readAt))).toBe(true)
 await expect(center.locator('[data-unread]')).toHaveCount(0)
})
