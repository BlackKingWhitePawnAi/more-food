import {expect,test,type Page} from '@playwright/test'

test.use({locale:'en-US',timezoneId:'UTC',serviceWorkers:'block'})
const day='2026-12-28',expiryId='expiring_today:'+day,calorieId='calorie_deficit:'+day
async function history(page:Page){return page.evaluate(()=>new Promise<Record<string,unknown>[]>((resolve,reject)=>{
 const request=indexedDB.open('more-food');request.onerror=()=>reject(request.error)
 request.onsuccess=()=>{const db=request.result,tx=db.transaction('notifications','readonly'),rows=tx.objectStore('notifications').getAll();tx.oncomplete=()=>{db.close();resolve(rows.result)};tx.onerror=()=>{db.close();reject(tx.error)}}
}))}
type DisplayAttempt={title:string;options:NotificationOptions}
const attempts=(page:Page)=>page.evaluate(()=> (window as unknown as {testNotificationAttempts:DisplayAttempt[]}).testNotificationAttempts)
async function settings(page:Page){await page.getByRole('button',{name:'Settings',exact:true}).filter({visible:true}).click();return page.getByRole('dialog',{name:'Settings',exact:true})}
async function center(page:Page,name='Notification center'){await page.getByTestId('tour-notifications').click();return page.getByRole('dialog',{name,exact:true})}

