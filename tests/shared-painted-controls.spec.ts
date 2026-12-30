import {openNewRecipe} from './recipe-header-helper'
import {catalogueCreateTrigger,openCatalogueCreate} from './catalogue-header-helper'
import {openStockGroup,openShoppingSections} from './stock-group-helper'
import { expect, test, type Locator } from '@playwright/test'
import { writeFileSync } from 'node:fs'
import { chooseIngredient } from './search-select-helper'

// A button's outer hit box can fit perfectly while the foreground extends
// outside a rounded ::before surface. Check actual line and icon geometry.
async function paintedControls(scope:Locator) {
  return scope.locator('button, span[class*="_badge_"]').evaluateAll(elements=>elements.flatMap(el=>{
    if(!(el instanceof HTMLElement)||el.getClientRects().length===0)return []
    // A screen-reader-only announcement lives in a clipped 1px region.
    // Exclude that genuinely unpainted subtree, not visible badges by label.
    for(let ancestor:HTMLElement|null=el;ancestor;ancestor=ancestor.parentElement){
      const style=getComputedStyle(ancestor),box=ancestor.getBoundingClientRect()
      if(style.clipPath==='inset(50%)'&&style.overflow==='hidden'&&box.width<=1&&box.height<=1)return []
    }
    const isButton=el.tagName==='BUTTON'
    const style=getComputedStyle(el)
    const paint=isButton?getComputedStyle(el,'::before'):style
    if((isButton&&paint.content==='none')||paint.backgroundColor==='rgba(0, 0, 0, 0)'||paint.backgroundColor==='transparent')return []
    const label=isButton?el.querySelector(':scope > span > span'):el.querySelector(':scope > span')
    const icons=isButton?el.querySelectorAll('svg'):el.querySelectorAll(':scope > svg')
    if(!label&&!icons.length)return []
    const box=el.getBoundingClientRect()
    const l=box.left+(isButton?parseFloat(paint.left):0),r=box.right-(isButton?parseFloat(paint.right):0)
    const t=box.top+(isButton?parseFloat(paint.top):0),b=box.bottom-(isButton?parseFloat(paint.bottom):0)
    const radius=Math.min(parseFloat(paint.borderTopLeftRadius),(r-l)/2,(b-t)/2)
    if(!Number.isFinite(radius))return []
    const range=document.createRange()
    if(label)range.selectNodeContents(label)
    const lines=label?[...range.getClientRects()]:[]
    const rects=[...lines,...Array.from(icons,icon=>icon.getBoundingClientRect())]
    const inside=(x:number,y:number)=>{
      if(x<l-1||x>r+1||y<t-1||y>b+1)return false
      const dx=x-Math.max(l+radius,Math.min(x,r-radius))
      const dy=y-Math.max(t+radius,Math.min(y,b-radius))
      return Math.hypot(dx,dy)<=radius+1
    }
    const labelPainted=rects.length>0&&rects.every(rect=>inside(rect.left,rect.top)&&inside(rect.right,rect.top)&&inside(rect.left,rect.bottom)&&inside(rect.right,rect.bottom))
    const luminance=(color:string)=>{
      const values=color.match(/[\d.]+/g)!.slice(0,3).map(Number).map(x=>x/255).map(x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4)
      return .2126*values[0]!+.7152*values[1]!+.0722*values[2]!
    }
    const fg=luminance(style.color),bg=luminance(paint.backgroundColor)
    const name=(el.getAttribute('aria-label')??label?.textContent??el.textContent??'').trim()
    return [{kind:isButton?'button':'badge',name,labelPainted,ratio:(Math.max(fg,bg)+.05)/(Math.min(fg,bg)+.05),
      disabled:el instanceof HTMLButtonElement&&el.disabled,lines:lines.length,radius,paintedHeight:b-t,paintedWidth:r-l,
      width:box.width,height:box.height,
      painted:{l,r,t,b},rects:rects.map(rect=>({left:rect.left,right:rect.right,top:rect.top,bottom:rect.bottom}))}]
  }))
}

