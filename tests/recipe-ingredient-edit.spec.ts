import {openNewRecipe} from './recipe-header-helper'
import {openCatalogueCreate} from './catalogue-header-helper'
import { expect,test,type Page } from '@playwright/test'
import { chooseIngredient } from './search-select-helper'
import { discardChangedDraft } from './question-helper'

async function rows(page:Page){
  return page.evaluate(()=>new Promise<Record<string,unknown[]>>((resolve,reject)=>{
    const request=indexedDB.open('more-food')
    request.onerror=()=>reject(request.error)
    request.onsuccess=()=>{
      const db=request.result
      const tables=['ingredients','products','recipes','recipeItems','mealPlans','stockLots','stockOperations','cookedBatches']
      const tx=db.transaction(tables,'readonly'),values:Record<string,unknown[]>={}
      for(const table of tables){
        const read=tx.objectStore(table).getAll()
        read.onsuccess=()=>{values[table]=read.result}
      }
      tx.oncomplete=()=>{db.close();resolve(values)}
      tx.onerror=()=>{db.close();reject(tx.error)}
    }
  }))
}

test('recipe ingredient row opens the canonical editor, refreshes fallback and preserves the selected SKU and quantities',async({page,isMobile})=>{
  await page.addInitScript(()=>localStorage.setItem('more-food:onboarding:v2',JSON.stringify({version:2,enabled:false,seen:[]})))
  await page.goto('./')
  const nav=page.getByRole('navigation',{name:'Основная навигация'})
  await nav.getByRole('button',{name:'Продукты',exact:true}).click()
  await openCatalogueCreate(page,'ingredient')
  const first=page.getByRole('dialog',{name:'Новый ингредиент',exact:true})
  await first.getByLabel('Название',{exact:true}).fill('Тестовая крупа для карточки')
  await first.getByLabel('ккал',{exact:true}).fill('200')
  await first.getByRole('button',{name:'Сохранить',exact:true}).click()
  await expect(first).toHaveCount(0)
  await openCatalogueCreate(page,'product')
  await chooseIngredient(page,'Ингредиент','Тестовая крупа для карточки')
  await page.getByLabel('Название',{exact:true}).fill('Упаковка для карточки')
  await page.getByLabel('Размер упаковки').fill('500')
  await page.getByLabel('ккал',{exact:true}).fill('100')
  await page.getByRole('button',{name:'Сохранить',exact:true}).click()
  await expect(page.getByText('Упаковка для карточки',{exact:true})).toBeVisible()
  await nav.getByRole('button',{name:'Рецепты',exact:true}).click()
  await openNewRecipe(page)
  const recipe=page.getByRole('dialog',{name:'Новый рецепт',exact:true})
  await recipe.getByLabel('Название рецепта').fill('Блюдо для правки состава')
  await chooseIngredient(recipe,'Ингредиент 1','Тестовая крупа для карточки')
  await recipe.getByLabel('Количество 1').fill('100')
  await recipe.getByRole('button',{name:'Добавить ингредиент',exact:true}).click()
  await chooseIngredient(recipe,'Ингредиент 2','Тестовая крупа для карточки')
  await chooseIngredient(recipe,'Товар 2','Упаковка для карточки · 500 г','Упаковка для карточки')
  await recipe.getByLabel('Количество 2').fill('50')
  await recipe.getByRole('button',{name:'Сохранить рецепт'}).click()
  const card=page.getByRole('article').filter({has:page.getByRole('heading',{name:'Блюдо для правки состава'})})
  const total=card.getByRole('region',{name:'КБЖУ всего блюда'})
  await expect(total).toContainText('250')
  const generic=card.getByRole('button',{name:/Редактировать ингредиент: Тестовая крупа для карточки, 100 г/})
  const sku=card.getByRole('button',{name:/Редактировать ингредиент: Тестовая крупа для карточки, 50 г, товар Упаковка для карточки/})
  await expect(generic).toBeVisible()
  // The whole row is a touch target; avoid a second external gap/padding
  // between targets. Preserve wraps, theme independence and 200% text.
  const originalViewport=page.viewportSize()
  const original=await page.evaluate(()=>({font:document.documentElement.style.fontSize,theme:document.documentElement.getAttribute('data-theme')}))
  for(const theme of ['light','dark'])for(const width of [320,360,393,430])for(const scale of ['100%','200%']){
    await page.setViewportSize({width,height:900})
    await page.evaluate(({theme,scale})=>{
      document.documentElement.setAttribute('data-theme',theme)
      document.documentElement.style.fontSize=scale
      return new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve())))
    },{theme,scale})
    const first=await generic.boundingBox(),second=await sku.boundingBox()
    expect(first).not.toBeNull();expect(second).not.toBeNull()
    if(!first||!second)throw new Error('Ingredient rows must remain visible')
    expect(first.height).toBeGreaterThanOrEqual(48)
    expect(second.height).toBeGreaterThanOrEqual(48)
    expect(second.y-(first.y+first.height)).toBeGreaterThanOrEqual(-1)
    expect(second.y-(first.y+first.height)).toBeLessThanOrEqual(2)
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true)
  }
  await page.evaluate(({font,theme})=>{
    document.documentElement.style.fontSize=font
    if(theme===null)document.documentElement.removeAttribute('data-theme')
    else document.documentElement.setAttribute('data-theme',theme)
  },original)
  if(originalViewport)await page.setViewportSize(originalViewport)
  const before=await rows(page)
  if(isMobile){await page.setViewportSize({width:320,height:760});await page.addStyleTag({content:'html{font-size:200%}'})}
  expect(await generic.evaluate(el=>el.getBoundingClientRect().height)).toBeGreaterThanOrEqual(48)
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true)
  if(isMobile)await sku.tap();else{await sku.focus();await page.keyboard.press('Enter')}
  const editor=page.getByRole('dialog',{name:'Редактировать ингредиент',exact:true})
  await expect(editor).toBeVisible()
  await expect(editor.getByLabel('Название',{exact:true})).toHaveValue('Тестовая крупа для карточки')
  await expect(editor.getByLabel('ккал',{exact:true})).toHaveValue('200')
  expect(await editor.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true)
  await editor.getByLabel('ккал',{exact:true}).fill('999')
  await editor.getByRole('button',{name:'Отмена',exact:true}).click()
  await discardChangedDraft(page)
  await expect(editor).toHaveCount(0)
  await expect(sku).toBeFocused()
  expect(await rows(page)).toEqual(before)
  if(isMobile)await generic.tap();else{await generic.focus();await page.keyboard.press('Space')}
  await expect(editor).toBeVisible()
  await editor.getByLabel('ккал',{exact:true}).fill('300')
  await editor.getByRole('button',{name:'Сохранить',exact:true}).click()
  await expect(editor).toHaveCount(0)
  await expect(generic).toBeFocused()
  await expect(total).toContainText('350')
  await expect(card.getByRole('button',{name:'Поделиться',exact:true})).toBeEnabled()
  const after=await rows(page)
  expect(after.ingredients?.length).toBe(before.ingredients?.length)
  expect(after.products).toEqual(before.products)
  for(const table of ['mealPlans','stockLots','stockOperations','cookedBatches'])expect(after[table]).toEqual(before[table])
  expect(after.recipeItems?.length).toBe(before.recipeItems?.length)
  await page.reload()
  await nav.getByRole('button',{name:'Рецепты',exact:true}).click()
  await expect(total).toContainText('350')
  await expect(sku).toBeVisible()
})
