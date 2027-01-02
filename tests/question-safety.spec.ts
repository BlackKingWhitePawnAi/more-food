import {openTextImport,parseTextImport,startIngredients,importShell} from './recipe-import-helper'
import {openNewRecipe,newRecipeTrigger} from './recipe-header-helper'
import {catalogueCreateTrigger,openCatalogueCreate} from './catalogue-header-helper'
import {expect,test,type Page} from '@playwright/test'
import {chooseIngredient} from './search-select-helper'

const nav=(page:Page,name:string)=>page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name,exact:true})
const question=(page:Page)=>page.getByRole('dialog',{name:'Закрыть без сохранения?',exact:true})
const fabQuestion=(page:Page)=>page.getByRole('dialog',{name:'Отменить операцию?',exact:true})
async function counts(page:Page){
 return page.evaluate(()=>new Promise<Record<string,number>>((resolve,reject)=>{
  const request=indexedDB.open('more-food');request.onerror=()=>reject(request.error)
  request.onsuccess=()=>{const db=request.result,names=['ingredients','products','recipes','recipeItems','mealPlans','stockLots','stockOperations'],tx=db.transaction(names),rows=names.map(name=>[name,tx.objectStore(name).count()] as const);tx.oncomplete=()=>{db.close();resolve(Object.fromEntries(rows.map(([name,result])=>[name,result.result])))};tx.onerror=()=>{db.close();reject(tx.error)}}
 }))
}
async function confirm(page:Page){await expect(question(page)).toBeVisible();await question(page).getByRole('button',{name:'Не сохранять',exact:true}).click();await expect(question(page)).toHaveCount(0)}
async function safe(page:Page){const cancel=question(page).getByRole('button',{name:'Продолжить редактирование',exact:true});await expect(cancel).toBeFocused();return cancel}

test('pristine dialog closes directly; filled product X, Escape and Cancel are guarded with retained values and no writes',async({page,isMobile})=>{
 await page.goto('./');await nav(page,'Продукты').click()
 const create=catalogueCreateTrigger(page),product=page.getByRole('dialog',{name:'Новый товар',exact:true})
 await expect(create).toBeEnabled();const before=await counts(page)
 if(isMobile){await page.setViewportSize({width:320,height:760});await page.addStyleTag({content:'html{font-size:200%}'})}
 await openCatalogueCreate(page,'product');await product.getByRole('button',{name:'Закрыть карточку товара'}).click();await expect(product).toHaveCount(0);await expect(question(page)).toHaveCount(0)
 await openCatalogueCreate(page,'product');await chooseIngredient(product,'Ингредиент','Гречневая крупа сухая');await product.getByLabel('Название',{exact:true}).fill('Сохранённый черновик');await product.getByLabel('Размер упаковки').fill('250')
 const close=product.getByRole('button',{name:'Закрыть карточку товара'});await close.click()
 const q=question(page);await expect(q).toBeVisible();expect(await q.evaluate(el=>el.matches(':modal')&&el.scrollWidth<=el.clientWidth+1&&document.documentElement.scrollWidth<=document.documentElement.clientWidth+1)).toBe(true)
 expect(await page.locator('dialog:modal').count()).toBe(2);await safe(page)
 await page.keyboard.press('Escape');await expect(q).toHaveCount(0);await expect(close).toBeFocused();await expect(product.getByLabel('Название',{exact:true})).toHaveValue('Сохранённый черновик');expect(await counts(page)).toEqual(before)
 const name=product.getByLabel('Название',{exact:true});await name.focus();await page.keyboard.press('Escape');await safe(page);await q.getByRole('button',{name:'Продолжить редактирование'}).click();await expect(name).toBeFocused()
 await product.getByRole('button',{name:'Отмена',exact:true}).click();await safe(page);await confirm(page);await expect(product).toHaveCount(0);await expect(create).toBeFocused();expect(await counts(page)).toEqual(before)
})

test('nested recipe draft and FAB question decline retain exact parent and child state; confirmed discard writes nothing',async({page,isMobile})=>{
 await page.goto('./');await nav(page,'Рецепты').click();const open=newRecipeTrigger(page);await expect(open).toBeEnabled();const before=await counts(page)
 if(isMobile){await page.setViewportSize({width:320,height:760});await page.addStyleTag({content:'html{font-size:200%}'})}
 await openNewRecipe(page);const recipe=page.getByRole('dialog',{name:'Новый рецепт',exact:true});await recipe.getByLabel('Название рецепта').fill('Черновик рецепта');await recipe.getByLabel('Количество 1').fill('125')
 const plus=recipe.getByRole('button',{name:'Добавить ингредиент 1'});await plus.click();const child=page.getByRole('dialog',{name:'Новый ингредиент',exact:true});await child.getByLabel('Название',{exact:true}).fill('Черновик ингредиента')
 await child.getByRole('button',{name:'Отмена',exact:true}).click();await safe(page);expect(await page.locator('dialog:modal').count()).toBe(3)
 await question(page).getByRole('button',{name:'Продолжить редактирование'}).click();await expect(child.getByLabel('Название',{exact:true})).toHaveValue('Черновик ингредиента')
 await child.getByRole('button',{name:'Свернуть'}).click();await expect(page.locator('dialog:modal')).toHaveCount(0);await nav(page,'Рацион').click()
 const fab=page.getByRole('button',{name:'Незавершённые дела: 1'});await fab.click();const panel=page.getByRole('region',{name:'Незавершённые операции'});await panel.getByRole('button',{name:'Отменить',exact:true}).click();await expect(fabQuestion(page)).toBeVisible();await expect(fabQuestion(page).getByRole('button',{name:'Оставить'})).toBeFocused();await page.keyboard.press('Escape');await expect(fabQuestion(page)).toHaveCount(0);await expect(panel).toBeVisible();await panel.getByRole('button',{name:'Продолжить'}).click()
 await expect(child.getByLabel('Название',{exact:true})).toHaveValue('Черновик ингредиента');await child.getByRole('button',{name:'Отмена',exact:true}).click();await confirm(page);await expect(child).toHaveCount(0);await expect(plus).toBeFocused();await expect(recipe.getByLabel('Название рецепта')).toHaveValue('Черновик рецепта');await expect(recipe.getByLabel('Количество 1')).toHaveValue('125')
 await recipe.getByRole('button',{name:'Свернуть'}).click();await fab.click();await panel.getByRole('button',{name:'Отменить',exact:true}).click();await fabQuestion(page).getByRole('button',{name:'Отменить операцию'}).click();await expect(fab).toHaveCount(0);await expect(page.locator('dialog:modal')).toHaveCount(0);expect(await counts(page)).toEqual(before)
})

