import {expect,test,type Page} from '@playwright/test'
import {ingredientAction,ingredientMenuTrigger} from './ingredient-menu-helper'
import type {Ingredient} from '../src/domain/catalogue/types'

async function catalogue(page:Page) {
  await page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name:'Продукты',exact:true}).click()
  return page.getByRole('region',{name:'Каталог продуктов'})
}

async function snapshot(page:Page) {
  return page.evaluate(()=>new Promise<Ingredient[]>((resolve,reject)=>{
    const open=indexedDB.open('more-food');open.onerror=()=>reject(open.error)
    open.onsuccess=()=>{
      const db=open.result,tx=db.transaction('ingredients','readonly'),all=tx.objectStore('ingredients').getAll()
      tx.oncomplete=()=>{db.close();resolve(all.result)}
      tx.onerror=()=>{db.close();reject(tx.error)}
    }
  }))
}

// The hosted Linux runner can use wider system glyphs than the local cloud.
// Exercise the original system stack and an installed wide fallback explicitly.
for(const wideFallback of [false,true]) {
const profile=wideFallback?' (wide system fallback)':''
test('ingredient card uses compact action menu, borderless disclosure heading and responsive value-label metrics in both themes'+profile,async({page},info)=>{
  test.setTimeout(90000)
  await page.addInitScript(wide=>{
    localStorage.setItem('more-food:onboarding:v2',JSON.stringify({version:2,enabled:false,seen:[]}))
    if(wide)document.addEventListener('DOMContentLoaded',()=>document.documentElement.style.setProperty('--font-family-system','DejaVu Sans, sans-serif'),{once:true})
  },wideFallback)
  await page.goto('./')
  if(wideFallback)await expect.poll(()=>page.locator('html').evaluate(el=>getComputedStyle(el).fontFamily)).toContain('DejaVu Sans')
  for(const theme of ['light','dark']){
    await page.evaluate(theme=>localStorage.setItem('more-food:theme:v1',JSON.stringify({version:1,mode:theme,start:'20:00',end:'07:00'})),theme)
    await page.reload()
    await expect(page.locator('html')).toHaveAttribute('data-theme',theme)
    const screen=await catalogue(page)
    await screen.getByRole('searchbox').fill('Абрикосы сырые')
    const card=screen.getByRole('listitem').filter({has:page.getByRole('heading',{name:'Абрикосы сырые',exact:true})})
    await expect(card).toBeVisible()
    await expect(card.getByText('Фрукты и ягоды · г',{exact:true})).toBeVisible()
    await expect(card.getByText('КБЖУ: 4/4',{exact:true})).toBeVisible()
    const before=await snapshot(page)
    const trigger=ingredientMenuTrigger(card)
    const summary=card.locator('summary')
    await summary.focus()
    await page.keyboard.press('Enter')
    await expect(card.locator('details')).toHaveAttribute('open','')
    await expect(card.getByText('КБЖУ: 4/4',{exact:true})).toBeVisible()
    await expect(card.getByText('На 100 г',{exact:true})).toBeVisible()
    await expect(card.locator('dt')).toHaveText(['ккал','белки','жиры','углеводы'])
    await expect(card.locator('dd')).toHaveText(['48','1,4 г','0,39 г','11,12 г'])
    const link=card.getByRole('link',{name:'Справочные данные USDA (171697)',exact:true})
    await expect(link).toHaveAttribute('href','https://fdc.nal.usda.gov/food-details/171697/nutrients')
    await expect(link).toHaveAttribute('target','_blank')
    await expect(card.getByText('Синонимы: абрикос',{exact:true})).toBeVisible()
    for(const [width,scale] of [[1280,'100%'],[430,'100%'],[393,'100%'],[320,'100%'],[393,'200%'],[320,'200%']] as const){
      await page.setViewportSize({width,height:900})
      const font=await page.addStyleTag({content:'html{font-size:'+scale+'}'})
      await page.mouse.move(1,1)
      await expect.poll(()=>summary.evaluate(el=>getComputedStyle(el).backgroundColor)).toBe('rgba(0, 0, 0, 0)')
      const geometry=await card.evaluate(el=>{
        const summary=el.querySelector('summary')!,head=summary.getBoundingClientRect(),summaryStyle=getComputedStyle(summary)
        const metrics=el.querySelector('dl')!,columns=getComputedStyle(metrics).gridTemplateColumns.split(' ').length
        const bounds=el.getBoundingClientRect()
        const buttons=Array.from(el.querySelectorAll('button[aria-haspopup=menu]')).map(b=>b.getBoundingClientRect())
        const icon=el.querySelector('[data-testid=ingredient-category-icon]')!.getBoundingClientRect(),title=el.querySelector('h4')!.getBoundingClientRect()
        const values=Array.from(metrics.querySelectorAll('dd')).map(value=>{
          const range=document.createRange();range.selectNodeContents(value)
          const rects=Array.from(range.getClientRects())
          return {lines:new Set(rects.map(r=>Math.round(r.y+r.height/2))).size,top:value.getBoundingClientRect().top,bottom:value.getBoundingClientRect().bottom}
        })
        const terms=Array.from(metrics.querySelectorAll('dt')).map(d=>{const range=document.createRange();range.selectNodeContents(d);return {top:d.getBoundingClientRect().top,lines:new Set(Array.from(range.getClientRects()).map(r=>Math.round(r.y+r.height/2))).size}})
        return {columns,headHeight:head.height,border:summaryStyle.borderBottomWidth,shadow:summaryStyle.boxShadow,
          headBackground:summaryStyle.backgroundColor,detailBorder:getComputedStyle(el.querySelector('details')!).borderTopWidth,iconTop:icon.top-bounds.top,titleTop:title.top-bounds.top,menuTop:buttons[0]!.top-bounds.top,overflow:el.scrollWidth-el.clientWidth,documentOverflow:document.documentElement.scrollWidth-innerWidth,
          buttonsAbove:buttons.every(b=>b.width>=48&&b.height>=48&&b.bottom<=head.top+1&&b.x>=bounds.x&&b.right<=bounds.right+1),values,
          termsAfterValues:terms.every((term,index)=>term.top>=values[index]!.bottom),labelsSingleLine:terms.every(term=>term.lines===1),captionTops:terms.map(term=>term.top), linkHeight:el.querySelector('a')!.getBoundingClientRect().height}
      })
      expect(geometry.border).toBe('0px')
      expect(geometry.detailBorder).toBe('0px')
      expect(Math.abs(geometry.iconTop-geometry.titleTop)).toBeLessThanOrEqual(1)
      expect(Math.abs(geometry.menuTop-geometry.titleTop)).toBeLessThanOrEqual(1)
      expect(geometry.shadow).toBe('none')
      expect(geometry.headBackground).toBe('rgba(0, 0, 0, 0)')
      expect(geometry.headHeight).toBeGreaterThanOrEqual(48)
      expect(geometry.linkHeight).toBeGreaterThanOrEqual(48)
      expect(geometry.buttonsAbove).toBe(true)
      const glyph=await card.locator('button[aria-haspopup=menu] svg').boundingBox();expect(glyph!.width).toBeLessThanOrEqual(20);expect(glyph!.height).toBeLessThanOrEqual(20)
      expect(geometry.overflow).toBeLessThanOrEqual(1)
      expect(geometry.documentOverflow).toBeLessThanOrEqual(1)
      expect(geometry.termsAfterValues).toBe(true)
      expect(geometry.labelsSingleLine,JSON.stringify({width,scale,geometry})).toBe(true)
      expect(geometry.columns).toBe(width===1280||scale==='100%'&&width>=393?4:2)
      expect(geometry.columns===2||geometry.columns===4).toBe(true)
      expect(geometry.values.every(value=>value.lines===1),JSON.stringify({width,scale,geometry})).toBe(true)
      for(let index=0;index<4;index+=geometry.columns){
        const row=geometry.values.slice(index,index+geometry.columns)
        expect(Math.max(...row.map(item=>item.top))-Math.min(...row.map(item=>item.top))).toBeLessThanOrEqual(1)
        const captions=geometry.captionTops.slice(index,index+geometry.columns)
        expect(Math.max(...captions)-Math.min(...captions)).toBeLessThanOrEqual(1)
      }
      // The icon and overflow trigger must keep the same relative top
      // when the stable compact badge remains visible.
      await summary.click()
      await expect(card.getByText('КБЖУ: 4/4',{exact:true})).toBeVisible()
      const collapsed=await card.evaluate(el=>{const top=el.getBoundingClientRect().top;return {icon:el.querySelector('[data-testid=ingredient-category-icon]')!.getBoundingClientRect().top-top,menu:el.querySelector('button[aria-haspopup=menu]')!.getBoundingClientRect().top-top}})
      expect(Math.abs(collapsed.icon-geometry.iconTop)).toBeLessThanOrEqual(1)
      expect(Math.abs(collapsed.menu-geometry.menuTop)).toBeLessThanOrEqual(1)
      await trigger.click()
      const menu=card.getByRole('menu')
      await expect(menu).toBeVisible()
      await expect(menu.getByRole('menuitem')).toHaveText(['Изменить','Копировать','Удалить'])
      const menuGeometry=await menu.evaluate(el=>{
        const box=el.getBoundingClientRect(),v=visualViewport
        const left=v?.offsetLeft??0,top=v?.offsetTop??0,width=v?.width??innerWidth,height=v?.height??innerHeight
        return {fits:box.left>=left&&box.right<=left+width+1&&box.top>=top&&box.bottom<=top+height+1,minHeight:Math.min(...Array.from(el.querySelectorAll('button')).map(b=>b.getBoundingClientRect().height))}
      })
      expect(menuGeometry.fits).toBe(true)
      expect(menuGeometry.minHeight).toBeGreaterThanOrEqual(47.999)
      await expect(menu.getByRole('menuitem',{name:'Изменить'})).toBeFocused()
      await page.keyboard.press('ArrowDown')
      await expect(menu.getByRole('menuitem',{name:'Копировать'})).toBeFocused()
      await page.keyboard.press('End')
      await expect(menu.getByRole('menuitem',{name:'Удалить'})).toBeFocused()
      await page.keyboard.press('Escape')
      await expect(menu).not.toBeVisible()
      await expect(trigger).toBeFocused()
      await summary.click()
      await expect(card.locator('details')).toHaveAttribute('open','')
      await card.scrollIntoViewIfNeeded()
      await summary.blur()
      if(width!==1280)await card.screenshot({path:info.outputPath(theme+'-'+width+'-'+scale+'.png')})
      await font.evaluate(el=>el.parentNode?.removeChild(el))
    }
    if(theme==='light'){
      const href='https://fdc.nal.usda.gov/food-details/171697/nutrients'
      await page.context().route(href,route=>route.fulfill({contentType:'text/html',body:'<title>USDA test fixture</title>'}))
      const [popup]=await Promise.all([page.waitForEvent('popup'),link.click()])
      await expect(popup).toHaveURL(href)
      await expect(popup).toHaveTitle('USDA test fixture')
      await popup.close()
      await page.context().unroute(href)
    }
    await summary.focus()
    await page.keyboard.press('Space')
    await expect(card.locator('details')).not.toHaveAttribute('open','')
    await expect(card.getByText('КБЖУ: 4/4',{exact:true})).toBeVisible()
    expect(await snapshot(page)).toEqual(before)
  }
})

test('ingredient card never invents unknown nutrition or provenance; viewing and canceled edit/copy/delete do not write'+profile,async({page})=>{
  await page.addInitScript(wide=>{
    localStorage.setItem('more-food:onboarding:v2',JSON.stringify({version:2,enabled:false,seen:[]}))
    if(wide)document.addEventListener('DOMContentLoaded',()=>document.documentElement.style.setProperty('--font-family-system','DejaVu Sans, sans-serif'),{once:true})
  },wideFallback)
  await page.goto('./')
  if(wideFallback)await expect.poll(()=>page.locator('html').evaluate(el=>getComputedStyle(el).fontFamily)).toContain('DejaVu Sans')
  await catalogue(page)
  const beforeSeed=await snapshot(page)
  const partial:Ingredient={id:'ingredient-card-partial',name:'Очень длинное название тестового ингредиента с неизвестными значениями',nameNormalized:'очень длинное название тестового ингредиента с неизвестными значениями',baseUnit:'ml',aliases:['пример'],category:'Напитки',source:'manual',sourceUrl:'javascript:alert(1)',defaultNutrition:{basis:'per100ml',kcal:0,proteinG:null,fatG:0,carbsG:null}}
  const template:Ingredient={id:'ingredient-card-template',name:'Тест справочного источника рецепта',nameNormalized:'тест справочного источника рецепта',baseUnit:'g',aliases:[],source:'seed',sourceId:'starter-ingredient:test-fixture',sourceUrl:'https://fdc.nal.usda.gov/food-details/171697/nutrients',defaultNutrition:{basis:'per100g',kcal:1234.56,proteinG:123.45,fatG:0,carbsG:11.12}}
  const missing:Ingredient={id:'ingredient-card-missing',name:'Тест без КБЖУ',nameNormalized:'тест без кбжу',baseUnit:'g',aliases:[],source:'manual'}
  await page.evaluate(rows=>new Promise<void>((resolve,reject)=>{
    const open=indexedDB.open('more-food')
    open.onerror=()=>reject(open.error)
    open.onsuccess=()=>{
      const db=open.result,tx=db.transaction('ingredients','readwrite')
      rows.forEach(row=>tx.objectStore('ingredients').put(row))
      tx.oncomplete=()=>{db.close();resolve()};tx.onerror=()=>{db.close();reject(tx.error)}
    }
  }),[partial,missing,template])
  await page.reload()
  const screen=await catalogue(page)
  const before=await snapshot(page)
  expect(before.length).toBe(beforeSeed.length+3)
  await screen.getByRole('searchbox').fill(partial.name)
  const card=screen.getByRole('listitem').filter({has:page.getByRole('heading',{name:partial.name,exact:true})})
  await expect(card).toBeVisible()
  await card.locator('summary').click()
  await expect(card.getByText('На 100 мл',{exact:true})).toBeVisible()
  await expect(card.locator('dd')).toHaveText(['0','Нет данных','0 г','Нет данных'])
  await expect(card.getByText('КБЖУ: 2/4',{exact:true})).toBeVisible()
  await expect(card.getByText('Вручную',{exact:true})).toBeVisible()
  await expect(card.getByRole('link')).toHaveCount(0)
  for(const [width,scale] of [[393,'100%'],[320,'100%'],[393,'200%'],[320,'200%']] as const) {
    await page.setViewportSize({width,height:900})
    const font=await page.addStyleTag({content:'html{font-size:'+scale+'}'})
    const geometry=await card.evaluate(el=>{
      const dl=el.querySelector('dl')!,columns=getComputedStyle(dl).gridTemplateColumns.split(' ').length
      const tops=Array.from(dl.querySelectorAll('dt')).map(term=>term.getBoundingClientRect().top)
      const rowBaseline=Array.from({length:Math.ceil(tops.length/columns)},(_,i)=>tops.slice(i*columns,(i+1)*columns)).every(row=>Math.max(...row)-Math.min(...row)<=1)
      const text=el.querySelector('h4')!.firstChild!,words=Array.from(text.textContent!.matchAll(/\S+/g))
      const wholeWords=words.every(word=>{const range=document.createRange();range.setStart(text,word.index);range.setEnd(text,word.index+word[0].length);return new Set(Array.from(range.getClientRects()).map(r=>Math.round(r.y+r.height/2))).size===1})
      return {columns,rowBaseline,wholeWords,overflow:el.scrollWidth-el.clientWidth,doc:document.documentElement.scrollWidth-innerWidth}
    })
    expect(geometry.columns).toBe(2)
    expect(geometry.rowBaseline,JSON.stringify({width,scale,geometry})).toBe(true)
    if(width===393&&scale==='100%')expect(geometry.wholeWords).toBe(true)
    expect(geometry.overflow).toBeLessThanOrEqual(1)
    expect(geometry.doc).toBeLessThanOrEqual(1)
    await font.evaluate(el=>el.parentNode?.removeChild(el))
  }
  for(const [name,title] of [['Изменить','Редактировать ингредиент'],['Копировать','Копия ингредиента']] as const){
    const trigger=await ingredientAction(card,name)
    const dialog=page.getByRole('dialog',{name:title,exact:true})
    await expect(dialog).toBeVisible()
    await expect(dialog.getByLabel('ккал',{exact:true})).toHaveValue('0')
    await expect(dialog.getByLabel('Белки, г',{exact:true})).toHaveValue('')
    await dialog.getByRole('button',{name:'Отмена',exact:true}).click()
    await expect(dialog).not.toBeVisible()
    await expect(trigger).toBeFocused()
  }
  const remove=await ingredientAction(card,'Удалить')
  const question=page.getByRole('dialog',{name:'Удалить запись?'})
  await expect(question.getByRole('button',{name:'Отмена',exact:true})).toBeFocused()
  await question.getByRole('button',{name:'Отмена',exact:true}).click()
  await expect(remove).toBeFocused()
  await screen.getByRole('searchbox').fill(missing.name)
  const absent=screen.getByRole('listitem').filter({has:page.getByRole('heading',{name:missing.name,exact:true})})
  await absent.locator('summary').click()
  await expect(absent.getByText('КБЖУ неизвестны',{exact:true})).toBeVisible()
  await expect(absent.locator('dd')).toHaveCount(0)
  await screen.getByRole('searchbox').fill(template.name)
  const sourced=screen.getByRole('listitem').filter({has:page.getByRole('heading',{name:template.name,exact:true})})
  await sourced.locator('summary').click()
  await expect(sourced.getByRole('link',{name:'Справочные данные USDA (171697)',exact:true})).toHaveAttribute('href',template.sourceUrl!)
  await page.setViewportSize({width:393,height:900})
  const longMetrics=await sourced.locator('dl').evaluate(el=>{
    const columns=getComputedStyle(el).gridTemplateColumns.split(' ').length
    const singleLine=Array.from(el.querySelectorAll('dd')).every(dd=>{const r=document.createRange();r.selectNodeContents(dd);return new Set(Array.from(r.getClientRects()).map(b=>Math.round(b.y+b.height/2))).size===1})
    return {columns,singleLine}
  })
  expect(longMetrics).toEqual({columns:2,singleLine:true})
  expect(await snapshot(page)).toEqual(before)
})
}


