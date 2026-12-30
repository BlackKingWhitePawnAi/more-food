import {expect,test,type Locator} from '@playwright/test'
import {chooseIngredient} from './search-select-helper'
import {scanProductBarcode} from './barcode-camera-helper'

test.beforeEach(async({page})=>{await page.route('https://vector.openstreetmap.org/**',route=>route.fulfill({contentType:'application/vnd.mapbox-vector-tile',headers:{'access-control-allow-origin':'*'},body:Buffer.alloc(0)}))})

async function paintedGutters(first:Locator){
  return first.evaluate(button=>{
    const parent=button.parentElement!
    const group=getComputedStyle(parent)
    const boxes=Array.from(parent.querySelectorAll(':scope > button')).map(el=>{
      const r=el.getBoundingClientRect(),s=getComputedStyle(el,'::before')
      return {left:r.left+parseFloat(s.left),right:r.right-parseFloat(s.right),top:r.top+parseFloat(s.top),bottom:r.bottom-parseFloat(s.bottom),width:r.width,height:r.height,insets:[s.left,s.right,s.top,s.bottom]}
    })
    const gapX=boxes[1]!.left-boxes[0]!.right
    const gapY=boxes[2]!.top-boxes[0]!.bottom
    return {boxes,gapX,gapY,rowGap:group.rowGap,columnGap:group.columnGap,wrapped:boxes[2]!.top>boxes[0]!.top}
  })
}

test('recipe toolbar and scope buttons have equal visible gutters in wrapped rows',async({page},info)=>{
  await page.setViewportSize({width:393,height:820})
  await page.goto('./')
  await page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name:'Рецепты',exact:true}).click()
  const toolbar=page.getByRole('button',{name:'Импорт с ИИ',exact:true})
  const scope=page.getByRole('button',{name:'Все',exact:true})
  for(const first of [toolbar,scope]){
    await expect(first).toBeVisible()
    const data=await paintedGutters(first)
    expect(data.wrapped).toBe(true)
    expect(data.rowGap).toBe(data.columnGap)
    expect(data.gapX).toBeCloseTo(12,0)
    expect(data.rowGap).toBe('4px')
    expect(Math.abs(data.gapX-data.gapY)).toBeLessThan(1)
    expect(data.boxes.every(box=>box.height>=48&&box.width>=48)).toBe(true)
  }
  await page.getByRole('button',{name:/Мои рецепты/}).click()
  const smart=page.getByRole('region',{name:'Умные фильтры'})
  await expect(smart).toBeVisible()
  await expect(smart.getByText(/Категории — любая выбранная/)).toHaveCount(0)
  expect(await smart.getByRole('button',{name:'Завтрак',exact:true}).evaluate(el=>{const css=getComputedStyle(el.parentElement!);return [css.rowGap,css.columnGap]})).toEqual(['4px','4px'])
  await page.screenshot({path:info.outputPath('recipe-button-gutters.png')})
  await page.setViewportSize({width:320,height:800})
  await page.addStyleTag({content:'html{font-size:200%}'})
  for(const first of [toolbar,scope]){
    const data=await paintedGutters(first)
    expect(data.rowGap).toBe(data.columnGap)
    expect(data.boxes.every(box=>box.height>=48&&box.width>=48&&new Set(box.insets).size===1)).toBe(true)
  }
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true)
})