test('purchase and inline OCR Cancel ask before cleaning, rejecting retains source and parent',async({page})=>{
 await page.goto('./');await nav(page,'Закупки').click();const add=page.getByRole('button',{name:'Добавить покупку'});await expect(add).toBeEnabled();const before=await counts(page)
 await add.click();const purchase=page.getByRole('dialog',{name:'Добавить покупку'});const amount=purchase.getByLabel(/^Количество/);await amount.fill('125');await purchase.getByRole('button',{name:'Закрыть форму покупки'}).click();await safe(page);await question(page).getByRole('button',{name:'Продолжить редактирование'}).click();await expect(amount).toHaveValue('125');await purchase.getByRole('button',{name:'Отмена',exact:true}).click();await confirm(page);await expect(purchase).toHaveCount(0)
 await nav(page,'Продукты').click();await openCatalogueCreate(page,'product');const product=page.getByRole('dialog',{name:'Новый товар',exact:true});await product.getByLabel('Название',{exact:true}).fill('Родительская карточка');await product.getByRole('button',{name:'Распознать этикетку по фото'}).click()
 const ocr=product.getByRole('region',{name:'Распознавание этикетки'}),raw=ocr.getByLabel('Текст лицевой стороны');await raw.fill('Ручной текст этикетки');await product.getByRole('button',{name:'Закрыть распознавание'}).click();await safe(page);await question(page).getByRole('button',{name:'Продолжить редактирование'}).click();await expect(raw).toHaveValue('Ручной текст этикетки')
 await ocr.getByRole('button',{name:'Отмена',exact:true}).click();await safe(page);await confirm(page);await expect(ocr).toHaveCount(0);await expect(product.getByLabel('Название',{exact:true})).toHaveValue('Родительская карточка');await product.getByRole('button',{name:'Отмена',exact:true}).click();await confirm(page);await expect(product).toHaveCount(0);expect(await counts(page)).toEqual(before)
})

test('reparsing a recipe asks before replacing edited rows; refusal preserves review',async({page})=>{
 await page.goto('./');await nav(page,'Рецепты').click();const before=await counts(page)
 const review=await openTextImport(page)
 await parseTextImport(review,'Гречка (2 порции)\nГречневая крупа — 120 г')
 const title=review.getByLabel('Название',{exact:true});await title.fill('Моя проверенная версия')
 await startIngredients(review);await expect(review.getByLabel('Количество',{exact:true})).toHaveValue('120')
 await review.getByRole('button',{name:'Назад',exact:true}).click()
 await review.getByRole('button',{name:'Назад',exact:true}).click()
 const raw=review.getByLabel('Текст рецепта')
 await raw.fill('Рис (3 порции)\nРис — 180 г');await review.getByRole('button',{name:'Распознать рецепт'}).click();const replacement=page.getByRole('dialog',{name:'Заменить черновик рецепта?'})
 await expect(replacement.getByRole('button',{name:'Оставить прежний'})).toBeFocused();await replacement.getByRole('button',{name:'Оставить прежний'}).click()
 await expect(raw).toHaveValue('Рис (3 порции)\nРис — 180 г');expect(await counts(page)).toEqual(before)
 await review.getByRole('button',{name:'Вернуться к черновику'}).click();await expect(title).toHaveValue('Моя проверенная версия')
 await startIngredients(review);await expect(review.getByLabel('Количество',{exact:true})).toHaveValue('120');expect(await counts(page)).toEqual(before)
 await review.getByRole('button',{name:'Назад',exact:true}).click();await review.getByRole('button',{name:'Назад',exact:true}).click()
 await raw.fill('');await expect(review.getByRole('button',{name:'Распознать рецепт'})).toBeDisabled()
 await raw.fill('Рис (3 порции)\nРис — 180 г');await review.getByRole('button',{name:'Распознать рецепт'}).click();await replacement.getByRole('button',{name:'Заменить',exact:true}).click()
 await expect(title).toHaveValue('Рис');await startIngredients(review);await expect(review.getByLabel('Количество',{exact:true})).toHaveValue('180');expect(await counts(page)).toEqual(before)
 await importShell(page).getByRole('button',{name:'Закрыть импорт рецепта'}).click();await confirm(page);await expect(review).toHaveCount(0);expect(await counts(page)).toEqual(before)
})
