import {openPlannedEating} from './meal-action-helper'
import {openNewRecipe} from './recipe-header-helper'
import {expect,test,type Page} from '@playwright/test'
import {chooseIngredient} from './search-select-helper'
import {discardChangedDraft} from './question-helper'
import type {PlanSnapshot} from '../src/infrastructure/planning/types'
import type {NutrientTotal} from '../src/domain/nutrition'

test.use({timezoneId:'Asia/Yekaterinburg'})
const today='2026-12-29',yesterday='2026-12-28',stamp='2026-12-28T12:00:00.000Z'
const complete:NutrientTotal={known:120,status:'complete',knownItems:1,missingItems:0,estimated:false}
const snapshot:PlanSnapshot={title:'Готовое тестовое блюдо',servings:1,items:[],perServing:{kcal:complete,proteinG:complete,fatG:complete,carbsG:complete}}
type Data=Record<'mealPlans'|'stockLots'|'stockOperations'|'cookedBatches',Record<string,unknown>[]>
const data=async(page:Page)=>page.evaluate(()=>new Promise<Data>((resolve,reject)=>{
 const req=indexedDB.open('more-food');req.onerror=()=>reject(req.error);req.onsuccess=()=>{
  const db=req.result,names=['mealPlans','stockLots','stockOperations','cookedBatches'],tx=db.transaction(names,'readonly'),rows=names.map(name=>[name,tx.objectStore(name).getAll()] as const)
  tx.oncomplete=()=>{db.close();resolve(Object.fromEntries(rows.map(([name,r])=>[name,r.result])) as Data)};tx.onerror=()=>{db.close();reject(tx.error)}
 }
}))
async function setup(page:Page,isMobile:boolean,withLedger=false,groupFixture=false){
 await page.clock.setFixedTime(new Date('2026-12-29T13:45:00Z')) // 18:45 local
 await page.goto('./');await expect(page.getByTestId('day-kcal-actual')).toHaveText('0')
 if(isMobile){await page.setViewportSize({width:320,height:760});await page.addStyleTag({content:'html{font-size:200%}'})}
 await page.evaluate(({today,yesterday,stamp,snapshot,withLedger,groupFixture})=>new Promise<void>((resolve,reject)=>{
  const req=indexedDB.open('more-food');req.onerror=()=>reject(req.error);req.onsuccess=()=>{
   const db=req.result,tx=db.transaction(['ingredients','products','stockLots','stockOperations','cookedBatches','venues','recipes'],'readwrite')
   tx.objectStore('ingredients').add({id:'diary-beverage',name:'Напиток для дневника',nameNormalized:'напиток для дневника',aliases:[],baseUnit:'ml',source:'manual'})
   tx.objectStore('products').add({id:'diary-drink',name:'Напиток тестовый',ingredientId:'diary-beverage',source:'manual',purchaseMode:'packaged',packageUnit:'ml',packageQty:500000,updatedAt:stamp,nutrition:{basis:'per100ml',kcal:40,proteinG:0,fatG:0,carbsG:10}})
   tx.objectStore('stockLots').add({id:'diary-lot',productId:'diary-drink',unit:'ml',initialQty:500000,remainingQty:500000,purchasedOn:yesterday,expiresOn:today,state:'active'})
   if(withLedger)tx.objectStore('stockOperations').add({id:'purchase:diary-lot',kind:'purchase',referenceId:'diary-lot',idempotencyKey:'diary-opening',intent:'synthetic opening',occurredAt:stamp,lines:[{lotId:'diary-lot',productId:'diary-drink',unit:'ml',beforeQty:0,afterQty:500000,consumedQty:0}]})
   const readySnapshot=groupFixture?{...snapshot,items:[{ingredientId:'diary-beverage',normalizedQty:100000,normalizedUnit:'ml'}]}:snapshot
   tx.objectStore('cookedBatches').add({id:'diary-batch',recipeId:'diary-batch',sharedFrom:'test-transfer',snapshot:readySnapshot,producedServings:groupFixture?3:2,remainingServings:groupFixture?3:2,cookedDate:yesterday,expiresOn:'2026-12-30'})
   if(groupFixture)tx.objectStore('cookedBatches').add({id:'diary-batch-two',recipeId:'diary-batch-two',sharedFrom:'test-transfer-two',snapshot:{...readySnapshot,title:'Второе готовое блюдо'},producedServings:3,remainingServings:3,cookedDate:yesterday,expiresOn:'2026-12-30'})
   tx.objectStore('venues').add({id:'diary-cafe',name:'Кафе тест',nameNormalized:'кафе тест',kind:'cafe',source:'manual',favorite:false,lat:56,lng:60,createdAt:stamp,updatedAt:stamp})
   tx.objectStore('recipes').add({id:'diary-cafe-dish',sourceKind:'restaurant',venueId:'diary-cafe',title:'Суп в кафе',servings:1,compositionReviewed:false,menuNutrition:{basis:'perServing',source:'printed',kcal:200,proteinG:10,fatG:2,carbsG:10},createdAt:stamp,updatedAt:stamp})
   tx.oncomplete=()=>{db.close();resolve()};tx.onerror=()=>{db.close();reject(tx.error)}
  }
 }),{today,yesterday,stamp,snapshot,withLedger,groupFixture})
 await page.reload();if(isMobile)await page.addStyleTag({content:'html{font-size:200%}'})
}
async function openActual(page:Page){
 await page.getByRole('button',{name:'Добавить употребление',exact:true}).click()
 const dialog=page.getByRole('dialog',{name:'Добавить употребление',exact:true});await expect(dialog).toBeVisible();return dialog
}
test('add intake debits exact free stock immediately, records date and time once and keeps explicit plan separate',async({page,isMobile})=>{
 await setup(page,isMobile)
 // The separately labelled planning action still reserves without debit.
 await openPlannedEating(page)
 const plan=page.getByRole('dialog',{name:'Запланировать употребление',exact:true})
 await plan.getByRole('button',{name:'Товар из запасов'}).click()
 await plan.getByRole('combobox',{name:'Партия товара'}).click();await plan.getByRole('option',{name:/Напиток тестовый/}).click()
 await plan.getByLabel('Количество товара, мл').fill('200');await plan.getByRole('button',{name:'Запланировать употребление товара'}).click()
 await expect(plan).toHaveCount(0)
 const planned=await data(page);expect(planned.mealPlans).toMatchObject([{status:'planned'}]);expect(planned.stockLots[0]?.remainingQty).toBe(500000);expect(planned.stockOperations).toEqual([])
 const dialog=await openActual(page)
 await dialog.getByRole('button',{name:'Товар из запасов'}).click()
 await expect(dialog.getByLabel('Время употребления')).toHaveValue('18:45')
 await dialog.getByRole('combobox',{name:'Партия товара'}).click();await dialog.getByRole('option',{name:/Напиток тестовый.*300 мл/}).click()
 await dialog.getByLabel('Количество товара, мл').fill('301')
 await dialog.getByRole('button',{name:'Записать в дневник'}).click();expect(await data(page)).toEqual(planned)
 await dialog.getByLabel('Количество товара, мл').fill('150.125')
 await dialog.getByLabel('Время употребления').fill('18:01')
 await expect(dialog.getByRole('region',{name:'КБЖУ выбранного количества'})).toContainText('60,05')
 await dialog.getByRole('button',{name:'Записать в дневник'}).click()
 await expect(dialog).toHaveCount(0)
 const after=await data(page);expect(after.mealPlans).toHaveLength(2);expect(after.mealPlans.filter(r=>r.status==='planned')).toEqual(planned.mealPlans)
 const actual=after.mealPlans.find(r=>r.status==='cooked')
 expect(actual).toMatchObject({date:today,actualDate:today,actualTime:'18:01',directProduct:{lotId:'diary-lot',quantity:150125,unit:'ml'}})
 expect(after.stockLots[0]?.remainingQty).toBe(349875);expect(after.stockOperations).toMatchObject([{kind:'consume',referenceId:actual?.id,lines:[{beforeQty:500000,afterQty:349875,consumedQty:150125}]}])
 await expect(page.getByTestId('daypart-evening').getByText('Выпито',{exact:true})).toBeVisible()
 await expect(page.getByTestId('daypart-evening').getByTestId('meal-card-metadata')).toContainText('150,125 мл · товар из запасов')
 await expect(page.getByTestId('day-kcal-actual')).toHaveText('60,05')
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true)
 await page.reload();await expect(page.getByTestId('day-kcal-actual')).toHaveText('60,05');expect(await data(page)).toEqual(after)
 const canceled=await openActual(page);await canceled.getByRole('button',{name:'Готовое блюдо'}).click()
 await canceled.getByRole('combobox',{name:'Партия',exact:true}).click();await canceled.getByRole('option',{name:/Готовое тестовое блюдо/}).click()
 await canceled.getByLabel('Порций').fill('1.25');await canceled.getByRole('button',{name:'Отмена',exact:true}).click();await discardChangedDraft(page)
 expect(await data(page)).toEqual(after)
})
test('add ready meal and restaurant as historical actual facts without raw or home stock debit',async({page,isMobile})=>{
 await setup(page,isMobile)
 await openPlannedEating(page)
 const plan=page.getByRole('dialog',{name:'Запланировать употребление',exact:true})
 await plan.getByRole('button',{name:'Готовое блюдо'}).click()
 await plan.getByLabel('Дата',{exact:true}).fill('2026-12-30')
 await plan.getByRole('combobox',{name:'Партия',exact:true}).click();await plan.getByRole('option',{name:/Готовое тестовое блюдо/}).click()
 await plan.getByLabel('Порций').fill('0.5')
 await plan.getByRole('button',{name:'Запланировать употребление',exact:true}).click();await expect(plan).toHaveCount(0)
 await expect(page.getByTestId('tour-plan-eat')).toHaveAccessibleName('Запланировать съесть')
 await expect(page.getByTestId('tour-plan-eat')).toBeEnabled()
 const before=await data(page);expect(before.mealPlans).toMatchObject([{status:'planned',date:'2026-12-30',eatServings:.5}])
 await page.getByLabel('Выбранная дата',{exact:true}).fill(yesterday)
 const dialog=await openActual(page)
 await dialog.getByRole('button',{name:'Готовое блюдо'}).click()
 await expect(dialog.getByLabel('Дата',{exact:true})).toHaveValue(yesterday)
 await expect(dialog.getByLabel('Время употребления')).toHaveValue('')
 await dialog.getByRole('combobox',{name:'Партия',exact:true}).click();await dialog.getByRole('option',{name:/Готовое тестовое блюдо.*1,5 порц/}).click()
 await dialog.getByLabel('Порций').fill('1.75')
 await dialog.getByRole('button',{name:'Записать в дневник'}).click()
 await expect(dialog.getByLabel('Порций')).toHaveAttribute('aria-invalid','true');expect(await data(page)).toEqual(before)
 await dialog.getByLabel('Порций').fill('1.5')
 await dialog.getByRole('button',{name:'Записать в дневник'}).click()
 await expect(dialog).toHaveCount(0);await expect(page.getByLabel('Выбранная дата')).toHaveValue(yesterday)
 await expect(page.getByTestId('daypart-unknown')).toContainText('Готовое тестовое блюдо');await expect(page.getByTestId('day-kcal-actual')).toHaveText('180')
 const ready=await data(page);expect(ready.mealPlans.filter(m=>m.status==='planned')).toEqual(before.mealPlans);const readyFact=ready.mealPlans.find(m=>m.status==='cooked');expect(readyFact).toMatchObject({status:'cooked',date:yesterday,actualDate:yesterday,immediateBatchConsumption:true,eatServings:1.5});expect(readyFact).not.toHaveProperty('actualTime')
 expect(ready.cookedBatches[0]?.remainingServings).toBe(.5);expect(ready.stockLots).toEqual(before.stockLots);expect(ready.stockOperations).toEqual(before.stockOperations)
 const restaurant=await openActual(page);await restaurant.getByRole('button',{name:'Рестораны'}).click()
 await chooseIngredient(restaurant,'Ресторанное блюдо','Суп в кафе · Кафе тест','Суп')
 await restaurant.getByLabel('Время употребления').fill('12:30');await restaurant.getByLabel('Порций').fill('0,5')
 await expect(restaurant.getByRole('button',{name:'Запланировать',exact:true})).toHaveCount(0)
 await restaurant.getByRole('button',{name:'Записать в дневник'}).click();await expect(restaurant).toHaveCount(0)
 const final=await data(page);expect(final.mealPlans).toHaveLength(3);expect(final.mealPlans.filter(m=>m.status==='planned')).toEqual(before.mealPlans);expect(final.mealPlans.filter(m=>m.status==='cooked')).toHaveLength(2)
 expect(final.mealPlans.find(m=>m.restaurant)).toMatchObject({date:yesterday,actualDate:yesterday,actualTime:'12:30',eatServings:.5})
 expect(final.stockLots).toEqual(before.stockLots);expect(final.stockOperations).toEqual(before.stockOperations);expect(final.cookedBatches).toEqual(ready.cookedBatches)
 await expect(page.getByTestId('daypart-day')).toContainText('Суп в кафе');await expect(page.getByTestId('day-kcal-actual')).toHaveText('280')
 await page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name:'Графики',exact:true}).click()
 const date=page.getByRole('region',{name:'Калории по дням'}).getByRole('combobox',{name:'Дата / период'});await date.selectOption({label:'28 декабря'})
 await expect(page.getByRole('region',{name:'Подробности выбранного дня'})).toContainText('Записей в дневнике: 2')
 expect(await data(page)).toEqual(final)
})

