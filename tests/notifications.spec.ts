import {catalogueCreateTrigger,openCatalogueCreate} from './catalogue-header-helper'
import {expect,test,type Page} from '@playwright/test'

test.use({timezoneId:'Asia/Yekaterinburg'})
const day='2026-12-28'
const when=new Date('2026-12-28T14:00:00Z') // 19:00 local, UTC+05
async function seed(page:Page,withAll=true){
 await page.clock.setFixedTime(when)
 await page.goto('./');await expect(page.getByRole('button',{name:'Открыть сканер'})).toBeEnabled()
 await page.evaluate(({day,withAll})=>new Promise<void>((resolve,reject)=>{
  const open=indexedDB.open('more-food');open.onerror=()=>reject(open.error);open.onsuccess=()=>{
   const db=open.result,tx=db.transaction(['ingredients','products','mealPlans','stockLots','settings'],'readwrite')
   const ingredient={id:'notif-i',name:'Крупа тест',nameNormalized:'крупа тест',aliases:[],source:'manual',baseUnit:'g'}
   const product={id:'notif-p',ingredientId:ingredient.id,name:'Гречка тест',source:'manual',purchaseMode:'packaged',packageUnit:'g',packageQty:500000,updatedAt:'2026-12-28T08:00:00Z'}
   tx.objectStore('ingredients').put(ingredient);tx.objectStore('products').put(product)
   const total=(known:number)=>({known,knownItems:1,missingItems:0,status:'complete',estimated:false})
   const snapshot={title:'Каша тест',servings:1,items:[{ingredientId:ingredient.id,productId:product.id,normalizedQty:300000,normalizedUnit:'g'}],perServing:{kcal:total(1400),proteinG:total(0),fatG:total(0),carbsG:total(0)}}
   tx.objectStore('settings').put({id:'planning',shoppingWeekdays:[1,3,5],horizonDays:7,nutritionGoals:{mode:'manual',targets:{kcal:2000,proteinG:100,fatG:80,carbsG:220}}})
   tx.objectStore('mealPlans').put({id:'notif-fact',date:day,actualDate:day,status:'cooked',cookServings:0,eatServings:1,fromOutsideStock:true,snapshot})
   if(withAll){
    for(const id of ['notif-cook1','notif-cook2'])tx.objectStore('mealPlans').put({id,date:day,recipeId:'notif-r',batchId:id,status:'planned',cookServings:1,eatServings:1,snapshot})
    tx.objectStore('stockLots').put({id:'notif-expiring',productId:product.id,remainingQty:100000,initialQty:100000,unit:'g',state:'active',purchasedOn:day,expiresOn:day})
   }
   tx.oncomplete=()=>{db.close();resolve()};tx.onerror=()=>{db.close();reject(tx.error)}
  }
 }),{day,withAll})
 await page.reload();await expect(page.getByRole('button',{name:'Открыть сканер'})).toBeEnabled()
}
async function allHistory(page:Page){return page.evaluate(()=>new Promise<Record<string,unknown>[]>((resolve,reject)=>{
 const open=indexedDB.open('more-food');open.onerror=()=>reject(open.error);open.onsuccess=()=>{
  const db=open.result,tx=db.transaction('notifications','readonly'),all=tx.objectStore('notifications').getAll()
  tx.oncomplete=()=>{db.close();resolve(all.result)};tx.onerror=()=>{db.close();reject(tx.error)}
 }
}))}
async function history(page:Page){return (await allHistory(page)).filter(row=>row.type!=='backup_reminder')}
async function center(page:Page){await page.getByRole('button',{name:/^Уведомления(?:, непрочитанных: \d+)?$/}).click();return page.getByRole('dialog',{name:'Центр уведомлений'})}
async function settings(page:Page){await page.getByRole('button',{name:'Настройки',exact:true}).filter({visible:true}).click();return page.getByRole('region',{name:'Настройки уведомлений'})}

