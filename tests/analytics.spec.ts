import {selectPlannedAction} from './planned-meal-menu-helper'
import {openPlannedEating} from './meal-action-helper'
import {openNewRecipe} from './recipe-header-helper'
import {expect,test,type Page} from '@playwright/test'

test.beforeEach(async({page})=>{await page.addInitScript(()=>{if(!localStorage.getItem('more-food:theme:v1'))localStorage.setItem('more-food:theme:v1',JSON.stringify({version:1,mode:'light',start:'20:00',end:'07:00'}))})})
import type {MealPlanRecord,PlanSnapshot} from '../src/infrastructure/planning/types'
import type {NutrientTotal} from '../src/domain/nutrition'
import {chooseIngredient,chooseRecipe} from './search-select-helper'

const go=(page:Page,name:string)=>page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name,exact:true}).click()
const total=(value:number|null,estimated=false):NutrientTotal=>value===null?{known:0,knownItems:0,missingItems:1,status:'unknown',estimated:false}:{known:value,knownItems:1,missingItems:0,status:'complete',estimated}
function snapshot(title:string,kcal:number|null,protein:number|null,fat:number|null,carbs:number|null,estimated=false):PlanSnapshot{
  return {title,servings:1,items:[],perServing:{kcal:total(kcal),proteinG:total(protein,estimated),fatG:total(fat),carbsG:total(carbs)}}
}
function recipe(id:string,date:string,status:MealPlanRecord['status'],snap:PlanSnapshot,eatServings=1,actualDate?:string,slot?:string,cookOverride?:number):MealPlanRecord{
  return {id,recipeId:'test-'+id,batchId:id,date,status,snapshot:snap,cookServings:cookOverride??(status==='cooked'?eatServings||2:eatServings===0?2:0),eatServings,actualDate,slot}
}
// Synthetic frozen history deliberately needs no current catalogue or recipe
// data. Analytics must never recalculate it from today's products.
const fixture:MealPlanRecord[]=[
  recipe('shift','2026-03-01','cooked',{...snapshot('Блюдо с перенесённым фактом',120,10,4,12),category:'breakfast'},2,'2026-03-02','Завтрак'),
  recipe('skip','2026-03-03','skipped',snapshot('Пропущенное блюдо',120,10,4,12)),
  recipe('future','2026-03-20','planned',snapshot('Будущее блюдо',120,10,4,12)),
  {id:'zero',date:'2026-03-04',status:'cooked',actualDate:'2026-03-04',cookServings:0,eatServings:1,slot:'Напиток',snapshot:snapshot('Нулевая вода',0,0,0,0),directProduct:{lotId:'test-lot',productId:'test-water',ingredientId:'test-water',unit:'ml',quantity:250000}},
  recipe('unknown','2026-03-05','cooked',snapshot('Блюдо с неизвестной энергией',null,5,null,8,true),1,'2026-03-05'),
  recipe('prior','2026-02-15','cooked',snapshot('Прошлый период',100,5,2,10),1,'2026-02-15'),
  recipe('cook-only','2026-03-10','planned',snapshot('Только приготовление',200,15,10,15),0),
  // A pending legacy combined cook must not count as an eating plan.
  recipe('legacy-cook','2026-03-11','planned',snapshot('Старый план готовки',300,15,10,15),1,undefined,undefined,2),

]
async function seed(page:Page,rows:MealPlanRecord[]){
  await page.evaluate(rows=>new Promise<void>((resolve,reject)=>{
    const req=indexedDB.open('more-food');req.onerror=()=>reject(req.error)
    req.onsuccess=()=>{
      const db=req.result,tx=db.transaction('mealPlans','readwrite'),table=tx.objectStore('mealPlans')
      for(const row of rows)table.add(row)
      tx.oncomplete=()=>{db.close();resolve()}
      tx.onerror=()=>{db.close();reject(tx.error)}
    }
  }),rows)
}
async function data(page:Page){
  return page.evaluate(()=>new Promise<unknown>((resolve,reject)=>{
    const req=indexedDB.open('more-food');req.onerror=()=>reject(req.error)
    req.onsuccess=()=>{
      const db=req.result,names=['mealPlans','ingredients','products','recipes','stockLots','stockOperations','cookedBatches'],tx=db.transaction(names,'readonly'),all=names.map(name=>[name,tx.objectStore(name).getAll()] as const)
      tx.oncomplete=()=>{db.close();resolve(Object.fromEntries(all.map(([name,rows])=>[name,rows.result])))}
      tx.onerror=()=>{db.close();reject(tx.error)}
    }
  }))
}
async function open(page:Page){
  await page.clock.setFixedTime(new Date('2026-03-15T10:00:00Z'))
  await page.goto('./')
  await expect(page.getByRole('region',{name:'Дневной прогресс КБЖУ',exact:true})).toBeVisible()
}
const root=(page:Page)=>page.getByRole('region',{name:'Графики рациона',exact:true})
async function chooseCustom(page:Page,start:string,end:string){
  await root(page).getByRole('button',{name:'Свой период',exact:true}).click()
  await root(page).getByLabel('С даты').fill(start)
  await root(page).getByLabel('По дату').fill(end)
  await root(page).getByRole('button',{name:'Применить',exact:true}).click()
}
async function noOverflow(page:Page){
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+1)).toBe(true)
  expect(await root(page).evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true)
}
test('analytics empty state, inclusive valid custom range, invalid range keeps prior result and no writes',async({page,isMobile})=>{
  if(isMobile)await page.setViewportSize({width:320,height:760})
  await open(page)
  if(isMobile)await page.addStyleTag({content:'html{font-size:200%}'})
  const before=await data(page)
  await go(page,'Графики')
  await expect(page.getByRole('heading',{name:'Графики',exact:true})).toBeVisible()
  await expect(root(page).getByText('Пока нет данных')).toBeVisible()
  await expect(root(page).getByRole('region',{name:'Итоги КБЖУ'}).getByRole('region',{name:'Энергия'})).toContainText('Нет записей')
  await root(page).getByRole('button',{name:'Неделя',exact:true}).click()
  await expect(root(page).getByText('7 дн.',{exact:true})).toBeVisible()
  await root(page).getByRole('button',{name:'90 дней',exact:true}).click()
  await expect(root(page).getByText('90 дн.',{exact:true})).toBeVisible()
  await chooseCustom(page,'2026-03-02','2026-03-02')
  await expect(root(page).getByText('1 дн.',{exact:true})).toBeVisible()
  await chooseCustom(page,'2026-03-05','2026-03-01')
  await expect(root(page).getByRole('alert')).toContainText('Начало не позже окончания')
  await expect(root(page).getByText('1 дн.',{exact:true})).toBeVisible()
  await chooseCustom(page,'2025-01-01','2026-03-15')
  await expect(root(page).getByRole('alert')).toContainText('366 дней')
  await expect(root(page).getByText('1 дн.',{exact:true})).toBeVisible()
  await noOverflow(page)
  expect(await data(page)).toEqual(before)
})