test('English notification history and mocked system request derive from stable payload and relocalize without rewrites',async({page,isMobile})=>{
 test.setTimeout(90_000)
 await page.addInitScript(()=>{
  const key='more-food:locale:v1';if(!localStorage.getItem(key))localStorage.setItem(key,JSON.stringify({version:1,mode:'manual',locale:'en'}))
  localStorage.setItem('more-food:onboarding:v2',JSON.stringify({version:2,enabled:false,seen:['meal-plan','shopping','recipes','products','analytics','map']}))
  const presentations:DisplayAttempt[]=[];Object.defineProperty(window,'testNotificationAttempts',{value:presentations})
  // Isolated app-bound, matching worker mock. Never request actual OS permission,
  // register a background worker, or assert OS delivery.
  Object.defineProperty(Notification,'permission',{configurable:true,get:()=>localStorage.getItem('test-notification-permission')==='granted'?'granted':'default'})
  Object.defineProperty(Notification,'requestPermission',{configurable:true,value:async()=>{localStorage.setItem('test-notification-permission','granted');return 'granted'}})
  const scope=new URL('./',document.baseURI).href,worker={scriptURL:new URL('sw.js',document.baseURI).href,state:'activated',postMessage:()=>{}}
  Object.defineProperty(navigator.serviceWorker,'controller',{configurable:true,get:()=>worker})
  Object.defineProperty(navigator.serviceWorker,'getRegistration',{configurable:true,value:async()=>({scope,active:worker,waiting:null,installing:null,addEventListener:()=>{},removeEventListener:()=>{},showNotification:async(title:string,options:NotificationOptions)=>{presentations.push({title,options})}})})
 })
 if(isMobile)await page.setViewportSize({width:360,height:800})
 await page.clock.setFixedTime(new Date(day+'T12:00:00Z'));await page.goto('./')
 await expect(page.locator('html')).toHaveAttribute('lang','en');await expect(page.getByTestId('day-kcal-actual')).toHaveText('0',{timeout:30_000})
 const first=await settings(page),panel=first.getByRole('region',{name:'Notification settings'})
 await panel.getByRole('button',{name:'Allow system notifications'}).click();await expect(panel.getByText('System enabled',{exact:true})).toBeVisible()
 await expect.poll(async()=> (await history(page)).find(row=>row.id==='backup_reminder:first')?.deliveryStatus).toBe('shown')
 expect(await attempts(page)).toMatchObject([{title:'Create a backup',options:{body:'Download a copy in settings to keep your data safe.',tag:'more-food:backup_reminder:first',data:{id:'backup_reminder:first',type:'backup_reminder'}}}])
 await panel.getByRole('button',{name:'Save reminders'}).click();await expect(page.getByRole('status').getByText('Notification settings saved.',{exact:true})).toBeVisible()
 await first.getByRole('button',{name:'Close settings'}).click()
 await page.evaluate(day=>new Promise<void>((resolve,reject)=>{
  const request=indexedDB.open('more-food');request.onerror=()=>reject(request.error);request.onsuccess=()=>{
   const db=request.result,tx=db.transaction(['ingredients','products','stockLots','mealPlans','settings'],'readwrite')
   tx.objectStore('ingredients').put({id:'notif-language-i',name:'Крупа тест',nameNormalized:'крупа тест',aliases:[],source:'manual',baseUnit:'g'})
   tx.objectStore('products').put({id:'notif-language-p',ingredientId:'notif-language-i',name:'Мой товар',source:'manual',purchaseMode:'packaged',packageUnit:'g',packageQty:500000,updatedAt:day+'T08:00:00Z'})
   tx.objectStore('stockLots').put({id:'notif-language-lot',productId:'notif-language-p',remainingQty:100000,initialQty:100000,unit:'g',state:'active',purchasedOn:day,expiresOn:day})
   const total=(known:number)=>({known,knownItems:1,missingItems:0,status:'complete',estimated:false})
   const snapshot={title:'Original meal',servings:1,items:[{ingredientId:'notif-language-i',productId:'notif-language-p',normalizedQty:300000,normalizedUnit:'g'}],perServing:{kcal:total(1400),proteinG:total(0),fatG:total(0),carbsG:total(0)}}
   tx.objectStore('mealPlans').put({id:'notif-language-fact',date:day,actualDate:day,status:'cooked',cookServings:0,eatServings:1,fromOutsideStock:true,snapshot})
   tx.objectStore('settings').put({id:'planning',shoppingWeekdays:[1,3,5],horizonDays:7,nutritionGoals:{mode:'manual',targets:{kcal:2000,proteinG:100,fatG:80,carbsG:220}}})
   tx.oncomplete=()=>{db.close();resolve()};tx.onerror=()=>{db.close();reject(tx.error)}
  }
 }),day)
 await page.clock.setFixedTime(new Date(day+'T13:30:00Z'));await page.reload()
 await expect.poll(async()=> (await history(page)).find(row=>row.id===expiryId)?.deliveryStatus).toBe('shown')
 expect(await attempts(page)).toMatchObject([{title:'Expiry approaching',options:{body:'Expiry date for: Мой товар',tag:'more-food:'+expiryId,data:{id:expiryId,type:'expiring_today',date:day}}}])
 await page.clock.setFixedTime(new Date(day+'T19:01:00Z'));await page.reload()
 await expect.poll(async()=> (await history(page)).find(row=>row.id===calorieId)?.deliveryStatus).toBe('shown')
 expect(await attempts(page)).toMatchObject([{title:'Calorie goal not met',options:{body:'600 kcal remaining to goal (30%).',tag:'more-food:'+calorieId,data:{id:calorieId,type:'calorie_deficit',date:day}}}])
 const rows=await history(page)
 expect(rows).toHaveLength(3)
 expect(rows.find(row=>row.id===expiryId)).toMatchObject({title:'Истекает срок годности',body:'Истекает срок годности у: Мой товар',payload:{type:'expiring_today',items:[{name:'Мой товар'}]}})
 expect(rows.find(row=>row.id===calorieId)).toMatchObject({title:'План калорий не выполнен',body:'До цели осталось 600 ккал (30%).',payload:{type:'calorie_deficit',targetKcal:2000,consumedKcal:1400,deficitKcal:600,deficitRatio:.3}})
 const en=await center(page)
 for(const text of ['Create a backup','Download a copy in settings to keep your data safe.','Expiry approaching','Expiry date for: Мой товар','Calorie goal not met','600 kcal remaining to goal (30%).'])await expect(en.getByText(text,{exact:true})).toBeVisible()
 await en.getByRole('button',{name:'Close notifications'}).click()
 const locale=await settings(page);await locale.getByRole('button',{name:'Русский',exact:true}).click()
 await expect(page.locator('html')).toHaveAttribute('lang','ru');await page.getByRole('dialog',{name:'Настройки'}).getByRole('button',{name:'Закрыть настройки'}).click()
 const ru=await center(page,'Центр уведомлений')
 for(const text of ['Создайте резервную копию','Истекает срок годности у: Мой товар','План калорий не выполнен','До цели осталось 600 ккал (30%).'])await expect(ru.getByText(text,{exact:true})).toBeVisible()
 await expect.poll(async()=> (await history(page)).every(row=>Boolean(row.readAt))).toBe(true)
 const readRows=await history(page);expect(readRows.map(row=>({...row,readAt:undefined}))).toEqual(rows.map(row=>({...row,readAt:undefined})));expect(readRows.every(row=>Boolean(row.readAt))).toBe(true);expect(await attempts(page)).toHaveLength(1)
})