test('active app creates three today reminders, read-all persists, open dated stock and diary with 320/200 geometry',async({page,isMobile})=>{
 await seed(page)
 await expect.poll(async()=> (await history(page)).length).toBe(3)
 expect((await allHistory(page)).filter(row=>row.type==='backup_reminder')).toHaveLength(1)
 const rows=await history(page);expect(rows.find(row=>row.type==='shopping_needed')?.deliveryStatus).toBe('skipped');expect(rows.find(row=>row.type==='expiring_today')?.deliveryStatus).toBe('skipped');expect(rows.find(row=>row.type==='calorie_deficit')?.deliveryStatus).toBe('not_requested')
 if(isMobile){await page.setViewportSize({width:320,height:760});await page.addStyleTag({content:'html{font-size:200%}'})}
 const list=await center(page)
 await expect(list.getByText('Купить сегодня',{exact:true})).toBeVisible()
 await expect(list.getByText('Истекает срок годности',{exact:true})).toBeVisible()
 await expect(list.getByText('До цели осталось 600 ккал (30%).',{exact:true})).toBeVisible()
 expect(await list.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true)
 await expect.poll(async()=> (await allHistory(page)).every(row=>Boolean(row.readAt))).toBe(true)
 await expect(list.getByRole('button',{name:'Прочитать все'})).toBeDisabled()
 await list.getByRole('button',{name:'Закрыть уведомления'}).click()
 await page.reload();await expect(page.getByRole('button',{name:'Уведомления',exact:true})).toBeVisible()
 expect((await history(page)).length).toBe(3)
 const stock=await center(page)
 await stock.getByRole('button',{name:/Истекает срок годности/}).click()
 await expect(page.getByRole('region',{name:'Фильтр уведомления'})).toContainText('28.12.2026')
 await expect(page.getByText('Гречка тест · 100 г',{exact:true})).toBeVisible()
 const buy=await center(page);await buy.getByRole('button',{name:/Купить сегодня/}).click()
 await expect(page.getByRole('region',{name:'Фильтр уведомления'})).toContainText('500 г')
 await page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name:'Рацион',exact:true}).click()
 await page.getByLabel('Выбранная дата').fill('2026-12-29')
 await expect(page.getByTestId('day-kcal-actual')).toHaveText('0')
 const calories=await center(page);await calories.getByRole('button',{name:/План калорий не выполнен/}).click()
 await expect(page.getByRole('heading',{name:'Рацион',level:1})).toBeVisible()
 await expect(page.getByLabel('Выбранная дата')).toHaveValue(day)
 await expect(page.getByTestId('day-kcal-actual')).toHaveText(/1\s?400/)
 await expect(page.getByTestId('day-kcal-center')).toHaveText('600')
 expect((await history(page)).length).toBe(3)
})

test('reminder settings keep each checkbox and time in a dense row, with outlined labels and accessible large-text fallback',async({page})=>{
 await page.setViewportSize({width:320,height:760})
 await page.goto('./');await expect(page.getByRole('button',{name:'Открыть сканер'})).toBeEnabled()
 const panel=await settings(page)
 const types=['Покупки','Сроки годности','Калории']
 const geometry=()=>panel.evaluate(el=>Array.from(el.querySelectorAll<HTMLInputElement>('input[type=time]'),input=>{
  const label=input.closest('label')!,check=label.parentElement!.querySelector('label')!,notch=label.querySelector('span')!
  const a=check.getBoundingClientRect(),b=input.getBoundingClientRect(),c=notch.getBoundingClientRect()
  return {sameRow:Math.abs(a.top+a.height/2-b.top-b.height/2)<=2,separate:a.right<=b.left+1,hit:Math.min(a.height,b.height),notched:c.top<b.top&&c.bottom>b.top,notchFits:c.left>=b.left&&c.right<=b.right,stacked:a.bottom<=b.top+1}
 }))
 for(const width of [320,360,390]){
  await page.setViewportSize({width,height:760})
  const rows=await geometry()
  expect(rows).toHaveLength(3)
  for(const row of rows){expect(row.sameRow).toBe(true);expect(row.separate).toBe(true);expect(row.hit).toBeGreaterThanOrEqual(48);expect(row.notched).toBe(true);expect(row.notchFits).toBe(true)}
  expect(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true)
 }
 await page.setViewportSize({width:320,height:760})
 await page.addStyleTag({content:'html{font-size:200%}'})
 for(const row of await geometry()){expect(row.stacked).toBe(true);expect(row.hit).toBeGreaterThanOrEqual(48);expect(row.notched).toBe(true);expect(row.notchFits).toBe(true)}
 expect(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true)
 for(const type of types){
  await expect(panel.getByRole('checkbox',{name:type,exact:true})).toBeEnabled()
  await expect(panel.getByLabel('Время: '+type.toLowerCase(),{exact:true})).toBeEnabled()
 }
 const buy=panel.getByRole('checkbox',{name:'Покупки',exact:true})
 await buy.focus();await expect(buy).toBeFocused();await buy.press('Space');await expect(buy).not.toBeChecked()
 await panel.getByLabel('Время: покупки',{exact:true}).fill('08:30')
 await panel.getByRole('button',{name:'Сохранить напоминания'}).click()
 await expect(page.getByText('Настройки уведомлений сохранены.',{exact:true}).first()).toBeVisible()
 await page.reload();const restored=await settings(page)
 await expect(restored.getByRole('checkbox',{name:'Покупки',exact:true})).not.toBeChecked()
 await expect(restored.getByLabel('Время: покупки',{exact:true})).toHaveValue('08:30')
})

