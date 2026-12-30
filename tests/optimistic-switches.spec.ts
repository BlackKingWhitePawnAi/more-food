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
 await expect(page.getByRole('list',{name:'Товары'})).toBeVisible()
 await expect(page.getByText('Добавьте свою первую товарную карточку.')).toBeVisible()
 await cat.getByRole('button',{name:/Товары/}).focus()
 await page.keyboard.press('Home');await page.keyboard.press('End');await page.keyboard.press('Home')
 await expect(cat.getByRole('button',{name:/Ингредиенты/})).toBeFocused()
 await expect(cat.getByRole('button',{name:/Ингредиенты/})).toHaveAttribute('aria-pressed','true')
 await expect(page.getByRole('list',{name:'Ингредиенты'})).toBeVisible()
})

test('slow real IndexedDB analytics request leaves indicator responsive, latest wins; current failure rolls back, empty success does not',async({page})=>{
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
  return {pressed:buttons[0]?.getAttribute('aria-pressed'),old:old.x,first:first.x,middle:middle.x,end:end.x,oldWidth:old.width,firstWidth:first.width,middleWidth:middle.width,endWidth:end.width}
 })
 expect(frame.pressed).toBe('true')
 const between=(a:number,b:number,c:number)=>b>Math.min(a,c)&&b<Math.max(a,c)
 expect(between(frame.first,frame.middle,frame.end)||between(frame.firstWidth,frame.middleWidth,frame.endWidth)).toBe(true)
 await expect(period.getByRole('button',{name:'Неделя'})).toHaveAttribute('aria-pressed','true')
 await expect(summary).toHaveCount(0)
 await expect(page.getByText('Считаем графики…')).toBeVisible()
 await expect(period.locator('[data-segment-indicator]')).toBeVisible()
 await period.getByRole('button',{name:'Неделя'}).focus()
 await page.keyboard.press('ArrowRight');await page.keyboard.press('ArrowRight')
 await expect(period.getByRole('button',{name:'90 дней'})).toBeFocused()
 await expect(period.getByRole('button',{name:'90 дней'})).toHaveAttribute('aria-pressed','true')
 await page.evaluate(()=>{(window as unknown as {releaseAnalyticsRead:()=>void}).releaseAnalyticsRead()})
 await expect(summary.getByText('90 дн.',{exact:true})).toBeVisible()
 await expect(page.getByText('Пока нет данных')).toBeVisible()
 // Fail only the next two-store analytics transaction, leaving rollback reads
 // free to succeed. This is a real repository error, not test-only app behavior.
 await page.evaluate(()=>{
  const original=IDBDatabase.prototype.transaction
  IDBDatabase.prototype.transaction=function(names,mode,options){
   if(Array.isArray(names)&&names.length===2&&names.includes('mealPlans')&&names.includes('cookingSeries')&&mode==='readonly'){
    IDBDatabase.prototype.transaction=original
    throw new DOMException('fixture read failure','UnknownError')
   }
   return original.call(this,names,mode,options)
  }
 })
 await period.getByRole('button',{name:'Неделя'}).click()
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