test('restaurant empty hint highlights actual map control and waits for explicit navigation',async({page})=>{
  await page.goto('./')
  await page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name:'Рецепты',exact:true}).click()
  await page.getByRole('button',{name:'Рестораны',exact:true}).click()
  const hint=page.getByRole('button',{name:'Добавьте меню заведения через Карту.',exact:true})
  const map=page.getByRole('button',{name:'Карта',exact:true})
  await hint.focus();await page.keyboard.press('Enter')
  await expect(map).toHaveAttribute('data-map-highlight','true')
  await expect(map).toBeFocused()
  const focusPaint=await map.evaluate(el=>{
    const style=getComputedStyle(el)
    const contrast=(a:string,b:string)=>{
      const luminance=(color:string)=>color.match(/[\d.]+/g)!.slice(0,3).map(Number).map(x=>x/255).map(x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4).reduce((sum,value,i)=>sum+value*[.2126,.7152,.0722][i]!,0)
      const x=luminance(a),y=luminance(b)
      return (Math.max(x,y)+.05)/(Math.min(x,y)+.05)
    }
    return {focusVisible:el.matches(':focus-visible'),outline:style.outlineStyle,width:parseFloat(style.outlineWidth),offset:parseFloat(style.outlineOffset),contrast:contrast(style.outlineColor,getComputedStyle(document.documentElement).getPropertyValue('--primary-container').trim().replace(/^#([0-9a-f]{6})$/i,(_,hex:string)=>'rgb('+[0,2,4].map(i=>parseInt(hex.slice(i,i+2),16)).join(',')+')')),shadow:style.boxShadow}
  })
  expect(focusPaint.focusVisible).toBe(true)
  expect(focusPaint.outline).toBe('solid')
  expect(focusPaint.width).toBeGreaterThanOrEqual(2)
  expect(focusPaint.offset).toBeGreaterThanOrEqual(2)
  expect(focusPaint.contrast).toBeGreaterThanOrEqual(3)
  expect(focusPaint.shadow).not.toBe('none')
  expect(await map.evaluate(el=>el.getAnimations().some(a=>a.effect?.getTiming().iterations===2))).toBe(true)
  await expect(page.getByRole('heading',{name:'Рецепты',level:1})).toBeVisible()
  await page.emulateMedia({reducedMotion:'reduce'})
  await hint.click()
  await expect(map).toHaveAttribute('data-map-highlight','true')
  expect(await map.evaluate(el=>el.getAnimations().filter(a=>a.effect?.getTiming().iterations===2).length)).toBe(0)
  expect(await map.evaluate(el=>getComputedStyle(el).boxShadow)).not.toBe('none')
  await map.click()
  await expect(page.getByRole('heading',{name:'Карта',level:1})).toBeVisible()
  await expect(page.getByRole('button',{name:'Назад к разделу'})).not.toHaveAttribute('data-map-highlight')
})

test('shared button groups retain symmetric visual insets and one gutter across sections and dialogs',async({page})=>{
  test.setTimeout(60000)
  await page.goto('./')
  const nav=page.getByRole('navigation',{name:'Основная навигация'})
  async function inspect(scope:Locator){
    const result=await scope.evaluate(root=>{
      const buttons=Array.from(root.querySelectorAll<HTMLButtonElement>('button')).filter(el=>el.getClientRects().length&&getComputedStyle(el,'::before').content!=='none'&&getComputedStyle(el,'::before').position==='absolute')
      const unevenInsets=buttons.flatMap(el=>{
        const s=getComputedStyle(el,'::before')
        const insets=[s.top,s.right,s.bottom,s.left]
        return new Set(insets).size>1?[{label:el.getAttribute('aria-label')||el.textContent,insets}]:[]
      })
      const parents=new Set(buttons.map(el=>el.parentElement!))
      const groups=[...parents].filter(el=>{
        const style=getComputedStyle(el)
        return el.children.length>=2&&Array.from(el.children).every(child=>child.matches('button'))&&(style.display==='grid'||style.flexWrap==='wrap')
      })
      const bad=groups.flatMap(el=>{
        const s=getComputedStyle(el)
        return s.columnGap!==s.rowGap?[{labels:el.textContent,gap:[s.rowGap,s.columnGap]}]:[]
      })
      // The actual buttons must remain separated by the configured gap;
      // wrapping can leave unused width, so compare immediate aligned
      // neighbors rather than artificially equalizing distinct row ends.
      const wrongDistances=groups.flatMap(el=>{
        const style=getComputedStyle(el)
        if(/space-/.test(style.justifyContent))return []
        const bounds=Array.from(el.children).map(child=>child.getBoundingClientRect())
        const gutter=parseFloat(style.columnGap)
        if(!Number.isFinite(gutter))return []
        const result:{labels:string|null;distance:number;gutter:number}[]=[]
        for(const a of bounds){
          const right=bounds.filter(b=>b.left>=a.right-1&&Math.abs(b.top-a.top)<1&&Math.abs(b.bottom-a.bottom)<1).sort((a,b)=>a.left-b.left)[0]
          const lower=bounds.filter(b=>b.top>=a.bottom-1&&Math.abs(b.left-a.left)<1&&Math.abs(b.right-a.right)<1).sort((a,b)=>a.top-b.top)[0]
          // Only adjacent cells in the same grid tracks, not if a wider
          // intervening control or unoccupied grid area exists.
          for(const distance of [right?right.left-a.right:null,lower?lower.top-a.bottom:null]){
            if(distance!==null&&distance<gutter-1)result.push({labels:el.textContent,distance,gutter})
          }
        }
        return result
      })
      return {count:buttons.length,groups:groups.length,unevenInsets,bad,wrongDistances}
    })
    expect(result.count).toBeGreaterThan(0)
    expect(result.unevenInsets).toEqual([])
    expect(result.bad).toEqual([])
    expect(result.wrongDistances).toEqual([])
    return result.groups
  }
  let groups=0
  for(const width of [393,320]){
    await page.setViewportSize({width,height:820})
    await page.locator('html').evaluate((el,scale)=>{el.style.fontSize=scale},width===320?'200%':'100%')
    for(const section of ['Рацион','Закупки','Рецепты','Продукты','Графики']){
      await nav.getByRole('button',{name:section,exact:true}).click()
      await expect(page.getByRole('heading',{name:section,level:1})).toBeVisible()
      groups+=await inspect(page.locator('main'))
      expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true)
    }
    await page.getByRole('button',{name:'Карта',exact:true}).click()
    await expect(page.getByRole('heading',{name:'Карта',level:1})).toBeVisible()
    await expect(page.getByRole('button',{name:'Моё местоположение'})).toBeVisible()
    groups+=await inspect(page.locator('main'))
    await page.getByRole('button',{name:'Назад к разделу'}).click()
    await page.getByRole('button',{name:'Открыть сканер',exact:true}).click()
    const scanner=page.getByRole('dialog',{name:'Сканер',exact:true})
    await expect(scanner).toBeVisible()
    groups+=await inspect(scanner)
    await scanner.getByRole('button',{name:'Закрыть сканер'}).click()
    await expect(scanner).toHaveCount(0)
    await page.getByRole('button',{name:'Настройки',exact:true}).filter({visible:true}).click()
    const settings=page.getByRole('dialog',{name:'Настройки'})
    await expect(settings).toBeVisible()
    groups+=await inspect(settings)
    await settings.getByRole('button',{name:'Закрыть настройки'}).click()
    await expect(settings).toHaveCount(0)
  }
  expect(groups).toBeGreaterThan(10)
})

