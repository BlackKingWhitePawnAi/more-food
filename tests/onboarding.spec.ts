import {openCatalogueCreate} from './catalogue-header-helper'
import {expect,test,type Page,type BrowserContext} from '@playwright/test'
import {chooseIngredient} from './search-select-helper'

const V1='more-food:onboarding:v1',V2='more-food:onboarding:v2'
const pages=[['meal-plan','Рацион'],['shopping','Закупки'],['recipes','Рецепты'],['products','Продукты'],['analytics','Графики'],['map','Карта']] as const
type TourPage=typeof pages[number][0]
const pageTitles=Object.fromEntries(pages)
const stepAnchors:Record<TourPage,string[]>={
 'meal-plan':['tour-calendar-title','day-ration-dashboard','tour-plan-cook','tour-plan-eat','tour-scanner','tour-notifications','tour-settings'],
 shopping:['tour-page-heading','tour-shopping-plan','tour-shopping-buy'],
 recipes:['tour-page-heading','tour-recipes-library','tour-recipes-new'],
 products:['tour-page-heading','tour-products-tabs','tour-products-add'],
 analytics:['tour-page-heading','tour-analytics-period','tour-analytics-summary'],
 map:['tour-map','tour-map-city','tour-map-search']
}
const count=Object.fromEntries(pages.map(([id])=>[id,stepAnchors[id].length]))