test('ingredient overflow menu handles keyboard opening, Tab and light dismissal without writes',async({page,isMobile})=>{
  await page.addInitScript(()=>localStorage.setItem('more-food:onboarding:v2',JSON.stringify({version:2,enabled:false,seen:[]})))
  await page.goto('./')
  const screen=await catalogue(page)
  if(isMobile)await page.setViewportSize({width:320,height:760})
  const first=screen.getByRole('listitem').filter({has:page.getByRole('heading',{name:'Абрикосы сырые',exact:true})})
  const second=screen.getByRole('listitem').filter({has:page.getByRole('heading',{name:'Авокадо сырой',exact:true})})
  const trigger=ingredientMenuTrigger(first),next=ingredientMenuTrigger(second),menu=first.getByRole('menu')
  await expect(trigger).toBeVisible()
  const before=await snapshot(page)
  await trigger.focus()
  await page.keyboard.press('ArrowUp')
  await expect(menu.getByRole('menuitem',{name:'Удалить'})).toBeFocused()
  await expect(trigger).toHaveAttribute('aria-expanded','true')
  await page.keyboard.press('Home')
  await expect(menu.getByRole('menuitem',{name:'Изменить'})).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(menu).not.toBeVisible()
  await expect(trigger).toHaveAttribute('aria-expanded','false')
  await expect(first.locator('summary')).toBeFocused()
  await trigger.click()
  await expect(menu).toBeVisible()
  await trigger.click()
  await expect(menu).not.toBeVisible()
  await trigger.click()
  await expect(menu).toBeVisible()
  await first.getByRole('heading',{name:'Абрикосы сырые',exact:true}).click()
  await expect(menu).not.toBeVisible()
  await trigger.click()
  await expect(menu).toBeVisible()
  await next.click()
  await expect(menu).not.toBeVisible()
  await expect(second.getByRole('menu').getByRole('menuitem',{name:'Изменить'})).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(second.getByRole('menu')).not.toBeVisible()
  await expect(next).toBeFocused()
  expect(await snapshot(page)).toEqual(before)
})

