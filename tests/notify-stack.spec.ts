import {expect,test} from '@playwright/test'
import {openNewRecipe} from './recipe-header-helper'

for(const theme of ['light','dark'] as const){
  test(`production ${theme}: validation stack, Question top layer, save and navigation retain notices`,async({page},info)=>{
    await page.setViewportSize({width:430,height:1000})
    await page.addInitScript(theme=>localStorage.setItem('more-food:theme:v1',JSON.stringify({version:1,mode:theme,start:'20:00',end:'07:00'})),theme)
    await page.goto('./')
    const nav=page.getByRole('navigation',{name:'Основная навигация'})
    await nav.getByRole('button',{name:'Рецепты',exact:true}).click()
    await openNewRecipe(page)
    const dialog=page.getByRole('dialog',{name:'Новый рецепт'})
    const save=dialog.getByRole('button',{name:'Сохранить рецепт'})
    const host=page.locator('[data-notification-host]')
    const cards=page.locator('[data-notice-visible=true]')
    await save.click()
    await expect(cards).toHaveCount(1)
    await expect(dialog.getByLabel('Название рецепта')).toBeFocused()
    await dialog.getByLabel('Название рецепта').fill('Рецепт для стека')
    await dialog.getByLabel('Порции').fill('')
    await save.click()
    await expect(host.locator('[data-notice-id]')).toHaveCount(2)
    await expect(dialog.getByLabel('Порции')).toBeFocused()
    await dialog.getByLabel('Порции').fill('2')
    await save.click()
    await expect(host.locator('[data-notice-id]')).toHaveCount(3)
    if(await cards.count()<3)await host.locator('[data-notice-more]').click()
    await expect(cards).toHaveCount(3)
    const texts=await cards.allTextContents()
    expect(texts[0]).toContain('ингредиент')
    expect(texts[1]).toContain('порций')
    expect(texts[2]).toContain('название')
    const measure=()=>cards.evaluateAll(nodes=>nodes.map(n=>{const b=n.getBoundingClientRect();return {x:b.x,y:b.y,w:b.width,h:b.height,background:getComputedStyle(n).backgroundColor,blur:[getComputedStyle(n).getPropertyValue('backdrop-filter'),getComputedStyle(n).getPropertyValue('-webkit-backdrop-filter')].join(' ')}}))
    await expect.poll(async()=>{const b=await measure();return b.every((row,i)=>i===0||b[i-1]!.y+b[i-1]!.h<=row.y+1)}).toBe(true)
    const first=await measure()
    expect(first.every(b=>b.blur.includes('blur('))).toBe(true)
    await dialog.getByLabel('Название рецепта').focus()
    await expect.poll(async()=>cards.evaluateAll(nodes=>nodes.every(n=>getComputedStyle(n).opacity==='1'))).toBe(true)
    await page.screenshot({path:info.outputPath(`notify-${theme}-430.png`)})
    // Simulate a browser without backdrop-filter by removing just its @supports
    // rules; the remaining production CSS must provide solid paired surfaces.
    const fallback=await page.evaluate(()=>{
      const supports:{sheet:CSSStyleSheet;index:number;cssText:string}[]=[]
      for(const sheet of document.styleSheets)Array.from(sheet.cssRules).forEach((rule,index)=>{
        if(rule instanceof CSSSupportsRule&&rule.conditionText.includes('backdrop-filter'))supports.push({sheet,index,cssText:rule.cssText})
      })
      for(const item of [...supports].reverse())item.sheet.deleteRule(item.index)
      const card=document.querySelector<HTMLElement>('[data-notice-visible=true]')!
      const paint=getComputedStyle(card), result={background:paint.backgroundColor,blur:paint.getPropertyValue('backdrop-filter'),rules:supports.length}
      for(const item of supports)item.sheet.insertRule(item.cssText,item.index)
      return result
    })
    expect(fallback.rules).toBeGreaterThan(0)
    expect(fallback.background).toBe(theme==='light'?'rgb(255, 218, 214)':'rgb(92, 23, 25)')
    expect(fallback.blur).not.toContain('blur(')
    // Only one permanent portal; moving to nested native Question retains cards.
    if(await host.locator('[data-notice-more][aria-expanded=true]').count())await host.locator('[data-notice-more]').click()
    await dialog.getByRole('button',{name:'Отмена',exact:true}).click()
    const question=page.getByRole('dialog',{name:'Закрыть без сохранения?'})
    await expect(question.locator('[data-notification-host]')).toHaveCount(1)
    await expect(question.getByRole('button',{name:'Продолжить редактирование'})).toBeFocused()
    await question.getByRole('button',{name:'Продолжить редактирование'}).click()
    await expect(dialog.locator('[data-notification-host]')).toHaveCount(1)
    await expect(host.locator('[data-notice-id]')).toHaveCount(3)
    for(const width of [393,360,320]){
      await page.setViewportSize({width,height:900})
      await page.addStyleTag({content:'html{font-size:200%}'})
      await expect.poll(async()=>{const b=await host.boundingBox();return Boolean(b&&b.x>=0&&b.x+b.width<=width+1&&b.y>=0&&b.y+b.height<=900+1)}).toBe(true)
      await expect.poll(async()=>host.evaluate(n=>n.scrollWidth<=n.clientWidth+1)).toBe(true)
    }
    await page.addStyleTag({content:'html{font-size:100%}'})
    await page.setViewportSize({width:780,height:360})
    await expect.poll(async()=>{const b=await host.boundingBox();return Boolean(b&&b.x>=0&&b.y>=0&&b.y+b.height<=360+1)}).toBe(true)
    await page.setViewportSize({width:430,height:1000})
    // The stable top-layer overlay is allowed to overlap this dialog; it
    // must not write a separate inset/height reservation (strict geometry
    // before/during/after is checked in notify-ui).
    await expect(dialog).not.toHaveAttribute('data-notice-reserved','')
    await expect.poll(()=>host.evaluate(el=>Number(getComputedStyle(el).zIndex))).toBeGreaterThan(60)
    // Correct and save by normal pointer actions while every prior error remains.
    const ingredient=dialog.getByRole('combobox',{name:'Ингредиент 1',exact:true})
    await ingredient.click()
    await ingredient.fill('Гречневая крупа сухая')
    await page.getByRole('option',{name:'Гречневая крупа сухая',exact:true}).click()
    await dialog.getByLabel('Количество 1').fill('100')
    await save.click()
    await expect(page.getByRole('heading',{name:'Рецепт для стека'})).toBeVisible()
    await expect(page.locator('body > [data-notification-target] [data-notification-host]')).toBeVisible()
    await expect(page.locator('[data-live-assertive]')).toContainText('название')
    await expect(page.locator('[data-live-polite]')).toContainText('сохранён')
    await nav.getByRole('button',{name:'Продукты',exact:true}).click()
    await expect(host).toBeVisible()
    await expect(page.locator('html')).toHaveAttribute('data-notice-page-reserved','')
    await expect.poll(()=>page.evaluate(()=>{
      const main=document.querySelector('#main-content')!.getBoundingClientRect()
      const notice=document.querySelector('[data-notification-host]')!.getBoundingClientRect()
      const root=getComputedStyle(document.documentElement)
      return notice.left>=main.left-1&&notice.right<=main.right+1&&parseFloat(root.getPropertyValue('--notice-page-extra'))>0
    })).toBe(true)
    const navBounds=await nav.boundingBox(),stackBounds=await host.boundingBox()
    if(navBounds!.y>500)expect(stackBounds!.y+stackBounds!.height).toBeLessThan(navBounds!.y)
  })
}