test('frozen analytics distinguishes partial, unknown, zero and empty; actual date, previous comparison and macro detail',async({page,context,isMobile},info)=>{
  test.setTimeout(90000)
  if(isMobile)await page.setViewportSize({width:390,height:844})
  await open(page)
  await expect(page.getByTestId('pwa-status')).toContainText('Офлайн-доступ готов',{timeout:30000})
  await seed(page,fixture)
  // Raw IndexedDB fixtures bypass Dexie's live query invalidation. A cold
  // document reads the committed synthetic history (real writes tested below).
  await page.reload()
  await expect(page.getByRole('region',{name:'Дневной прогресс КБЖУ',exact:true})).toBeVisible()
  const before=await data(page)
  await go(page,'Графики')
  const view=root(page),summary=view.getByRole('region',{name:'Итоги КБЖУ'})
  const kcal=summary.getByRole('region',{name:'Энергия',exact:true})
  await expect(kcal).toContainText('240 ккал + ?')
  await expect(kcal).toContainText('Норма не задана')
  await expect(kcal).not.toContainText('Дней с полными записями')
  expect(await summary.locator('[class*=metrics]').evaluate(el=>getComputedStyle(el).gridTemplateColumns.split(' ').length)).toBe(2)
  await summary.getByText('Сравнение с предыдущим периодом',{exact:true}).click()
  await expect(summary).toContainText('Сейчас: 120 ккал · полных дней: 2')
  await expect(summary).toContainText('Раньше: 100 ккал · полных дней: 1')
  await expect(summary).toContainText('Разница: +20 ккал (+20%)')
  const daily=view.getByRole('region',{name:'Калории по дням',exact:true})
  await expect(daily.locator('[data-local-chart] svg')).toBeVisible()
  // Sparse known actual points must remain visible even when axis labels are skipped.
  await expect.poll(()=>daily.locator('svg [fill="#2d7a40"], svg [stroke="#2d7a40"]').count()).toBeGreaterThan(0)
  await daily.getByText('Данные: Калории по дням',{exact:true}).click()
  const table=daily.getByRole('table')
  await expect(table.getByRole('row',{name:/02\.03/})).toContainText('240')
  await expect(table.getByRole('row',{name:/04\.03/})).toContainText('0')
  await expect(table.getByRole('row',{name:/05\.03/})).toContainText('Неизвестно')
  await expect(table.getByRole('row',{name:/06\.03/})).toContainText('Нет записей')
  await daily.getByText('Данные: Калории по дням',{exact:true}).click()
  const heatmap=view.getByRole('region',{name:'Калории из дневника, ккал',exact:true})
  await heatmap.getByRole('combobox',{name:'Дата',exact:true}).selectOption({label:'2 марта'})
  const details=view.getByRole('region',{name:'Подробности выбранного дня'})
  await expect(details).toContainText('Блюдо с перенесённым фактом')
  await expect(details).toContainText('По плану: 01.03 · факт: 02.03')
  await expect(details).toContainText('Факт: 240 ккал')
  await heatmap.getByRole('combobox',{name:'Дата',exact:true}).selectOption('5')
  await expect(heatmap.getByRole('combobox',{name:'Дата',exact:true})).toHaveValue('5')
  await expect(details).toContainText('На эту дату нет событий.')
  await expect(daily.getByRole('combobox',{name:'Дата / период',exact:true})).toHaveValue('5')
  await expect(view.getByRole('region',{name:'КБЖУ по дням',exact:true}).getByRole('combobox',{name:'Дата / период',exact:true})).toHaveValue('5')
  await heatmap.getByRole('combobox',{name:'Дата',exact:true}).selectOption({label:'11 марта'})
  await expect(details).toContainText('Старый план готовки')
  await expect(details.getByText('Приготовление без употребления',{exact:true})).toBeVisible()
  await expect(details).toContainText('План: Норма не задана')
  await chooseCustom(page,'2025-03-02','2026-03-02')
  const annual=view.getByRole('region',{name:'Калории по дням',exact:true}).getByRole('combobox',{name:'Дата / период',exact:true})
  await expect(annual.locator('option')).toHaveCount(366)
  await expect(annual.getByRole('option',{name:'2 марта 2025',exact:true})).toHaveCount(1)
  await expect(annual.getByRole('option',{name:'2 марта 2026',exact:true})).toHaveCount(1)
  await annual.selectOption({label:'2 марта 2026'})
  await expect(annual).toHaveValue('365')
  await root(page).getByRole('button',{name:'Месяц',exact:true}).click()
  // Returning to the month focuses the latest recorded actual, not a future empty day.
  await expect(daily.getByRole('combobox',{name:'Дата / период',exact:true})).toHaveValue('4')
  await expect(daily.getByRole('region',{name:'Записи с неизвестными значениями'}).getByRole('button',{name:/5 марта.*Факт.*записей: 1/})).toBeVisible()

  const metric=view.getByRole('group',{name:'Линии КБЖУ'})
  await expect(metric.getByRole('checkbox')).toHaveCount(4)
  const unified=view.getByRole('region',{name:'КБЖУ по дням',exact:true})
  await expect(unified.locator('[data-local-chart] svg')).toBeVisible()
  await metric.getByRole('checkbox',{name:'Жиры, г'}).uncheck()
  await expect(metric.getByRole('checkbox',{name:'Жиры, г'})).not.toBeChecked()
  await view.getByRole('group',{name:'Данные динамики'}).getByRole('button',{name:'План',exact:true}).click()
  await expect(unified.locator('dl')).toContainText('Норма не задана')
  await view.getByRole('button',{name:'Среднее 7 дней',exact:true}).click()
  await expect(unified.locator('dl')).toContainText('Норма не задана')
  await expect(view.getByRole('region',{name:'КБЖУ по дням',exact:true})).toBeVisible()
  const completion=view.getByRole('region',{name:'Запланированные приёмы пищи'})
  await expect(completion).toContainText('60% подтверждено')
  await expect(completion.getByText('Запланировано',{exact:true}).locator('..')).toContainText('5')
  await expect(completion.getByText('Пропущено',{exact:true}).locator('..')).toContainText('1')
  const top=view.getByRole('region',{name:'Продукты и блюда'})
  await expect(top).toContainText('Блюдо: Блюдо с перенесённым фактом')
  await expect(top).toContainText('Товар: Нулевая вода')
  await top.getByText('Все съеденные блюда и товары (3)').click()
  await expect(top.getByText('Блюдо с неизвестной энергией',{exact:true}).locator('..')).toContainText('Неизвестно')
  const macro=view.getByRole('region',{name:'Соотношение БЖУ'})
  await expect(macro).toContainText('Доли недоступны')
  await daily.screenshot({path:info.outputPath('analytics-daily-'+(isMobile?'390':'desktop')+'.png')})
  await chooseCustom(page,'2026-03-02','2026-03-04')
  await expect(macro).toContainText('≈ 248 ккал по формуле 4/9/4')
  await expect(macro.getByRole('region',{name:'Соотношение энергии из макронутриентов'})).toBeVisible()
  await macro.screenshot({path:info.outputPath('analytics-macro-'+(isMobile?'390':'desktop')+'.png')})
  if(isMobile){await page.setViewportSize({width:320,height:760});await page.addStyleTag({content:'html{font-size:200%}'})}
  await noOverflow(page)
  await page.screenshot({path:info.outputPath('analytics-chart-'+(isMobile?'320-200':'desktop')+'.png')})
  await expect(page.getByTestId('pwa-status')).toContainText('Офлайн-доступ готов',{timeout:30000})
  await context.setOffline(true)
  try{
    await page.reload()
    await go(page,'Графики')
    await expect(root(page).getByRole('region',{name:'Итоги КБЖУ'}).getByRole('region',{name:'Энергия',exact:true})).toContainText('240 ккал + ?')
    await expect(root(page).getByRole('region',{name:'КБЖУ по дням',exact:true}).locator('[data-local-chart] svg')).toBeVisible()
    expect(await data(page)).toEqual(before)
  }finally{await context.setOffline(false)}
})

