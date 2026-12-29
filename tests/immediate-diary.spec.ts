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
async function setup(page:Page,isMobile:boolean){
 await page.clock.setFixedTime(new Date('2026-12-29T13:45:00Z')) // 18:45 local
 await page.goto('./');await expect(page.getByTestId('day-kcal-actual')).toHaveText('0')
 if(isMobile){await page.setViewportSize({width:320,height:760});await page.addStyleTag({content:'html{font-size:200%}'})}
 await page.evaluate(({today,yesterday,stamp,snapshot})=>new Promise<void>((resolve,reject)=>{
  const req=indexedDB.open('more-food');req.onerror=()=>reject(req.error);req.onsuccess=()=>{
   const db=req.result,tx=db.transaction(['ingredients','products','stockLots','cookedBatches','venues','recipes'],'readwrite')
   tx.objectStore('ingredients').add({id:'diary-beverage',name:'Напиток для дневника',nameNormalized:'напиток для дневника',aliases:[],baseUnit:'ml',source:'manual'})
   tx.objectStore('products').add({id:'diary-drink',name:'Напиток тестовый',ingredientId:'diary-beverage',source:'manual',purchaseMode:'packaged',packageUnit:'ml',packageQty:500000,updatedAt:stamp,nutrition:{basis:'per100ml',kcal:40,proteinG:0,fatG:0,carbsG:10}})
   tx.objectStore('stockLots').add({id:'diary-lot',productId:'diary-drink',unit:'ml',initialQty:500000,remainingQty:500000,purchasedOn:yesterday,expiresOn:today,state:'active'})
   tx.objectStore('cookedBatches').add({id:'diary-batch',recipeId:'diary-batch',sharedFrom:'test-transfer',snapshot,producedServings:2,remainingServings:2,cookedDate:yesterday,expiresOn:'2026-12-30'})
   tx.objectStore('venues').add({id:'diary-cafe',name:'Кафе тест',nameNormalized:'кафе тест',kind:'cafe',source:'manual',favorite:false,lat:56,lng:60,createdAt:stamp,updatedAt:stamp})
   tx.objectStore('recipes').add({id:'diary-cafe-dish',sourceKind:'restaurant',venueId:'diary-cafe',title:'Суп в кафе',servings:1,compositionReviewed:false,menuNutrition:{basis:'perServing',source:'printed',kcal:200,proteinG:10,fatG:2,carbsG:10},createdAt:stamp,updatedAt:stamp})
   tx.oncomplete=()=>{db.close();resolve()};tx.onerror=()=>{db.close();reject(tx.error)}
  }
 }),{today,yesterday,stamp,snapshot})
 await page.reload();if(isMobile)await page.addStyleTag({content:'html{font-size:200%}'})
}
async function openActual(page:Page){
 await page.getByRole('button',{name:'Добавить употребление',exact:true}).click()
 const dialog=page.getByRole('dialog',{name:'Добавить употребление',exact:true});await expect(dialog).toBeVisible();return dialog
}
test('add intake debits exact free stock immediately, records date and time once and keeps explicit plan separate',async({page,isMobile})=>{
 await setup(page,isMobile)
 // The separately labelled planning action still reserves without debit.
 await page.getByRole('button',{name:'Запланировать съесть',exact:true}).click()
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
 const planTrigger=page.getByRole('button',{name:'Запланировать съесть',exact:true})
 await planTrigger.click()
 const plan=page.getByRole('dialog',{name:'Запланировать употребление',exact:true})
 await plan.getByRole('button',{name:'Готовое блюдо'}).click()
 await plan.getByLabel('Дата',{exact:true}).fill('2026-12-30')
 await plan.getByRole('combobox',{name:'Партия',exact:true}).click();await plan.getByRole('option',{name:/Готовое тестовое блюдо/}).click()
 await plan.getByLabel('Порций').fill('0.5')
 await plan.getByRole('button',{name:'Запланировать употребление',exact:true}).click();await expect(plan).toHaveCount(0)
 await expect(page.getByRole('button',{name:'Добавить употребление',exact:true})).toBeDisabled()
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
 const date=page.getByRole('region',{name:'Калории по дням'}).getByRole('combobox',{name:'Дата / период'});await date.selectOption({label:'28.12'})
 await expect(page.getByRole('region',{name:'Подробности выбранного дня'})).toContainText('Записей в дневнике: 2')
 expect(await data(page)).toEqual(final)
})