test('shared painted actions contain wrapped text and icons across live app sections', async({page,isMobile},info)=>{
  test.setTimeout(120000)
  const widths=isMobile?[320,360,393,430]:[1280]
  const nav=page.getByRole('navigation',{name:'Основная навигация'})
  const go=async(name:string)=>{await nav.getByRole('button',{name,exact:true}).click();await expect(page.getByRole('heading',{name,level:1,exact:true})).toBeVisible()}
  const size=async(width:number,scale:number)=>{
    await page.setViewportSize({width,height:width>800?900:800})
    await page.locator('html').evaluate((el,value)=>{el.style.fontSize=value+'%'},scale)
  }
  const records:unknown[]=[]
  const failures:unknown[]=[]
  async function inspect(name:string,scope:Locator,screenshot?:Locator){
    for(const width of widths)for(const scale of [100,200]){
      await size(width,scale)
      const controls=await paintedControls(scope)
      const broken=controls.filter(c=>!c.labelPainted||(!c.disabled&&c.ratio<4.5)||c.kind==='button'&&(c.width<47.9||c.height<47.9))
      records.push({name,width,scale,controls})
      failures.push(...broken.map(c=>({section:name,viewportWidth:width,scale,...c})))
      if(screenshot&&width===320&&scale===200)await screenshot.screenshot({path:info.outputPath(name+'-320-200.png')})
      if(name==='stock-correction'){
        const critical=controls.find(c=>/^(Подтвердить коррекцию|Сохранить коррекцию остатка)$/.test(c.name))
        expect(critical).toBeTruthy()
        expect(critical!.labelPainted,JSON.stringify(critical)).toBe(true)
        expect(critical!.ratio).toBeGreaterThanOrEqual(4.5)
        expect(critical!.height).toBeGreaterThanOrEqual(48)
        if(width===1280&&scale===100){
          expect(critical!.lines).toBe(1)
          expect(critical!.radius).toBe(8)
        }
      }
    }
    await size(widths[0]!,100)
  }
  await page.goto('./')
  await expect(page.getByRole('button',{name:'Запланировать приготовление'})).toBeVisible()
  await inspect('meal',page.locator('main'))
  await go('Рецепты')
  await inspect('recipe-list',page.locator('main'))
  await openNewRecipe(page)
  await inspect('recipe-form',page.getByRole('dialog',{name:'Новый рецепт'}))
  await page.getByRole('button',{name:'Отмена',exact:true}).click()
  await go('Продукты')
  await expect(catalogueCreateTrigger(page)).toBeEnabled()
  await inspect('catalogue',page.locator('main'))
  await openCatalogueCreate(page,'product')
  await chooseIngredient(page,'Ингредиент','Гречневая крупа сухая','гречка')
  await page.getByLabel('Название',{exact:true}).fill('Продукт проверки формы кнопок')
  await page.getByLabel('Размер упаковки').fill('800')
  await inspect('product-form',page.getByRole('dialog',{name:'Новый товар'}))
  await page.getByRole('button',{name:'Сохранить',exact:true}).click()
  await expect(page.getByText('Продукт проверки формы кнопок',{exact:true})).toBeVisible()
  await go('Закупки');await openShoppingSections(page)
  await page.getByRole('button',{name:'Добавить покупку'}).click()
  await chooseIngredient(page,'Товар','Продукт проверки формы кнопок')
  await page.getByLabel(/Количество/).fill('800')
  await inspect('purchase-form',page.getByRole('dialog',{name:'Добавить покупку'}))
  await page.getByRole('button',{name:'Подтвердить покупку'}).click()
  await openStockGroup(page);await page.getByRole('button',{name:/^(Корректировать|Коррекция остатка)$/}).click()
  const correction=page.getByRole('button',{name:/^(Подтвердить коррекцию|Сохранить коррекцию остатка)$/})
  await inspect('stock-correction',page.getByRole('dialog',{name:'Коррекция остатка'}),correction.locator('..'))
  await page.getByRole('button',{name:'Отмена',exact:true}).click()
  await page.getByRole('button',{name:'Настройки',exact:true}).click()
  const dialog=page.getByRole('dialog',{name:'Настройки'})
  await inspect('settings',dialog)
  writeFileSync(info.outputPath('paint-metrics.json'),JSON.stringify({records,failures},null,2))
  expect(failures,JSON.stringify(failures)).toEqual([])
})