function coach(page:Page){return page.getByTestId('page-onboarding')}
function button(page:Page,name:string){return coach(page).getByRole('button',{name,exact:true})}
async function settings(page:Page){await page.getByRole('button',{name:'Настройки',exact:true}).filter({visible:true}).click();return page.getByRole('dialog',{name:'Настройки'})}
async function go(page:Page,id:TourPage){
 if(id==='map')await page.getByRole('button',{name:'Карта',exact:true}).click()
 else await page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name:pageTitles[id],exact:true}).click()
 await expect(page.getByRole('heading',{name:pageTitles[id],level:1,exact:true})).toBeVisible()
}
async function ready(page:Page){await expect(page.getByTestId('tour-scanner')).toBeEnabled()}
async function localState(page:Page){return page.evaluate(key=>JSON.parse(localStorage.getItem(key)??'null'),V2) as Promise<{version:number;enabled:boolean;seen:TourPage[]}|null>}
async function snapshot(page:Page){return page.evaluate(()=>new Promise<Record<string,unknown[]>>((resolve,reject)=>{
 const open=indexedDB.open('more-food');open.onerror=()=>reject(open.error);open.onsuccess=()=>{
  const db=open.result,names=Array.from(db.objectStoreNames),tx=db.transaction(names,'readonly'),rows=names.map(name=>tx.objectStore(name).getAll())
  tx.oncomplete=()=>{db.close();resolve(Object.fromEntries(names.map((name,i)=>[name,rows[i]!.result])))};tx.onerror=()=>{db.close();reject(tx.error)}
 }
}))}
async function mockExternal(context:BrowserContext){
 const external:string[]=[]
 context.on('request',r=>{if(!r.url().startsWith('http://127.0.0.1:'))external.push(r.url())})
 await context.route('**/*',r=>{
  const url=r.request().url()
  if(url.startsWith('http://127.0.0.1:'))return r.continue()
  if(url.startsWith('https://vector.openstreetmap.org/'))return r.fulfill({contentType:'application/vnd.mapbox-vector-tile',headers:{'access-control-allow-origin':'*'},body:Buffer.alloc(0)})
  return r.abort()
 })
 return external
}
async function preventSensors(page:Page){
 await page.addInitScript(()=>{
  const counters={camera:0,location:0}
  Object.defineProperty(window,'__tourSensorCalls',{value:counters,configurable:true})
  Object.defineProperty(navigator.mediaDevices,'getUserMedia',{configurable:true,value:async()=>{counters.camera++;throw new DOMException('Denied','NotAllowedError')}})
  Object.defineProperty(navigator.geolocation,'getCurrentPosition',{configurable:true,value:()=>{counters.location++}})
 })
}
async function expectNoSensors(page:Page){
 expect(await page.evaluate(()=>Reflect.get(window,'__tourSensorCalls'))).toEqual({camera:0,location:0})
}
async function expectCoach(page:Page,id:TourPage){
 await expect(coach(page)).toBeVisible()
 await expect(coach(page)).toHaveAccessibleName('Обзор раздела: '+pageTitles[id])
 await expect(coach(page)).toHaveAttribute('data-step-index','1');await expect(coach(page)).toHaveAttribute('data-step-count',String(count[id]))
 await expect(coach(page).getByTestId('tour-progress')).toHaveText('Шаг 1 из '+count[id])
 expect(await page.locator('dialog[open]').count()).toBe(0)
 await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+1)).toBe(true)
}
async function expectMarker(page:Page,reduced=false,idPage?:TourPage){
 const marker=page.getByTestId('tour-spotlight')
 await expect(marker).toBeVisible()
 const id=await marker.getAttribute('data-anchor-testid')
 expect(id).toBeTruthy();if(idPage)expect(id).toBe(stepAnchors[idPage][0])
 const anchor=page.getByTestId(id!).filter({visible:true})
 await expect(anchor).toHaveCount(1)
 await expect.poll(()=>marker.evaluate((el,id)=>{
  const target=Array.from(document.querySelectorAll<HTMLElement>('[data-testid]')).find(node=>node.dataset.testid===id&&node.getClientRects().length>0)!
  const a=target.getBoundingClientRect(),b=el.getBoundingClientRect()
  return {actual:a.width>0&&a.height>0&&!target.closest('[inert]')&&!target.closest('[hidden]'),surrounds:b.left<=a.left+2&&b.top<=a.top+2&&b.right>=a.right-2&&b.bottom>=a.bottom-2,local:b.width<=a.width+36&&b.height<=a.height+36,inFrame:b.right>=0&&b.left<=innerWidth&&b.bottom>=0&&b.top<=innerHeight,pointer:getComputedStyle(el).pointerEvents}
 },id)).toEqual({actual:true,surrounds:true,local:true,inFrame:true,pointer:'none'})
 const strokes=marker.getByTestId('tour-marker-stroke')
 await expect(strokes).toHaveCount(2)
 const paths=await strokes.evaluateAll(nodes=>nodes.map(el=>{
  const style=getComputedStyle(el),d=el.getAttribute('d')??'',channels=style.stroke.match(/[\d.]+/g)?.slice(0,3).map(Number)??[]
  return {d,curve:/[CQScqs]/.test(d),pathLength:el.getAttribute('pathLength'),channels,animation:style.animationName,duration:parseFloat(style.animationDuration)}
 }))
 expect(paths[0]!.d).not.toBe(paths[1]!.d)
 for(const path of paths){
  expect(path.curve).toBe(true)
  expect(path.pathLength).toBe('1')
  expect(path.channels[0]).toBeGreaterThan(180);expect(path.channels[1]).toBeGreaterThan(110);expect(path.channels[2]).toBeLessThan(140)
  if(reduced)expect(path.animation==='none'||path.duration===0).toBe(true)
  else {expect(path.animation).not.toBe('none');expect(path.duration).toBeGreaterThan(0)}
 }
 return id!
}
async function complete(page:Page){
 for(let step=1;step<=10;step++){
  if(await button(page,'Завершить обзор').isVisible()){
   await button(page,'Завершить обзор').click()
   await expect(coach(page)).toHaveCount(0)
   return
  }
  await expect(button(page,'Продолжить обзор')).toBeVisible()
  await button(page,'Продолжить обзор').click()
 }
 throw Error('Page tour did not reach completion within ten steps')
}

/** An explicit progression must point at the real feature, not a visible but
 * unrelated tab. When the coach and target cannot coexist in the viewport, the
 * reveal-and-return affordance still makes the step usable. */