test('analytics live updates from a real scheduled recipe and keeps skipped intent without inventing actual calories',async({page})=>{
  await open(page)
  await go(page,'Графики')
  await expect(root(page).getByText('Пока нет данных')).toBeVisible()
  await go(page,'Рецепты')
  await openNewRecipe(page)
  const recipeEditor=page.getByRole('dialog',{name:'Новый рецепт',exact:true})
  await recipeEditor.getByLabel('Название рецепта').fill('Аналитика живая')
  await recipeEditor.getByLabel('Порции').fill('1')
  await chooseIngredient(recipeEditor,'Ингредиент 1','Гречневая крупа сухая')
  await recipeEditor.getByLabel('Количество 1').fill('100')
  await recipeEditor.getByRole('button',{name:'Сохранить рецепт'}).click()
  await expect(recipeEditor).toHaveCount(0)
  const dismiss=async()=>{const close=page.getByRole('button',{name:'Закрыть уведомление'});while(await close.count())await close.first().click()}
  await dismiss()
  await go(page,'Рацион')
  await page.getByRole('button',{name:'Запланировать приготовление'}).click()
  const composer=page.getByRole('dialog',{name:'Новое приготовление',exact:true})
  await chooseRecipe(composer,'Рецепт','Аналитика живая')
  await composer.getByRole('button',{name:'Добавить приготовление'}).click()
  await expect(composer).toHaveCount(0)
  await dismiss()
  await openPlannedEating(page)
  const eating=page.getByRole('dialog',{name:'Запланировать употребление'})
  await eating.getByRole('combobox',{name:'Партия',exact:true}).click()
  await eating.getByRole('option',{name:/Аналитика живая/}).click()
  await eating.getByRole('button',{name:'Запланировать употребление',exact:true}).click()
  await expect(eating).toHaveCount(0)
  await dismiss();await go(page,'Графики')
  const view=root(page)
  const energy=view.getByRole('region',{name:'Итоги КБЖУ'}).getByRole('region',{name:'Энергия',exact:true})
  await expect(energy.getByText('Нет записей',{exact:true})).toBeVisible()
  await expect(energy).toContainText('Норма не задана')
  const completion=view.getByRole('region',{name:'Запланированные приёмы пищи'})
  await expect(completion.getByText('Ожидают',{exact:true}).locator('..')).toContainText('1')
  await go(page,'Рацион')
  await selectPlannedAction(page.getByRole('listitem').filter({has:page.getByRole('button',{name:'Съедено',exact:true})}),'Пропустить')
  await dismiss();await go(page,'Графики')
  await expect(completion.getByText('Пропущено',{exact:true}).locator('..')).toContainText('1')
  await expect(completion.getByText('Ожидают',{exact:true}).locator('..')).toContainText('0')
  await expect(energy.getByText('Нет записей',{exact:true})).toBeVisible()
  await expect(energy).toContainText('Норма не задана')
})

