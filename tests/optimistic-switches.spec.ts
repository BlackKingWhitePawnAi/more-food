import {expect,test,type Page} from '@playwright/test'

const nav=(page:Page,name:string)=>page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name,exact:true})
const group=(page:Page,name:string)=>page.getByRole('group',{name,exact:true})
async function setup(page:Page){
 await page.addInitScript(()=>{
  localStorage.setItem('more-food:onboarding:v2',JSON.stringify({version:2,enabled:false,seen:[]}))
  localStorage.setItem('more-food:theme:v1',JSON.stringify({version:1,mode:'light',start:'20:00',end:'07:00'}))
 })
 await page.goto('./')
 await expect(page.getByRole('region',{name:'Дневной прогресс КБЖУ'})).toBeVisible()
}
test('catalogue changes selection before generating new card tree; rapid keyboard selection stays latest',async({page})=>{
 await setup(page)
 await nav(page,'Продукты').click()
 const cat=group(page,'Вид каталога')
 await expect(page.getByRole('list',{name:'Ингредиенты'})).toBeVisible()
 const observed=await cat.evaluate(el=>new Promise<boolean>(resolve=>{
  const buttons=el.querySelectorAll('button'),old=document.querySelector('ul[aria-label="Ингредиенты"]')
  // Observe the first actual committed requested-state mutation, before React's
  // deferred rendering of the selected list. No production fixture or fake timer.
  const observer=new MutationObserver(()=>{
   if(buttons[1]?.getAttribute('aria-pressed')!=='true')return
   observer.disconnect()
   resolve(Boolean(old?.closest('[hidden]'))&&!document.querySelector('ul[aria-label="Товары"]'))
  })
  observer.observe(el,{subtree:true,attributes:true,attributeFilter:['aria-pressed']})
  buttons[1]!.click()
 }))
 expect(observed).toBe(true)
 await expect(page.getByRole('list',{name:'Товары'})).toBeAttached()
 await expect(page.getByRole('list',{name:'Ингредиенты'})).toHaveCount(0)
 await expect(page.getByText('Добавьте свою первую товарную карточку.')).toBeVisible()
 await cat.getByRole('button',{name:/Товары/}).focus()
 await page.keyboard.press('Home');await page.keyboard.press('End');await page.keyboard.press('Home')
 await expect(cat.getByRole('button',{name:/Ингредиенты/})).toBeFocused()
 await expect(cat.getByRole('button',{name:/Ингредиенты/})).toHaveAttribute('aria-pressed','true')
 await expect(page.getByRole('list',{name:'Ингредиенты'})).toBeVisible()
})

async function captureAnalyticsTransactions(page:Page){
 // Install before Dexie initializes, so native transaction creation is observed
 // even if a library retains the original method. Capture actual transaction
 // metadata, not the JS argument container or optional mode argument.
 await page.addInitScript(()=>{
  type Capture={arm:'none'|'obsolete'|'failure';trace:{stores:string[];mode:IDBTransactionMode}[];abort?:()=>void;failed?:boolean}
  const control:Capture={arm:'none',trace:[]}
  Object.assign(window,{analyticsNative:control})
  const original=IDBDatabase.prototype.transaction
  IDBDatabase.prototype.transaction=function(names,mode,options){
   const tx=original.call(this,names,mode,options)
   if(this.name!=='more-food'||control.arm==='none')return tx
   const stores=Array.from(tx.objectStoreNames)
   control.trace.push({stores,mode:tx.mode})
   if(tx.mode==='readonly'&&stores.includes('mealPlans')&&stores.includes('cookingSeries')){
    const arm=control.arm;control.arm='none'
    if(arm==='obsolete')control.abort=()=>tx.abort()
    else {control.failed=true;tx.abort()}
   }
   return tx
  }
 })
}