type PermissionTestState={requests:number;activated:boolean}
async function mockPermission(page:Page,result:NotificationPermission,initial:NotificationPermission='default',blockedStorage=false,unsupported=false){
 await page.addInitScript(({result,initial,blockedStorage,unsupported})=>{
  const key='more-food:notification-permission:v1'
  const state:PermissionTestState={requests:0,activated:false}
  Object.defineProperty(window,'testPermissionState',{value:state})
  Object.defineProperty(Notification,'permission',{configurable:true,get:()=>localStorage.getItem('mock-notification-permission')??initial})
  Object.defineProperty(Notification,'requestPermission',{configurable:true,value:unsupported?undefined:async()=>{
   state.requests++
   state.activated=navigator.userActivation.isActive
   localStorage.setItem('mock-notification-permission',result)
   return result
  }})
  if(blockedStorage){
   const original=Storage.prototype.setItem
   Storage.prototype.setItem=function(name,value){if(name===key)throw new DOMException('Blocked','QuotaExceededError');return original.call(this,name,value)}
  }
 },{result,initial,blockedStorage,unsupported})
}
function permissionState(page:Page){return page.evaluate(()=> (window as unknown as {testPermissionState:PermissionTestState}).testPermissionState)}
function permissionCue(page:Page){return page.getByRole('region',{name:'Разрешение уведомлений'})}
async function finishFirstTour(page:Page){
 await page.goto('./')
 await expect(page.getByRole('button',{name:'Открыть сканер'})).toBeEnabled()
 await expect(page.getByRole('button',{name:'Пропустить все обзоры'})).toBeVisible()
 await expect(permissionCue(page)).toHaveCount(0)
 await page.getByRole('button',{name:'Пропустить все обзоры'}).click()
 await expect(page.getByTestId('page-onboarding')).toHaveCount(0)
 // A compact viewport may scroll to the skip button. The cue must wait
 // until the person returns to the real page top.
 await page.evaluate(()=>window.scrollTo({top:0,behavior:'instant'}))
}
for(const choice of ['granted','denied','default','later'] as const)test('first launch notification cue: '+choice,async({page})=>{
 await mockPermission(page,choice==='later'?'granted':choice)
 await page.setViewportSize({width:320,height:760})
 await finishFirstTour(page)
 const cue=permissionCue(page)
 await expect(cue).toBeVisible()
 expect(await permissionState(page)).toEqual({requests:0,activated:false})
 expect(await cue.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true)
 await page.addStyleTag({content:'html{font-size:200%}'})
 expect(await cue.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true)
 await cue.getByRole('button',{name:choice==='later'?'Позже':'Разрешить',exact:true}).click()
 await expect(cue).toHaveCount(0)
 expect(await permissionState(page)).toEqual({requests:choice==='later'?0:1,activated:choice!=='later'})
 const panel=await settings(page)
 await expect(panel.getByText(choice==='granted'?'Системные включены':'Только в приложении',{exact:true})).toBeVisible()
 await page.reload()
 await expect(page.getByRole('button',{name:'Открыть сканер'})).toBeEnabled()
 await expect(cue).toHaveCount(0)
 expect(await permissionState(page)).toEqual({requests:0,activated:false})
 expect(await page.evaluate(()=>localStorage.getItem('more-food:notification-permission:v1'))).toBe('seen')
 const restored=await settings(page)
 await expect(restored.getByText(choice==='granted'?'Системные включены':'Только в приложении',{exact:true})).toBeVisible()
})
for(const existing of ['granted','denied','blocked-storage','unsupported'] as const)test('first launch omits notification cue: '+existing,async({page})=>{
 await mockPermission(page,'granted',existing==='blocked-storage'||existing==='unsupported'?'default':existing,existing==='blocked-storage',existing==='unsupported')
 await finishFirstTour(page)
 // Wait for the claim effect's two animation frames before asserting absence.
 await page.evaluate(()=>new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve())))))
 await expect(permissionCue(page)).toHaveCount(0)
 expect(await permissionState(page)).toEqual({requests:0,activated:false})
 await page.reload()
 await expect(page.getByRole('button',{name:'Открыть сканер'})).toBeEnabled()
 await page.evaluate(()=>new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve())))))
 await expect(permissionCue(page)).toHaveCount(0)
 expect(await permissionState(page)).toEqual({requests:0,activated:false})
})

