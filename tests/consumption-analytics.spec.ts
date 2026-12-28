import {expect,test,type Page} from '@playwright/test'
import {chooseIngredient} from './search-select-helper'

async function readMeals(page:Page){return page.evaluate(()=>new Promise<Record<string,unknown>[]>((resolve,reject)=>{
 const req=indexedDB.open('more-food');req.onerror=()=>reject(req.error);req.onsuccess=()=>{const db=req.result,tx=db.transaction('mealPlans'),all=tx.objectStore('mealPlans').getAll();tx.oncomplete=()=>{db.close();resolve(all.result)};tx.onerror=()=>{db.close();reject(tx.error)}}
}))}

test('confirmed 450ml unknown product is visible as a recorded event, then known same-basis product contributes a partial subtotal',async({page,isMobile})=>{
 test.setTimeout(90000)
 await page.clock.setFixedTime(new Date('2026-12-28T12:00:00Z'))
 if(isMobile)await page.setViewportSize({width:320,height:760})
 await page.goto('./');await expect(page.getByRole('button',{name:'Открыть сканер'})).toBeEnabled()
 await page.evaluate(()=>new Promise<void>((resolve,reject)=>{
  const req=indexedDB.open('more-food');req.onerror=()=>reject(req.error);req.onsuccess=()=>{const db=req.result,tx=db.transaction(['ingredients','products'],'readwrite')
   tx.objectStore('ingredients').add({id:'synthetic-beverage',name:'Напиток учебный',nameNormalized:'напиток учебный',aliases:[],baseUnit:'ml',source:'manual'})
   for(const [id,name,basis] of [['bad-basis','Напиток неизвестный','per100g'],['same-basis','Напиток известный','per100ml']])tx.objectStore('products').add({id,name,ingredientId:'synthetic-beverage',source:'manual',purchaseMode:'packaged',packageUnit:'ml',packageQty:450000,updatedAt:'2026-12-28T12:00:00Z',nutrition:{basis,kcal:40,proteinG:0,fatG:null,carbsG:10}})
   tx.oncomplete=()=>{db.close();resolve()};tx.onerror=()=>{db.close();reject(tx.error)}
  }
 }))
 await page.reload();if(isMobile)await page.addStyleTag({content:'html{font-size:200%}'})
 const go=(name:string)=>page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name,exact:true}).click()
 await go('Закупки')
 for(const name of ['Напиток неизвестный','Напиток известный']){
  await page.getByRole('button',{name:'Добавить покупку'}).click()
  const purchase=page.getByRole('dialog',{name:'Фактическая покупка'})
  await chooseIngredient(purchase,'Товар',name)
  await expect(purchase.getByLabel(/^Количество/)).toHaveValue('450')
  if(name==='Напиток известный')await purchase.getByLabel(/^Количество/).fill('900')
  await purchase.getByRole('button',{name:'Подтвердить покупку'}).click()
  await expect(purchase).toHaveCount(0)
 }
 async function eat(name:string,known:boolean,future?:string){
  await go('Рацион')
  await page.getByRole('button',{name:'Запланировать съесть',exact:true}).click()
  const form=page.getByRole('dialog',{name:'Запланировать употребление'})
  await form.getByRole('button',{name:'Товар из запасов'}).click()
  if(future)await form.getByLabel('Дата',{exact:true}).fill(future)
  await form.getByRole('combobox',{name:'Партия товара',exact:true}).click()
  await form.getByRole('combobox',{name:'Партия товара',exact:true}).fill(name)
  await form.getByRole('option',{name:new RegExp(name)}).click()
  await form.getByLabel(/Количество товара/).fill('450')
  const preview=form.getByRole('region',{name:'КБЖУ выбранного количества'})
  await expect(preview).toContainText(known?'ккал: 180':'КБЖУ неизвестны')
  if(!known)await expect(preview).toContainText('100 мл или укажите подтверждённую плотность')
  await form.getByRole('button',{name:'Добавить употребление товара'}).click()
  await expect(form).toHaveCount(0)
  if(future)return
  await page.getByRole('region',{name:'Блюда выбранной даты'}).getByRole('listitem').filter({hasText:name}).getByRole('button',{name:'Съедено',exact:true}).click()
  await expect(page.getByRole('region',{name:'Блюда выбранной даты'}).getByRole('listitem').filter({hasText:name})).toContainText('Съедено')
 }
 await eat('Напиток неизвестный',false)
 const before=await readMeals(page)
 expect(before).toHaveLength(1);expect(before[0]).toMatchObject({status:'cooked',actualDate:'2026-12-28',snapshot:{perServing:{kcal:{known:0,status:'unknown'}}}})
 await go('Графики')
 const daily=page.getByRole('region',{name:'Калории по дням',exact:true}),marker=daily.getByRole('region',{name:'Записи с неизвестными значениями'}).getByRole('button',{name:/28\.12.*Факт.*записей: 1/})
 await expect(marker).toBeVisible();await marker.click()
 await expect(daily.locator('dl')).toContainText('Неизвестно');await expect(daily.locator('dl')).toContainText('Записей: 1')
 const day=page.getByRole('region',{name:'Подробности выбранного дня'})
 await expect(day).toContainText('Фактических употреблений: 1');await expect(day).toContainText('Напиток неизвестный');await expect(day).toContainText('450 мл');await expect(day).toContainText('Проверьте значения на 100 мл')
 expect(await readMeals(page)).toEqual(before)
 await eat('Напиток известный',true)
 await expect(page.getByTestId('day-kcal-actual')).toHaveText('180 + ?')
 await expect(page.getByTestId('day-kcal-center')).toHaveText('?')
 await expect(page.getByTestId('day-ration-dashboard')).toContainText('КБЖУ неполные')
 await go('Графики')
 await expect(daily.locator('dl')).toContainText('180 · часть')
 await expect(daily.locator('dl')).toContainText('Записей: 2')
 await expect(daily.getByRole('region',{name:'Записи с неизвестными значениями'})).toHaveCount(0)
 await expect(day).toContainText('Фактических употреблений: 2')
 await expect(day).toContainText('Факт: 180 ккал + ?')
 const after=await readMeals(page);expect(after).toHaveLength(2);expect(after.find(m=>m.id===before[0]?.id)).toEqual(before[0])
 await eat('Напиток известный',true,'2026-12-30')
 await go('Графики');await page.getByRole('button',{name:'Неделя',exact:true}).click();await page.getByRole('button',{name:'Месяц',exact:true}).click()
 const mainDate=daily.getByRole('combobox',{name:'Дата / период'}),multi=page.getByRole('region',{name:'КБЖУ по дням',exact:true}).getByRole('combobox',{name:'Дата / период'}),heat=page.getByRole('region',{name:'Фактические калории, ккал'}).getByRole('combobox',{name:'Дата',exact:true})
 await expect(mainDate).toHaveValue('27');await expect(multi).toHaveValue('27');await expect(heat).toHaveValue('27')
 await expect(day).toContainText('Фактических употреблений: 2')
 await multi.selectOption({label:'30.12'});await expect(mainDate).toHaveValue('29');await expect(heat).toHaveValue('29')
 await expect(day).toContainText('Фактических употреблений: 0')
 await heat.selectOption({label:'28.12.2026'});await expect(mainDate).toHaveValue('27');await expect(multi).toHaveValue('27')
 await expect(day).toContainText('Фактических употреблений: 2')
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+1)).toBe(true)
})