test('slow real IndexedDB analytics request leaves indicator responsive, latest wins; current failure rolls back, empty success does not',async({page})=>{
 await captureAnalyticsTransactions(page)
 await setup(page);await nav(page,'Графики').click()
 const period=group(page,'Период графиков'),summary=page.getByRole('region',{name:'Итоги КБЖУ'})
 await expect(summary).toBeVisible()
 // Hold the actual object store behind the analytics read transaction, using a
 // synthetic read/write transaction with read-only keepalive requests (no writes).
 await page.evaluate(()=>new Promise<void>((resolve,reject)=>{
  const open=indexedDB.open('more-food')
  open.onerror=()=>reject(open.error)
  open.onsuccess=()=>{
   const db=open.result,tx=db.transaction('mealPlans','readwrite')
   let held=true
   Object.assign(window,{releaseAnalyticsRead:()=>{held=false}})
   const keep=()=>{const req=tx.objectStore('mealPlans').get('__optimistic_fixture__');req.onsuccess=()=>{resolve();if(held)keep()}}
   keep();tx.oncomplete=()=>db.close();tx.onerror=()=>{db.close();reject(tx.error)}
  }
 }))
 await page.evaluate(()=>{(window as unknown as {analyticsNative:{arm:string}}).analyticsNative.arm='obsolete'})
 const frame=await period.evaluate(async el=>{
  const ink=el.querySelector<HTMLElement>('[data-segment-indicator]')!,buttons=el.querySelectorAll('button')
  const rect=()=>ink.getBoundingClientRect()
  const old=rect();buttons[0]!.click()
  await new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve())))
  const animations=ink.getAnimations()
  animations.forEach(a=>{a.pause();a.currentTime=0})
  const first=rect()
  animations.forEach(a=>a.currentTime=Number(a.effect?.getTiming().duration)/2)
  const middle=rect()
  animations.forEach(a=>a.finish())
  const end=rect()
  return {pressed:buttons[0]?.getAttribute('aria-pressed'),old:old.x,first:first.x,middle:middle.x,end:end.x,firstY:first.y,middleY:middle.y,endY:end.y,oldWidth:old.width,firstWidth:first.width,middleWidth:middle.width,endWidth:end.width}
 })
 expect(frame.pressed).toBe('true')
 const between=(a:number,b:number,c:number)=>b>Math.min(a,c)&&b<Math.max(a,c)
 expect(between(frame.first,frame.middle,frame.end)||between(frame.firstWidth,frame.middleWidth,frame.endWidth)||between(frame.firstY,frame.middleY,frame.endY)).toBe(true)
 await expect(period.getByRole('button',{name:'Неделя'})).toHaveAttribute('aria-pressed','true')
 await expect(summary).toHaveCount(0)
 await expect(page.getByText('Считаем графики…')).toBeVisible()
 await expect(period.locator('[data-segment-indicator]')).toBeVisible()
 await expect.poll(()=>page.evaluate(()=>{
  const c=(window as unknown as {analyticsNative:{abort?:()=>void;trace:{stores:string[];mode:string}[]}}).analyticsNative
  return typeof c.abort==='function'?'captured':JSON.stringify(c.trace)
 })).toBe('captured')
 await period.getByRole('button',{name:'Неделя'}).focus()
 await page.keyboard.press('ArrowRight');await page.keyboard.press('ArrowRight')
 await expect(period.getByRole('button',{name:'90 дней'})).toBeFocused()
 await expect(period.getByRole('button',{name:'90 дней'})).toHaveAttribute('aria-pressed','true')
 await page.evaluate(()=>{const control=window as unknown as {analyticsNative:{abort:()=>void};releaseAnalyticsRead:()=>void};control.analyticsNative.abort();control.releaseAnalyticsRead()})
 await expect(summary.getByText('90 дн.',{exact:true})).toBeVisible()
 await expect(page.getByText('Пока нет данных')).toBeVisible()
 await expect(page.getByText('Не удалось загрузить записи рациона.')).toHaveCount(0)
 // Abort the next matching native readonly transaction; rollback reads
 // remain free to succeed. Observe the actual transaction, not its call shape.
 await page.evaluate(()=>{const c=(window as unknown as {analyticsNative:{arm:string;failed?:boolean}}).analyticsNative;c.arm='failure';c.failed=false})
 await period.getByRole('button',{name:'Неделя'}).click()
 await expect.poll(()=>page.evaluate(()=>(window as unknown as {analyticsNative:{failed?:boolean}}).analyticsNative.failed)).toBe(true)
 await expect(period.getByRole('button',{name:'90 дней'})).toHaveAttribute('aria-pressed','true')
 await expect(page.getByText('Не удалось загрузить записи рациона.').first()).toBeVisible()
 await expect(summary.getByText('90 дн.',{exact:true})).toBeVisible()
 await page.emulateMedia({reducedMotion:'reduce'});await page.setViewportSize({width:320,height:800})
 await page.evaluate(()=>{document.documentElement.style.fontSize='200%';document.documentElement.dataset.theme='dark'})
 await period.getByRole('button',{name:'Неделя'}).click()
 await expect(summary.getByText('7 дн.',{exact:true})).toBeVisible()
 expect(await period.locator('[data-segment-indicator]').evaluate(el=>el.getAnimations().length)).toBe(0)
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+1)).toBe(true)
})

