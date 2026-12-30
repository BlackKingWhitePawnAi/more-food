import {expect,test,type Page} from '@playwright/test'
import {catalogueCreateTrigger,openCatalogueCreate} from './catalogue-header-helper'
import {chooseIngredient} from './search-select-helper'
import {presentBarcode,scanCamera,scanProductBarcode} from './barcode-camera-helper'

const catalogue=(page:Page)=>page.getByRole('region',{name:'Каталог продуктов'})
const ingredientTab=(page:Page)=>catalogue(page).getByRole('button',{name:/^Ингредиенты \(/})
const productTab=(page:Page)=>catalogue(page).getByRole('button',{name:/^Товары \(/})
async function go(page:Page){
 await page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name:'Продукты',exact:true}).click()
 await expect(catalogue(page).getByRole('list',{name:'Ингредиенты'})).toBeVisible()
}
async function setup(page:Page){
 await page.addInitScript(()=>localStorage.setItem('more-food:onboarding:v2',JSON.stringify({version:2,enabled:false,seen:[]})))
 await page.goto('./');await go(page)
}
async function counts(page:Page){return page.evaluate(()=>new Promise<number[]>((resolve,reject)=>{
 const req=indexedDB.open('more-food');req.onerror=()=>reject(req.error)
 req.onsuccess=()=>{const db=req.result,tx=db.transaction(['ingredients','products'],'readonly'),reads=['ingredients','products'].map(name=>tx.objectStore(name).count());tx.oncomplete=()=>{db.close();resolve(reads.map(read=>read.result))};tx.onerror=()=>{db.close();reject(tx.error)}}
}))}