const permissionSlot=(page:Page)=>page.getByTestId('notification-permission-slot')
const waitForCueFrames=(page:Page)=>page.evaluate(()=>new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve())))))
test('notification invitation keeps the exact background position when a scrolled form opens',async({page,isMobile})=>{
 await mockPermission(page,'granted')
 await page.setViewportSize(isMobile?{width:320,height:720}:{width:1000,height:650})
 await finishFirstTour(page)
 await expect(permissionCue(page)).toBeVisible()
 await expect(page.getByTestId('pwa-status')).toHaveText('Офлайн-доступ готов',{timeout:30000})
 await page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name:'Продукты',exact:true}).click()
 await expect(page.getByRole('list',{name:'Ингредиенты',exact:true})).toBeVisible()
 const trigger=catalogueCreateTrigger(page)
 await trigger.scrollIntoViewIfNeeded()
 await trigger.evaluate(el=>window.scrollTo(0,window.scrollY+el.getBoundingClientRect().top-60))
 await expect.poll(()=>page.evaluate(()=>window.scrollY)).toBeGreaterThan(0)
 const background=()=>page.evaluate(()=>({y:window.scrollY,width:document.documentElement.clientWidth,locked:getComputedStyle(document.documentElement).overflowY==='hidden'}))
 const before=await background()
 const slotHeight=await permissionSlot(page).evaluate(el=>el.getBoundingClientRect().height)
 expect(slotHeight).toBeGreaterThan(0)
 await openCatalogueCreate(page,'product')
 const dialog=page.getByRole('dialog',{name:'Новый товар',exact:true})
 await expect(dialog).toBeVisible()
 await expect(permissionSlot(page)).toHaveAttribute('data-inactive','true')
 expect(await permissionSlot(page).evaluate(el=>el.getBoundingClientRect().height)).toBe(slotHeight)
 await expect.poll(background).toEqual({...before,locked:true})
 await expect(dialog.getByRole('button',{name:'Отмена',exact:true})).toBeVisible()
 await dialog.getByRole('button',{name:'Отмена',exact:true}).click()
 await expect(dialog).toHaveCount(0)
 await expect(permissionSlot(page)).not.toHaveAttribute('data-inactive','true')
 await expect.poll(background).toEqual(before)
 expect(await permissionState(page)).toEqual({requests:0,activated:false})
})
test('notification invitation waits for the native settings dialog to close at the page top',async({page,isMobile})=>{
 await mockPermission(page,'granted')
 await page.setViewportSize(isMobile?{width:320,height:760}:{width:1000,height:650})
 await page.goto('./')
 await expect(page.getByRole('button',{name:'Пропустить все обзоры'})).toBeVisible()
 await expect(permissionSlot(page)).toHaveCount(0)
 await page.getByRole('button',{name:'Настройки',exact:true}).filter({visible:true}).click()
 const dialog=page.getByRole('dialog',{name:'Настройки',exact:true})
 await expect(dialog).toBeVisible()
 await waitForCueFrames(page)
 await expect(permissionSlot(page)).toHaveCount(0)
 expect(await page.evaluate(()=>localStorage.getItem('more-food:notification-permission:v1'))).toBeNull()
 expect(await permissionState(page)).toEqual({requests:0,activated:false})
 await dialog.getByRole('button',{name:'Закрыть настройки',exact:true}).click()
 await expect(dialog).toBeHidden()
 await page.evaluate(()=>window.scrollTo(0,0))
 await expect(permissionCue(page)).toBeVisible()
 expect(await page.evaluate(()=>localStorage.getItem('more-food:notification-permission:v1'))).toBe('seen')
})
test('notification invitation waits while a scrolled dismissed guide owns its layout slot',async({page,isMobile})=>{
 await mockPermission(page,'granted')
 await page.setViewportSize(isMobile?{width:320,height:720}:{width:1000,height:650})
 await page.goto('./')
 await page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name:'Продукты',exact:true}).click()
 await expect(page.getByTestId('page-onboarding')).toBeVisible()
 const trigger=catalogueCreateTrigger(page)
 await trigger.scrollIntoViewIfNeeded()
 await trigger.evaluate(el=>window.scrollTo(0,window.scrollY+el.getBoundingClientRect().top-60))
 await expect.poll(()=>page.evaluate(()=>window.scrollY)).toBeGreaterThan(0)
 const before=await page.evaluate(()=>window.scrollY)
 await openCatalogueCreate(page,'product')
 const dialog=page.getByRole('dialog',{name:'Новый товар',exact:true})
 await expect(dialog).toBeVisible()
 await expect(page.getByTestId('dismissed-tour-space')).toBeVisible()
 await waitForCueFrames(page)
 await expect(permissionSlot(page)).toHaveCount(0)
 await expect.poll(()=>page.evaluate(()=>window.scrollY)).toBe(before)
 await dialog.getByRole('button',{name:'Отмена',exact:true}).click()
 await expect(dialog).toHaveCount(0)
 await waitForCueFrames(page)
 await expect(permissionSlot(page)).toHaveCount(0)
 expect(await page.evaluate(()=>localStorage.getItem('more-food:notification-permission:v1'))).toBeNull()
 await page.evaluate(()=>window.scrollTo(0,0))
 await expect(page.getByTestId('dismissed-tour-space')).toHaveCount(0)
 await expect(permissionCue(page)).toBeVisible()
 expect(await permissionState(page)).toEqual({requests:0,activated:false})
})