test('one contextual meal action removes duplicate row, preserves future plans and protects switching an actual draft',async({page,isMobile})=>{
 test.setTimeout(90000)
 await setup(page,isMobile)
 const before=await data(page),row=page.getByTestId('meal-composer-actions'),trigger=page.getByTestId('tour-plan-eat')
 await expect(row.getByRole('button')).toHaveCount(2)
 await expect(page.getByRole('button',{name:'План еды',exact:true})).toHaveCount(0)
 for(const theme of ['light','dark']){
  await page.evaluate(theme=>localStorage.setItem('more-food:theme:v1',JSON.stringify({version:1,mode:theme,start:'20:00',end:'07:00'})),theme)
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('data-theme',theme)
  for(const width of [320,360,393,430])for(const scale of ['100%','200%']){
   await page.setViewportSize({width,height:850})
   await page.locator('html').evaluate((el,scale)=>{el.style.fontSize=scale},scale)
   expect(await row.evaluate(el=>{const boxes=Array.from(el.querySelectorAll('button')).map(b=>b.getBoundingClientRect());return boxes.length===2&&Math.abs(boxes[0]!.top-boxes[1]!.top)<1&&Math.abs(boxes[0]!.width-boxes[1]!.width)<1&&boxes.every(b=>b.width>=48&&b.height>=48)&&el.scrollWidth<=el.clientWidth+1})).toBe(true)
   expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true)
  }
 }
 await page.locator('html').evaluate(el=>{el.style.fontSize=''})
 await expect(trigger).toHaveText('Съесть')
 const actual=await openActual(page)
 await expect(actual.getByLabel('Дата',{exact:true})).toHaveValue(today)
 await actual.getByLabel('Порций').fill('1.5')
 await actual.getByRole('button',{name:'Запланировать съесть',exact:true}).click()
 const question=page.getByRole('dialog',{name:'Закрыть без сохранения?'})
 await expect(question).toBeVisible()
 await question.getByRole('button',{name:'Продолжить редактирование'}).click()
 await expect(actual.getByLabel('Порций')).toHaveValue('1.5')
 await actual.getByRole('button',{name:'Запланировать съесть',exact:true}).click()
 await question.getByRole('button',{name:'Не сохранять'}).click()
 const plan=page.getByRole('dialog',{name:'Запланировать употребление',exact:true})
 await expect(plan).toBeVisible()
 await expect(plan.getByLabel('Порций')).toHaveValue('1')
 await expect(plan.getByLabel('Дата',{exact:true})).toHaveValue(today)
 await plan.getByRole('button',{name:'Закрыть форму употребления'}).click()
 await expect(trigger).toBeFocused()
 expect(await data(page)).toEqual(before)
 await page.getByLabel('Выбранная дата',{exact:true}).fill('2026-12-30')
 await expect(trigger).toHaveText('Запланировать')
 await expect(trigger).toBeEnabled()
 await trigger.click()
 await expect(plan.getByLabel('Дата',{exact:true})).toHaveValue('2026-12-30')
 await expect(plan.getByRole('button',{name:'Записать в дневник'})).toHaveCount(0)
 await plan.getByRole('combobox',{name:'Партия',exact:true}).click()
 await plan.getByRole('option',{name:/Готовое тестовое блюдо/}).click()
 await plan.getByRole('button',{name:'Запланировать употребление',exact:true}).click()
 const after=await data(page)
 expect(after.mealPlans).toMatchObject([{status:'planned',date:'2026-12-30',eatServings:1}])
 expect(after.stockLots).toEqual(before.stockLots);expect(after.stockOperations).toEqual(before.stockOperations);expect(after.cookedBatches).toEqual(before.cookedBatches)
 await expect(page.getByTestId('day-kcal-actual')).toHaveText('0')
})