test('catalogue header opens both real editors, searches names aliases brands and GTIN, preserves counts and scanner/OCR flows',async({page,isMobile})=>{
 test.setTimeout(90000)
 await setup(page)
 const screen=catalogue(page),header=page.getByTestId('catalogue-header'),add=catalogueCreateTrigger(screen),search=screen.getByRole('searchbox',{name:'Поиск в каталоге'}),menu=screen.getByRole('menu',{name:'Добавить',exact:true})
 const initial=await counts(page)
 await expect(search).toHaveAccessibleDescription('По названию, синониму, бренду или GTIN')
 await header.getByText('По названию, синониму, бренду или GTIN',{exact:true}).click();await expect(search).toBeFocused()
 await expect(ingredientTab(page)).toHaveText('Ингредиенты ('+initial[0]+')')
 await expect(productTab(page)).toHaveText('Товары ('+initial[1]+')')
 await add.focus();await page.keyboard.press('ArrowDown');await expect(menu.getByRole('menuitem',{name:'Добавить ингредиент'})).toBeFocused()
 await page.keyboard.press('End');await expect(menu.getByRole('menuitem',{name:'Добавить товар'})).toBeFocused()
 await page.keyboard.press('Home');await expect(menu.getByRole('menuitem',{name:'Добавить ингредиент'})).toBeFocused()
 await page.keyboard.press('Escape');await expect(menu).toBeHidden();await expect(add).toBeFocused();await expect(add).toHaveAttribute('aria-expanded','false')
 await add.click();await expect(menu).toBeVisible();await header.getByRole('heading',{name:'Ваш каталог'}).click();await expect(menu).toBeHidden()
 if(isMobile){await add.tap();await menu.getByRole('menuitem',{name:'Добавить ингредиент'}).tap()}else await openCatalogueCreate(screen,'ingredient')
 const ing=page.getByRole('dialog',{name:'Новый ингредиент',exact:true});await expect(ing).toBeVisible()
 await ing.getByLabel('Название',{exact:true}).fill('Ингредиент шапки');await ing.getByLabel('Синонимы через запятую').fill('СинонимШапки');await ing.getByRole('button',{name:'Сохранить',exact:true}).click()
 await expect(ing).toHaveCount(0);await expect(add).toBeFocused();await expect(ingredientTab(page)).toHaveText('Ингредиенты ('+(initial[0]!+1)+')')
 await search.fill('синонимшапки');await expect(screen.getByRole('heading',{name:'Ингредиент шапки'})).toBeVisible();await expect(ingredientTab(page)).toHaveText('Ингредиенты (1)')
 await search.clear();await expect(ingredientTab(page)).toHaveText('Ингредиенты ('+(initial[0]!+1)+')')
 await openCatalogueCreate(screen,'product')
 const product=page.getByRole('dialog',{name:'Новый товар',exact:true});await expect(product).toBeVisible()
 await chooseIngredient(product,'Ингредиент','Ингредиент шапки');await product.getByLabel('Название',{exact:true}).fill('Пакет шапки');await product.getByLabel('Бренд',{exact:true}).fill('МаркаШапки');await product.getByLabel('Размер упаковки').fill('500');await scanProductBarcode(page,'4006381333931',product)
 await product.getByRole('button',{name:'Сохранить',exact:true}).click();await expect(product).toHaveCount(0);await expect(add).toBeFocused();await expect(productTab(page)).toHaveAttribute('aria-pressed','true')
 const card=screen.getByRole('listitem').filter({has:page.getByRole('heading',{name:'МаркаШапки · Пакет шапки'})})
 await expect(card).toBeVisible();await expect(productTab(page)).toHaveText('Товары ('+(initial[1]!+1)+')')
 for(const query of ['пакет шапки','мАРКАшапки','4006381333931','синонимшапки']){await search.fill(query);await expect(card).toBeVisible();await expect(productTab(page)).toHaveText('Товары (1)')}
 await ingredientTab(page).click();await expect(search).toHaveValue('синонимшапки');await expect(screen.getByRole('heading',{name:'Ингредиент шапки'})).toBeVisible();await productTab(page).click();await expect(card).toBeVisible()
 await search.fill('нет такого товара');await expect(card).toHaveCount(0);await expect(productTab(page)).toHaveText('Товары (0)');await search.clear();await expect(card).toBeVisible()
 const saved=await counts(page);expect(saved).toEqual([initial[0]!+1,initial[1]!+1])
 // The short label is a real barcode scanner using the production decoder.
 const scan=header.getByRole('button',{name:'Сканировать товар'});await presentBarcode(page,'4006381333931');await scan.click()
 const scanner=page.getByRole('dialog',{name:'Сканировать товар',exact:true});await scanCamera(page,'4006381333931',scanner);await expect(scanner.getByRole('region',{name:'Результат сканирования'})).toContainText('Пакет шапки')
 await scanner.getByRole('button',{name:'Закрыть сканер'}).click();await expect(scanner).toHaveCount(0);await expect(scan).toBeFocused();expect(await counts(page)).toEqual(saved)
 // OCR opens the same real photo/review flow and remains resumable through FAB.
 const label=header.getByRole('button',{name:'Распознать фото этикетки'});await label.click()
 const ocr=page.getByRole('dialog',{name:'Распознавание этикетки',exact:true});await expect(ocr.getByRole('button',{name:'Распознать текст',exact:true})).toBeVisible()
 await ocr.getByRole('button',{name:'Свернуть'}).click();await expect(ocr).not.toBeVisible();await expect(add).toBeDisabled()
 await page.getByRole('button',{name:'Незавершённые операции: 1'}).click();await page.getByRole('region',{name:'Незавершённые операции'}).getByRole('button',{name:'Продолжить'}).click();await expect(ocr).toBeVisible()
 await ocr.getByRole('button',{name:'Закрыть распознавание'}).click();await expect(ocr).toHaveCount(0);await expect(label).toBeFocused();expect(await counts(page)).toEqual(saved)
})