async function verifyExplicitStep(page:Page,id:TourPage,index:number){
 const targetId=stepAnchors[id][index]!
 const target=page.getByTestId(targetId).filter({visible:true})
 const marker=page.getByTestId('tour-spotlight')
 const reveal=button(page,'Показать элемент обзора')
 const backToCoach=page.getByRole('button',{name:'Вернуться к обзору',exact:true})
 const forward=button(page,index===count[id]!-1?'Завершить обзор':'Продолжить обзор')
 await expect(coach(page)).toHaveAttribute('data-step-index',String(index+1))
 await expect(coach(page).getByTestId('tour-progress')).toHaveText('Шаг '+(index+1)+' из '+count[id])
 await expect(target).toHaveCount(1);await expect(target).toBeVisible()
 await expect.poll(async()=>{
  if(await marker.isVisible())return (await marker.getAttribute('data-anchor-testid'))===targetId
  return await reveal.isVisible()
 }).toBe(true)
 // A scroll request is explicit when a target cannot fit next to the card;
 // the user must still be able to get back to the guidance.
 if(await reveal.isVisible()){
  await reveal.focus();await page.keyboard.press('Enter')
  await expect(target).toBeInViewport()
 }
 if(await marker.isVisible())await expect(marker).toHaveAttribute('data-anchor-testid',targetId)
 const reachable=async()=>page.evaluate(({targetId,forwardName})=>{
  const target=Array.from(document.querySelectorAll<HTMLElement>('[data-testid]')).find(el=>el.dataset.testid===targetId&&el.getClientRects().length>0)!
  const marker=document.querySelector<SVGSVGElement>('[data-testid="tour-spotlight"]')
  const controls=[...document.querySelectorAll<HTMLButtonElement>('button')].filter(el=>[forwardName,'Вернуться к обзору'].includes(el.getAttribute('aria-label')??el.textContent?.trim()??''))
  const isReachable=(el:Element)=>{const r=el.getBoundingClientRect();if(r.width<=0||r.height<=0||r.top<0||r.bottom>innerHeight+1||r.left<0||r.right>innerWidth+1)return false;const at=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);return !!at&&el.contains(at)}
  if(!controls.some(isReachable))return false
  if(!marker||getComputedStyle(marker).display==='none')return controls.some(el=>(el.getAttribute('aria-label')??el.textContent?.trim())==='Вернуться к обзору'&&isReachable(el))
  if(marker.dataset.anchorTestid!==targetId)return false
  const a=target.getBoundingClientRect(),b=marker.getBoundingClientRect()
  if(marker.dataset.partial==='true'){
   const returnReachable=controls.some(el=>(el.getAttribute('aria-label')??el.textContent?.trim())==='Вернуться к обзору'&&isReachable(el))
   return returnReachable&&a.left<innerWidth&&a.right>0&&a.top<innerHeight&&a.bottom>0&&b.left<=Math.max(0,a.left)+2&&b.top<=Math.max(0,a.top)+2&&b.right>=Math.min(innerWidth,a.right)-2&&b.bottom>=Math.min(innerHeight,a.bottom)-2
  }
  return isReachable(target)&&b.left<=a.left+2&&b.top<=a.top+2&&b.right>=a.right-2&&b.bottom>=a.bottom-2
 },{targetId,forwardName:index===count[id]!-1?'Завершить обзор':'Продолжить обзор'})
 await expect.poll(reachable).toBe(true)
 if(await backToCoach.isVisible()){
  await backToCoach.focus();await page.keyboard.press('Enter')
  await expect(forward).toBeInViewport()
 }
}

test('automatic nonmodal guides follow all six actual pages, highlight real yellow hand-drawn anchors and never alter data',async({page,context,isMobile},info)=>{
 test.setTimeout(90000)
 if(isMobile)await page.setViewportSize({width:320,height:760})
 const external=await mockExternal(context)
 await preventSensors(page)
 await page.goto('./');await ready(page);await expectCoach(page,'meal-plan')
 const before=await snapshot(page)
 expect(await coach(page).evaluate(el=>el.contains(document.activeElement))).toBe(false)
 await expectMarker(page,false,'meal-plan')
 await page.screenshot({path:info.outputPath('page-tour-marker.png')})
 await button(page,'Продолжить обзор').click()
 await expect(coach(page).getByTestId('tour-progress')).toHaveText('Шаг 2 из 7')
 await expect(button(page,'Назад в обзоре')).toBeVisible()
 await button(page,'Назад в обзоре').click()
 await expectCoach(page,'meal-plan');await expectMarker(page,false,'meal-plan')
 await complete(page)
 for(const [id] of pages.slice(1)){
  if(id==='map')expect(external).toEqual([])
  await go(page,id);await expectCoach(page,id)
  await expectMarker(page,false,id)
  expect(await coach(page).evaluate(el=>el.contains(document.activeElement))).toBe(false)
  await complete(page)
 }
 expect(await snapshot(page)).toEqual(before)
 expect(external.every(url=>url.startsWith('https://vector.openstreetmap.org/'))).toBe(true)
 await expectNoSensors(page)
 const state=await localState(page)
 expect(state?.version).toBe(2);expect(state?.enabled).toBe(true);expect(new Set(state?.seen)).toEqual(new Set(pages.map(([id])=>id)))
 await page.getByRole('button',{name:'Назад к разделу',exact:true}).click()
 await expect(coach(page)).toHaveCount(0)
 for(const [id] of pages){await go(page,id);await expect(coach(page)).toHaveCount(0)}
 await page.reload();await ready(page);await expect(coach(page)).toHaveCount(0)
 expect(await snapshot(page)).toEqual(before)
})

