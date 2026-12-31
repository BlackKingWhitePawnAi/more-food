import {openTextImport,parseTextImport,startIngredients} from './recipe-import-helper'
import {openNewRecipe} from './recipe-header-helper'
import {openCatalogueCreate} from './catalogue-header-helper'
import { chooseIngredient, openIngredient } from './search-select-helper'
import {expect,test,type Page} from '@playwright/test'

const longTitle='Длинное название домашнего блюда с запечёнными овощами и ароматными специями для всей семьи'
const longProduct='Очень длинное название продукта из цельнозерновой крупы с натуральными ингредиентами'
const widths=[320,360,393,430,1280]

async function noOverflow(page:Page){
  const metrics=await page.evaluate(()=>{
    const root=document.documentElement
    const main=document.querySelector('main')
    return {document:root.scrollWidth,viewport:window.innerWidth,mainScroll:main?.scrollWidth??0,mainClient:main?.clientWidth??0}
  })
  expect(metrics.document).toBeLessThanOrEqual(metrics.viewport+1)
  expect(metrics.mainScroll).toBeLessThanOrEqual(metrics.mainClient+1)
}
async function resize(page:Page,width:number){
  await page.setViewportSize({width,height:900})
  await noOverflow(page)
}

test('recipe, product, import grids align without broken metric words at phone sizes and large text',async({page},testInfo)=>{
  await page.goto('./')
  const nav=page.getByRole('navigation',{name:'Основная навигация'})
  await nav.getByRole('button',{name:'Продукты',exact:true}).click()
  await openCatalogueCreate(page,'product')
  await chooseIngredient(page,'Ингредиент','Гречневая крупа сухая')
  await page.getByLabel('Название',{exact:true}).fill(longProduct)
  await page.getByLabel('Бренд',{exact:true}).fill('Марка с длинным названием')
  await page.getByLabel('Размер упаковки').fill('800')
  // Form control boundaries at all four phone widths.
  for(const width of widths)await resize(page,width)
  await page.getByRole('button',{name:'Сохранить',exact:true}).click()
  const product=page.getByRole('listitem').filter({hasText:longProduct})
  await expect(product).toBeVisible()
  await product.getByText('КБЖУ и источники',{exact:true}).click()
  const origins=product.locator('dl[aria-label="Источники полей"] > div')
  await expect(origins).toHaveCount(1)
  await expect(origins.locator('dt')).toHaveText('Вручную')
  for(const origin of await origins.all())expect(await origin.evaluate(element=>getComputedStyle(element).boxShadow)).toBe('none')
  for(const width of widths)await resize(page,width)
  await page.setViewportSize({width:393,height:900})
  while(await page.getByRole('button',{name:'Закрыть уведомление'}).count())await page.getByRole('button',{name:'Закрыть уведомление'}).first().click()
  await product.scrollIntoViewIfNeeded()
  await page.screenshot({path:testInfo.outputPath('long-product-393.png')})
  await product.screenshot({path:testInfo.outputPath('product-card-393.png')})
  // Recipe title and metric values remain readable, not truncated.
  await nav.getByRole('button',{name:'Рецепты',exact:true}).click()
  await openNewRecipe(page)
  await page.getByLabel('Название рецепта').fill(longTitle)
  await chooseIngredient(page,'Ингредиент 1','Гречневая крупа сухая')
  await page.getByLabel('Количество 1').fill('1234')
  for(const width of widths)await resize(page,width)
  // Check adjacent input bottom edges on the wide editor row.
  const alignment=await page.locator('[class*="metaGrid"]').evaluate(element=>Array.from(element.querySelectorAll('input')).map(input=>input.getBoundingClientRect().bottom))
  expect(Math.max(...alignment)-Math.min(...alignment)).toBeLessThanOrEqual(2)
  await page.getByRole('button',{name:'Сохранить рецепт'}).click()
  const card=page.getByRole('article').filter({hasText:longTitle})
  await expect(card.getByRole('heading',{name:longTitle,exact:true})).toBeVisible()
  for(const width of widths)await resize(page,width)
  await page.setViewportSize({width:393,height:900})
  const columns=await card.locator('[class*="nutritionGrid"]').first().evaluate(element=>getComputedStyle(element).gridTemplateColumns.split(' ').length)
  expect(columns).toBe(2)
  while(await page.getByRole('button',{name:'Закрыть уведомление'}).count())await page.getByRole('button',{name:'Закрыть уведомление'}).first().click()
  await card.scrollIntoViewIfNeeded()
  await page.screenshot({path:testInfo.outputPath('long-recipe-393.png')})
  await card.screenshot({path:testInfo.outputPath('recipe-card-393.png')})
  await page.setViewportSize({width:1280,height:900})
  await page.screenshot({path:testInfo.outputPath('long-recipe-desktop.png')})
  // A long saved recipe title must also reflow at the maximum accessibility font.
  const enlarged=await page.addStyleTag({content:'html{font-size:200%}'})
  for(const width of [320,360])await resize(page,width)
  await enlarged.evaluate(element=>{element.parentNode?.removeChild(element)})
  // Larger browser font preference: layout changes rather than clipping.
  await page.addStyleTag({content:'html{font-size:125%}'})
  for(const width of [320,393,430,1280])await resize(page,width)
  const wizard=await openTextImport(page)
  await parseTextImport(wizard,'Рецепт с длинным названием (2 порции)\nГречка — 160 г\nСоль — по вкусу')
  await startIngredients(wizard)
  for(const width of widths)await resize(page,width)
  await expect(page.getByLabel('Количество')).toBeVisible()
  await page.setViewportSize({width:393,height:900})
  await page.screenshot({path:testInfo.outputPath('long-import-393.png')})
})