test('popular products follow confirmed product IDs by catalogue category without writes',async({page})=>{
  await open(page)
  await page.evaluate(()=>new Promise<void>((resolve,reject)=>{
    const req=indexedDB.open('more-food');req.onerror=()=>reject(req.error)
    req.onsuccess=()=>{
      const db=req.result,tx=db.transaction(['ingredients','products'],'readwrite')
      tx.objectStore('ingredients').add({id:'test-water',name:'Синтетическая вода',nameNormalized:'синтетическая вода',aliases:[],category:'Напитки',baseUnit:'ml',source:'manual'})
      tx.objectStore('products').add({id:'test-water',ingredientId:'test-water',name:'Синтетическая вода',purchaseMode:'packaged',packageQty:250000,packageUnit:'ml',source:'manual',updatedAt:'2026-03-01'})
      tx.oncomplete=()=>{db.close();resolve()};tx.onerror=()=>{db.close();reject(tx.error)}
    }
  }))
  await seed(page,fixture);await page.reload();await go(page,'Графики')
  const before=await data(page)
  const popularity=root(page).getByRole('region',{name:'Популярные товары по категориям'})
  const category=popularity.getByRole('region',{name:'Напитки',exact:true})
  await expect(category).toBeVisible()
  await expect(category.locator('[data-local-chart] svg')).toBeVisible()
  await category.getByText('Данные: Напитки').click()
  await expect(category.getByRole('row',{name:'Синтетическая вода'})).toContainText('1')
  expect(await data(page)).toEqual(before)
})

