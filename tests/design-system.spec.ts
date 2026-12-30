import {openNewRecipe} from './recipe-header-helper'
import {openCatalogueCreate} from './catalogue-header-helper'
import {expect,test,type Page} from '@playwright/test'

const go=(page:Page,name:string)=>page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name,exact:true}).click()
const baseline=process.env.DESIGN_BASELINE==='1'
test('semantic typography, palette and responsive design visual matrix',async({page,isMobile},info)=>{
 test.setTimeout(240000)
 await page.route('https://vector.openstreetmap.org/**',route=>route.fulfill({contentType:'application/vnd.mapbox-vector-tile',headers:{'access-control-allow-origin':'*'},body:Buffer.alloc(0)}))
 await page.route(/https:\/\/[^/]*private\.coffee\//,route=>route.fulfill({headers:{'access-control-allow-origin':'*'},json:{elements:[]}}))
 await page.addInitScript(()=>{
  Object.defineProperty(navigator.mediaDevices,'getUserMedia',{value:async()=>{throw new DOMException('Denied','NotAllowedError')}})
  localStorage.setItem('more-food:onboarding:v2',JSON.stringify({version:2,enabled:false,seen:[]}))
  if(!localStorage.getItem('more-food:theme:v1'))localStorage.setItem('more-food:theme:v1',JSON.stringify({version:1,mode:'light',start:'20:00',end:'07:00'}))
 })
 await page.goto('./')
 await expect(page.getByRole('region',{name:'Дневной прогресс КБЖУ'})).toBeVisible()
 const sizes=isMobile?[{width:393,height:844,scale:100},{width:320,height:800,scale:200}]:[{width:1280,height:900,scale:100}]
 for(const theme of ['light','dark']){
  await page.evaluate(mode=>{localStorage.setItem('more-food:theme:v1',JSON.stringify({version:1,mode,start:'20:00',end:'07:00'}))},theme)
  await page.reload();await expect(page.locator('html')).toHaveAttribute('data-theme',theme)
  for(const {width,height,scale} of sizes){
   await page.setViewportSize({width,height})
   await page.evaluate(n=>{document.documentElement.style.fontSize=n+'%'},scale)
   for(const section of ['Рацион','Закупки','Рецепты','Продукты','Графики']){
    await go(page,section)
    const heading=page.getByRole('heading',{level:1,name:section,exact:true})
    await expect(heading).toBeVisible()
    const geometry=await page.evaluate(()=>({
     viewport:document.documentElement.clientWidth,document:document.documentElement.scrollWidth,
     primary:getComputedStyle(document.documentElement).getPropertyValue('--primary').trim(),
     secondary:getComputedStyle(document.documentElement).getPropertyValue('--secondary').trim(),
     body:getComputedStyle(document.body).fontFamily,
     base:getComputedStyle(document.documentElement).getPropertyValue('--type-body-size').trim()
    }))
    expect(geometry.document).toBeLessThanOrEqual(geometry.viewport+1)
    expect(geometry.primary).toBe(theme==='dark'?'#a1d9a4':'#2d7a40');expect(geometry.secondary).toBe('#ffd747')
    if(!baseline){expect(geometry.base).toBe('1rem');expect(Number(await heading.evaluate(el=>getComputedStyle(el).fontWeight))).toBeGreaterThanOrEqual(700)}
    await page.evaluate(()=>scrollTo(0,0))
    await page.screenshot({path:info.outputPath(`${baseline?'before':'after'}-${theme}-${width}-${scale}-${section}.png`)})
   }
   await go(page,'Продукты')
   await openCatalogueCreate(page,'product')
   const dialog=page.getByRole('dialog',{name:'Новый товар'})
   await expect(dialog).toBeVisible()
   await dialog.screenshot({path:info.outputPath(`${baseline?'before':'after'}-${theme}-${width}-${scale}-product-dialog.png`)})
   await dialog.getByRole('button',{name:'Закрыть карточку товара',exact:true}).click()
   await go(page,'Рецепты')
   await openNewRecipe(page)
   const recipe=page.getByRole('dialog',{name:'Новый рецепт'})
   await recipe.screenshot({path:info.outputPath(`${baseline?'before':'after'}-${theme}-${width}-${scale}-recipe-dialog.png`)})
   await recipe.getByRole('button',{name:'Закрыть рецепт',exact:true}).click()
   await page.getByRole('button',{name:'Настройки',exact:true}).filter({visible:true}).click()
   const settings=page.getByRole('dialog',{name:'Настройки'})
   await expect(settings).toBeVisible()
   await settings.screenshot({path:info.outputPath(`${baseline?'before':'after'}-${theme}-${width}-${scale}-settings.png`)})
   await settings.getByRole('button',{name:'Закрыть настройки'}).click()
   await page.getByRole('button',{name:'Открыть сканер',exact:true}).click()
   const scanner=page.getByRole('dialog',{name:'Сканер',exact:true})
   await expect(scanner.getByTestId('scanner-error')).toContainText('Камера недоступна')
   await scanner.screenshot({path:info.outputPath(`${baseline?'before':'after'}-${theme}-${width}-${scale}-scanner-fallback.png`)})
   await scanner.getByRole('button',{name:'Закрыть сканер'}).click()
   await page.getByRole('button',{name:'Карта',exact:true}).click()
   await expect(page.getByRole('region',{name:'Интерактивная карта'})).toBeVisible()
   await page.screenshot({path:info.outputPath(`${baseline?'before':'after'}-${theme}-${width}-${scale}-map.png`)})
   await page.getByRole('button',{name:'Назад к разделу'}).click()

  }
 }
})
