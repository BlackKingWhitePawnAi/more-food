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
  await page.getByRole('button',{name:'Добавить товар'}).click()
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
  for(const width of widths)await resize(page,width)
  await page.setViewportSize({width:393,height:900})
  while(await page.getByRole('button',{name:'Закрыть уведомление'}).count())await page.getByRole('button',{name:'Закрыть уведомление'}).click()
  await product.scrollIntoViewIfNeeded()
  await page.screenshot({path:testInfo.outputPath('long-product-393.png')})
  await product.screenshot({path:testInfo.outputPath('product-card-393.png')})
  // Recipe title and metric values remain readable, not truncated.
  await nav.getByRole('button',{name:'Рецепты',exact:true}).click()
  await page.getByRole('button',{name:'Добавить рецепт'}).click()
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
  while(await page.getByRole('button',{name:'Закрыть уведомление'}).count())await page.getByRole('button',{name:'Закрыть уведомление'}).click()
  await card.scrollIntoViewIfNeeded()
  await page.screenshot({path:testInfo.outputPath('long-recipe-393.png')})
  await card.screenshot({path:testInfo.outputPath('recipe-card-393.png')})
  await page.setViewportSize({width:1280,height:900})
  await page.screenshot({path:testInfo.outputPath('long-recipe-desktop.png')})
  // Larger browser font preference: layout changes rather than clipping.
  await page.addStyleTag({content:'html{font-size:125%}'})
  for(const width of [320,393,430,1280])await resize(page,width)
  await page.getByRole('button',{name:'Импорт из текста'}).click()
  await page.getByLabel('Текст рецепта').fill('Рецепт с длинным названием (2 порции)\nГречка — 160 г\nСоль — по вкусу')
  await page.getByRole('button',{name:'Распознать текст'}).click()
  for(const width of widths)await resize(page,width)
  await expect(page.getByLabel('Подтверждаю данные строки 1')).toBeVisible()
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
  await page.getByRole('button',{name:'Добавить товар'}).click()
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