test('keyboard progression keeps focus and every explicit step points to its real feature or an accessible reveal target',async({page,context,isMobile})=>{
 test.setTimeout(90000)
 await page.setViewportSize(isMobile?{width:390,height:840}:{width:1280,height:900})
 await mockExternal(context)
 await preventSensors(page)
 await page.goto('./');await ready(page);await expectCoach(page,'meal-plan')
 const before=await snapshot(page)
 await button(page,'Пропустить этот обзор').click()
 const panel=await settings(page);await panel.getByRole('button',{name:'Повторить обзор'}).click()
 await expectCoach(page,'meal-plan')
 await expect(coach(page).getByRole('heading')).toBeFocused()
 await page.keyboard.press('Tab');await expect(button(page,'Продолжить обзор')).toBeFocused()
 await page.keyboard.press('Enter')
 await expect(coach(page)).toHaveAttribute('data-step-index','2')
 await expect(button(page,'Продолжить обзор')).toBeFocused()
 await button(page,'Назад в обзоре').focus();await page.keyboard.press('Enter')
 await expect(coach(page)).toHaveAttribute('data-step-index','1')
 // Back disappears at the first step. Its removal must not leave body focus.
 await expect(button(page,'Продолжить обзор')).toBeFocused()
 for(const [id] of pages){
  if(id!=='meal-plan'){await go(page,id);await expectCoach(page,id)}
  for(let i=0;i<count[id]!;i++){
   await verifyExplicitStep(page,id,i)
   const forward=button(page,i===count[id]!-1?'Завершить обзор':'Продолжить обзор')
   await forward.focus();await page.keyboard.press('Enter')
   if(i<count[id]!-1){
    await expect(coach(page)).toHaveAttribute('data-step-index',String(i+2))
    // Next becomes Done in the last step; one stable control retains focus.
    await expect(button(page,i===count[id]!-2?'Завершить обзор':'Продолжить обзор')).toBeFocused()
   }
  }
  await expect(coach(page)).toHaveCount(0)
  if(id==='meal-plan')await expect(page.getByRole('button',{name:'Настройки',exact:true}).filter({visible:true})).toBeFocused()
 }
 expect(await snapshot(page)).toEqual(before)
 await expectNoSensors(page)
})

test('skip is per page, skip all persists, explicit settings replay re-enables and resets without deleting data',async({page})=>{
 await page.goto('./');await ready(page);await expectCoach(page,'meal-plan')
 const before=await snapshot(page)
 await button(page,'Пропустить этот обзор').click();await expect(coach(page)).toHaveCount(0)
 await go(page,'shopping');await expectCoach(page,'shopping')
 // Leaving a claimed page by another navigation is nonblocking and does not repeat it.
 await go(page,'meal-plan');await expect(coach(page)).toHaveCount(0)
 await go(page,'shopping');await expect(coach(page)).toHaveCount(0)
 await go(page,'recipes');await expectCoach(page,'recipes')
 await button(page,'Пропустить все обзоры').click();await expect(coach(page)).toHaveCount(0)
 await go(page,'products');await expect(coach(page)).toHaveCount(0)
 await go(page,'analytics');await expect(coach(page)).toHaveCount(0)
 await page.reload();await ready(page);await expect(coach(page)).toHaveCount(0)
 expect((await localState(page))?.enabled).toBe(false)
 await go(page,'products');await expect(coach(page)).toHaveCount(0)
 const panel=await settings(page)
 await panel.getByRole('button',{name:'Повторить обзор'}).click()
 await expectCoach(page,'products');await expectMarker(page,false,'products')
 expect(await localState(page)).toMatchObject({version:2,enabled:true,seen:['products']})
 await page.keyboard.press('Escape');await expect(coach(page)).toHaveCount(0)
 await expect(page.getByRole('button',{name:'Настройки',exact:true}).filter({visible:true})).toBeFocused()
 await go(page,'meal-plan');await expectCoach(page,'meal-plan')
 expect(await snapshot(page)).toEqual(before)
})