test('explicit historical correction preserves actual quantity, frozen plan and journal, updates only actual graphs',async({page,isMobile})=>{
 test.setTimeout(90000)
 await page.clock.setFixedTime(new Date('2026-12-28T12:00:00Z'))
 if(isMobile)await page.setViewportSize({width:320,height:760})
 await page.goto('./');await expect(page.getByRole('button',{name:'Открыть сканер'})).toBeEnabled()
 await page.evaluate(()=>new Promise<void>((resolve,reject)=>{
  const req=indexedDB.open('more-food');req.onerror=()=>reject(req.error);req.onsuccess=()=>{const db=req.result,tx=db.transaction(['ingredients','products','mealPlans'],'readwrite')
   tx.objectStore('ingredients').add({id:'correction-ing',name:'Напиток для уточнения',nameNormalized:'напиток для уточнения',aliases:[],baseUnit:'ml',source:'manual',defaultNutrition:{basis:'per100ml',kcal:null,proteinG:null,fatG:2,carbsG:null}})
   tx.objectStore('products').add({id:'correction-product',name:'Напиток точный',ingredientId:'correction-ing',source:'manual',purchaseMode:'packaged',packageUnit:'ml',packageQty:450000,updatedAt:'2026-12-28T12:00:00.000Z',nutrition:{basis:'per100ml',kcal:40,proteinG:5,fatG:null,carbsG:null}})
   const unknown={known:0,status:'unknown',estimated:false,knownItems:0,missingItems:1}
   tx.objectStore('mealPlans').add({id:'correction-eat',date:'2026-12-28',actualDate:'2026-12-28',status:'cooked',cookServings:0,eatServings:1,fromOutsideStock:true,
    snapshot:{title:'Напиток точный',servings:1,items:[{ingredientId:'correction-ing',productId:'correction-product',normalizedQty:450000,normalizedUnit:'ml'}],perServing:{kcal:unknown,proteinG:{known:0,status:'complete',estimated:false,knownItems:1,missingItems:0},fatG:unknown,carbsG:unknown}}})
   tx.oncomplete=()=>{db.close();resolve()};tx.onerror=()=>{db.close();reject(tx.error)}
  }
 }))
 await page.reload();if(isMobile)await page.addStyleTag({content:'html{font-size:200%}'})
 const go=(name:string)=>page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name,exact:true}).click()
 const before=await readMeals(page)
 await go('Графики')
 const day=page.getByRole('region',{name:'Подробности выбранного дня'}),event=day.getByRole('listitem').filter({hasText:'Напиток точный'})
 await expect(day).toContainText('Факт: Неизвестно')
 await event.getByRole('button',{name:'Уточнить КБЖУ'}).click();const modal=page.getByRole('dialog',{name:'Уточнение КБЖУ факта'})
 await expect(modal).toContainText('450 мл');await expect(modal).toContainText('Станет: 180');await expect(modal).toContainText('Станет: ≈ 9');await expect(modal).toContainText('По ингредиенту (оценка)')
 await expect(modal.getByRole('button',{name:'Применить уточнение'})).toBeEnabled()
 await modal.getByRole('button',{name:'Отмена',exact:true}).click();await expect(modal).toHaveCount(0);expect(await readMeals(page)).toEqual(before)
 await event.getByRole('button',{name:'Уточнить КБЖУ'}).click();await expect(modal.getByRole('button',{name:'Применить уточнение'})).toBeEnabled()
 expect(await modal.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true)
 await modal.getByRole('button',{name:'Применить уточнение'}).click();await expect(modal).toHaveCount(0)
 await expect(day).toContainText('Факт: 180 ккал');await expect(day).toContainText('Факт: ≈ 9 г')
 const after=await readMeals(page);expect(after).toHaveLength(1);expect(after[0]?.snapshot).toEqual(before[0]?.snapshot);expect(after[0]).toMatchObject({actualNutritionCorrection:{context:{quantity:450000,unit:'ml'},entries:[{nutrient:'kcal',valuePer100:40},{nutrient:'fatG',valuePer100:2}]}})
 await go('Рацион')
 const row=page.getByRole('region',{name:'Блюда выбранной даты'});await expect(row).toContainText('Факт: ккал: 180');await expect(row).toContainText('450 мл');await expect(page.getByTestId('day-kcal-actual')).toContainText('180')
 await page.reload();await go('Графики');await expect(day).toContainText('Факт: 180 ккал');expect(await readMeals(page)).toEqual(after)
 await event.getByRole('button',{name:'Уточнить КБЖУ'}).click();await expect(modal.getByRole('region',{name:'История уточнений'})).toBeVisible();await expect(modal.getByRole('button',{name:'Применить уточнение'})).toBeDisabled();await modal.getByRole('button',{name:'Отмена',exact:true}).click()
 expect(await readMeals(page)).toEqual(after)
})
