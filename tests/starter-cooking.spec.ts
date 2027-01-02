import {expect,test,type Page} from '@playwright/test'
async function state(page:Page){
 return page.evaluate(()=>new Promise<Record<string,number>>((resolve,reject)=>{
  const req=indexedDB.open('more-food');req.onerror=()=>reject(req.error);req.onsuccess=()=>{
   const db=req.result,names=['recipes','recipeItems','ingredients','products','mealPlans','cookingSeries','stockLots','stockOperations'],tx=db.transaction(names,'readonly')
   const counts=names.map(n=>tx.objectStore(n).count());tx.oncomplete=()=>{db.close();resolve(Object.fromEntries(names.map((name,i)=>[name,counts[i]!.result])))};tx.onerror=()=>{db.close();reject(tx.error)}
  }
 }))
}
test('choose a ready recipe directly in cooking and indefinite repeat, no premature writes or duplicate recipe',async({page,isMobile})=>{
 await page.clock.setFixedTime(new Date('2026-12-28T12:00:00Z'))
 if(isMobile)await page.setViewportSize({width:320,height:780})
 await page.goto('./')
 await page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name:'Рацион',exact:true}).click()
 const begin=()=>page.getByRole('button',{name:'Запланировать приготовление'}).click()
 const dialog=page.getByRole('dialog',{name:'Приготовить блюдо'})
 await begin()
 const before=await state(page)
 const select=async()=>{
   const field=dialog.getByRole('combobox',{name:'Рецепт',exact:true})
   await field.click();await field.fill('Спагетти карбонара')
   await dialog.getByRole('group',{name:'Готовые рецепты'}).getByRole('option',{name:'Спагетти карбонара',exact:true}).click()
   await expect(field).toHaveValue('Спагетти карбонара')
 }
 await select()
 expect(await state(page)).toEqual(before)
 await dialog.getByRole('button',{name:'Закрыть форму приготовления'}).click()
 await page.getByRole('dialog',{name:'Закрыть без сохранения?'}).getByRole('button',{name:'Не сохранять',exact:true}).click()
 expect(await state(page)).toEqual(before)
 await begin();await select()
 await dialog.getByLabel('Сколько порций приготовить').fill('4')
 await dialog.getByRole('button',{name:'Добавить приготовление'}).click()
 await expect(dialog).toHaveCount(0)
 const first=await state(page)
 expect(first.recipes).toBe(before.recipes!+1);expect(first.mealPlans).toBe(before.mealPlans!+1)
 expect(first.products).toBe(before.products);expect(first.stockLots).toBe(before.stockLots);expect(first.stockOperations).toBe(before.stockOperations)
 await begin();await select()
 await dialog.getByLabel('Повторять как новое приготовление').check()
 await dialog.getByLabel('Без последней даты').check()
 await dialog.getByRole('button',{name:'Добавить приготовление'}).click()
 await expect(dialog).toHaveCount(0)
 const after=await state(page)
 expect(after.recipes).toBe(first.recipes);expect(after.ingredients).toBe(first.ingredients);expect(after.cookingSeries).toBe(before.cookingSeries!+1);expect(after.mealPlans).toBe(first.mealPlans)
 expect(after.products).toBe(before.products);expect(after.stockLots).toBe(before.stockLots);expect(after.stockOperations).toBe(before.stockOperations)
 await page.reload()
 expect(await state(page)).toEqual(after)
})
