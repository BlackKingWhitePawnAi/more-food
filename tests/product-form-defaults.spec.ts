import {openTextImport,parseTextImport,startIngredients,importShell} from './recipe-import-helper'
import {openPlannedEating} from './meal-action-helper'
import {openNewRecipe} from './recipe-header-helper'
import {openShoppingSections,openHomeReceipt} from './stock-group-helper'
import {expect,test,type Page,type Locator} from '@playwright/test'
import {chooseIngredient,openIngredient,chooseRecipe} from './search-select-helper'
import {discardChangedDraft} from './question-helper'
import {presentBarcode} from './barcode-camera-helper'

const nav=(page:Page,name:string)=>page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name,exact:true})
async function seed(page:Page){
 await page.clock.setFixedTime(new Date('2026-12-28T12:00:00Z'));await page.goto('./');await expect(page.getByRole('button',{name:'Открыть сканер',exact:true})).toBeEnabled()
 await page.evaluate(()=>new Promise<void>((resolve,reject)=>{
  const r=indexedDB.open('more-food');r.onerror=()=>reject(r.error);r.onsuccess=()=>{const db=r.result,tx=db.transaction(['ingredients','products'],'readwrite'),i=tx.objectStore('ingredients'),p=tx.objectStore('products');
   for(const [id,name,baseUnit] of [['defaults-oats','Овёс автозаполнение','g'],['defaults-rice','Рис автозаполнение','g'],['defaults-milk','Молоко автозаполнение','ml']] as const)i.add({id,name,nameNormalized:name.toLowerCase(),aliases:[],baseUnit,source:'manual'})
   for(const product of [{id:'defaults-a',ingredientId:'defaults-oats',name:'Упаковка А',packageQty:500000,packageUnit:'g',shelfLifeDays:3,gtin14:'04006381333931'},{id:'defaults-b',ingredientId:'defaults-rice',name:'Упаковка Б',packageQty:250000,packageUnit:'g',shelfLifeDays:1},{id:'defaults-c',ingredientId:'defaults-milk',name:'Упаковка В',packageQty:750000,packageUnit:'ml',shelfLifeDays:2}])p.add({...product,purchaseMode:'packaged',source:'manual',updatedAt:'2026-12-01T00:00:00Z'})
   tx.oncomplete=()=>{db.close();resolve()};tx.onerror=()=>{db.close();reject(tx.error)}
  }
 }))
 await page.reload()
}
async function records(page:Page){return page.evaluate(()=>new Promise<Record<string,Record<string,unknown>[]>>((resolve,reject)=>{const r=indexedDB.open('more-food');r.onerror=()=>reject(r.error);r.onsuccess=()=>{const db=r.result,names=['stockLots','stockOperations','recipes','recipeItems','mealPlans'],tx=db.transaction(names),rows=names.map(n=>[n,tx.objectStore(n).getAll()] as const);tx.oncomplete=()=>{db.close();resolve(Object.fromEntries(rows.map(([n,result])=>[n,result.result])))};tx.onerror=()=>{db.close();reject(tx.error)}}}))}
async function product(scope:Locator,label:string,name:string){const field=await openIngredient(scope,label);await field.fill(name);await scope.getByRole('option',{name:new RegExp('^'+name)}).click()}
async function dismiss(page:Page){const b=page.getByRole('button',{name:'Закрыть уведомление'}).first();if(await b.isVisible())await b.click()}

test('purchase defaults follow selected package and civil date, manual override/clear survives compatible changes',async({page,isMobile})=>{
 await seed(page);await nav(page,'Закупки').click();await openShoppingSections(page);const before=await records(page)
 if(isMobile){await page.setViewportSize({width:320,height:760});await page.addStyleTag({content:'html{font-size:200%}'})}
 const add=page.getByRole('button',{name:'Добавить покупку'});await add.click();const form=page.getByRole('dialog',{name:'Добавить покупку'}),qty=form.getByLabel(/^Количество/),date=form.getByLabel('Дата покупки'),expires=form.getByLabel('Годен до')
 await expect(qty).toHaveValue('');await expect(expires).toHaveValue('');await date.fill('2026-12-20');await chooseIngredient(form,'Товар','Упаковка А')
 await expect(qty).toHaveValue('500');await expect(expires).toHaveValue('2026-12-22');await date.fill('2026-12-21');await expect(expires).toHaveValue('2026-12-23')
 await chooseIngredient(form,'Товар','Упаковка Б');await expect(qty).toHaveValue('250');await expect(expires).toHaveValue('2026-12-21')
 await qty.fill('125');await expires.fill('2026-12-27');await date.fill('2026-12-22');await chooseIngredient(form,'Товар','Упаковка А');await expect(qty).toHaveValue('125');await expect(expires).toHaveValue('2026-12-27')
 await qty.fill('');await expires.fill('');await date.fill('2026-12-23');await chooseIngredient(form,'Товар','Упаковка Б');await expect(qty).toHaveValue('');await expect(expires).toHaveValue('')
 await chooseIngredient(form,'Товар','Упаковка В');await expect(qty).toHaveValue('750');await expect(expires).toHaveValue('');await qty.fill('600');expect(await records(page)).toEqual(before)
 await form.getByRole('button',{name:'Подтвердить покупку'}).click();await expect(form).toHaveCount(0)
 const purchased=await records(page);expect(purchased.stockLots).toHaveLength(1);expect(purchased.stockLots?.[0]).toMatchObject({productId:'defaults-c',unit:'ml',initialQty:600000,purchasedOn:'2026-12-23'});expect(purchased.stockLots?.[0]?.expiresOn).toBeUndefined()
 await dismiss(page);await add.click();await date.fill('2026-12-24');await chooseIngredient(form,'Товар','Упаковка А');await expect(expires).toHaveValue('2026-12-26');await form.getByRole('button',{name:'Подтвердить покупку'}).click();await expect(form).toHaveCount(0)
 expect((await records(page)).stockLots?.find(x=>x.productId==='defaults-a')).toMatchObject({initialQty:500000,expiresOn:'2026-12-26'})
 await dismiss(page);await openHomeReceipt(page);const home=page.getByRole('dialog',{name:'Добавить покупку'});await chooseIngredient(home,'Товар','Упаковка А');await expect(home.getByLabel('Количество (г)',{exact:true})).toHaveValue('');await expect(home.getByLabel('Годен до')).toHaveValue('')
 expect(await home.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true)
})

