import {openCatalogueCreate} from './catalogue-header-helper'
import {expect,test,type Page} from '@playwright/test'
import {productMenuAction,productMenuTrigger} from './product-menu-helper'
import {chooseIngredient} from './search-select-helper'

async function snapshot(page:Page){
 return page.evaluate(()=>new Promise<unknown>((resolve,reject)=>{
  const open=indexedDB.open('more-food')
  open.onerror=()=>reject(open.error)
  open.onsuccess=()=>{
   const db=open.result,tx=db.transaction(['ingredients','products'],'readonly')
   const ingredients=tx.objectStore('ingredients').getAll(),products=tx.objectStore('products').getAll()
   tx.oncomplete=()=>{db.close();resolve({ingredients:ingredients.result,products:products.result})}
   tx.onerror=()=>{db.close();reject(tx.error)}
  }
 }))
}
test('product card preserves distinct ingredient chip, nutrition estimate, sources, menu and preferred state in both themes',async({page},info)=>{
 test.setTimeout(90000)
 await page.addInitScript(()=>localStorage.setItem('more-food:onboarding:v2',JSON.stringify({version:2,enabled:false,seen:[]})))
 await page.goto('./')
 await page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name:'Продукты',exact:true}).click()
 await openCatalogueCreate(page,'product')
 const form=page.getByRole('dialog',{name:'Новый товар'})
 const name='Бананы'
 await chooseIngredient(form,'Ингредиент',name)
 await form.getByLabel('Название',{exact:true}).fill(name)
 // Loose banana, like the reference; nutrition stays ingredient-derived.
 await form.getByLabel('Режим покупки').selectOption('loose')
 await form.getByRole('button',{name:'Сохранить',exact:true}).click()
 const card=page.getByRole('listitem').filter({has:page.getByRole('heading',{name,exact:true})})
 await expect(card.getByRole('heading',{name,exact:true})).toBeVisible()
 await expect(card.getByText('Ингредиент: '+name,{exact:true})).toBeVisible()
 await expect(card.getByText('На развес / поштучно',{exact:true})).toBeVisible()
 const before=await snapshot(page),menu=productMenuTrigger(card),favorite=card.getByRole('button',{name:'Любимый ☆'})
 const disclosure=card.getByText('КБЖУ и источники',{exact:true})
 for(const theme of ['light','dark']){
  await page.evaluate(theme=>localStorage.setItem('more-food:theme:v1',JSON.stringify({version:1,mode:theme,start:'20:00',end:'07:00'})),theme)
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('data-theme',theme)
  await page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name:'Продукты',exact:true}).click()
  await page.getByRole('button',{name:/^Товары \(/}).click()
  await disclosure.click()
  await expect(card.getByText('Оценка КБЖУ по ингредиенту',{exact:true})).toBeVisible()
  await expect(card.getByRole('link',{name:/Справочные данные USDA/})).toBeVisible()
  await expect(card.getByRole('definition').filter({hasText:'≈'})).toHaveCount(4)
  for(const width of [320,360,393,430])for(const scale of ['100%','200%']){
   await page.setViewportSize({width,height:850})
   await page.evaluate(scale=>document.documentElement.style.fontSize=scale,scale)
   await expect(menu).toBeVisible()
   expect(await card.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true)
   expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true)
   const geometry=await card.evaluate(el=>{
    const summary=el.querySelector('summary')!,metrics=el.querySelector('dl')!
    return {columns:getComputedStyle(metrics).gridTemplateColumns.split(' ').length,summaryBorder:getComputedStyle(summary).borderBottomWidth,bodyBorder:getComputedStyle(el.querySelector('details')!).borderTopWidth}
   })
   expect(geometry.columns).toBe(scale==='100%'&&width>=393?4:2)
   expect(geometry.summaryBorder).toBe('0px');expect(geometry.bodyBorder).toBe('0px')
   for(const button of [menu,favorite]){const r=(await button.boundingBox())!;expect(r.width).toBeGreaterThanOrEqual(48);expect(r.height).toBeGreaterThanOrEqual(48);const glyph=(await button.locator('svg').boundingBox())!;expect(glyph.width).toBeLessThanOrEqual(20);expect(glyph.height).toBeLessThanOrEqual(20)}
  }
  await page.evaluate(()=>document.documentElement.style.fontSize='')
  await page.setViewportSize({width:393,height:850})
  await page.mouse.move(1,1)
  await expect.poll(()=>card.locator('summary').evaluate(el=>getComputedStyle(el).backgroundColor)).toBe('rgba(0, 0, 0, 0)')
  await card.screenshot({path:info.outputPath('product-card-'+theme+'.png'),animations:'disabled'})
  const visual=(item:Element)=>{
   const summary=item.querySelector('summary')!,metrics=item.querySelector('dl')!,heading=getComputedStyle(summary),grid=getComputedStyle(metrics)
   const value=getComputedStyle(metrics.querySelector('dd')!),label=getComputedStyle(metrics.querySelector('dt')!)
   return {columns:grid.gridTemplateColumns.split(' ').length,gap:grid.gap,headingFont:heading.fontSize,headingWeight:heading.fontWeight,headingPadding:heading.padding,headingBackground:heading.backgroundColor,headingBorder:heading.borderBottomWidth,valueFont:value.fontSize,valueWeight:value.fontWeight,labelFont:label.fontSize}
  }
  const productVisual=await card.evaluate(visual)
  await page.getByRole('button',{name:/^Ингредиенты \(/}).click()
  await page.getByRole('searchbox').fill(name)
  const ingredient=page.getByRole('listitem').filter({has:page.getByRole('heading',{name,exact:true})})
  await ingredient.getByText('КБЖУ и источники',{exact:true}).click()
  await page.mouse.move(1,1)
  await expect.poll(()=>ingredient.locator('summary').evaluate(el=>getComputedStyle(el).backgroundColor)).toBe('rgba(0, 0, 0, 0)')
  expect(await ingredient.evaluate(visual)).toEqual(productVisual)
  await ingredient.screenshot({path:info.outputPath('ingredient-card-'+theme+'.png'),animations:'disabled'})
  await page.getByRole('button',{name:/^Товары \(/}).click()

 }
 await menu.focus();await page.keyboard.press('ArrowDown')
 await expect(card.getByRole('menuitem',{name:'Изменить'})).toBeFocused()
 await page.keyboard.press('Escape')
 await expect(menu).toBeFocused()
 await productMenuAction(card,'Изменить')
 await expect(page.getByRole('dialog',{name:'Редактировать товар'})).toBeVisible()
 await page.getByRole('button',{name:'Закрыть карточку товара'}).click()
 await expect(menu).toBeFocused()
 await productMenuAction(card,'Удалить')
 await page.getByRole('dialog',{name:'Удаление записи'}).getByRole('button',{name:'Отмена'}).click()
 await expect(menu).toBeFocused()
 expect(await snapshot(page)).toEqual(before)
 await favorite.click()
 await expect(card.getByRole('button',{name:'Любимый ★'})).toHaveAttribute('aria-pressed','true')
})
