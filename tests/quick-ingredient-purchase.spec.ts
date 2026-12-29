import {openStockGroup} from './stock-group-helper'
import {test,expect,type Page} from '@playwright/test'
import {chooseIngredient,chooseRecipe} from './search-select-helper'

async function records(page:Page){return page.evaluate(()=>new Promise<Record<string,Record<string,unknown>[]>>((resolve,reject)=>{
 const req=indexedDB.open('more-food');req.onerror=()=>reject(req.error);req.onsuccess=()=>{
  const db=req.result,names=['products','stockLots','stockOperations','mealPlans','cookedBatches'],tx=db.transaction(names,'readonly'),all=names.map(name=>tx.objectStore(name).getAll())
  tx.oncomplete=()=>{db.close();resolve(Object.fromEntries(names.map((name,i)=>[name,all[i]!.result])))};tx.onerror=()=>{db.close();reject(tx.error)}
 }
}))}
test('flat basket buys displayed 80g and two eggs as unbranded stock without a dialog or duplicate receipt',async({page,isMobile})=>{
 test.setTimeout(90000)
 await page.clock.setFixedTime(new Date('2026-12-28T12:00:00Z'))
 if(isMobile)await page.setViewportSize({width:320,height:800})
 await page.goto('./')
 const go=(name:string)=>page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name,exact:true}).click()
 const dismiss=async()=>{const close=page.getByRole('button',{name:'Закрыть уведомление'});for(let i=0;i<4&&await close.isVisible();i++)await close.click()}
 await go('Рецепты');await page.getByRole('button',{name:'Добавить рецепт'}).click()
 const recipe=page.getByRole('dialog',{name:'Новый рецепт'});await recipe.getByLabel('Название рецепта').fill('Гречка с яйцом тест')
 await recipe.getByLabel('Порции').fill('1')
 await chooseIngredient(recipe,'Ингредиент 1','Гречневая крупа сухая')
 await recipe.getByLabel('Количество 1').fill('80')
 await recipe.getByRole('button',{name:'Добавить ингредиент'}).click()
 await chooseIngredient(recipe,'Ингредиент 2','Яйцо куриное')
 await recipe.getByLabel('Количество 2').fill('2')
 await recipe.getByRole('button',{name:'Сохранить рецепт'}).click()
 await expect(page.getByRole('heading',{name:'Гречка с яйцом тест'})).toBeVisible();await dismiss()
 await go('Рацион');await page.getByRole('button',{name:'Запланировать приготовление'}).click()
 await chooseRecipe(page,'Рецепт','Гречка с яйцом тест');await page.getByRole('button',{name:'Добавить приготовление'}).click()
 await expect(page.locator('[data-notification-host]')).toContainText('Приготовление добавлено');await dismiss()
 await go('Закупки')
 if(isMobile)await page.addStyleTag({content:'html{font-size:200%}'})
 const needs=page.getByRole('region',{name:'Ингредиенты без выбранного товара'})
 await expect(needs.getByRole('region',{name:'Сколько докупить по ингредиентам'}).getByText('Срок неизвестен',{exact:true})).toHaveCount(2)
 const grain=needs.getByRole('button',{name:'Купить Гречневая крупа сухая · 80 г',exact:true})
 const eggs=needs.getByRole('button',{name:'Купить Яйцо куриное · 2 шт.',exact:true})
 await expect(grain).toBeVisible();await expect(eggs).toBeVisible()
 for(const button of [grain,eggs]){
  const bounds=await button.evaluate(el=>{const b=el.getBoundingClientRect(),p=el.parentElement!.getBoundingClientRect();return {width:b.width,height:b.height,buttonRight:b.right,rowRight:p.right}})
  expect(Math.round(bounds.width*100)/100).toBeGreaterThanOrEqual(48);expect(Math.round(bounds.height*100)/100).toBeGreaterThanOrEqual(48);expect(Math.abs(bounds.buttonRight-bounds.rowRight)).toBeLessThanOrEqual(1)
 }
 const before=await records(page);expect(before.products).toHaveLength(0);expect(before.stockLots).toHaveLength(0)
 // Two same-frame activations model a rapid repeat before React rerenders.
 await grain.evaluate((el:HTMLButtonElement)=>{el.click();el.click()})
 await expect(page.getByRole('dialog')).toHaveCount(0)
 await expect(page.locator('[data-notification-host]')).toContainText('Куплено: Гречневая крупа сухая · 80 г.')
 await expect(grain).toHaveCount(0);await dismiss()
 await eggs.click();await expect(page.getByRole('dialog')).toHaveCount(0)
 await expect(eggs).toHaveCount(0)
 await expect(needs.getByText('Хватает',{exact:true})).toHaveCount(2)
 await expect(needs.getByText('Хватает после покупки',{exact:true})).toHaveCount(0)
 const groups=page.getByTestId('stock-product-group')
 await expect(groups).toHaveCount(2)
 await expect(groups.locator('summary').getByText('80 г',{exact:true})).toBeVisible()
 await expect(groups.locator('summary').getByText('2 шт.',{exact:true})).toBeVisible()
 await expect(groups.locator('summary').first()).toBeVisible()
 expect(await groups.evaluateAll(rows=>rows.every(row=>!(row as HTMLDetailsElement).open))).toBe(true)
 await openStockGroup(page,'Гречневая крупа сухая · Без марки');await expect(page.getByText('Гречневая крупа сухая · Без марки · 80 г',{exact:true})).toBeVisible()
 await openStockGroup(page,'Яйцо куриное · Без марки');await expect(page.getByText('Яйцо куриное · Без марки · 2 шт.',{exact:true})).toBeVisible()
 const after=await records(page)
 expect(after.products).toHaveLength(2);expect(after.stockLots).toHaveLength(2);expect(after.stockOperations).toHaveLength(2)
 expect(after.stockLots).toEqual(expect.arrayContaining([expect.objectContaining({remainingQty:80000,unit:'g',expiresOn:undefined}),expect.objectContaining({remainingQty:2000,unit:'pcs',expiresOn:undefined})]))
 expect(after.mealPlans).toEqual(before.mealPlans);expect(after.cookedBatches).toEqual(before.cookedBatches)
 for(const product of after.products!){expect(product).toMatchObject({purchaseMode:'loose',source:'manual'});expect(product).not.toHaveProperty('brand');expect(product).not.toHaveProperty('nutrition');expect(product).not.toHaveProperty('packageQty');expect(product).not.toHaveProperty('gtin14')}
 await page.reload();await go('Закупки');await expect(needs.getByRole('button',{name:/Купить .* · /})).toHaveCount(0)
 expect(await records(page)).toEqual(after)
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+1)).toBe(true)
})