test('recipe row package defaults and compatible manual values preserve exact quantities; forecast explicit amount wins',async({page,isMobile})=>{
 await seed(page);await nav(page,'Рецепты').click();const before=await records(page)
 if(isMobile){await page.setViewportSize({width:320,height:760});await page.addStyleTag({content:'html{font-size:200%}'})}
 await openNewRecipe(page);const recipe=page.getByRole('dialog',{name:'Новый рецепт',exact:true}),qty=recipe.getByLabel('Количество 1'),unit=recipe.getByLabel('Единица 1')
 await expect(qty).toHaveValue('');await product(recipe,'Товар 1','Упаковка А');await expect(qty).toHaveValue('500');await product(recipe,'Товар 1','Упаковка Б');await expect(qty).toHaveValue('250')
 await qty.fill('125');await product(recipe,'Товар 1','Упаковка А');await expect(qty).toHaveValue('125');await qty.fill('');await product(recipe,'Товар 1','Упаковка Б');await expect(qty).toHaveValue('')
 await qty.fill('120');await product(recipe,'Товар 1','Упаковка В');await expect(unit).toHaveValue('ml');await expect(qty).toHaveValue('');await expect(recipe.getByText('Ингредиент или единица изменились. Введите количество заново.')).toBeVisible()
 await product(recipe,'Товар 1','Упаковка А');await expect(unit).toHaveValue('g');await qty.fill('850');await recipe.getByLabel('Название рецепта').fill('Рецепт автозаполнения');expect(await records(page)).toEqual(before)
 await recipe.getByRole('button',{name:'Сохранить рецепт'}).click();await expect(recipe).toHaveCount(0);await dismiss(page)
 const card=page.getByRole('article').filter({has:page.getByRole('heading',{name:'Рецепт автозаполнения',exact:true})});await card.getByRole('button',{name:'Редактировать рецепт'}).click();const editor=page.getByRole('dialog',{name:'Редактировать рецепт'});await expect(editor.getByLabel('Количество 1')).toHaveValue('850');await product(editor,'Товар 1','Упаковка Б');await expect(editor.getByLabel('Количество 1')).toHaveValue('850');await editor.getByRole('button',{name:'Отмена',exact:true}).click();await discardChangedDraft(page)
 await nav(page,'Рацион').click();await page.getByRole('button',{name:'Запланировать приготовление'}).click();const cooking=page.getByRole('dialog',{name:'Новое приготовление'});await chooseRecipe(cooking,'Рецепт','Рецепт автозаполнения');await cooking.getByRole('button',{name:'Добавить приготовление'}).click();await expect(cooking).toHaveCount(0);await dismiss(page)
 await nav(page,'Закупки').click();await openShoppingSections(page);await page.getByRole('button',{name:'Заполнить форму покупки'}).click();const purchase=page.getByRole('dialog',{name:'Добавить покупку'});await expect(purchase.getByLabel(/^Количество/)).toHaveValue('1000');await expect(purchase.getByLabel('Годен до')).toHaveValue('2026-12-30');expect((await records(page)).stockLots).toEqual(before.stockLots)
})

