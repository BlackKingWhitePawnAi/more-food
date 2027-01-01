import {expect,test} from '@playwright/test'
import {importWizard} from './recipe-import-helper'

const methods=[
  ['Из текста','Вставьте рецепт'],
  ['С помощью ИИ','Рецепт из фото'],
  ['Из файла','Откройте файл'],
  ['По ссылке','Загрузите по ссылке'],
] as const

for(const theme of ['light','dark'] as const)test('import method cards keep wrapped labels and independent hit targets in '+theme,async({page})=>{
  test.setTimeout(60000)
  await page.addInitScript(mode=>localStorage.setItem('more-food:theme:v1',JSON.stringify({version:1,mode,start:'20:00',end:'07:00'})),theme)
  await page.setViewportSize({width:393,height:852})
  await page.goto('./')
  await expect(page.locator('html')).toHaveAttribute('data-theme',theme)
  await page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name:'Рецепты',exact:true}).click()
  for(const [width,scale] of [[393,100],[320,200]] as const){
    await page.setViewportSize({width,height:760})
    await page.evaluate(scale=>document.documentElement.style.fontSize=scale+'%',scale)
    await page.getByRole('button',{name:'Импорт рецепта',exact:true}).click()
    const wizard=importWizard(page)
    const methodList=wizard.getByTestId('recipe-import-methods')
    await expect(methodList.getByRole('button')).toHaveCount(4)
    for(const [label,heading] of methods){
      const card=methodList.getByRole('button',{name:new RegExp('^'+label)})
      await card.scrollIntoViewIfNeeded()
      const geometry=await card.evaluate(element=>{
        const rect=element.getBoundingClientRect()
        const cards=Array.from(element.parentElement!.querySelectorAll('button')).map(card=>card.getBoundingClientRect())
        const descendants=Array.from(element.querySelectorAll('span,strong,small,svg')).map(child=>({tag:child.tagName,rect:child.getBoundingClientRect()}))
        const textRects=Array.from(element.querySelectorAll('strong,small')).flatMap(child=>{
          const range=document.createRange();range.selectNodeContents(child)
          return Array.from(range.getClientRects()).map(rect=>({tag:child.tagName,rect}))
        })
        const offenders=[...descendants,...textRects].filter(({rect:child})=>child.width>0&&(
          child.top<rect.top-1||child.bottom>rect.bottom+1||child.left<rect.left-1||child.right>rect.right+1
        )).map(({tag,rect:child})=>({tag,child:child.toJSON()}))
        const hit=document.elementFromPoint(rect.left+rect.width/2,rect.top+rect.height/2)
        return {height:rect.height,card:rect.toJSON(),verticalOverlap:cards.slice(1).map((next,i)=>Math.max(0,cards[i]!.bottom-next.top)),offenders,hit:hit!==null&&element.contains(hit),hitTag:hit?.tagName}
      })
      expect(geometry.height).toBeGreaterThanOrEqual(48)
      expect(geometry.offenders,JSON.stringify(geometry)).toEqual([])
      expect(geometry.verticalOverlap,JSON.stringify(geometry)).toEqual([0,0,0])
      expect(geometry.hit,JSON.stringify(geometry)).toBe(true)
      expect(await wizard.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true)
      const body=wizard.getByTestId('recipe-import-step-body')
      expect(await body.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true)
      // Normal user interaction (not force click) exercises the active hit area.
      await card.click()
      await expect(wizard.getByRole('heading',{name:heading,exact:true})).toBeVisible()
      await wizard.getByRole('button',{name:'Назад',exact:true}).click()
      await expect(wizard.getByRole('heading',{name:'Добавим рецепт',exact:true})).toBeVisible()
    }
    await wizard.getByRole('button',{name:'Отмена',exact:true}).click()
    await expect(wizard).toHaveCount(0)
  }
})
