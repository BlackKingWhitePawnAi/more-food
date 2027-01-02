import {selectPlannedAction} from './planned-meal-menu-helper'
import {openNewRecipe} from './recipe-header-helper'
import {openCatalogueCreate} from './catalogue-header-helper'
import {openShoppingSections} from './stock-group-helper'
import {test,expect,type Page} from '@playwright/test'
import {chooseIngredient,chooseRecipe} from './search-select-helper'

async function counts(page:Page){return page.evaluate(()=>new Promise<Record<string,number>>((resolve,reject)=>{
  const req=indexedDB.open('more-food');req.onerror=()=>reject(req.error);req.onsuccess=()=>{
  const db=req.result,names=['cookingSeries','mealPlans','stockLots','stockOperations','cookedBatches'],tx=db.transaction(names,'readonly')
  const requests=names.map(name=>[name,tx.objectStore(name).count()] as const)
  tx.oncomplete=()=>{db.close();resolve(Object.fromEntries(requests.map(([name,r])=>[name,r.result])))}
  tx.onerror=()=>{db.close();reject(tx.error)}
 }
}))}
async function exceptions(page:Page){return page.evaluate(()=>new Promise<Array<{date:string;originalDate:string|undefined;status:string}>>((resolve,reject)=>{
 const req=indexedDB.open('more-food');req.onerror=()=>reject(req.error);req.onsuccess=()=>{
  const db=req.result,tx=db.transaction('mealPlans','readonly'),rows=tx.objectStore('mealPlans').getAll()
  tx.oncomplete=()=>{db.close();resolve(rows.result.map(row=>({date:row.date,originalDate:row.recurrence?.originalDate,status:row.status})))}
  tx.onerror=()=>{db.close();reject(tx.error)}
 }
}))}
test('indefinite weekly cooking projects future months and shopping, remembers exceptions, stops without backfill',async({page,isMobile})=>{
 test.setTimeout(90000)
 if(isMobile)await page.setViewportSize({width:320,height:800})
 await page.clock.setFixedTime(new Date('2026-12-28T12:00:00Z'))
 await page.goto('./')
 const go=(name:string)=>page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name,exact:true}).click()
 const dismiss=async()=>{const close=page.getByRole('button',{name:'Закрыть уведомление'}).first();for(let i=0;i<4&&await close.isVisible();i++)await close.click()}
 await go('Продукты')
 await openCatalogueCreate(page,'product')
 await chooseIngredient(page,'Ингредиент','Гречневая крупа сухая')
 await page.getByLabel('Название',{exact:true}).fill('Крупа еженедельная')
 await page.getByLabel('Размер упаковки').fill('100')
 await page.getByRole('button',{name:'Сохранить',exact:true}).click()
 await expect(page.getByText('Крупа еженедельная',{exact:true})).toBeVisible();await dismiss()
 await go('Рецепты')
 await openNewRecipe(page)
 await page.getByLabel('Название рецепта').fill('Гарнир по понедельникам')
 await page.getByLabel('Порции').fill('2')
 await chooseIngredient(page,'Ингредиент 1','Гречневая крупа сухая')
 await chooseIngredient(page,'Товар 1','Крупа еженедельная · 100 г')
 await page.getByLabel('Количество 1').fill('200')
 await page.getByRole('button',{name:'Сохранить рецепт'}).click()
 await expect(page.getByRole('heading',{name:'Гарнир по понедельникам'})).toBeVisible();await dismiss()
 await go('Рацион')
 await page.getByRole('button',{name:'Запланировать приготовление'}).click()
 await chooseRecipe(page,'Рецепт','Гарнир по понедельникам')
 await expect(page.getByLabel('Съесть в этот день')).toHaveCount(0)
 await page.getByRole('checkbox',{name:'Повторять как новое приготовление'}).check()
 await page.getByRole('checkbox',{name:'Без последней даты'}).check()
 await expect(page.getByLabel('Последняя дата')).toHaveCount(0)
 for(const day of ['Вт','Ср','Пт','Сб','Вс'])await page.getByRole('checkbox',{name:day,exact:true}).uncheck()
 await page.getByRole('button',{name:'Добавить приготовление'}).click()
 await expect(page.locator('[data-notification-host]')).toContainText('Бессрочное повторение добавлено.');await dismiss()
 const day=page.getByRole('region',{name:'Блюда выбранной даты'})
 await expect(day).toContainText('Гарнир по понедельникам')
 expect(await counts(page)).toEqual({cookingSeries:1,mealPlans:0,stockLots:0,stockOperations:0,cookedBatches:0})
 const chooser=page.getByLabel('Выбранная дата')
 await chooser.fill('2027-01-04')
 await expect(day).toContainText('Еженедельное повторение')
 expect((await counts(page)).mealPlans).toBe(0)
 await go('Закупки');await openShoppingSections(page)
 await expect(page.getByText('2 уп. · 200 г',{exact:false}).first()).toBeVisible()
 expect((await counts(page)).mealPlans).toBe(0)
 await go('Графики')
 await page.getByRole('button',{name:'Свой период',exact:true}).click()
 await page.getByLabel('С даты').fill('2027-01-04')
 await page.getByLabel('По дату').fill('2027-01-07')
 await page.getByRole('button',{name:'Применить'}).click()
 await expect(page.getByText('Пока нет данных',{exact:true})).toBeVisible();await expect(page.getByRole('region',{name:'Итоги КБЖУ'})).toContainText('Записей в дневнике: 0.')
 expect((await counts(page)).mealPlans).toBe(0)
 await go('Рацион')
 await chooser.fill('2026-12-31')
 await selectPlannedAction(day,'Перенести')
 const move=page.getByTestId('meal.event.move').and(page.getByRole('dialog',{name:'Перенести запись'}))
 await expect(move).toBeVisible()
 await move.getByLabel('Новая дата').fill('2027-01-01')
 await move.getByRole('button',{name:'Сохранить перенос'}).click()
 // The source card already contains this title. Wait for committed success
 // and the destination selection before interacting with the background date.
 await expect(move).toBeHidden()
 await expect(page.locator('[data-notification-host]')).toContainText('Дата перенесена.')
 await expect(chooser).toHaveValue('2027-01-01')
 await expect(day).toContainText('Гарнир по понедельникам')
 expect(await exceptions(page)).toEqual([{date:'2027-01-01',originalDate:'2026-12-31',status:'planned'}])
 await dismiss()
 await chooser.fill('2026-12-31')
 await expect(chooser).toHaveValue('2026-12-31')
 await expect(day.getByText('Гарнир по понедельникам',{exact:true})).toHaveCount(0)
 await expect(day).toContainText('На этот день пока ничего не записано.')
 await chooser.fill('2026-12-28')
 await selectPlannedAction(day,'Пропустить')
 await expect(day.getByText(/Пропущенные \(1\)/)).toBeVisible();await dismiss()
 await page.reload();await go('Рацион')
 await chooser.fill('2027-01-04')
 await expect(day).toContainText('Гарнир по понедельникам')
 const series=page.getByRole('region',{name:'Серии приготовлений'})
 await series.getByText(/Еженедельные повторения/).click()
 // Refusal never changes the series. The shared safe default confirmation protects the rule.
 const stop=series.getByRole('button',{name:'Остановить повторение'})
 const expiry=day.getByRole('textbox',{name:/Годен до для/}).or(day.locator('input[type=date]'))
 await expiry.fill('2027-01-05')
 await stop.click()
 await expect(page.locator('[data-notification-host]')).toContainText('Сначала завершите или отмените черновики событий этой серии.')
 await expect(expiry).toHaveValue('2027-01-05')
 expect((await counts(page)).mealPlans).toBe(2)
 await expiry.fill('')
 await dismiss()
 await stop.click()
 const question=page.getByRole('dialog',{name:'Остановить повторение без даты окончания?'})
 await question.getByRole('button',{name:'Отмена',exact:true}).click()
 await expect(stop).toBeEnabled()
 await expect(day).toContainText('Гарнир по понедельникам')
 await stop.click()
 await question.getByRole('button',{name:'Остановить повторение',exact:true}).click()
 await expect(series.getByText('Остановлено',{exact:true})).toBeVisible()
 await expect(day.getByText('Гарнир по понедельникам',{exact:true})).toHaveCount(0)
 await chooser.fill('2027-01-01')
 await expect(day).toContainText('Гарнир по понедельникам')
 expect(await exceptions(page)).toEqual(expect.arrayContaining([
  {date:'2027-01-01',originalDate:'2026-12-31',status:'planned'},
  {date:'2026-12-28',originalDate:'2026-12-28',status:'skipped'},
 ]))
 expect(await counts(page)).toEqual({cookingSeries:1,mealPlans:2,stockLots:0,stockOperations:0,cookedBatches:0})
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth)).toBe(true)
})
