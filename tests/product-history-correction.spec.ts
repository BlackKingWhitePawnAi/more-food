import {openPlannedEating} from './meal-action-helper'
import {productMenuAction} from './product-menu-helper'
import {openShoppingSections} from './stock-group-helper'
import {expect,test,type Page} from '@playwright/test'
import {chooseIngredient} from './search-select-helper'

async function history(page:Page){
  return page.evaluate(()=>new Promise<{meals:Record<string,unknown>[];stock:unknown[];operations:unknown[]}>((resolve,reject)=>{
    const req=indexedDB.open('more-food');req.onerror=()=>reject(req.error);req.onsuccess=()=>{
      const db=req.result,tx=db.transaction(['mealPlans','stockLots','stockOperations'])
      const meals=tx.objectStore('mealPlans').getAll(),stock=tx.objectStore('stockLots').getAll(),operations=tx.objectStore('stockOperations').getAll()
      tx.oncomplete=()=>{db.close();resolve({meals:meals.result,stock:stock.result,operations:operations.result})};tx.onerror=()=>{db.close();reject(tx.error)}
    }
  }))
}
test('catalogue product edit offers explicit bulk historical correction for 450 ml, decline and apply preserve stock',async({page,isMobile})=>{
  test.setTimeout(90000)
  await page.clock.setFixedTime(new Date('2026-12-28T12:00:00Z'))
  if(isMobile)await page.setViewportSize({width:320,height:760})
  await page.goto('./')
  await expect(page.getByRole('button',{name:'Открыть сканер'})).toBeEnabled()
  await page.evaluate(()=>new Promise<void>((resolve,reject)=>{
    const req=indexedDB.open('more-food');req.onerror=()=>reject(req.error);req.onsuccess=()=>{
      const db=req.result,tx=db.transaction(['ingredients','products'],'readwrite')
      tx.objectStore('ingredients').add({id:'history-ing',name:'Напиток для теста',nameNormalized:'напиток для теста',aliases:[],baseUnit:'ml',source:'manual'})
      tx.objectStore('products').add({id:'history-product',name:'Напиток тестовый',ingredientId:'history-ing',source:'manual',purchaseMode:'packaged',packageUnit:'ml',packageQty:450000,updatedAt:'2026-12-28T12:00:00.000Z',nutrition:{basis:'per100g',kcal:30,proteinG:0,fatG:0,carbsG:7.5}})
      tx.oncomplete=()=>{db.close();resolve()};tx.onerror=()=>{db.close();reject(tx.error)}
    }
  }))
  await page.reload()
  if(isMobile)await page.addStyleTag({content:'html{font-size:200%}'})
  const go=(name:string)=>page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name,exact:true}).click()
  await go('Закупки');await openShoppingSections(page)
  await page.getByRole('button',{name:'Добавить покупку'}).click()
  const purchase=page.getByRole('dialog',{name:'Добавить покупку'})
  await chooseIngredient(purchase,'Товар','Напиток тестовый')
  await purchase.getByLabel(/^Количество/).fill('900')
  await purchase.getByRole('button',{name:'Подтвердить покупку'}).click()
  await expect(purchase).toHaveCount(0)
  await go('Рацион')
  await openPlannedEating(page)
  const form=page.getByRole('dialog',{name:'Запланировать употребление'})
  await form.getByRole('button',{name:'Товар из запасов'}).click()
  const lot=form.getByRole('combobox',{name:'Партия товара',exact:true})
  await lot.click();await lot.fill('Напиток тестовый');await form.getByRole('option',{name:/Напиток тестовый/}).click()
  await form.getByLabel(/Количество товара/).fill('450')
  await expect(form.getByRole('region',{name:'КБЖУ выбранного количества'})).toContainText('КБЖУ неизвестны')
  await form.getByRole('button',{name:'Запланировать употребление товара'}).click();await expect(form).toHaveCount(0)
  await page.getByRole('region',{name:'Блюда выбранной даты'}).getByRole('listitem').filter({hasText:'Напиток тестовый'}).getByRole('button',{name:'Выпито',exact:true}).click()
  await expect(page.getByRole('region',{name:'Блюда выбранной даты'}).getByRole('listitem').filter({hasText:'Напиток тестовый'})).toContainText('Выпито')
  await expect(page.getByTestId('day-kcal-actual')).toHaveText('—')
  await expect(page.getByTestId('day-ration-dashboard')).toContainText('КБЖУ неполные')
  const before=await history(page);expect(before.meals).toHaveLength(1)
  await go('Продукты');await page.getByRole('button',{name:/^Товары \(\d+\)$/}).click()
  const product=page.getByRole('listitem').filter({hasText:'Напиток тестовый'})
  const edit=page.getByRole('dialog',{name:'Редактировать товар'})
  const offer=page.getByRole('dialog',{name:'Уточнить прошлые употребления?'})
  async function save(){
    await productMenuAction(product,'Изменить')
    await edit.getByLabel('На',{exact:true}).selectOption('per100ml')
    await edit.getByRole('button',{name:'Сохранить',exact:true}).click()
    await expect(offer).toBeVisible()
    await expect(offer).toContainText('Записей для уточнения: 1')
    await expect(offer).toContainText('450 мл')
    await expect(offer).toContainText('Энергия, ккал: Неизвестно → 135')
    await expect(offer).toContainText('Белки, г: Неизвестно → 0')
    await expect(offer).toContainText('Углеводы, г: Неизвестно → 33,75')
    expect(await offer.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true)
    expect(await history(page)).toEqual(before)
  }
  await save()
  await expect(offer.getByRole('button',{name:'Не сейчас'})).toBeFocused()
  await offer.getByRole('button',{name:'Не сейчас'}).click();await expect(offer).toHaveCount(0)
  expect(await history(page)).toEqual(before)
  await save()
  await offer.getByRole('button',{name:'Уточнить все'}).click();await expect(offer).toHaveCount(0)
  const after=await history(page)
  expect(after.stock).toEqual(before.stock);expect(after.operations).toEqual(before.operations)
  expect(after.meals).toHaveLength(1)
  const corrected=after.meals[0]!
  expect(corrected).toEqual({...before.meals[0],actualNutritionCorrection:corrected.actualNutritionCorrection})
  expect(corrected).toMatchObject({actualNutritionCorrection:{context:{quantity:450000,unit:'ml'},entries:[{nutrient:'kcal',valuePer100:30},{nutrient:'proteinG',valuePer100:0},{nutrient:'fatG',valuePer100:0},{nutrient:'carbsG',valuePer100:7.5}]}})
  await go('Рацион');await expect(page.getByTestId('day-kcal-actual')).toHaveText('135')
  await expect(page.getByTestId('day-ration-dashboard')).not.toContainText('КБЖУ неполные')
  await go('Графики')
  await expect(page.getByRole('region',{name:'Подробности выбранного дня'})).toContainText('Факт: 135 ккал')
  // Reopen and save the same product: no repeat invitation, no extra fact writes.
  await go('Продукты');await page.getByRole('button',{name:/^Товары \(\d+\)$/}).click();await productMenuAction(product,'Изменить')
  await edit.getByRole('button',{name:'Сохранить',exact:true}).click();await expect(edit).toHaveCount(0);await expect(offer).toHaveCount(0)
  expect(await history(page)).toEqual(after)
})