test('actual draft keeps its civil date while future context is selected behind FAB',async({page,isMobile})=>{
 await setup(page,isMobile)
 const before=await data(page)
 const actual=await openActual(page)
 await actual.getByRole('button',{name:'Товар из запасов'}).click()
 await actual.getByRole('combobox',{name:'Партия товара'}).click()
 await actual.getByRole('option',{name:/Напиток тестовый/}).click()
 await actual.getByLabel('Количество товара, мл').fill('50')
 await actual.getByRole('button',{name:'Свернуть',exact:true}).click()
 await page.getByLabel('Выбранная дата',{exact:true}).fill('2026-12-30')
 await expect(page.getByTestId('tour-plan-eat')).toHaveAccessibleName('Запланировать съесть')
 await page.getByRole('button',{name:'Незавершённые операции: 1'}).click()
 await page.getByRole('region',{name:'Незавершённые операции'}).getByRole('button',{name:'Продолжить'}).click()
 await expect(actual.getByLabel('Дата',{exact:true})).toHaveValue(today)
 await expect(actual.getByLabel('Количество товара, мл')).toHaveValue('50')
 await expect(actual.getByRole('button',{name:'Использовать выбранную дату'})).toBeDisabled()
 await actual.getByRole('button',{name:'Закрыть форму употребления'}).click()
 await discardChangedDraft(page)
 await expect(actual).toHaveCount(0)
 expect(await data(page)).toEqual(before)
})