test('legacy opt-out remains quiet in old populated profile; settings replay works on real catalogue without altering rows',async({page})=>{
 await page.addInitScript(key=>{if(!localStorage.getItem('__qaLegacyInitialized')){localStorage.setItem(key,'seen');localStorage.setItem('__qaLegacyInitialized','1')}},V1)
 await page.goto('./');await ready(page);await expect(coach(page)).toHaveCount(0)
 await go(page,'products');await expect(coach(page)).toHaveCount(0)
 const catalogue=page.getByRole('region',{name:'Каталог продуктов'})
 await openCatalogueCreate(catalogue,'product')
 const product=page.getByRole('dialog',{name:'Новый товар',exact:true})
 await expect(product).toBeVisible()
 await chooseIngredient(product,'Ингредиент','Гречневая крупа сухая')
 await product.getByLabel('Название',{exact:true}).fill('QA populated tour fixture')
 await product.getByLabel('Размер упаковки',{exact:true}).fill('250')
 await product.getByRole('button',{name:'Сохранить',exact:true}).click()
 await expect(product).toHaveCount(0)
 const before=await snapshot(page)
 expect(before.products).toHaveLength(1)
 await page.reload();await ready(page);await expect(coach(page)).toHaveCount(0)
 await go(page,'products');await expect(coach(page)).toHaveCount(0)
 // Storage v1 is the old overview acknowledgement, not evidence that this
 // populated IndexedDB instance is a new account.
 await page.evaluate(({legacy,current})=>{localStorage.removeItem(legacy);localStorage.removeItem(current)},{legacy:V1,current:V2})
 await page.reload();await ready(page);await expect(coach(page)).toHaveCount(0)
 await go(page,'products');await expect(coach(page)).toHaveCount(0)
 await go(page,'meal-plan');await expect(coach(page)).toHaveCount(0)
 const panel=await settings(page);await panel.getByRole('button',{name:'Повторить обзор'}).click()
 await expectCoach(page,'meal-plan');await complete(page)
 await go(page,'products');await expectCoach(page,'products');await expectMarker(page,false,'products')
 await complete(page)
 expect(await snapshot(page)).toEqual(before)
})

test('320px at 200% font scale and reduced motion remain readable, skip controls reachable and marker animation disabled',async({page})=>{
 await page.emulateMedia({reducedMotion:'reduce'})
 await page.setViewportSize({width:320,height:760})
 await page.goto('./');await ready(page);await expectCoach(page,'meal-plan')
 await expectMarker(page,true,'meal-plan')
 await page.addStyleTag({content:'html{font-size:200%}'})
 await expect.poll(()=>coach(page).evaluate(el=>{const b=el.getBoundingClientRect();return b.left>=0&&b.right<=innerWidth+1&&el.scrollWidth<=el.clientWidth+1&&document.documentElement.scrollWidth<=document.documentElement.clientWidth+1})).toBe(true)
 await expect(button(page,'Пропустить этот обзор')).toBeVisible()
 await expect(button(page,'Пропустить все обзоры')).toBeVisible()
 await button(page,'Пропустить этот обзор').click()
 await expect(coach(page)).toHaveCount(0)
 await go(page,'shopping');await expectCoach(page,'shopping')
 await expect.poll(()=>coach(page).evaluate(el=>{const b=el.getBoundingClientRect();return b.left>=0&&b.right<=innerWidth+1&&el.scrollWidth<=el.clientWidth+1})).toBe(true)
 await button(page,'Пропустить все обзоры').click()
 await expect(coach(page)).toHaveCount(0)
})