test('real chart tooltip formats floating-point values in Russian without changing frozen nutrition',async({page,isMobile})=>{
 await open(page)
 if(isMobile)await page.setViewportSize({width:390,height:844})
 await seed(page,[recipe('precision','2026-03-15','cooked',snapshot('Десятичный пример',313.84999999999997,0,null,7.5))])
 await page.reload();const before=await data(page);await go(page,'Графики')
 await chooseCustom(page,'2026-03-15','2026-03-15')
 const trend=root(page).getByRole('region',{name:'Калории по дням',exact:true})
 await expect(trend.locator('dl')).toContainText('313,85')
 const plot=trend.locator('[data-local-chart]')
 await expect(plot.locator('svg')).toBeVisible();await plot.scrollIntoViewIfNeeded()
 const box=await plot.boundingBox();if(!box)throw new Error('Graph missing')
 await page.mouse.move(box.x+box.width/2,box.y+box.height/2)
 await expect(plot.locator('svg').getByText('313,85',{exact:true})).toBeVisible()
 await expect(plot.locator('svg').getByText('15 марта 2026',{exact:true})).toBeVisible()
 await expect(plot.locator('svg').getByText('313.84999999999997',{exact:true})).toHaveCount(0)
 expect(await data(page)).toEqual(before)
})

test('analytics help, stable heatmap, compact scrollable tables and weekday ordering',async({page,isMobile})=>{
  test.setTimeout(90000)
  if(isMobile)await page.setViewportSize({width:390,height:844})
  await open(page);await seed(page,fixture);await page.reload()
  const before=await data(page);await go(page,'Графики')
  const view=root(page)
  const help=view.getByRole('button',{name:'КБЖУ за период — пояснение',exact:true})
  const note=view.getByRole('note',{name:'КБЖУ за период — пояснение',exact:true})
  await expect(note).toBeHidden();await help.click();await expect(note).toBeVisible()
  await expect(note).toContainText('Приготовленное, но не съеденное блюдо не учитывается в КБЖУ')
  await page.keyboard.press('Escape');await expect(note).toBeHidden()
  await help.focus();await page.keyboard.press('Enter');await expect(note).toBeVisible()
  await page.getByRole('heading',{name:'Графики',exact:true}).click();await expect(note).toBeHidden()
  for(const title of ['Период','Полнота пищевых данных','Выполнение плана','Калории · план и факт','Динамика КБЖУ','Доли энергии из БЖУ','Распределение за период','Популярные товары по категориям','Больше всего по факту']){
    await expect(view.getByRole('button',{name:title+' — пояснение',exact:true})).toBeVisible()
    await expect(view.getByRole('note',{name:title+' — пояснение',exact:true})).toBeHidden()
  }
  const heat=view.getByRole('region',{name:'Калории из дневника, ккал',exact:true}),plot=heat.locator('[data-local-chart]')
  await expect(plot.locator('svg')).toBeVisible()
  const identity=await plot.evaluate(el=>{const svg=el.querySelector('svg')!;Object.defineProperty(el,'testOriginalSVG',{value:svg});return el.getAttribute('_echarts_instance_')})
  expect(identity).toBeTruthy()
  const date=heat.getByRole('combobox',{name:'Дата',exact:true})
  // A genuine click on a numbered day followed by native date selection.
  await plot.locator('svg').getByText('4',{exact:true}).click()
  await expect(date).toHaveValue('3')
  for(const value of ['1','4','3']){
    await date.selectOption(value)
    await expect(date).toHaveValue(value)
    await expect.poll(()=>plot.evaluate(el=>({id:el.getAttribute('_echarts_instance_'),sameSVG:el.querySelector('svg')===Reflect.get(el,'testOriginalSVG')}))).toEqual({id:identity,sameSVG:true})
  }
  const day=view.getByRole('region',{name:'Подробности выбранного дня'})
  await expect(day).toContainText('Факт: 0 ккал')
  const grid=day.locator('[class*=dayTotals]')
  const geometry=async()=>grid.evaluate(el=>Array.from(el.children).map(child=>{const r=child.getBoundingClientRect();return {x:r.x,y:r.y,w:r.width}}))
  const verifyGrid=async()=>{const boxes=await geometry();expect(boxes).toHaveLength(4);expect(Math.abs(boxes[0]!.y-boxes[1]!.y)).toBeLessThan(1);expect(Math.abs(boxes[2]!.y-boxes[3]!.y)).toBeLessThan(1);expect(boxes[2]!.y).toBeGreaterThan(boxes[0]!.y);expect(Math.abs(boxes[0]!.x-boxes[2]!.x)).toBeLessThan(1);expect(Math.abs(boxes[1]!.x-boxes[3]!.x)).toBeLessThan(1);expect(Math.abs(boxes[0]!.w-boxes[1]!.w)).toBeLessThan(1)}
  await verifyGrid()
  const weekdays=view.getByRole('region',{name:'По дням недели',exact:true}),axes=weekdays.locator('[data-local-chart] svg')
  await expect(axes).toBeVisible()
  const mon=axes.getByText('Понедельник',{exact:true}),sun=axes.getByText('Воскресенье',{exact:true})
  await expect(mon).toBeVisible();await expect(sun).toBeVisible()
  expect((await mon.boundingBox())!.y).toBeLessThan((await sun.boundingBox())!.y)
  await weekdays.getByText('Данные: По дням недели',{exact:true}).click()
  await expect(weekdays.getByRole('row',{name:'Понедельник 240'})).toBeVisible()
  await expect(weekdays.getByRole('row',{name:'Воскресенье Нет записей'})).toBeVisible()
  if(isMobile){await page.setViewportSize({width:320,height:760});await page.addStyleTag({content:'html{font-size:200%}'})}
  await verifyGrid()
  await heat.getByText('Данные: Калории из дневника, ккал',{exact:true}).click()
  const scroll=heat.getByRole('region',{name:'Таблица: Калории из дневника, ккал',exact:true})
  await expect(scroll).toBeVisible();await scroll.evaluate(el=>el.scrollIntoView({block:'center'}))
  const dimensions=await scroll.evaluate(el=>({height:el.clientHeight,full:el.scrollHeight,max:Math.min(360,window.innerHeight*.55)}))
  expect(dimensions.height).toBeLessThanOrEqual(Math.ceil(dimensions.max));expect(dimensions.full).toBeGreaterThan(dimensions.height)
  await expect(scroll.getByRole('row')).toHaveCount(32)
  const box=await scroll.boundingBox();expect(box).not.toBeNull()
  const y=await page.evaluate(()=>scrollY)
  await page.mouse.move(box!.x+box!.width/2,box!.y+box!.height/2);await page.mouse.wheel(0,5000)
  await expect.poll(()=>scroll.evaluate(el=>el.scrollTop)).toBeGreaterThan(0)
  expect(await page.evaluate(()=>scrollY)).toBe(y)
  await expect(scroll.getByRole('row',{name:/31\.03\.26/})).toBeInViewport()
  const sticky=await scroll.getByRole('columnheader',{name:'Дата',exact:true}).boundingBox()
  expect(Math.abs(sticky!.y-box!.y)).toBeLessThanOrEqual(2)
  await noOverflow(page);expect(await data(page)).toEqual(before)
})