for(const theme of ['light','dark'] as const)test('undo exact milk-volume fact restores stock and leaves reservation and audit history: '+theme,async({page,isMobile})=>{
 await page.addInitScript(mode=>localStorage.setItem('more-food:theme:v1',JSON.stringify({version:1,mode,start:'20:00',end:'07:00'})),theme)
 await setup(page,isMobile,true)
 await openPlannedEating(page)
 const plan=page.getByRole('dialog',{name:'Запланировать употребление',exact:true})
 await plan.getByRole('button',{name:'Товар из запасов'}).click()
 await plan.getByRole('combobox',{name:'Партия товара'}).click();await plan.getByRole('option',{name:/Напиток тестовый/}).click()
 await plan.getByLabel('Количество товара, мл').fill('200');await plan.getByRole('button',{name:'Запланировать употребление товара'}).click()
 await expect(plan).toHaveCount(0)
 const before=await data(page)
 const dialog=await openActual(page)
 await dialog.getByRole('button',{name:'Товар из запасов'}).click()
 await dialog.getByRole('combobox',{name:'Партия товара'}).click();await dialog.getByRole('option',{name:/Напиток тестовый/}).click()
 await dialog.getByLabel('Количество товара, мл').fill('150.125')
 await dialog.getByRole('button',{name:'Записать в дневник'}).click()
 await expect(dialog).toHaveCount(0);await expect(page.getByTestId('day-kcal-actual')).toHaveText('60,05')
 await page.reload();await expect(page.getByTestId('day-kcal-actual')).toHaveText('60,05')
 const undo=page.getByRole('button',{name:'Отменить запись',exact:true})
 for(const width of [430,320]){
  await page.setViewportSize({width,height:760})
  await page.addStyleTag({content:'html{font-size:200%}'})
  await expect(undo).toBeVisible()
  const geometry=await undo.evaluate(button=>{
   const group=button.parentElement!,badge=group.firstElementChild!,header=group.parentElement!,card=header.parentElement!
   const b=button.getBoundingClientRect(),s=badge.getBoundingClientRect(),c=card.getBoundingClientRect()
   const icon=button.querySelector('svg')!.getBoundingClientRect(),meta=card.querySelector('[data-testid=meal-card-metadata]')!.getBoundingClientRect()
   return {compactGlyph:icon.width<=20&&icon.height<=20,compactRow:parseFloat(getComputedStyle(button).marginBlockStart)<0&&parseFloat(getComputedStyle(button).marginBlockEnd)<0,nonoverlap:b.bottom<=meta.top+1&&b.top>=c.top-1,target:b.width>=48&&b.height>=48,sideBySide:s.right<=b.left+1&&Math.abs((s.top+s.bottom-b.top-b.bottom)/2)<=1,inside:b.right<=c.right+1&&s.left>=c.left-1,headerContainsBadge:badge.textContent==='Выпито'&&header.tagName==='DIV',noOverflow:document.documentElement.scrollWidth<=innerWidth+1}
  })
  expect(geometry).toEqual({compactGlyph:true,compactRow:true,nonoverlap:true,target:true,sideBySide:true,inside:true,headerContainsBadge:true,noOverflow:true})
 }
 await undo.click()
 await page.getByRole('dialog',{name:'Отменить запись в дневнике?'}).getByRole('button',{name:'Подтвердить отмену'}).click()
 await expect(page.getByTestId('day-kcal-actual')).toHaveText('0')
 const after=await data(page)
 expect(after.stockLots).toEqual(before.stockLots)
 expect(after.mealPlans.filter(m=>m.status==='planned')).toEqual(before.mealPlans)
 expect(after.mealPlans.find(m=>m.status==='cooked')?.consumptionVoidedAt).toBeTruthy()
 expect(after.stockOperations).toHaveLength(3)
 expect(after.stockOperations.find(o=>o.kind==='reversal')).toMatchObject({lines:[{beforeQty:349875,afterQty:500000,consumedQty:0}]})
 await page.reload();await expect(page.getByTestId('day-kcal-actual')).toHaveText('0')
 expect(await data(page)).toEqual(after)
})