test('large text and a short viewport use an explicit reveal with a reachable return rather than highlighting a different feature',async({page})=>{
 await page.emulateMedia({reducedMotion:'reduce'})
 await page.setViewportSize({width:320,height:500})
 await page.goto('./');await ready(page);await expectCoach(page,'meal-plan')
 await page.addStyleTag({content:'html{font-size:200%}'})
 await button(page,'Продолжить обзор').focus();await page.keyboard.press('Enter')
 await expect(coach(page).getByTestId('tour-progress')).toHaveText('Шаг 2 из 7')
 const target=page.getByTestId('day-ration-dashboard')
 const reveal=button(page,'Показать элемент обзора')
 const marker=page.getByTestId('tour-spotlight')
 const returnButton=page.getByRole('button',{name:'Вернуться к обзору',exact:true})
 await expect(reveal).toBeVisible()
 // An offscreen dashboard must not be represented by an unrelated nav tab.
 if(await marker.isVisible())await expect(marker).toHaveAttribute('data-anchor-testid','day-ration-dashboard')
 await reveal.focus();await page.keyboard.press('Enter')
 await expect(target).toBeInViewport()
 await expect(returnButton).toBeInViewport({ratio:1})
 if(await marker.isVisible())await expect(marker).toHaveAttribute('data-anchor-testid','day-ration-dashboard')
 await returnButton.focus();await page.keyboard.press('Enter')
 await expect(coach(page).getByTestId('tour-progress')).toHaveText('Шаг 2 из 7')
 await expect(returnButton).toHaveCount(0)
 await expect(button(page,'Продолжить обзор')).toBeFocused()
 await button(page,'Пропустить этот обзор').click();await expect(coach(page)).toHaveCount(0)
})

test.describe('first-run scanner and map safety',()=>{
 test.use({serviceWorkers:'block'})
 test('pending lazy scanner suppresses new coaches, settings replay stays disabled, closing does not reopen a claimed page',async({page,context})=>{
  let release!:()=>void,seen!:()=>void
  const gate=new Promise<void>(resolve=>{release=resolve}),started=new Promise<void>(resolve=>{seen=resolve})
  await context.route('**/SmartScannerFlow-*.js',async route=>{seen();await gate;await route.continue()})
  await page.addInitScript(()=>Object.defineProperty(navigator.mediaDevices,'getUserMedia',{configurable:true,value:async()=>{throw new DOMException('Denied','NotAllowedError')}}))
  await page.goto('./');await ready(page);await expectCoach(page,'meal-plan')
  try{
   await page.getByTestId('tour-scanner').click();await started
   await expect(coach(page)).toHaveCount(0)
   const panel=await settings(page)
   await expect(panel.getByRole('button',{name:'Повторить обзор'})).toBeDisabled()
   await panel.getByRole('button',{name:'Закрыть настройки'}).click()
  }finally{release()}
  const scanner=page.getByRole('dialog',{name:'Сканер',exact:true})
  await expect(scanner).toBeVisible()
  await expect(coach(page)).toHaveCount(0)
  await scanner.getByRole('button',{name:'Закрыть сканер'}).click()
  await expect(scanner).toHaveCount(0)
  await expect(coach(page)).toHaveCount(0)
  await go(page,'shopping');await expectCoach(page,'shopping')
 })
 test('explicit map entry and replay use real map anchor without auto-opening another optional screen',async({page,context})=>{
  const external=await mockExternal(context)
  await preventSensors(page)
  await page.goto('./');await ready(page);await expectCoach(page,'meal-plan')
  await button(page,'Пропустить все обзоры').click()
  expect(external).toEqual([])
  await go(page,'map')
  await expect(coach(page)).toHaveCount(0)
  await expect(page.getByRole('button',{name:'Назад к разделу'})).not.toHaveAttribute('data-testid','tour-map')
  await expect(page.getByTestId('tour-map')).toHaveRole('heading')
  const panel=await settings(page);await panel.getByRole('button',{name:'Повторить обзор'}).click()
  await expectCoach(page,'map')
  await expectMarker(page,false,'map')
  await complete(page)
  await expect(page.getByRole('heading',{name:'Карта',level:1})).toBeVisible()
  expect(external.every(url=>url.startsWith('https://vector.openstreetmap.org/'))).toBe(true)
  await expectNoSensors(page)
 })
})