test('catalogue explanation is compact question popover and fits enlarged mobile text',async({page,isMobile})=>{
 if(isMobile)await page.setViewportSize({width:320,height:760})
 await page.goto('./')
 await page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name:'Продукты',exact:true}).click()
 if(isMobile)await page.addStyleTag({content:'html{font-size:200%}'})
 const catalog=page.getByRole('region',{name:'Каталог продуктов'}),button=catalog.getByRole('button',{name:'Ингредиенты и товары — пояснение'})
 const note=catalog.getByRole('note',{name:'Ингредиенты и товары — пояснение'})
 await expect(button).toBeVisible();await expect(note).not.toBeVisible()
 await button.click();await expect(note).toContainText('Ингредиенты нужны для рецептов')
 const b=await note.boundingBox();expect(b!.x).toBeGreaterThanOrEqual(0);expect(b!.x+b!.width).toBeLessThanOrEqual((await page.viewportSize())!.width)
 await page.keyboard.press('Escape');await expect(note).not.toBeVisible()
})

test('catalogue ingredient overflow trigger and actions keep compact targets above nutrition details',async({page,isMobile})=>{
 if(isMobile)await page.setViewportSize({width:320,height:760})
 await page.goto('./')
 await page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name:'Продукты',exact:true}).click()
 const catalog=page.getByRole('region',{name:'Каталог продуктов'})
 const row=catalog.getByRole('listitem').filter({hasText:'Абрикосы сырые'}).first()
 await expect(row).toBeVisible()
 const trigger=row.getByRole('button',{name:'Действия ингредиента Абрикосы сырые',exact:true})
 await expect(trigger).toBeVisible()
 const button=await trigger.boundingBox();expect(button!.width).toBeGreaterThanOrEqual(47.999);expect(button!.height).toBeGreaterThanOrEqual(47.999)
 await trigger.click()
 const menu=row.getByRole('menu')
 for(const label of ['Изменить','Копировать','Удалить']){
   const item=menu.getByRole('menuitem',{name:label,exact:true});await expect(item).toBeVisible()
   const r=await item.boundingBox();expect(r!.width).toBeGreaterThanOrEqual(47.999);expect(r!.height).toBeGreaterThanOrEqual(47.999)
 }
 await page.keyboard.press('Escape')
 await expect(menu).not.toBeVisible()
 if(isMobile)await page.addStyleTag({content:'html{font-size:200%}'})
 const actions=await trigger.boundingBox()
 const disclosure=await row.getByText('КБЖУ и источники',{exact:true}).boundingBox()
 expect(actions!.y).toBeLessThan(disclosure!.y)
 expect(await row.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true)
})

