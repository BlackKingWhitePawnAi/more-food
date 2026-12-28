import {expect,test,type Page} from '@playwright/test'
import {chooseIngredient} from './search-select-helper'
const openRecipes=async(page:Page)=>{await page.goto('./');await page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name:'Рецепты',exact:true}).click()}
const library=(page:Page)=>page.getByRole('region',{name:'Готовые рецепты UniTools'})
async function records(page:Page){
  return page.evaluate(()=>new Promise<{recipes:Record<string,unknown>[];items:Record<string,unknown>[];stock:number;products:number;ingredients:number}>((resolve,reject)=>{
    const req=indexedDB.open('more-food');req.onerror=()=>reject(req.error);req.onsuccess=()=>{
      const db=req.result,tx=db.transaction(['recipes','recipeItems','stockOperations','products','ingredients'],'readonly')
      const recipes=tx.objectStore('recipes').getAll(),items=tx.objectStore('recipeItems').getAll(),stock=tx.objectStore('stockOperations').count(),products=tx.objectStore('products').count(),ingredients=tx.objectStore('ingredients').count()
      tx.oncomplete=()=>{db.close();resolve({recipes:recipes.result,items:items.result,stock:stock.result,products:products.result,ingredients:ingredients.result})};tx.onerror=()=>{db.close();reject(tx.error)}
    }
  }))
}
test('all 501 source recipes searchable and filtered, lazy offline library with no writes',async({page,context,isMobile})=>{
  if(isMobile)await page.setViewportSize({width:320,height:800})
  await page.goto('./')
  await expect(page.getByTestId('pwa-status')).toHaveText('Офлайн-доступ готов')
  await page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name:'Рецепты',exact:true}).click()
  const shelf=library(page)
  await expect(shelf.getByRole('status')).toContainText('Найдено: 501 из 501')
  const before=await records(page);expect(before.recipes).toEqual([])
  await expect(shelf.getByRole('heading',{level:3})).toHaveCount(24)
  await shelf.getByRole('button',{name:/Показать ещё/}).click()
  await expect(shelf.getByRole('heading',{level:3})).toHaveCount(48)
  await shelf.getByRole('button',{name:'Завтрак',exact:true}).click();await expect(shelf.getByRole('status')).toContainText('Найдено: 25 из 501')
  await shelf.getByRole('button',{name:'Десерт',exact:true}).click()
  const orCount=Number((await shelf.getByRole('status').textContent())?.match(/Найдено: (\d+)/)?.[1]);expect(orCount).toBeGreaterThan(25)
  await shelf.getByRole('button',{name:'До 30 мин',exact:true}).click()
  const andCount=Number((await shelf.getByRole('status').textContent())?.match(/Найдено: (\d+)/)?.[1]);expect(andCount).toBeGreaterThan(0);expect(andCount).toBeLessThan(orCount)
  await shelf.getByRole('button',{name:'Сбросить фильтры'}).click()
  await shelf.getByLabel('Поиск готовых рецептов').fill('Italy')
  await expect(shelf.getByRole('status')).not.toContainText('501 из 501')
  await shelf.getByLabel('Поиск готовых рецептов').fill('Spaghetti carbonara')
  await expect(shelf.getByRole('status')).toContainText('Найдено: 1 из 501')
  const trigger=shelf.getByRole('button',{name:'Открыть рецепт Спагетти карбонара'})
  if(isMobile){await page.addStyleTag({content:'html{font-size:200%}'});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true)}
  await trigger.click()
  const detail=page.getByRole('dialog',{name:'Спагетти карбонара',exact:true})
  await expect(detail.getByText('По вкусу',{exact:true})).toBeVisible()
  await expect(detail.getByText('690',{exact:true})).toBeVisible()
  expect(await detail.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true)
  await page.keyboard.press('Escape');await expect(trigger).toBeFocused()
  expect(await records(page)).toEqual(before)
  await context.setOffline(true)
  await page.reload()
  await page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name:'Рецепты',exact:true}).click()
  await expect(shelf.getByRole('status')).toContainText('Найдено: 501 из 501')
  expect(await records(page)).toEqual(before)
})
test('source transfer uses existing review/editor and saves only an attributed explicit copy',async({page,isMobile})=>{
  if(isMobile)await page.setViewportSize({width:320,height:800})
  const external:string[]=[]
  page.on('request',req=>{const url=new URL(req.url());if(url.protocol==='https:'||url.protocol==='http:'&&url.hostname!=='127.0.0.1')external.push(url.href)})
  await openRecipes(page)
  const shelf=library(page)
  await expect(shelf.getByRole('status')).toContainText('Найдено: 501 из 501')
  const before=await records(page)
  await shelf.getByLabel('Поиск готовых рецептов').fill('Spaghetti carbonara')
  await shelf.getByRole('button',{name:'Открыть рецепт Спагетти карбонара'}).click()
  await page.getByRole('dialog',{name:'Спагетти карбонара',exact:true}).getByRole('button',{name:'Перенести в мои рецепты'}).click()
  const review=page.getByRole('dialog',{name:'Проверка готового рецепта'})
  await expect(review.getByLabel('Название из подборки')).toHaveValue('Спагетти карбонара')
  await expect(review.getByLabel('Количество строки 7')).toHaveValue('')
  await expect(review.getByText(/Соль для воды — по вкусу/)).toBeVisible()
  expect(await records(page)).toEqual(before)
  // Existing dialog's discard decision preserves the review on refusal.
  await review.getByRole('button',{name:'Закрыть импорт рецепта'}).click()
  await page.getByRole('dialog',{name:'Закрыть без сохранения?'}).getByRole('button',{name:'Продолжить редактирование'}).click()
  await expect(review.getByLabel('Количество строки 7')).toHaveValue('')
  await chooseIngredient(review,'Ингредиент строки 1','Макароны сухие')
  for(let index=2;index<=7;index++){
    await review.getByRole('checkbox',{name:'Исключить строку '+index+' из количественного рецепта'}).check()
    await review.getByLabel('Причина исключения '+index).fill('Не использую в этой версии')
  }
  await review.getByRole('button',{name:'Перенести в форму рецепта'}).click()
  const form=page.getByRole('dialog',{name:'Новый рецепт',exact:true})
  await expect(form.getByText(/Справочное КБЖУ источника/)).toContainText('690')
  await expect(form.getByLabel('Приготовление (необязательно)')).toHaveValue(/Соль для воды — по вкусу/)
  expect(await records(page)).toEqual(before)
  await form.getByLabel('Название рецепта').fill('Моя версия карбонары')
  if(isMobile){await page.addStyleTag({content:'html{font-size:200%}'});expect(await form.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true)}
  await form.getByRole('button',{name:'Сохранить рецепт'}).click()
  await expect(page.getByRole('heading',{name:'Моя версия карбонары'})).toBeVisible()
  const after=await records(page);expect(after.recipes).toHaveLength(1)
  expect(after.recipes[0]).toMatchObject({title:'Моя версия карбонары',recipeOrigin:{kind:'starter',sourceId:'unitools:spaghetti-carbonara',license:'CC BY-SA 4.0',attribution:'UniTools — theunitools.com',originNutrition:{kcal:690,estimated:true}}})
  expect(after.items).toHaveLength(1);expect(after.stock).toBe(before.stock);expect(after.products).toBe(before.products);expect(after.ingredients).toBe(before.ingredients)
  await page.reload()
  await page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name:'Рецепты',exact:true}).click()
  await expect(page.getByRole('heading',{name:'Моя версия карбонары'})).toBeVisible()
  await expect(page.getByText(/Справочное КБЖУ источника/)).toContainText('690')
  await expect(page.getByRole('button',{name:'Мои рецепты (1)',exact:true})).toHaveAttribute('aria-pressed','true')
  expect(await records(page)).toEqual(after);expect(external).toEqual([])
})
test.describe('corrupt source retry',()=>{
  test.use({serviceWorkers:'block'})
  test('rejects a corrupt payload and verifies exactly one fresh retry',async({page})=>{
    let requests=0
    await page.route('**/data/unitools-recipes-v2.json',async route=>{requests++;if(requests===1)await route.fulfill({status:200,contentType:'application/json',body:'{}'});else await route.continue()})
    await openRecipes(page)
    await expect(library(page).getByRole('status')).toContainText('Найдено: 501 из 501')
    expect(requests).toBe(2)
  })
})