test('period report rolls back a failed requested read and rejects malformed data without exporting stale facts',async({page})=>{
 await captureAnalyticsTransactions(page)
 await page.clock.setFixedTime(new Date('2026-12-30T10:00:00Z'))
 await setup(page)
 await nav(page,'Графики').click()
 const charts=page.getByRole('region',{name:'Графики рациона'}),period=group(page,'Период графиков')
 const week=period.getByRole('button',{name:'Неделя',exact:true})
 await week.click()
 const open=charts.getByTestId('open-period-report')
 await expect(open).toBeEnabled()
 await open.click()
 const report=page.getByRole('region',{name:'Итоги периода',exact:true}),preview=report.getByTestId('period-report-preview')
 await expect(report.getByRole('button',{name:'Сохранить изображение'})).toBeEnabled()
 const weeklySrc=await preview.getAttribute('src')
 expect(decodeURIComponent(weeklySrc!.split(',')[1]!)).toContain('Итоги недели')
 await expect(report.getByRole('button',{name:'Месяц',exact:true})).toHaveCount(0)
 await report.getByRole('button',{name:'Назад к графикам'}).click()
 await expect(open).toBeFocused()
 // Abort precisely the next genuine analytics read; rollback must restore
 // the successful selected period, and report bytes must match its preview.
 await page.evaluate(()=>{const c=(window as unknown as {analyticsNative:{arm:string;failed?:boolean}}).analyticsNative;c.arm='failure';c.failed=false})
 await period.getByRole('button',{name:'Месяц',exact:true}).click()
 await expect.poll(()=>page.evaluate(()=>(window as unknown as {analyticsNative:{failed?:boolean}}).analyticsNative.failed)).toBe(true)
 await expect(week).toHaveAttribute('aria-pressed','true')
 await expect(page.getByText('Не удалось загрузить записи рациона.').first()).toBeVisible()
 await expect(open).toBeEnabled()
 await open.click()
 await expect(report.getByRole('button',{name:'Сохранить изображение'})).toBeEnabled()
 await expect(preview).toHaveAttribute('src',weeklySrc!)
 await report.getByRole('button',{name:'Назад к графикам'}).click()
 await expect(open).toBeFocused()
 // The repository reads every existing fact, and the aggregate validates
 // all of them before filtering dates. Persistent corruption therefore also
 // invalidates the rollback period; it must not enable an outdated export.
 await page.evaluate(()=>new Promise<void>((resolve,reject)=>{
  const open=indexedDB.open('more-food');open.onerror=()=>reject(open.error)
  open.onsuccess=()=>{
   const db=open.result,tx=db.transaction('mealPlans','readwrite')
   tx.objectStore('mealPlans').put({id:'invalid-fixture',date:'2026-12-01',actualDate:'2026-12-01',status:'cooked',recipeId:'fixture',cookServings:0,eatServings:1,snapshot:{title:'synthetic malformed',items:[],servings:1,perServing:null}})
   tx.oncomplete=()=>{db.close();resolve()};tx.onerror=()=>{db.close();reject(tx.error)}
  }
 }))
 await period.getByRole('button',{name:'Месяц',exact:true}).click()
 await expect(week).toHaveAttribute('aria-pressed','true')
 await expect(page.getByText('Не удалось рассчитать выбранный период. Проверьте даты.').first()).toBeVisible()
 await expect(open).toBeDisabled()
 await expect(report).toHaveCount(0)
 await expect(preview).toHaveCount(0)
})