test('analytics plan is saved daily nutrition goals, not cooking or intended meals; training dates, manual and no writes',async({page,isMobile})=>{
 if(isMobile){await page.setViewportSize({width:320,height:760})}
 await open(page);await seed(page,fixture);await page.reload()
 await page.getByRole('button',{name:'Настройки',exact:true}).click()
 const settings=page.getByRole('dialog',{name:'Настройки',exact:true}),norms=settings.getByRole('region',{name:'Нормы КБЖУ',exact:true})
 await norms.getByRole('button',{name:'Задать вручную',exact:true}).click()
 const form=page.getByRole('dialog',{name:'Ручная настройка нормы КБЖУ'})
 for(const [label,value] of [['Калории, ккал/сут','2000'],['Белки, г/сут','100'],['Жиры, г/сут','0'],['Углеводы, г/сут','200']])await form.getByLabel(label!,{exact:true}).fill(value!)
 await form.getByRole('button',{name:'Сохранить нормы'}).click()
 await expect(form).toHaveCount(0)
 await settings.getByRole('button',{name:'Закрыть настройки',exact:true}).click()
 const before=await data(page);await go(page,'Графики')
 await chooseCustom(page,'2026-03-01','2026-03-07')
 const summary=root(page).getByRole('region',{name:'Итоги КБЖУ'}),energy=summary.getByRole('region',{name:'Энергия'})
 const digits=(text:string)=>text.replace(/\s/g,'')
 await expect.poll(async()=>digits(await energy.innerText())).toContain('14000ккал')
 await expect(energy).toContainText('240 ккал + ?')
 const daily=root(page).getByRole('region',{name:'Калории по дням',exact:true})
 await daily.getByText('Данные: Калории по дням',{exact:true}).click()
 await expect.poll(async()=>digits(await daily.getByRole('row',{name:/03\.03/}).innerText())).toContain('2000')
 await daily.getByRole('combobox',{name:'Дата / период'}).selectOption({label:'3 марта'})
 await expect(root(page).getByRole('region',{name:'Подробности выбранного дня'})).toContainText(/План: 2\s?000 ккал/)
 const completion=root(page).getByRole('region',{name:'Выполнение плана'})
 await expect(completion).toContainText('Сопоставимых дней: 2')
 const fat=completion.getByText('Жиры',{exact:true}).locator('..')
 await expect(fat).toContainText('Норма 0 г')
 await expect(fat).toContainText('+8 г')
 await expect(fat.getByRole('progressbar')).toHaveCount(0)
 expect(await data(page)).toEqual(before)
 await page.evaluate(()=>new Promise<void>((resolve,reject)=>{
  const request=indexedDB.open('more-food');request.onerror=()=>reject(request.error)
  request.onsuccess=()=>{const db=request.result,tx=db.transaction('settings','readwrite'),table=tx.objectStore('settings'),row=table.get('planning')
   row.onsuccess=()=>table.put({...row.result,nutritionGoals:{mode:'auto',algorithm:'mifflin-st-jeor-v1',targets:{kcal:2447.5,proteinG:122.375,fatG:2447.5*.3/9,carbsG:2447.5*.5/4},profile:{sex:'male',ageYears:30,weightKg:80,heightCm:180,activity:'low',goal:'maintain',applicable:true,training:{weekdays:[1,4],activity:'high'}}}})
   tx.oncomplete=()=>{db.close();resolve()};tx.onerror=()=>reject(tx.error)
  }
 }))
 await page.reload();await go(page,'Графики');await chooseCustom(page,'2026-12-28','2026-12-29')
 await expect.poll(async()=>digits(await energy.innerText())).toContain('5518ккал')
 await daily.getByText('Данные: Калории по дням',{exact:true}).click()
 await expect.poll(async()=>digits(await daily.getByRole('row',{name:/28\.12/}).innerText())).toContain('3070,5')
 await expect.poll(async()=>digits(await daily.getByRole('row',{name:/29\.12/}).innerText())).toContain('2447,5')
 if(isMobile)await page.addStyleTag({content:'html{font-size:200%}'})
 await noOverflow(page)
 expect(await data(page)).toEqual(before)
})