test('action menu is correctly positioned in the opening event turn, including reopening after resize',async({page})=>{
  await page.addInitScript(()=>localStorage.setItem('more-food:onboarding:v2',JSON.stringify({version:2,enabled:false,seen:[]})))
  await page.setViewportSize({width:1280,height:900})
  await page.goto('./')
  const screen=await catalogue(page)
  await screen.getByRole('searchbox').fill('Абрикосы сырые')
  const card=screen.getByRole('listitem').filter({has:page.getByRole('heading',{name:'Абрикосы сырые',exact:true})})
  const trigger=ingredientMenuTrigger(card),menu=card.getByRole('menu')
  await trigger.click()
  await expect(menu.getByRole('menuitem',{name:'Изменить'})).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(menu).not.toBeVisible()
  // The previous menu lived near the desktop right edge. A narrow
  // viewport exposes stale left/top synchronously before the queued toggle.
  for(const width of [320,393,1280,320]){
    await page.setViewportSize({width,height:760})
    await page.evaluate(()=>document.documentElement.style.fontSize='200%')
    await trigger.scrollIntoViewIfNeeded()
    const opening=await trigger.evaluate(el=>{
      const button=el as HTMLButtonElement
      button.click()
      const panel=document.getElementById(button.getAttribute('aria-controls')!)!
      const bounds=panel.getBoundingClientRect(),v=visualViewport
      const left=v?.offsetLeft??0,top=v?.offsetTop??0,w=v?.width??innerWidth,h=v?.height??innerHeight
      return {open:panel.matches(':popover-open'),visibility:getComputedStyle(panel).visibility,
        fits:bounds.left>=left&&bounds.right<=left+w+1&&bounds.top>=top&&bounds.bottom<=top+h+1,
        bounds:{left:bounds.left,right:bounds.right,top:bounds.top,bottom:bounds.bottom},viewport:{left,top,w,h}}
    })
    expect(opening.open).toBe(true)
    expect(opening.visibility).toBe('visible')
    expect(opening.fits,JSON.stringify({width,opening})).toBe(true)
    await expect(menu.getByRole('menuitem',{name:'Изменить'})).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(menu).not.toBeVisible()
    await expect(trigger).toBeFocused()
  }
})