test('long press selects multiple ready cards, group QR and intake use exact portions, group undo is durable',async({page,isMobile})=>{
 await setup(page,isMobile,false,true)
 const cards=page.getByTestId('ready-food-card'),first=cards.filter({hasText:'Готовое тестовое блюдо'}),second=cards.filter({hasText:'Второе готовое блюдо'})
 const panel=page.getByRole('group',{name:'Выбранные блюда'})
 await expect(cards).toHaveCount(2)
 const original=await data(page)
 async function gesture(moving:boolean){
  const title=first.getByRole('heading')
  // Raw CDP touch coordinates do not have Playwright's actionability checks.
  // Reveal the title clear of the fixed bars, then verify its hit target.
  await title.evaluate(element=>element.scrollIntoView({block:'center',inline:'center',behavior:'instant'}))
  await title.click({trial:true})
  if(isMobile){
   // The first native drag and the reveal can leave the scroll-snap rail
   // moving even after actionability's short bounding-box check succeeds.
   // Start the next raw touch only after its actual hit geometry settles.
   await title.evaluate(async element=>{
    const geometry=()=>{
     const rect=element.getBoundingClientRect()
     const values=[rect.x,rect.y,rect.width,rect.height,window.scrollX,window.scrollY,window.visualViewport?.offsetLeft??0,window.visualViewport?.offsetTop??0]
     for(let node:Element|null=element;node;node=node.parentElement)values.push(node.scrollLeft,node.scrollTop)
     return JSON.stringify(values)
    }
    const start=performance.now()
    let previous=geometry(),unchangedSince=start,frames=0
    while(performance.now()-start<5000){
     await new Promise<void>(resolve=>requestAnimationFrame(()=>resolve()))
     const current=geometry(),now=performance.now()
     if(current!==previous){previous=current;unchangedSince=now;frames=0}
     else if(++frames>=4&&now-unchangedSince>=120)return
    }
    throw new Error('Ready-card touch geometry never settled')
   })
  }
  const box=(await title.boundingBox())!,x=box.x+box.width/2,y=box.y+box.height/2
  expect(await title.evaluate((element,point)=>element.contains(document.elementFromPoint(point.x,point.y)),{x,y})).toBe(true)
  const verifyHold=async()=>{
   if(moving){await page.waitForTimeout(560);await expect(panel).toHaveCount(0);return}
   // A delayed notification of an already completed scroll must not cancel a stationary hold.
   await title.evaluate(element=>element.closest('[data-testid="ready-food-card"]')!.parentElement!.dispatchEvent(new Event('scroll')))
   await expect(panel).toContainText('Выбрано: 1')
  }
  if(isMobile){
   // Record actual browser events if the raw touch fails; no synthetic selection.
   await title.evaluate(element=>{
    const card=element.closest('[data-testid="ready-food-card"]')!
    const trace:unknown[]=[]
    let primaryDown=false
    const state=()=>{const offsets:number[][]=[];for(let node:Element|null=card;node;node=node.parentElement)offsets.push([node.scrollLeft,node.scrollTop]);return {offsets,window:[window.scrollX,window.scrollY],selected:card.getAttribute('data-selected')}}
    const controller=new AbortController()
    const diagnostic=window as Window&{readyHoldDiagnostic?:{trace:unknown[];snapshot:()=>unknown;primaryDown:()=>boolean;stop:()=>void}}
    diagnostic.readyHoldDiagnostic?.stop()
    diagnostic.readyHoldDiagnostic={trace,snapshot:state,primaryDown:()=>primaryDown,stop:()=>controller.abort()}
    const record=(event:Event)=>{
     const pointer=event instanceof PointerEvent?{id:event.pointerId,primary:event.isPrimary,button:event.button,xy:[event.clientX,event.clientY],kind:event.pointerType}:null
     if(event.type==='pointerdown'&&event instanceof PointerEvent&&event.isTrusted&&event.isPrimary&&event.pointerType==='touch'&&event.button===0&&event.target instanceof Node&&element.contains(event.target))primaryDown=true
     const target=event.target instanceof Element?event.target.tagName:null
     if(trace.length<100)trace.push({type:event.type,time:performance.now(),target,inCard:event.target instanceof Node&&card.contains(event.target),pointer,trusted:event.isTrusted,...state()})
    }
    for(const type of ['pointerdown','pointermove','pointerup','pointercancel','pointerleave','touchstart','touchmove','touchend','touchcancel','contextmenu','scroll','blur','click'])window.addEventListener(type,record,{capture:true,signal:controller.signal})
   })
   const cdp=await page.context().newCDPSession(page)
   try{
    await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y}]})
    if(moving)await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:x+30,y}]})
    await verifyHold()
    expect(await page.evaluate(()=>(window as Window&{readyHoldDiagnostic?:{primaryDown:()=>boolean}}).readyHoldDiagnostic?.primaryDown())).toBe(true)
   }catch(error){
    const trace=await page.evaluate(()=>{const diagnostic=(window as Window&{readyHoldDiagnostic?:{trace:unknown[];snapshot:()=>unknown}}).readyHoldDiagnostic;return {events:diagnostic?.trace,end:diagnostic?.snapshot()}})
    throw new Error('Actual touch event diagnostic: '+JSON.stringify(trace),{cause:error})
   }finally{
    await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await cdp.detach()
    await page.evaluate(()=>(window as Window&{readyHoldDiagnostic?:{stop:()=>void}}).readyHoldDiagnostic?.stop())
   }
  }else{
   await page.mouse.move(x,y);await page.mouse.down()
   if(moving)await page.mouse.move(x+30,y,{steps:3})
   await verifyHold();await page.mouse.up()
  }
 }
 await gesture(true);await expect(panel).toHaveCount(0)
 await gesture(false);await expect(panel).toContainText('Выбрано: 1')
 await expect(first).toHaveAttribute('data-selected','true')
 const nav=page.getByRole('navigation',{name:'Основная навигация'})
 await nav.getByRole('button',{name:'Продукты',exact:true}).click()
 await expect(panel).toHaveCount(0)
 await nav.getByRole('button',{name:'Рацион',exact:true}).click()
 await expect(first).toHaveAttribute('data-selected','false');await expect(panel).toHaveCount(0)
 expect(await data(page)).toEqual(original)
 await first.focus();await page.keyboard.press('Enter')
 await page.getByRole('button',{name:'Карта',exact:true}).click()
 await expect(panel).toHaveCount(0)
 await page.getByRole('button',{name:'Назад к разделу',exact:true}).click()
 await expect(first).toHaveAttribute('data-selected','false');await expect(panel).toHaveCount(0)
 expect(await data(page)).toEqual(original)
 await first.focus();await page.keyboard.press('Enter')
 await second.scrollIntoViewIfNeeded();await second.getByRole('heading').click()
 await expect(second).toHaveAttribute('data-selected','true');await expect(panel).toContainText('Выбрано: 2')
 await expect(panel).toHaveCSS('position','fixed')
 await expect(panel.getByRole('button',{name:'Съесть',exact:true})).toBeVisible()
 const dockGeometry=await panel.evaluate(element=>{
  const eat=element.querySelector<HTMLButtonElement>('[aria-label="Съесть"]')!,share=element.querySelector<HTMLButtonElement>('[aria-label="Поделиться"]')!
  const e=eat.getBoundingClientRect(),s=share.getBoundingClientRect(),nav=document.querySelector('nav[aria-label="Основная навигация"]')!.getBoundingClientRect()
  return {eatWidth:e.width,eatHeight:e.height,shareWidth:s.width,shareHeight:s.height,vertical:s.bottom<=e.top,rightAligned:Math.abs(e.right-s.right)<1,inside:e.right<=innerWidth&&s.left>=0,aboveNav:e.bottom<=nav.top}
 })
 expect(dockGeometry).toMatchObject({vertical:true,rightAligned:true,inside:true})
 if(isMobile)expect(dockGeometry.aboveNav).toBe(true)
 expect(dockGeometry.eatWidth).toBeGreaterThanOrEqual(56);expect(dockGeometry.eatHeight).toBeGreaterThanOrEqual(56)
 expect(dockGeometry.shareWidth).toBeGreaterThanOrEqual(48);expect(dockGeometry.shareHeight).toBeGreaterThanOrEqual(48)
 expect(dockGeometry.shareWidth).toBeLessThan(dockGeometry.eatWidth)
 await expect(page.getByRole('region',{name:'Готовые блюда'}).getByRole('button',{name:'Съесть',exact:true})).toHaveCount(0)
 await panel.getByRole('button',{name:'Снять выбор'}).click()
 await expect(panel).toHaveCount(0);expect(await data(page)).toEqual(original)
 await first.focus();await page.keyboard.press('Enter');await second.focus();await page.keyboard.press('Enter')
 await expect(panel).toContainText('Выбрано: 2')
 // Keyboard toggle and nested stepper are separate from card selection.
 await second.focus();await page.keyboard.press('Enter');await expect(panel).toContainText('Выбрано: 1')
 await second.focus();await page.keyboard.press('Space');await expect(panel).toContainText('Выбрано: 2')
 await second.getByRole('button',{name:'Больше порций'}).evaluate(element=>element.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'}))
 await second.getByRole('button',{name:'Больше порций'}).click()
 await expect(second.getByTestId('ready-food-portions')).toHaveText('2')
 await expect(second).toHaveAttribute('data-selected','true')
 expect(await data(page)).toEqual(original)
 await panel.getByRole('button',{name:'Поделиться',exact:true}).click()
 const share=page.getByRole('dialog',{name:'Поделиться через QR'})
 await expect(share.getByTestId('share-portions')).toHaveText(['1','2'])
 await share.getByRole('button',{name:'Показать QR'}).click()
 await expect(share.getByRole('button',{name:'Поделился',exact:true})).toBeEnabled()
 expect((await data(page)).cookedBatches).toEqual(original.cookedBatches)
 await share.getByRole('button',{name:'Поделился',exact:true}).click()
 await expect(share).toHaveCount(0)
 await expect(panel).toContainText('Выбрано: 2')
 await expect(panel.getByRole('button',{name:'Съесть',exact:true})).toBeDisabled()
 const shared=await data(page);expect(shared.cookedBatches.map(b=>b.remainingServings)).toEqual([2,1]);expect(shared.mealPlans).toEqual([])
 await second.getByRole('button',{name:'Меньше порций'}).evaluate(element=>element.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'}))
 await second.getByRole('button',{name:'Меньше порций'}).click()
 await panel.getByRole('button',{name:'Съесть',exact:true}).click()
 await expect(panel).toHaveCount(0)
 await expect(page.getByTestId('day-kcal-actual')).toHaveText('240')
 const after=await data(page);expect(after.mealPlans).toHaveLength(2)
 expect(new Set(after.mealPlans.map(m=>(m.consumptionGroup as {id:string}).id)).size).toBe(1)
 expect(after.cookedBatches.map(b=>b.remainingServings)).toEqual([1,0])
 expect(after.stockLots).toEqual(original.stockLots);expect(after.stockOperations).toEqual(original.stockOperations)
 await page.reload()
 await page.getByRole('button',{name:'Отменить группу',exact:true}).first().click()
 await page.getByRole('dialog',{name:'Отменить всю группу употребления?'}).getByRole('button',{name:'Подтвердить отмену'}).click()
 await expect(page.getByTestId('day-kcal-actual')).toHaveText('0')
 const undone=await data(page);expect(undone.mealPlans.every(m=>m.consumptionVoidedAt)).toBe(true)
 expect(undone.cookedBatches).toEqual(shared.cookedBatches)
 expect(undone.stockLots).toEqual(original.stockLots)
 await first.focus();await page.keyboard.press('Enter');await second.focus();await page.keyboard.press('Enter')
 await panel.getByRole('button',{name:'Съесть',exact:true}).click()
 await expect(page.getByTestId('day-kcal-actual')).toHaveText('240')
 await page.getByRole('button',{name:'Отменить',exact:true}).click()
 await expect(page.getByTestId('day-kcal-actual')).toHaveText('0')
 expect((await data(page)).cookedBatches).toEqual(shared.cookedBatches)
 expect((await data(page)).mealPlans.filter(m=>m.consumptionVoidedAt)).toHaveLength(4)
})