test('period and date table columns never split or overflow the page at large text',async({page,isMobile},info)=>{
 test.setTimeout(120000)
 await open(page);await seed(page,[...fixture,recipe('current-period','2026-03-13','cooked',snapshot('Тестовая запись',90,5,3,8),1,'2026-03-13')]);await page.reload();await go(page,'Графики')
 if(isMobile){await page.setViewportSize({width:320,height:800});await page.addStyleTag({content:'html{font-size:200%}'})}
 for(const theme of ['light','dark']){
  await page.evaluate(mode=>{localStorage.setItem('more-food:theme:v1',JSON.stringify({version:1,mode,start:'20:00',end:'07:00'}))},theme)
  // The app theme provider also changes the ECharts renderer.
  await page.reload();await go(page,'Графики')
  if(isMobile)await page.addStyleTag({content:'html{font-size:200%}'})
  for(const period of ['Неделя','Месяц']){
   await root(page).getByRole('button',{name:period,exact:true}).click()
   for(const title of ['Калории по дням','КБЖУ по дням','Калории из дневника, ккал']){
    const chart=root(page).getByRole('region',{name:title,exact:true})
    await chart.getByText('Данные: '+title,{exact:true}).click()
    const table=chart.getByRole('table'),region=chart.getByRole('region',{name:'Таблица: '+title})
    await expect(table).toBeVisible()
    const geometry=await table.evaluate(el=>{
     const cells=[...el.querySelectorAll('tr > :first-child')]
     return cells.map(cell=>{
      const range=document.createRange();range.selectNodeContents(cell)
      return {text:cell.textContent,nowrap:getComputedStyle(cell).whiteSpace,rects:[...range.getClientRects()].filter(r=>r.width>0&&r.height>0).length}
     })
    })
    expect(geometry.length).toBeGreaterThan(1)
    for(const cell of geometry){expect(cell.nowrap).toBe('nowrap');expect(cell.rects).toBe(1)}
    expect(geometry[0]?.text).toBe(title==='Калории из дневника, ккал'?'Дата':'Период')
    const box=await region.evaluate(el=>({height:el.clientHeight,scrollHeight:el.scrollHeight,overflow:getComputedStyle(el).overflowX,max:getComputedStyle(el).maxBlockSize}))
    expect(box.overflow).toBe('auto');expect(box.max).not.toBe('none');expect(box.height).toBeLessThanOrEqual(360)
    await noOverflow(page)
    if(title==='Калории по дням')await region.screenshot({path:info.outputPath(`period-${theme}-${period}.png`)})
    await chart.getByText('Данные: '+title,{exact:true}).click()
   }
  }
 }
})