test('compact catalogue header follows reference, reflows without page overflow or list shift in light/dark',async({page},info)=>{
 test.setTimeout(120000)
 await setup(page)
 const screen=catalogue(page),header=page.getByTestId('catalogue-header'),actions=page.getByTestId('catalogue-actions'),add=catalogueCreateTrigger(screen),menu=screen.getByRole('menu',{name:'Добавить',exact:true})
 await openCatalogueCreate(screen,'product');const form=page.getByRole('dialog',{name:'Новый товар'});await chooseIngredient(form,'Ингредиент','Бананы');await form.getByLabel('Название',{exact:true}).fill('Бананы');await form.getByLabel('Режим покупки').selectOption('loose');await form.getByRole('button',{name:'Сохранить',exact:true}).click()
 await expect(form).toHaveCount(0)
 await expect(screen.getByRole('list',{name:'Товары'}).getByRole('heading',{name:'Бананы',exact:true})).toBeVisible()
 for(const theme of ['light','dark']){
  await page.evaluate(theme=>localStorage.setItem('more-food:theme:v1',JSON.stringify({version:1,mode:theme,start:'20:00',end:'07:00'})),theme);await page.reload();await expect(page.locator('html')).toHaveAttribute('data-theme',theme);await go(page);await productTab(page).click()
  const list=screen.getByRole('list',{name:'Товары'}),first=list.getByRole('listitem').first();await expect(first).toBeVisible()
  for(const width of [320,360,393,430,1280])for(const scale of ['100%','200%']){
   await page.setViewportSize({width,height:900});await page.evaluate(scale=>{document.documentElement.style.fontSize=scale;window.scrollTo(0,0)},scale)
   const before=await header.evaluate(el=>{
    const [heading,search,tabs,actions]=Array.from(el.children).map(child=>child.getBoundingClientRect());const buttons=Array.from(el.querySelectorAll<HTMLButtonElement>('[data-testid=catalogue-actions] button')).filter(button=>button.getClientRects().length>0)
    const root=document.documentElement,expected=getComputedStyle(root).getPropertyValue('--space-2').trim()
    const geometry=buttons.map(button=>{const box=button.getBoundingClientRect(),paint=getComputedStyle(button,'::before'),inset=parseFloat(paint.left),fg=Array.from(button.querySelectorAll('svg')).map(icon=>icon.getBoundingClientRect()),text=button.querySelector(':scope > span > span')!,range=document.createRange();range.selectNodeContents(text);const drawn=[...fg,...Array.from(range.getClientRects())];return {x:box.x,y:box.y,width:box.width,height:box.height,lines:range.getClientRects().length,inside:drawn.every(r=>r.left>=box.left+inset-1&&r.right<=box.right-inset+1&&r.top>=box.top+inset-1&&r.bottom<=box.bottom-inset+1),paint:paint.backgroundColor,border:paint.borderTopColor}})
    return {heading:heading!.bottom,search:search!.top,searchBottom:search!.bottom,tabs:tabs!.top,tabsBottom:tabs!.bottom,actions:actions!.top,actionsBottom:actions!.bottom,headerLeft:el.getBoundingClientRect().left,headerRight:el.getBoundingClientRect().right,buttons:geometry,rootScroll:root.scrollWidth,rootClient:root.clientWidth,inner:innerWidth,viewport:visualViewport?.width,expected:parseFloat(expected),primary:getComputedStyle(root).getPropertyValue('--primary').trim()}
   })
   expect(before.search-before.heading).toBeCloseTo(before.expected,0);expect(before.tabs-before.searchBottom).toBeCloseTo(before.expected,0);expect(before.actions-before.tabsBottom).toBeCloseTo(before.expected,0)
   expect(before.rootScroll).toBeLessThanOrEqual(before.rootClient+1);expect(before.inner).toBe(width);expect(before.viewport).toBeLessThanOrEqual(width+1)
   expect(before.buttons).toHaveLength(3);for(const button of before.buttons){expect(button.width).toBeGreaterThanOrEqual(48);expect(button.height).toBeGreaterThanOrEqual(48);expect(button.inside,JSON.stringify({width,scale,button})).toBe(true)}
   if(scale==='100%'&&width>=393){expect(new Set(before.buttons.map(button=>button.y)).size).toBe(1);expect(before.buttons.every(button=>button.lines===1),JSON.stringify(before.buttons)).toBe(true)}
   const firstBefore=await first.boundingBox();expect(firstBefore!.y-before.actionsBottom).toBeLessThanOrEqual(13);expect(firstBefore!.y).toBeGreaterThanOrEqual(before.actionsBottom)
   const saveScreenshot=width===393&&scale==='100%'||width===320&&scale==='200%'
   if(saveScreenshot)await page.screenshot({path:info.outputPath('catalogue-'+theme+'-'+width+'-'+scale.replace('%','')+'-closed.png'),animations:'disabled'})
   await add.click();await expect(menu).toBeVisible();await expect(menu.getByRole('menuitem')).toHaveCount(2)
   const panel=await menu.boundingBox();expect(panel!.x).toBeGreaterThanOrEqual(0);expect(panel!.x+panel!.width).toBeLessThanOrEqual(width+1);expect(panel!.y).toBeGreaterThanOrEqual(0);expect(panel!.y+panel!.height).toBeLessThanOrEqual(901)
   for(const item of await menu.getByRole('menuitem').all()){const rect=await item.boundingBox();expect(rect!.height).toBeGreaterThanOrEqual(48);expect(await item.locator('svg').count()).toBe(1)}
   const firstAfter=await first.boundingBox();expect(firstAfter).toEqual(firstBefore)
   if(saveScreenshot)await page.screenshot({path:info.outputPath('catalogue-'+theme+'-'+width+'-'+scale.replace('%','')+'.png'),animations:'disabled'})
   await page.keyboard.press('Escape');await expect(menu).toBeHidden();await expect(add).toBeFocused()
   expect(await actions.getByRole('button').count()).toBe(3)
  }
 }
})