test('ready group dock coexists with real minimized operations and keyboard viewport without transparent interception',async({page,isMobile})=>{
 // Dexie binds the native transaction method when opening the DB. Install
 // before navigation; arm only the actual group write after setup.
 await page.addInitScript(()=>{
  const failure={armed:false,attempted:false,wrote:false,aborted:false}
  Object.assign(window,{groupWriteFailure:failure})
  let target:IDBTransaction|undefined
  const original=IDBDatabase.prototype.transaction,put=IDBObjectStore.prototype.put
  IDBDatabase.prototype.transaction=function(names,mode,options){
   const tx=original.call(this,names,mode,options),stores=Array.from(tx.objectStoreNames)
   if(failure.armed&&this.name==='more-food'&&tx.mode==='readwrite'&&stores.includes('mealPlans')&&stores.includes('cookedBatches')&&stores.includes('cookingSeries')){
    failure.armed=false;failure.attempted=true;target=tx
    tx.addEventListener('abort',()=>{failure.aborted=true},{once:true})
   }
   return tx
  }
  IDBObjectStore.prototype.put=function(...args:Parameters<IDBObjectStore['put']>){
   const req=put.apply(this,args)
   if(this.transaction===target&&this.name==='mealPlans'&&args[0]?.consumptionGroup){
    req.addEventListener('success',()=>{failure.wrote=true;this.transaction.abort()},{once:true})
   }
   return req
  }
 })
 await setup(page,isMobile,false,true)
 await page.evaluate(()=>localStorage.setItem('more-food:theme:v1',JSON.stringify({version:1,mode:'dark',start:'20:00',end:'07:00'})))
 await page.reload()
 await page.setViewportSize({width:320,height:850})
 await page.locator('html').evaluate(el=>{el.style.fontSize='200%'})
 await expect(page.locator('html')).toHaveAttribute('data-theme','dark')
 const nav=page.getByRole('navigation',{name:'Основная навигация'})
 await nav.getByRole('button',{name:'Рецепты',exact:true}).click()
 await openNewRecipe(page)
 const draft=page.getByRole('dialog',{name:'Новый рецепт',exact:true})
 await expect(draft).toBeVisible()
 await draft.getByRole('button',{name:'Свернуть',exact:true}).click()
 await expect(draft).not.toBeVisible()
 const operation=page.getByRole('button',{name:'Незавершённые операции: 1'})
 await expect(operation).toBeVisible()
 await nav.getByRole('button',{name:'Рацион',exact:true}).click()
 const first=page.getByTestId('ready-food-card').first(),dock=page.getByRole('group',{name:'Выбранные блюда'})
 await first.focus();await page.keyboard.press('Enter')
 await expect(dock).toBeVisible()
 const eat=dock.getByRole('button',{name:'Съесть',exact:true}),share=dock.getByRole('button',{name:'Поделиться',exact:true})
 await expect.poll(async()=>{const a=await dock.boundingBox(),b=await operation.boundingBox();return Boolean(a&&b&&a.y+a.height<=b.y)}).toBe(true)
 // The final page actions need scroll clearance for both fixed docks, not just OperationFab.
 const main=page.locator('#main-content')
 await expect.poll(()=>main.evaluate(el=>{const dock=document.querySelector('[data-ready-group-fab]')!;return parseFloat(getComputedStyle(el).paddingBlockEnd)>=innerHeight-dock.getBoundingClientRect().top})).toBe(true)
 expect(await dock.evaluate(el=>{
  const root=el.closest('[data-ready-fab-root]')!
  const probe=document.createElement('span');probe.style.backgroundColor='var(--primary)';probe.style.color='var(--on-primary)';root.append(probe)
  const button=el.querySelector('[aria-label="Съесть"]')!
  const matches=getComputedStyle(button,'::before').backgroundColor===getComputedStyle(probe).backgroundColor&&getComputedStyle(button).color===getComputedStyle(probe).color
  probe.remove();return matches&&el.parentElement===root
 })).toBe(true)
 expect(await dock.evaluate(el=>{
  const a=el.querySelector('[aria-label="Съесть"]')!.getBoundingClientRect(),b=el.querySelector('[aria-label="Поделиться"]')!.getBoundingClientRect()
  const x=b.right-b.width/2,y=(a.top+b.bottom)/2
  return !el.contains(document.elementFromPoint(x,y))
 })).toBe(true)
 // A real failed group-write transaction leaves the selection and stock intact,
 // creating a persistent error Notify over the two independent FABs.
 const before=await data(page)
 const failureState=()=>page.evaluate(()=>(window as unknown as {groupWriteFailure:{armed:boolean;attempted:boolean;wrote:boolean;aborted:boolean}}).groupWriteFailure)
 await page.evaluate(()=>{(window as unknown as {groupWriteFailure:{armed:boolean}}).groupWriteFailure.armed=true})
 await eat.click()
 await expect.poll(failureState).toEqual({armed:false,attempted:true,wrote:true,aborted:true})
 const notice=page.locator('[data-notice-id]').filter({hasText:'Не удалось записать приём пищи.'})
 await expect(notice).toBeVisible()
 expect(await data(page)).toEqual(before)
 await expect(dock).toContainText('Выбрано: 1')
 await expect.poll(async()=>{const a=await notice.boundingBox(),b=await dock.boundingBox();return Boolean(a&&b&&a.y+a.height<=b.y)}).toBe(true)
 const oldDock=(await dock.boundingBox())!.y
 const dockGeometryHeight=(await operation.boundingBox())!.height
 await operation.evaluate(el=>{el.style.minBlockSize='100px'})
 await expect.poll(async()=>{const a=await notice.boundingBox(),b=await dock.boundingBox(),c=await operation.boundingBox();return Boolean(a&&b&&c&&b.y<oldDock&&a.y+a.height<=b.y&&b.y+b.height<=c.y)}).toBe(true)
 await operation.evaluate(el=>{el.style.minBlockSize=''})
 await expect.poll(async()=>{const a=await dock.boundingBox(),b=await operation.boundingBox();return Boolean(a&&b&&Math.abs(b.height-dockGeometryHeight)<1&&a.y+a.height<=b.y)}).toBe(true)
 const stackedPadding=await main.evaluate(el=>parseFloat(getComputedStyle(el).paddingBlockEnd))
 const dockReserve=await dock.evaluate(el=>Math.ceil(el.getBoundingClientRect().height)+parseFloat(getComputedStyle(el).rowGap))
 await operation.click()
 const hub=page.getByRole('region',{name:'Незавершённые операции'})
 await expect(hub).toBeVisible();await expect(dock).not.toBeVisible()
 await expect.poll(async()=>Math.abs(stackedPadding-await main.evaluate(el=>parseFloat(getComputedStyle(el).paddingBlockEnd))-dockReserve)).toBeLessThanOrEqual(1)
 await hub.getByRole('button',{name:'Скрыть список операций'}).click()
 await expect(dock).toBeVisible();await expect(dock).toContainText('Выбрано: 1')
 await expect.poll(async()=>Math.abs(await main.evaluate(el=>parseFloat(getComputedStyle(el).paddingBlockEnd))-stackedPadding)).toBeLessThanOrEqual(1)
 // The queue may change between reading visibility and clicking (the
 // other notices have a countdown). Resolve the current accessible control
 // on every action: either dismiss this visible error, or reveal its stack.
 const reveal=page.locator('[data-notification-host]').filter({
  has:notice.and(page.locator('[data-notice-visible=false]')),
 }).getByRole('button',{name:/Показать ещё уведомления/})
 const dismiss=notice.getByRole('button',{name:'Закрыть уведомление'})
 const action=dismiss.or(reveal)
 await expect(async()=>{
  if(await notice.count()===0)return
  // Bound each action to the retry budget so a transient detached
  // control cannot consume the entire browser test timeout.
  await action.click({timeout:1000})
  expect(await notice.count()).toBe(0)
 }).toPass({timeout:5000})
 await expect(notice).toHaveCount(0)
 await page.evaluate(()=>{const viewport=window.visualViewport!;Object.defineProperty(viewport,'height',{configurable:true,get:()=>340});viewport.dispatchEvent(new Event('resize'))})
 await expect.poll(async()=>{const a=await dock.boundingBox(),b=await operation.boundingBox();return Boolean(a&&b&&a.y>=0&&a.y+a.height<=b.y&&b.y+b.height<=341)}).toBe(true)
 await eat.focus();await expect(eat).toBeFocused()
 await share.focus();await expect(share).toBeFocused()
 await page.evaluate(()=>{const viewport=window.visualViewport!;Reflect.deleteProperty(viewport,'height');viewport.dispatchEvent(new Event('resize'))})
 await expect.poll(async()=>{const a=await dock.boundingBox(),b=await operation.boundingBox();return Boolean(a&&b&&a.y+a.height<=b.y&&b.y>340)}).toBe(true)
 await dock.getByRole('button',{name:'Снять выбор'}).click()
 await expect(dock).toHaveCount(0);await expect(operation).toBeVisible()
 await operation.click();await hub.getByRole('button',{name:'Продолжить'}).click()
 await expect(draft).toBeVisible()
})
