import {openNewRecipe} from './recipe-header-helper'
import {openCatalogueCreate} from './catalogue-header-helper'
import {openShoppingSections} from './stock-group-helper'
import {expect,test,type Locator} from '@playwright/test'

test.beforeEach(async({page})=>{await page.addInitScript(()=>localStorage.setItem('more-food:theme:v1',JSON.stringify({version:1,mode:'light',start:'20:00',end:'07:00'})))})
import {chooseIngredient,chooseRecipe} from './search-select-helper'

async function visualSurface(locator:Locator){
  return locator.evaluate(el=>{
    const style=getComputedStyle(el)
    return {shadow:style.boxShadow,border:style.borderTopWidth,color:style.borderTopColor}
  })
}
async function raised(locator:Locator){
  await expect(locator).toBeVisible()
  const paint=await visualSurface(locator)
  expect(paint.shadow).not.toBe('none')
  expect(paint.border==='0px'||paint.color==='rgba(0, 0, 0, 0)').toBe(true)
}
async function outlined(locator:Locator){
  await expect(locator).toBeVisible()
  expect(await visualSurface(locator)).toEqual({shadow:'none',border:'1px',color:'rgb(213, 221, 206)'})
}

async function flat(locator:Locator){
  await expect(locator).toBeVisible()
  expect(await locator.evaluate(el=>{const style=getComputedStyle(el);return {shadow:style.boxShadow,borders:[style.borderTopWidth,style.borderRightWidth,style.borderBottomWidth,style.borderLeftWidth]}})).toEqual({shadow:'none',borders:['0px','0px','0px','0px']})
}

test('major day and recipe raised, nested groups outlined, planned ingredient rows flat',async({page,isMobile},info)=>{
  test.setTimeout(90000)
  const nav=page.getByRole('navigation',{name:'Основная навигация'})
  const go=(name:string)=>nav.getByRole('button',{name,exact:true}).click()
  await page.clock.setFixedTime(new Date('2026-03-15T12:00:00Z'))
  await page.setViewportSize({width:isMobile?393:1280,height:900})
  await page.goto('./')
  await go('Рецепты')
  await openNewRecipe(page)
  const recipe=page.getByRole('dialog',{name:'Новый рецепт'})
  await page.getByRole('textbox',{name:'Название рецепта',exact:true}).fill('Блюдо и вложенные карточки')
  const selector=page.getByRole('combobox',{name:'Ингредиент 1',exact:true})
  await selector.click()
  const menu=page.getByRole('listbox',{name:'Ингредиент 1',exact:true}).locator('..')
  await expect(menu).toBeVisible()
  // The searchable menu is no longer an inline nested card; it really
  // overlays adjacent controls and must retain its own elevation.
  const overlay=await menu.evaluate(el=>({shadow:getComputedStyle(el).boxShadow,position:getComputedStyle(el).position}))
  expect(overlay.shadow).not.toBe('none');expect(overlay.position).toBe('fixed')
  await chooseIngredient(page,'Ингредиент 1','Гречневая крупа сухая')
  await page.getByLabel('Количество 1').fill('200')
  await raised(recipe)
  await outlined(recipe.getByRole('group',{name:'Ингредиент 1'}))
  await page.getByRole('button',{name:'Сохранить рецепт'}).click()
  await expect(page.getByRole('heading',{name:'Блюдо и вложенные карточки'})).toBeVisible()
  const savedRecipe=page.getByRole('article').filter({hasText:'Блюдо и вложенные карточки'})
  await raised(savedRecipe)
  const ingredientRow=savedRecipe.getByRole('listitem').filter({hasText:'Гречневая крупа сухая'})
  expect((await visualSurface(ingredientRow)).shadow).toBe('none')
  await savedRecipe.screenshot({path:info.outputPath('recipe-card.png')})
  while(await page.getByRole('button',{name:'Закрыть уведомление'}).count())await page.getByRole('button',{name:'Закрыть уведомление'}).first().click()
  await go('Рацион')
  await page.getByRole('button',{name:'Запланировать приготовление'}).click()
  await chooseRecipe(page,'Рецепт','Блюдо и вложенные карточки')
  await page.getByRole('button',{name:'Добавить приготовление'}).click()
  const day=page.getByRole('region',{name:'Блюда выбранной даты'})
  const meal=day.getByRole('listitem').filter({hasText:'Блюдо и вложенные карточки'})
  const panel=meal.getByRole('region',{name:'Ингредиенты без выбранного товара'})
  await raised(day)
  await outlined(meal)
  await flat(panel)
  // The #221 planned meal owns the outlined surface; ingredient rows and their
  // containing section are deliberately plain instead of nested panels.
  const ingredientPanel=panel.getByRole('button',{name:/Добавить товар для/}).locator('..')
  expect((await visualSurface(ingredientPanel)).shadow).toBe('none')
  expect(await ingredientPanel.evaluate(el=>getComputedStyle(el).borderLeftWidth)).toBe('0px')
  await expect(meal.getByText('Запланировано',{exact:true})).toBeVisible()
  while(await page.getByRole('button',{name:'Закрыть уведомление'}).count())await page.getByRole('button',{name:'Закрыть уведомление'}).first().click()
  await day.scrollIntoViewIfNeeded()
  await day.screenshot({path:info.outputPath('day-and-meal-normal.png')})
  await go('Закупки');await openShoppingSections(page)
  const needs=page.getByRole('region',{name:'Ингредиенты без выбранного товара'})
  await outlined(needs)
  expect((await visualSurface(needs.getByRole('listitem').first())).shadow).toBe('none')
  await go('Продукты')
  await openCatalogueCreate(page,'product')
  const product=page.getByRole('dialog',{name:'Новый товар'})
  await raised(product)
  await outlined(product.getByRole('group',{name:'КБЖУ (неизвестное оставьте пустым)'}))
  await product.getByRole('button',{name:'Распознать этикетку по фото',exact:true}).click()
  const ocr=product.getByRole('region',{name:'Распознавание этикетки'})
  // Reusable OCR step is raised on the main screen, outlined inside an overlay.
  await outlined(ocr.getByRole('heading',{name:'Фото этикетки',exact:true}).locator('../..'))
  await outlined(ocr.getByRole('group',{name:'Лицевая сторона'}))
  await ocr.getByRole('button',{name:'Отмена',exact:true}).click()
  await product.getByRole('button',{name:'Закрыть карточку товара'}).click()
  await go('Рацион')
  if(isMobile)await page.setViewportSize({width:320,height:900})
  await page.addStyleTag({content:'html{font-size:200%}'})
  await raised(day)
  await outlined(meal)
  await flat(panel)
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+1)).toBe(true)
  expect(await meal.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true)
  await day.scrollIntoViewIfNeeded()
  await day.screenshot({path:info.outputPath('day-and-meal-large-text.png')})
})