test('disabled reminders omit automatic permission cue; manual settings remain available',async({page})=>{
 await mockPermission(page,'granted')
 await finishFirstTour(page)
 const cue=permissionCue(page)
 await cue.getByRole('button',{name:'Позже',exact:true}).click()
 const panel=await settings(page)
 await panel.getByRole('checkbox',{name:'Напоминания',exact:true}).uncheck()
 await panel.getByRole('button',{name:'Сохранить напоминания'}).click()
 await expect(page.getByText('Настройки уведомлений сохранены.',{exact:true}).first()).toBeVisible()
 // Simulate an upgrade that has never shown this version's invitation.
 await page.evaluate(()=>localStorage.removeItem('more-food:notification-permission:v1'))
 await page.reload()
 await expect(page.getByRole('button',{name:'Открыть сканер'})).toBeEnabled()
 const restored=await settings(page)
 await expect(restored.getByRole('checkbox',{name:'Напоминания',exact:true})).not.toBeChecked()
 await page.getByRole('button',{name:'Закрыть настройки',exact:true}).click()
 await expect(cue).toHaveCount(0)
 expect(await permissionState(page)).toEqual({requests:0,activated:false})
 const manual=await settings(page)
 await manual.getByRole('button',{name:'Разрешить системные уведомления',exact:true}).click()
 await expect(manual.getByText('Системные включены',{exact:true})).toBeVisible()
 await expect(manual.getByRole('checkbox',{name:'Напоминания',exact:true})).not.toBeChecked()
 expect(await permissionState(page)).toEqual({requests:1,activated:true})
})