test('civil chart labels and compact table cells preserve New Year keys and frozen values',async({page},info)=>{
 test.setTimeout(120000)
 await open(page)
 const december=snapshot('Декабрьский итог',2402.81,10,20,30,true)
 december.perServing.kcal=total(2402.81,true)
 await seed(page,[
  recipe('new-year-precision','2026-12-29','cooked',december),
  recipe('new-year-partial','2026-12-29','cooked',snapshot('Частичная запись',null,5,null,8)),
  recipe('new-year-unknown','2026-12-30','cooked',snapshot('Неизвестно',null,null,null,null)),
  recipe('new-year-zero','2027-01-01','cooked',snapshot('Известный ноль',0,0,0,0)),
 ])
 const before=await data(page)
 await page.emulateMedia({reducedMotion:'reduce'})
 for(const theme of ['light','dark']){
  await page.evaluate(mode=>{localStorage.setItem('more-food:theme:v1',JSON.stringify({version:1,mode,start:'20:00',end:'07:00'}))},theme)
  await page.setViewportSize({width:430,height:850})
  await page.reload();await go(page,'Графики')
  await chooseCustom(page,'2026-12-29','2027-01-02')
  const view=root(page),titles=['Калории по дням','КБЖУ по дням','Калории из дневника, ккал']
  const daily=view.getByRole('region',{name:titles[0],exact:true}),multi=view.getByRole('region',{name:titles[1],exact:true}),heat=view.getByRole('region',{name:titles[2],exact:true})
  await expect(view.getByText('29 декабря 2026 — 2 января 2027',{exact:true})).toBeVisible()
  for(const trend of [daily,multi]){
   const axis=trend.locator('[data-local-chart] svg')
   await expect(axis).toBeVisible()
   await expect(axis.getByText('29 декабря',{exact:true})).toBeVisible()
   await expect(axis.getByText('2 января',{exact:true})).toBeVisible()
   await expect(axis.getByText(/29\.12\.2026|2026-12-29/)).toHaveCount(0)
  }
  const heatPlot=heat.locator('[data-local-chart] svg')
  await expect(heatPlot).toBeVisible()
  await heatPlot.getByText('29*',{exact:true}).hover()
  await expect(heatPlot.getByText('29 декабря 2026',{exact:true})).toBeVisible()
  await heatPlot.getByText('1',{exact:true}).click()
  await expect(daily.getByRole('combobox')).toHaveValue('3')
  await expect(multi.getByRole('combobox')).toHaveValue('3')
  const actual=daily.locator('dl').getByText('Факт, ккал',{exact:true}).locator('..').locator('dd')
  await expect(actual).toHaveText('0')
  await multi.getByRole('combobox').selectOption({label:'29 декабря 2026'})
  await expect(heat.getByRole('combobox')).toHaveValue('0')
  await expect(daily.getByRole('combobox')).toHaveValue('0')
  await expect(actual).toHaveText(/^≈\s2\s402,81 · часть$/)
  await expect(view.getByRole('region',{name:'Подробности выбранного дня'})).toContainText('Декабрьский итог')
  for(const [width,large] of [[430,false],[390,false],[360,true],[320,true]] as const){
   await page.setViewportSize({width,height:850})
   if(large)await page.evaluate(()=>document.documentElement.style.fontSize='200%')
   for(const title of titles){
    const chart=view.getByRole('region',{name:title,exact:true})
    await chart.getByText('Данные: '+title,{exact:true}).click()
    const region=chart.getByRole('region',{name:'Таблица: '+title,exact:true}),table=region.getByRole('table')
    const dec=table.locator('th[data-date="2026-12-29"]'),jan=table.locator('th[data-date="2027-01-01"]')
    await expect(dec).toHaveText('29.12.26');await expect(dec).toHaveAttribute('title','29 декабря 2026')
    await expect(jan).toHaveText('01.01.27');await expect(jan).toHaveAttribute('title','1 января 2027')
    const rows=table.locator('tbody tr')
    const valueCell=(index:number)=>rows.nth(index).locator('td').nth(title===titles[0]?1:0)
    await expect(valueCell(0)).toHaveText(/^≈\s2\s402,81 · часть$/)
    await expect(valueCell(1)).toHaveText('Неизвестно')
    await expect(valueCell(2)).toHaveText('Нет записей')
    await expect(valueCell(3)).toHaveText('0')
    const layout=await region.evaluate(el=>({width:el.clientWidth,scrollWidth:el.scrollWidth,height:el.clientHeight,overflow:getComputedStyle(el).overflowX,
     cells:[...el.querySelectorAll('tbody th,tbody td')].map(cell=>{const range=document.createRange();range.selectNodeContents(cell);return {nowrap:getComputedStyle(cell).whiteSpace,lines:[...range.getClientRects()].filter(rect=>rect.width>0&&rect.height>0).length}})}))
    expect(layout.overflow).toBe('auto');expect(layout.height).toBeLessThanOrEqual(360)
    for(const cell of layout.cells){expect(cell.nowrap).toBe('nowrap');expect(cell.lines).toBe(1)}
    if(width===320&&title===titles[1]){
     expect(layout.scrollWidth).toBeGreaterThan(layout.width)
     await region.evaluate(el=>el.scrollLeft=el.scrollWidth)
     expect(await region.evaluate(el=>el.scrollLeft)).toBeGreaterThan(0)
    }
    await noOverflow(page)
    if(width===320&&title===titles[0])await region.screenshot({path:info.outputPath('new-year-'+theme+'.png')})
    await chart.getByText('Данные: '+title,{exact:true}).click()
   }
  }
  await page.evaluate(()=>document.documentElement.style.fontSize='')
 }
 expect(await data(page)).toEqual(before)
})