test('imported recipe row retains explicit amount after choosing a compatible package and cancelling writes nothing',async({page,isMobile})=>{
 await seed(page);await nav(page,'Рецепты').click();const before=await records(page)
 if(isMobile){await page.setViewportSize({width:320,height:760});await page.addStyleTag({content:'html{font-size:200%}'})}
 const imported=await openTextImport(page)
 await parseTextImport(imported,'Импорт упаковки (1 порция)\nОвёс автозаполнение — 125 г')
 await startIngredients(imported)
 const amount=imported.getByLabel('Количество',{exact:true})
 await expect(amount).toHaveValue('125')
 await imported.getByRole('button',{name:'Указать конкретную упаковку'}).click()
 await product(imported,'Конкретная упаковка','Упаковка А')
 await expect(imported.getByRole('combobox',{name:'Конкретная упаковка',exact:true})).toHaveValue(/Упаковка А/)
 await expect(amount).toHaveValue('125')
 await expect(imported.getByLabel('Единица',{exact:true})).toHaveValue('g')
 expect(await records(page)).toEqual(before)
 await importShell(page).getByRole('button',{name:'Закрыть импорт рецепта'}).click()
 await discardChangedDraft(page)
 await expect(imported).toHaveCount(0)
 expect(await records(page)).toEqual(before)
})

test('fixed scanner purchase offers one package and known editable expiry',async({page})=>{
 await seed(page);await presentBarcode(page,'4006381333931');await page.getByRole('button',{name:'Открыть сканер'}).click();const scanner=page.getByRole('dialog',{name:'Сканер',exact:true});await scanner.getByRole('button',{name:'Купил',exact:true}).click();const purchase=page.getByRole('dialog',{name:'Добавить покупку'}),qty=purchase.getByLabel(/^Количество/),expiry=purchase.getByLabel('Годен до')
 await expect(qty).toHaveValue('500');await expect(expiry).toHaveValue('2026-12-30');await expiry.fill('');await purchase.getByLabel('Дата покупки').fill('2026-12-27');await expect(expiry).toHaveValue('');await expect(qty).toHaveValue('500')
 await qty.fill('1000');await purchase.getByText('Упаковки по 500 г',{exact:true}).click();await expect(qty).toHaveValue('2');await purchase.getByRole('group',{name:'Способ указания количества'}).getByText('г',{exact:true}).click();await expect(qty).toHaveValue('1000')
 await qty.fill('125');await purchase.getByText('Упаковки по 500 г',{exact:true}).click();const question=page.getByRole('dialog',{name:'Изменить способ указания количества?'});await question.getByRole('button',{name:'Оставить количество'}).click();await expect(qty).toHaveValue('125');await expect(purchase.getByRole('radio',{name:'г',exact:true})).toBeChecked()
 await purchase.getByText('Упаковки по 500 г',{exact:true}).click();await question.getByRole('button',{name:'Изменить и очистить'}).click();await expect(qty).toHaveValue('');await purchase.getByRole('group',{name:'Способ указания количества'}).getByText('г',{exact:true}).click();await expect(qty).toHaveValue('')
})

 test('explicit recipe unit and cleared amount are manual; removing SKU clears only automatic amount',async({page})=>{
 await seed(page);await nav(page,'Рецепты').click();const before=await records(page);await openNewRecipe(page);const recipe=page.getByRole('dialog',{name:'Новый рецепт'});const qty=recipe.getByLabel('Количество 1'),unit=recipe.getByLabel('Единица 1');await unit.selectOption('kg');await product(recipe,'Товар 1','Упаковка А');await expect(unit).toHaveValue('kg');await expect(qty).toHaveValue('');await qty.fill('0.125');await chooseIngredient(recipe,'Товар 1','Без конкретного товара');await expect(qty).toHaveValue('0.125');await expect(unit).toHaveValue('kg')
 await recipe.getByRole('button',{name:'Добавить ингредиент',exact:true}).click();await product(recipe,'Товар 2','Упаковка Б');await expect(recipe.getByLabel('Количество 2')).toHaveValue('250');await chooseIngredient(recipe,'Товар 2','Без конкретного товара');await expect(recipe.getByLabel('Количество 2')).toHaveValue('');expect(await records(page)).toEqual(before)
})

 test('purchase and home source switch preserves explicit compatible quantity and manual clear',async({page})=>{
 await seed(page);const before=await records(page);await openPlannedEating(page);const eating=page.getByRole('dialog',{name:'Запланировать употребление'});await eating.getByRole('button',{name:'Товар из запасов'}).click();await eating.getByRole('button',{name:'Добавить партию товара'}).click();const receipt=page.getByRole('dialog',{name:'Добавить в запасы'}),qty=receipt.locator('input[name=quantity]');await chooseIngredient(receipt,'Товар','Упаковка А');await expect(qty).toHaveValue('500');await receipt.getByRole('button',{name:'Запас дома',exact:true}).click();await expect(qty).toHaveValue('');await qty.fill('125');await receipt.getByRole('button',{name:'Покупка',exact:true}).click();await expect(qty).toHaveValue('125');await chooseIngredient(receipt,'Товар','Упаковка Б');await expect(qty).toHaveValue('125');await receipt.getByRole('button',{name:'Запас дома',exact:true}).click();await chooseIngredient(receipt,'Товар','Упаковка А');await expect(qty).toHaveValue('125');await qty.fill('');await receipt.getByRole('button',{name:'Покупка',exact:true}).click();await expect(qty).toHaveValue('');expect(await records(page)).toEqual(before)
})