test('explicit system opt-in calls permission once; denied leaves history; ordered settings validation',async({page})=>{
 await page.addInitScript(()=>{
  const state={requests:0};Object.defineProperty(window,'testNotificationPermission',{value:state})
  if(typeof Notification!=='undefined')Object.defineProperty(Notification,'requestPermission',{configurable:true,value:async()=>{state.requests++;return 'denied'}})
 })
 await seed(page,false);await expect.poll(async()=> (await history(page)).length).toBe(1)
 expect(await page.evaluate(()=> (window as unknown as {testNotificationPermission:{requests:number}}).testNotificationPermission.requests)).toBe(0)
 const panel=await settings(page)
 await panel.getByRole('button',{name:'Разрешить системные уведомления'}).click()
 await expect(panel.getByText('Только в приложении',{exact:true})).toBeVisible()
 expect(await page.evaluate(()=> (window as unknown as {testNotificationPermission:{requests:number}}).testNotificationPermission.requests)).toBe(1)
 await panel.getByLabel('Время: покупки').fill('23:00')
 await panel.getByRole('button',{name:'Сохранить напоминания'}).click()
 await expect(page.getByText('Укажите время по порядку: покупки, сроки, калории.',{exact:true}).first()).toBeVisible()
 expect((await history(page)).length).toBe(1)
})

test('explicit permission + mocked SW presentation stores attempt and safe local route; no claimed OS delivery',async({page,context})=>{
 await context.grantPermissions(['notifications'])
 await page.addInitScript(()=>{
  const state={requests:0,presentations:[] as {title:string;options:NotificationOptions}[]}
  Object.defineProperty(window,'testNotifications',{value:state})
  Object.defineProperty(Notification,'permission',{configurable:true,get:()=>localStorage.getItem('test-permission')==='granted'?'granted':'default'})
  Object.defineProperty(Notification,'requestPermission',{configurable:true,value:async()=>{state.requests++;localStorage.setItem('test-permission','granted');return 'granted'}})
  if(typeof ServiceWorkerRegistration!=='undefined')Object.defineProperty(ServiceWorkerRegistration.prototype,'showNotification',{configurable:true,value:async(title:string,options:NotificationOptions)=>{state.presentations.push({title,options})}})
 })
 await page.clock.setFixedTime(new Date('2026-12-28T13:00:00Z')) // 18:00 local before evening
 await page.goto('./');await expect(page.getByRole('button',{name:'Открыть сканер'})).toBeEnabled()
 await expect(page.getByTestId('pwa-status')).toHaveText('Офлайн-доступ готов',{timeout:30000})
 const panel=await settings(page)
 await panel.getByRole('button',{name:'Разрешить системные уведомления'}).click()
 await expect(panel.getByText('Системные включены')).toBeVisible()
 await expect.poll(async()=> (await allHistory(page)).find(row=>row.type==='backup_reminder')?.deliveryStatus).toBe('shown')
 const first=await page.evaluate(()=> (window as unknown as {testNotifications:{presentations:{title:string;options:NotificationOptions}[]}}).testNotifications.presentations)
 expect(first[0]?.options).toMatchObject({tag:'more-food:backup_reminder:first',data:{type:'backup_reminder',id:'backup_reminder:first'}})
 // Save a goal from the existing data table before the evening window.
 await page.evaluate(()=>new Promise<void>((resolve,reject)=>{
  const open=indexedDB.open('more-food');open.onerror=()=>reject(open.error);open.onsuccess=()=>{const db=open.result,tx=db.transaction('settings','readwrite')
   tx.objectStore('settings').put({id:'planning',shoppingWeekdays:[1],horizonDays:7,nutritionGoals:{mode:'manual',targets:{kcal:2000,proteinG:100,fatG:80,carbsG:220}}})
   tx.oncomplete=()=>{db.close();resolve()};tx.onerror=()=>{db.close();reject(tx.error)}
  }
 }))
 await page.clock.setFixedTime(when);await page.reload()
 await expect.poll(async()=> (await history(page))[0]?.deliveryStatus).toBe('shown')
 const result=await page.evaluate(()=> (window as unknown as {testNotifications:{presentations:{title:string;options:NotificationOptions}[]}}).testNotifications.presentations)
 expect(result).toHaveLength(1)
 expect(result[0]?.options).toMatchObject({tag:'more-food:calorie_deficit:'+day,data:{type:'calorie_deficit',date:day,id:'calorie_deficit:'+day}})
 const route=new URL(page.url());route.searchParams.set('notificationType','calorie_deficit');route.searchParams.set('notificationDate',day);route.searchParams.set('notificationId','calorie_deficit:'+day)
 await page.goto(route.href);await expect(page.getByLabel('Выбранная дата')).toHaveValue(day)
 await expect.poll(async()=>Boolean((await history(page))[0]?.readAt)).toBe(true)
 expect(await page.evaluate(()=> (window as unknown as {testNotifications:{presentations:unknown[]}}).testNotifications.presentations.length)).toBe(0)
})