test('text Add menu positions synchronously when reopening after changing viewport; focus does not scroll the page',async({page})=>{
 await page.setViewportSize({width:1280,height:900});await setup(page)
 const screen=catalogue(page),add=catalogueCreateTrigger(screen),menu=screen.getByRole('menu',{name:'Добавить',exact:true})
 await add.focus();await page.keyboard.press('ArrowUp');await expect(menu.getByRole('menuitem',{name:'Добавить товар'})).toBeFocused();await page.keyboard.press('Escape');await expect(menu).toBeHidden();await expect(add).toBeFocused()
 for(const width of [320,393,1280,320]){
  await page.setViewportSize({width,height:760});await page.evaluate(()=>document.documentElement.style.fontSize='200%');await add.scrollIntoViewIfNeeded()
  const opening=await add.evaluate(el=>{
   const button=el as HTMLButtonElement,before=scrollY;button.click();const panel=document.getElementById(button.getAttribute('aria-controls')!)!,r=panel.getBoundingClientRect(),v=visualViewport,left=v?.offsetLeft??0,top=v?.offsetTop??0,w=v?.width??innerWidth,h=v?.height??innerHeight
   return {open:panel.matches(':popover-open'),visibility:getComputedStyle(panel).visibility,positioned:panel.hasAttribute('data-positioned'),before,after:scrollY,fits:r.left>=left&&r.right<=left+w+1&&r.top>=top&&r.bottom<=top+h+1,bounds:{left:r.left,right:r.right,top:r.top,bottom:r.bottom},viewport:{left,top,w,h}}
  })
  expect(opening.open).toBe(true);expect(opening.visibility).toBe('visible');expect(opening.positioned).toBe(true);expect(opening.fits,JSON.stringify({width,opening})).toBe(true);expect(opening.after).toBe(opening.before)
  await expect(menu.getByRole('menuitem',{name:'Добавить ингредиент'})).toBeFocused();expect(await page.evaluate(()=>scrollY)).toBe(opening.before)
  await page.keyboard.press('Escape');await expect(menu).toBeHidden();await expect(add).toBeFocused();expect(await page.evaluate(()=>scrollY)).toBe(opening.before)
 }
})
