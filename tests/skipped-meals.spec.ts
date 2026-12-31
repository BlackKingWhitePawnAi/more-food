import {selectPlannedAction} from './planned-meal-menu-helper'
import {openPlannedEating} from './meal-action-helper'
import {openNewRecipe} from './recipe-header-helper'
import {openCatalogueCreate} from './catalogue-header-helper'
import {openStockGroup,openShoppingSections} from './stock-group-helper'
import {expect,test,type Page} from '@playwright/test'
import {chooseIngredient,chooseRecipe} from './search-select-helper'
async function records(page:Page){
  return page.evaluate(()=>new Promise<unknown>((resolve,reject)=>{
    const req=indexedDB.open('more-food')
    req.onerror=()=>reject(req.error)
    req.onsuccess=()=>{
      const db=req.result,names=['mealPlans','cookedBatches','stockLots','stockOperations']
      const tx=db.transaction(names,'readonly'),all=names.map(name=>[name,tx.objectStore(name).getAll()] as const)
      tx.oncomplete=()=>{db.close();resolve(Object.fromEntries(all.map(([name,row])=>[name,row.result])))}
      tx.onerror=()=>{db.close();reject(tx.error)}
    }
  }))
}
test('skipped cooking, dependent portion and stock event collapse without losing history',async({page,isMobile})=>{
  test.setTimeout(90000)
  await page.goto('./')
  const nav=page.getByRole('navigation',{name:'Основная навигация'})
  const go=(name:string)=>nav.getByRole('button',{name,exact:true}).click()
  const dismiss=async()=>{const button=page.getByRole('button',{name:'Закрыть уведомление'});while(await button.count())await button.first().click()}
  await go('Продукты')
  await openCatalogueCreate(page,'product')
  const product=page.getByRole('dialog',{name:'Новый товар'})
  await chooseIngredient(product,'Ингредиент','Йогурт натуральный из цельного молока')
  await product.getByLabel('Название',{exact:true}).fill('Йогурт для пропуска')
  await product.getByLabel('Размер упаковки').fill('500')
  await product.getByLabel('ккал',{exact:true}).fill('60')
  await product.getByRole('button',{name:'Сохранить',exact:true}).click()
  await expect(product).toHaveCount(0);await dismiss()
  await go('Закупки');await openShoppingSections(page);await page.getByRole('button',{name:'Добавить покупку'}).click()
  await chooseIngredient(page,'Товар','Йогурт для пропуска')
  await page.getByLabel(/Количество/).fill('500')
  await page.getByRole('button',{name:'Подтвердить покупку'}).click()
  await openStockGroup(page,'Йогурт для пропуска');await expect(page.getByText('Йогурт для пропуска · 500 г',{exact:true})).toBeVisible();await dismiss()
  await go('Рецепты');await openNewRecipe(page)
  await page.getByLabel('Название рецепта').fill('Блюдо для пропуска')
  await page.getByLabel('Порции').fill('2')
  await chooseIngredient(page,'Ингредиент 1','Йогурт натуральный из цельного молока')
  await page.getByLabel('Количество 1').fill('100')
  await page.getByRole('button',{name:'Сохранить рецепт'}).click()
  await expect(page.getByRole('heading',{name:'Блюдо для пропуска'})).toBeVisible();await dismiss()
  await go('Рацион')
  const day=page.getByRole('region',{name:'Блюда выбранной даты'})
  const selected=page.getByLabel('Выбранная дата'),today=await selected.inputValue()
  const tomorrow=new Date(Date.parse(today+'T00:00:00Z')+86400000).toISOString().slice(0,10)
  async function cook(slot:string){
    await page.getByRole('button',{name:'Запланировать приготовление'}).click()
    await chooseRecipe(page,'Рецепт','Блюдо для пропуска')
    await expect(page.getByLabel('Съесть в этот день')).toHaveCount(0)
    await page.getByLabel('Приём пищи (необязательно)').fill(slot)
    await page.getByRole('button',{name:'Добавить приготовление'}).click()
    await expect(day.getByText(new RegExp(slot))).toBeVisible();await dismiss()
  }
  await cook('Пропустить готовку')
  await openPlannedEating(page)
  await page.getByRole('combobox',{name:'Партия',exact:true}).click();await expect(page.getByRole('listbox',{name:'Партия'}).getByRole('option')).toHaveCount(1);await page.getByRole('listbox',{name:'Партия'}).getByRole('option').click()
  await page.getByLabel('Порций',{exact:true}).fill('1')
  await page.getByRole('button',{name:'Запланировать употребление',exact:true}).click()
  await expect(day.getByRole('button',{name:'Съедено',exact:true})).toHaveCount(1);await dismiss()
  async function direct(quantity:string,slot:string){
    await openPlannedEating(page)
    const source=page.getByRole('group',{name:'Источник употребления'})
    const stock=source.getByRole('button',{name:'Товар из запасов'})
    if(await stock.getAttribute('aria-pressed')!=='true')await stock.click()
    await page.getByRole('combobox',{name:'Партия товара',exact:true}).click()
    await page.getByRole('listbox').getByRole('option',{name:/Йогурт для пропуска/}).click()
    await page.getByRole('spinbutton',{name:'Количество товара, г'}).fill(quantity)
    await page.getByLabel('Приём пищи (необязательно)').fill(slot)
    await page.getByRole('button',{name:'Запланировать употребление товара'}).click()
    await expect(day.getByText(new RegExp(slot))).toBeVisible();await dismiss()
  }
  await direct('100','Фактический перекус')
  await day.getByRole('listitem').filter({hasText:'Фактический перекус'}).getByRole('button',{name:'Съедено'}).click()
  await expect(day.getByRole('listitem').filter({hasText:'Фактический перекус'})).toContainText('Съедено');await dismiss()
  await direct('50','Пропустить товар')
  await cook('Оставить в плане')
  const nutrition=await day.getByText(/^Факт:/).textContent()
  const before=await records(page) as Record<string,unknown[]>
  await selectPlannedAction(day.getByRole('listitem').filter({hasText:'Блюдо для пропуска'}).filter({has:page.getByRole('button',{name:'Съедено',exact:true})}),'Пропустить')
  await expect(day.getByText('Пропущенные (1)',{exact:true})).toBeVisible();await dismiss()
  await selectPlannedAction(day.getByRole('listitem').filter({hasText:'Пропустить готовку'}),'Пропустить')
  await expect(day.getByText('Пропущенные (2)',{exact:true})).toBeVisible();await dismiss()
  await selectPlannedAction(day.getByRole('listitem').filter({hasText:'Пропустить товар'}),'Пропустить')
  await expect(day.getByText('Пропущенные (3)',{exact:true})).toBeVisible();await dismiss()
  const history=day.getByRole('list',{name:'Пропущенные события'}),toggle=day.locator('summary').filter({hasText:'Пропущенные ('})
  await expect(history).not.toBeVisible()
  await expect(day.getByText(/Оставить в плане/)).toBeVisible()
  await expect(day.getByText(/Фактический перекус/)).toBeVisible()
  await expect(day.getByText(/^Факт:/)).toHaveText(nutrition!)
  const skipped=await records(page) as Record<string,unknown[]>
  expect(skipped.stockLots).toEqual(before.stockLots);expect(skipped.stockOperations).toEqual(before.stockOperations);expect(skipped.cookedBatches).toEqual(before.cookedBatches)
  expect((skipped.mealPlans as {status:string}[]).filter(m=>m.status==='skipped')).toHaveLength(3)
  if(isMobile){await page.setViewportSize({width:320,height:760});await page.addStyleTag({content:'html{font-size:200%}'})}
  await toggle.click()
  await expect(history).toBeVisible();await expect(history.getByRole('listitem')).toHaveCount(3)
  await expect(history).toContainText('Пропустить готовку');await expect(history).toContainText('Пропустить товар')
  await expect(history.getByRole('button')).toHaveCount(0)
  await expect(day.getByText('Скрыть пропущенные',{exact:true})).toBeVisible()
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true)
  expect(await records(page)).toEqual(skipped)
  await toggle.click();await expect(history).not.toBeVisible()
  await toggle.focus();await toggle.press('Enter');await expect(history).toBeVisible()
  await page.reload();await go('Рацион')
  await expect(day.getByText('Пропущенные (3)',{exact:true})).toBeVisible();await expect(history).not.toBeVisible()
  expect(await records(page)).toEqual(skipped)
  await selected.fill(tomorrow);await direct('25','Пропустить завтра')
  await selectPlannedAction(day,'Пропустить')
  await expect(day.getByText('Все события этого дня пропущены.')).toBeVisible()
  await expect(day.getByText('Пропущенные (1)',{exact:true})).toBeVisible();await expect(history).not.toBeVisible()
  await expect(page.getByTestId('day-kcal-actual')).toHaveText('0')
  await toggle.click();await expect(history).toContainText('Пропустить завтра')
  await selected.fill(today);await expect(history).not.toBeVisible()
  await expect(day.getByText('Пропущенные (3)',{exact:true})).toBeVisible()
})