test.describe('notification scope and scanner guards',()=>{
 test.use({serviceWorkers:'block'})
 test('nested /more-food/ refuses encompassing root worker and foreign click while preserving history',async({page})=>{
  await page.addInitScript(()=>{
   const state={shown:0},foreign={scriptURL:location.origin+'/sw.js',state:'activated',postMessage:()=>{}}
   Object.defineProperty(window,'foreignNotifications',{value:state})
   Object.defineProperty(navigator.serviceWorker,'controller',{configurable:true,get:()=>foreign})
   Object.defineProperty(navigator.serviceWorker,'getRegistration',{configurable:true,value:async()=>({scope:location.origin+'/',active:foreign,showNotification:async()=>{state.shown++}})})
   Object.defineProperty(Notification,'permission',{configurable:true,get:()=>localStorage.getItem('test-permission')==='granted'?'granted':'default'})
   Object.defineProperty(Notification,'requestPermission',{configurable:true,value:async()=>{localStorage.setItem('test-permission','granted');return 'granted'}})
  })
  await page.clock.setFixedTime(new Date('2026-12-28T13:00:00Z'))
  await page.goto('http://127.0.0.1:4174/more-food/');await expect(page.getByRole('button',{name:'Открыть сканер'})).toBeEnabled()
  const panel=await settings(page);await panel.getByRole('button',{name:'Разрешить системные уведомления'}).click()
  await expect(panel.getByText('Системные включены')).toBeVisible()
  await page.evaluate(()=>new Promise<void>((resolve,reject)=>{
   const open=indexedDB.open('more-food');open.onerror=()=>reject(open.error);open.onsuccess=()=>{const db=open.result,tx=db.transaction('settings','readwrite');tx.objectStore('settings').put({id:'planning',shoppingWeekdays:[1],horizonDays:7,nutritionGoals:{mode:'manual',targets:{kcal:2000,proteinG:100,fatG:80,carbsG:220}}});tx.oncomplete=()=>{db.close();resolve()};tx.onerror=()=>{db.close();reject(tx.error)}}
  }))
  await page.clock.setFixedTime(when);await page.reload()
  await expect.poll(async()=> (await history(page))[0]?.deliveryStatus).toBe('not_requested')
  await page.evaluate(day=>{
   const event=new Event('message');Object.defineProperties(event,{source:{value:navigator.serviceWorker.controller},data:{value:{kind:'more-food-notification',route:{type:'shopping_needed',date:day,id:'shopping_needed:'+day}}}})
   navigator.serviceWorker.dispatchEvent(event)
  },day)
  await page.waitForTimeout(250)
  await expect(page.getByRole('heading',{name:'Рацион',level:1})).toBeVisible()
  expect(await page.evaluate(()=> (window as unknown as {foreignNotifications:{shown:number}}).foreignNotifications.shown)).toBe(0)
 })
 test('trusted notification route cannot navigate during lazy scanner opening',async({page,context})=>{
  await page.addInitScript(()=>{
   const scope=new URL('./',document.baseURI).href,worker={scriptURL:new URL('sw.js',document.baseURI).href,state:'activated',postMessage:()=>{}}
   Object.defineProperty(navigator.serviceWorker,'controller',{configurable:true,get:()=>worker})
   Object.defineProperty(navigator.serviceWorker,'getRegistration',{configurable:true,value:async()=>({scope,active:worker,waiting:null,installing:null,addEventListener:()=>{},removeEventListener:()=>{},showNotification:async()=>{}})})
   Object.defineProperty(navigator.mediaDevices,'getUserMedia',{configurable:true,value:async()=>{throw new DOMException('Denied','NotAllowedError')}})
  })
  let release!:()=>void,seen!:()=>void
  const gate=new Promise<void>(r=>{release=r}),started=new Promise<void>(r=>{seen=r})
  await context.route('**/SmartScannerFlow-*.js',async route=>{seen();await gate;await route.continue()})
  await page.goto('./');await expect(page.getByRole('button',{name:'Открыть сканер'})).toBeEnabled()
  try{
   await page.getByRole('button',{name:'Открыть сканер'}).click();await started
   await page.evaluate(day=>{
    const event=new Event('message');Object.defineProperties(event,{source:{value:navigator.serviceWorker.controller},data:{value:{kind:'more-food-notification',route:{type:'shopping_needed',date:day,id:'shopping_needed:'+day}}}})
    navigator.serviceWorker.dispatchEvent(event)
   },day)
   await expect(page.getByText('Откройте уведомление после завершения текущей операции.',{exact:true}).first()).toBeVisible()
   await expect(page.getByRole('heading',{name:'Рацион',level:1})).toBeVisible()
  }finally{release()}
  await expect(page.getByRole('dialog',{name:'Сканер',exact:true})).toBeVisible()
  await page.getByRole('button',{name:'Закрыть сканер'}).click()
 })
})