test('long product identity and direct actions fit ordinary phones and enlarged text',async({page})=>{
  await page.setViewportSize({width:393,height:820})
  await page.goto('./')
  await page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name:'Продукты',exact:true}).click()
  await page.getByRole('button',{name:'Добавить товар'}).click()
  const form=page.getByRole('dialog',{name:'Новый товар'})
  const brand='Большая семейная фабрика'
  const name='Гречневая крупа отборная цельнозерновая для быстрого приготовления'
  await chooseIngredient(form,'Ингредиент','Гречневая крупа сухая')
  await form.getByLabel('Название',{exact:true}).fill(name)
  await form.getByLabel('Бренд',{exact:true}).fill(brand)
  await form.getByLabel('Размер упаковки').fill('800')
  await scanProductBarcode(page,'4006381333931',form)
  await form.getByRole('button',{name:'Сохранить',exact:true}).click()
  const titleText=brand+' · '+name
  const row=page.getByRole('listitem').filter({hasText:titleText})
  const title=row.getByText(titleText,{exact:true})
  const disclosure=row.getByText('КБЖУ и источники',{exact:true})
  await expect(title).toBeVisible()
  await expect(row.getByText('GTIN: 4006381333931',{exact:true})).toBeVisible()
  const actions=[row.getByRole('button',{name:'Любимый ☆',exact:true}),row.getByRole('button',{name:'Изменить',exact:true}),row.getByRole('button',{name:'Удалить',exact:true})]
  for(const width of [360,393])for(const scale of ['100%','200%']){
    await page.setViewportSize({width,height:820})
    await page.locator('html').evaluate((el,scale)=>{el.style.fontSize=scale},scale)
    const bounds=(await row.boundingBox())!
    const heading=(await title.boundingBox())!
    const detail=(await disclosure.boundingBox())!
    expect(heading.width).toBeGreaterThan(bounds.width*.6)
    const identityBottom=await title.evaluate(el=>el.closest('li')!.firstElementChild!.getBoundingClientRect().bottom)
    for(const action of actions){
      await expect(action).toBeVisible()
      const rect=(await action.boundingBox())!
      expect(rect.width).toBeGreaterThanOrEqual(48)
      expect(rect.height).toBeGreaterThanOrEqual(48)
      expect(rect.x).toBeGreaterThanOrEqual(bounds.x)
      expect(rect.x+rect.width).toBeLessThanOrEqual(bounds.x+bounds.width+1)
      expect(rect.y).toBeGreaterThanOrEqual(identityBottom)
      expect(rect.y+rect.height).toBeLessThanOrEqual(detail.y+1)
    }
    expect(await row.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true)
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true)
  }
  await disclosure.click()
  const edit=(await actions[1]!.boundingBox())!
  expect(edit.y).toBeLessThan((await disclosure.boundingBox())!.y)
  await actions[2]!.click()
  const confirmation=page.getByRole('dialog',{name:'Удаление записи'})
  await expect(confirmation).toBeVisible()
  await confirmation.getByRole('button',{name:'Отмена',exact:true}).click()
  await expect(title).toBeVisible()
})