test('theme is requested immediately and returns to confirmed preference on failed storage write',async({page})=>{
 await setup(page)
 await page.getByRole('button',{name:'Настройки',exact:true}).filter({visible:true}).click()
 const theme=group(page,'Режим темы'),dark=theme.getByRole('button',{name:'Тёмная',exact:true}),light=theme.getByRole('button',{name:'Светлая',exact:true})
 await expect(light).toHaveAttribute('aria-pressed','true')
 await page.evaluate(()=>{
  const original=Storage.prototype.setItem
  Storage.prototype.setItem=function(key,value){
   if(key==='more-food:theme:v1'&&JSON.parse(value).mode==='dark'){Storage.prototype.setItem=original;throw new DOMException('fixture failure','QuotaExceededError')}
   return original.call(this,key,value)
  }
 })
 await dark.click()
 await expect(light).toHaveAttribute('aria-pressed','true');await expect(page.locator('html')).toHaveAttribute('data-theme','light')
 await expect(page.getByText('Не удалось сохранить тему. Предыдущая тема сохранена.').first()).toBeVisible()
 await dark.click()
 await expect(dark).toHaveAttribute('aria-pressed','true');await expect(page.locator('html')).toHaveAttribute('data-theme','dark')
 await expect.poll(()=>page.evaluate(()=>JSON.parse(localStorage.getItem('more-food:theme:v1')??'null').mode)).toBe('dark')
})

test('shopping preferences stay interactive during actual persisted writes and commit latest',async({page})=>{
 await setup(page);await nav(page,'Закупки').click()
 await page.getByRole('button',{name:'Дни покупок',exact:true}).click()
 const dialog=page.getByRole('dialog',{name:'Дни покупок'}),horizon=dialog.getByRole('combobox',{name:'Период закупок'})
 await expect(horizon).toBeVisible()
 await page.evaluate(()=>new Promise<void>((resolve,reject)=>{
  const open=indexedDB.open('more-food');open.onerror=()=>reject(open.error)
  open.onsuccess=()=>{
   const db=open.result,tx=db.transaction('settings','readwrite');let held=true
   Object.assign(window,{releaseShoppingWrite:()=>{held=false}})
   const keep=()=>{const req=tx.objectStore('settings').get('__optimistic_fixture__');req.onsuccess=()=>{resolve();if(held)keep()}}
   keep();tx.oncomplete=()=>db.close();tx.onerror=()=>{db.close();reject(tx.error)}
  }
 }))
 await horizon.selectOption('14');await expect(horizon).toHaveValue('14')
 await expect(dialog.getByText('Сохраняем настройки…')).toBeVisible()
 await expect(horizon).toBeEnabled();await horizon.selectOption('31');await expect(horizon).toHaveValue('31')
 await page.evaluate(()=>{(window as unknown as {releaseShoppingWrite:()=>void}).releaseShoppingWrite()})
 await expect(dialog.getByRole('button',{name:'Готово'})).toBeEnabled();await dialog.getByRole('button',{name:'Готово'}).click()
 await page.getByRole('button',{name:'Дни покупок',exact:true}).click();await expect(horizon).toHaveValue('31')
})