test('catalogue list and product editor fit narrow screens at 200 percent text',async({page})=>{
  await page.goto('./')
  await page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name:'Продукты',exact:true}).click()
  const cabbage=page.getByRole('listitem').filter({hasText:'Капуста краснокочанная сырая'})
  await expect(cabbage).toBeVisible()
  await cabbage.getByText('КБЖУ и источники',{exact:true}).click()
  await page.addStyleTag({content:'html{font-size:200%}'})
  for(const width of [320,360])await resize(page,width)
  await openCatalogueCreate(page,'product')
  await expect(page.getByRole('heading',{name:'Новый товар'})).toBeVisible()
  for(const width of [320,360]){
    await resize(page,width)
    const form=page.locator('main form')
    const metrics=await form.evaluate(element=>({
      scroll:element.scrollWidth,client:element.clientWidth,
      minControl:Math.min(...Array.from(element.querySelectorAll('button,input:not([type=checkbox]):not([type=hidden]),select,textarea')).map(control=>control.getBoundingClientRect().height))
    }))
    expect(metrics.scroll).toBeLessThanOrEqual(metrics.client+1)
    expect(metrics.minControl).toBeGreaterThanOrEqual(48)
    const search=await openIngredient(page,'Ингредиент')
    await search.fill('капуста краснокочанная')
    const option=page.getByRole('option',{name:'Капуста краснокочанная сырая',exact:true})
    await expect(option).toBeVisible()
    await noOverflow(page)
    const size=await option.evaluate(element=>({scroll:element.scrollWidth,client:element.clientWidth,height:element.getBoundingClientRect().height}))
    expect(size.scroll).toBeLessThanOrEqual(size.client+1)
    expect(size.height).toBeGreaterThanOrEqual(48)
    await search.press('Escape')
  }
})

test('ingredient heading keeps icon and overflow menu in the header at phone widths',async({page})=>{
  await page.goto('./')
  await page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name:'Продукты',exact:true}).click()
  const card=page.getByRole('listitem').filter({hasText:'Капуста краснокочанная сырая'})
  await expect(card).toBeVisible()
  const trigger=card.getByRole('button',{name:'Действия ингредиента Капуста краснокочанная сырая',exact:true})
  const detail=card.getByText('КБЖУ и источники',{exact:true})
  await expect(detail).toBeVisible()
  for(const fontSize of ['100%','200%']){
    const style=await page.addStyleTag({content:`html{font-size:${fontSize}}`})
    for(const width of [320,360,393,430]){
      await resize(page,width)
      await expect(trigger).toBeEnabled()
      await expect(card.getByRole('button')).toHaveCount(1)
      const alignment=await card.evaluate(element=>{
        const summary=element.querySelector('summary')!.getBoundingClientRect()
        const bounds=element.getBoundingClientRect(),title=element.querySelector('h4')!.getBoundingClientRect()
        const icon=element.querySelector('[data-testid=ingredient-category-icon]')!.getBoundingClientRect()
        const button=element.querySelector('button[aria-haspopup=menu]')!.getBoundingClientRect()
        return {summaryTop:summary.top,left:bounds.left,right:bounds.right,scroll:element.scrollWidth,client:element.clientWidth,
          titleTop:title.top,iconTop:icon.top,button:{top:button.top,bottom:button.bottom,right:button.right,left:button.left,height:button.height,width:button.width}}
      })
      expect(alignment.scroll).toBeLessThanOrEqual(alignment.client+1)
      expect(alignment.button.height).toBeGreaterThanOrEqual(47.999)
      expect(alignment.button.width).toBeGreaterThanOrEqual(47.999)
      expect(Math.abs(alignment.button.top-alignment.titleTop)).toBeLessThanOrEqual(1)
      expect(Math.abs(alignment.iconTop-alignment.titleTop)).toBeLessThanOrEqual(1)
      expect(alignment.button.bottom).toBeLessThanOrEqual(alignment.summaryTop+1)
      expect(alignment.button.left).toBeGreaterThanOrEqual(alignment.left)
      expect(alignment.button.right).toBeLessThanOrEqual(alignment.right)
      await trigger.click()
      const menu=card.getByRole('menu')
      await expect(menu.getByRole('menuitem')).toHaveText(['Изменить','Копировать','Удалить'])
      for(const item of await menu.getByRole('menuitem').all()){
        const bounds=(await item.boundingBox())!
        expect(bounds.height).toBeGreaterThanOrEqual(47.999)
        expect(bounds.x).toBeGreaterThanOrEqual(0)
        expect(bounds.x+bounds.width).toBeLessThanOrEqual(width+1)
      }
      await page.keyboard.press('Escape')
      await expect(menu).not.toBeVisible()
    }
    await style.evaluate(element=>{element.parentNode?.removeChild(element)})
  }
  await detail.click()
  await expect(card.locator('details')).toHaveAttribute('open','')
  for(const width of [320,360,393,430])await resize(page,width)
})