test('failed first backup system presentation blocks ordinary system messages until a later confirmed backup',async({page,context})=>{
 await context.grantPermissions(['notifications'])
 await page.addInitScript(()=>{
  const state={attempts:[] as string[],presented:[] as string[]}
  Object.defineProperty(window,'backupOrderState',{value:state})
  Object.defineProperty(Notification,'permission',{configurable:true,get:()=>localStorage.getItem('backup-order-permission')==='granted'?'granted':'default'})
  Object.defineProperty(Notification,'requestPermission',{configurable:true,value:async()=>{localStorage.setItem('backup-order-permission','granted');return 'granted'}})
  Object.defineProperty(ServiceWorkerRegistration.prototype,'showNotification',{configurable:true,value:async(_title:string,options:NotificationOptions)=>{
   const id=String(options.data?.id)
   state.attempts.push(id)
   if(id==='backup_reminder:first'&&state.attempts.length===1)throw new Error('Test presentation denied')
   state.presented.push(id)
  }})
 })
 const state=()=>page.evaluate(()=> (window as unknown as {backupOrderState:{attempts:string[];presented:string[]}}).backupOrderState)
 await page.clock.setFixedTime(when)
 await page.goto('./');await expect(page.getByTestId('pwa-status')).toHaveText('Офлайн-доступ готов',{timeout:30000})
 const panel=await settings(page)
 await panel.getByRole('button',{name:'Разрешить системные уведомления'}).click()
 await expect.poll(async()=> (await allHistory(page)).find(row=>row.id==='backup_reminder:first')?.deliveryStatus).toBe('failed')
 // While first backup failed, an independently triggered ordinary reminder
 // must still be recorded in the app, but never shown by the system.
 await page.evaluate(()=>new Promise<void>((resolve,reject)=>{
  const open=indexedDB.open('more-food');open.onerror=()=>reject(open.error);open.onsuccess=()=>{
   const db=open.result,tx=db.transaction('settings','readwrite')
   tx.objectStore('settings').put({id:'planning',shoppingWeekdays:[1],horizonDays:7,nutritionGoals:{mode:'manual',targets:{kcal:2000,proteinG:100,fatG:80,carbsG:220}}})
   tx.oncomplete=()=>{db.close();resolve()};tx.onerror=()=>{db.close();reject(tx.error)}
  }
 }))
 // Native IDB fixture writes do not publish Dexie's observable change.
 await page.evaluate(()=>window.dispatchEvent(new Event('focus')))
 await expect.poll(async()=> (await history(page)).find(row=>row.type==='calorie_deficit')?.deliveryStatus).toBe('not_requested')
 expect(await state()).toEqual({attempts:['backup_reminder:first'],presented:[]})
 await page.clock.setFixedTime(new Date(when.getTime()+31_000))
 await page.evaluate(()=>window.dispatchEvent(new Event('focus')))
 await expect.poll(async()=> (await allHistory(page)).find(row=>row.id==='backup_reminder:first')?.deliveryStatus).toBe('shown')
 expect(await state()).toEqual({attempts:['backup_reminder:first','backup_reminder:first'],presented:['backup_reminder:first']})
 expect((await allHistory(page)).filter(row=>row.id==='backup_reminder:first')).toHaveLength(1)
 await page.clock.setFixedTime(new Date(when.getTime()+86_400_000))
 await page.evaluate(()=>window.dispatchEvent(new Event('focus')))
 await expect.poll(async()=> (await history(page)).find(row=>row.id==='calorie_deficit:2026-12-29')?.deliveryStatus).toBe('shown')
 expect((await state()).presented).toEqual(['backup_reminder:first','calorie_deficit:2026-12-29'])
})
