import {expect,test,type Locator,type Page} from '@playwright/test'
import {openNewRecipe} from './recipe-header-helper'
import {chooseIngredient} from './search-select-helper'
import {openCatalogueCreate} from './catalogue-header-helper'

const nav=(page:Page,name:string)=>page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name,exact:true})
async function setup(page:Page){
 await page.addInitScript(()=>{
  localStorage.setItem('more-food:onboarding:v2',JSON.stringify({version:2,enabled:false,seen:[]}))
  localStorage.setItem('more-food:theme:v1',JSON.stringify({version:1,mode:'light',start:'20:00',end:'07:00'}))
 })
 await page.goto('./')
}

async function contour(search:Locator){
 const result=await search.evaluate(el=>{
  const label=el.closest('label')!,outer=label.parentElement!,input=getComputedStyle(el),surface=getComputedStyle(outer)
  const probe=document.createElement('span')
  probe.style.color=matchMedia('(forced-colors: active)').matches?'Highlight':'var(--focus)'
  outer.append(probe);const expected=getComputedStyle(probe).color;probe.remove()
  const root=document.documentElement
  return {inputOutline:input.outlineStyle,inputWidth:input.outlineWidth,inputShadow:input.boxShadow,inputBorder:input.borderWidth,
   nativeAppearance:input.appearance,outerOutline:surface.outlineStyle,outerWidth:surface.outlineWidth,outerOffset:surface.outlineOffset,
   outerColor:surface.outlineColor,expected,stroke:surface.getPropertyValue('--stroke-focus').trim(),
   overflow:root.scrollWidth-root.clientWidth,inner:innerWidth}
 })
 expect(result.inputOutline).toBe('none');expect(result.inputWidth).toBe('0px');expect(result.inputShadow).toBe('none');expect(result.inputBorder).toBe('0px')
 expect(result.nativeAppearance).toBe('none')
 expect(result.outerOutline).toBe('solid');expect(result.outerWidth).toBe(result.stroke);expect(result.outerOffset).toBe('-'+result.stroke);expect(result.outerColor).toBe(result.expected)
 expect(result.overflow).toBeLessThanOrEqual(1)
 return result.inner
}


/** Inspect the actual browser paint, including idle state and nested feature
 * selectors; a focus-only assertion misses the white input in Starter. */
async function paint(search:Locator,focused:boolean){
 const result=await search.evaluate(el=>{
  const label=el.closest('label')!,outer=label.parentElement!,placeholder=label.querySelector('[aria-hidden=true]:not(svg)')!,hint=label.querySelector('small')!
  const input=getComputedStyle(el),surface=getComputedStyle(outer),prompt=getComputedStyle(placeholder),description=getComputedStyle(hint)
  const probe=document.createElement('span');probe.style.backgroundColor='var(--surface-container)';outer.append(probe)
  const expectedSurface=getComputedStyle(probe).backgroundColor;probe.remove()
  return {background:input.backgroundColor,border:input.borderWidth,shadow:input.boxShadow,outline:input.outlineStyle,
   weight:input.fontWeight,promptWeight:prompt.fontWeight,hintWeight:description.fontWeight,
   expectedInputWeight:surface.getPropertyValue('--type-input-weight').trim(),expectedHintWeight:surface.getPropertyValue('--type-description-weight').trim(),
   surface:surface.backgroundColor,expectedSurface,outerOutline:surface.outlineStyle}
 })
 expect(result.background).toBe('rgba(0, 0, 0, 0)');expect(result.border).toBe('0px');expect(result.shadow).toBe('none');expect(result.outline).toBe('none')
 expect(result.weight).toBe(result.expectedInputWeight);expect(result.promptWeight).toBe(result.expectedInputWeight);expect(result.hintWeight).toBe(result.expectedHintWeight)
 expect(result.surface).toBe(result.expectedSurface);expect(result.outerOutline).toBe(focused?'solid':'none')
}

async function alignedSort(search:Locator,sort:Locator){
 const shell=await search.evaluate(el=>{
  const label=el.closest('label')!,surface=label.parentElement!,icon=label.querySelector('svg')!,box=surface.getBoundingClientRect(),i=icon.getBoundingClientRect()
  return {left:box.left,right:box.right,top:box.top,bottom:box.bottom,iconCenter:i.top+i.height/2,center:box.top+box.height/2,gap:parseFloat(getComputedStyle(surface.parentElement!).columnGap)}
 })
 const box=await sort.boundingBox();expect(box).not.toBeNull()
 expect(box!.width).toBeGreaterThanOrEqual(48);expect(box!.height).toBeGreaterThanOrEqual(48)
 expect(box!.x-shell.right).toBeCloseTo(shell.gap,0)
 expect(box!.y+box!.height/2).toBeCloseTo(shell.center,0)
 expect(shell.iconCenter).toBeCloseTo(shell.center,0)
 expect(await sort.evaluate(el=>getComputedStyle(el).opacity)).toBe('0')
}

async function exercise(page:Page,search:Locator,filtered:()=>Promise<void>,restored:()=>Promise<void>,isMobile:boolean){
 const clear=page.getByRole('button',{name:'Очистить поиск',exact:true})
 for(const theme of ['light','dark']){
  await page.evaluate(theme=>document.documentElement.dataset.theme=theme,theme)
  for(const [width,scale] of [[320,'200%'],[430,'100%']] as const){
   await page.setViewportSize({width,height:850})
   await page.evaluate(scale=>document.documentElement.style.fontSize=scale,scale)
   await expect(clear).toHaveCount(0)
   await search.blur();await paint(search,false)
   if(isMobile)await search.tap();else await search.focus()
   await expect(search).toBeFocused();expect(await contour(search)).toBe(width);await paint(search,true)
   await search.fill('несуществующий поиск 987654321')
   await filtered();await expect(clear).toBeVisible();await expect(search).toBeFocused()
   expect(await contour(search)).toBe(width);await paint(search,true)
   const geometry=await clear.evaluate(button=>{
    const outer=button.parentElement!,label=outer.querySelector('label')!,input=label.querySelector('input')!,hint=label.querySelector('small')!
    const b=button.getBoundingClientRect(),i=input.getBoundingClientRect(),h=hint.getBoundingClientRect(),o=outer.getBoundingClientRect()
    return {width:b.width,height:b.height,inside:b.left>=o.left&&b.right<=o.right&&b.top>=o.top&&b.bottom<=o.bottom,
     nonoverlap:i.right<=b.left&&h.right<=b.left&&i.bottom<=h.top+1,notNested:!button.closest('label'),
     icon:button.querySelectorAll('svg').length,type:button.getAttribute('type')}
   })
   expect(geometry.width).toBeGreaterThanOrEqual(48);expect(geometry.height).toBeGreaterThanOrEqual(48)
   expect(geometry).toMatchObject({inside:true,nonoverlap:true,notNested:true,icon:1,type:'button'})
   if(isMobile)await clear.tap();else await clear.click()
   await expect(search).toHaveValue('');await expect(search).toBeFocused();await expect(clear).toHaveCount(0);await restored()
   await search.fill('несуществующий поиск 987654321');await filtered()
   await page.keyboard.press('Tab');await expect(clear).toBeFocused()
   expect(await clear.evaluate(el=>getComputedStyle(el).outlineStyle)).toBe('solid')
   await page.keyboard.press(theme==='light'?'Enter':'Space')
   await expect(search).toHaveValue('');await expect(search).toBeFocused();await expect(clear).toHaveCount(0);await restored()
  }
 }
 await page.emulateMedia({forcedColors:'active'})
 await search.focus();await contour(search)
 await search.fill('несуществующий поиск 987654321');await filtered()
 await page.keyboard.press('Tab');await expect(clear).toBeFocused()
 expect(await clear.evaluate(el=>getComputedStyle(el).outlineStyle)).toBe('solid')
 await page.keyboard.press('Enter');await expect(search).toBeFocused();await restored()
}

test('catalogue live search has one contour, a 48px clear action and preserves the active segment',async({page,isMobile})=>{
 test.setTimeout(90000)
 await setup(page);await nav(page,'Продукты').click()
 const catalogue=page.getByRole('region',{name:'Каталог продуктов'}),search=catalogue.getByRole('searchbox',{name:'Поиск в каталоге'})
 const products=catalogue.getByRole('button',{name:/^Товары \(/})
 await openCatalogueCreate(catalogue,'product')
 const dialog=page.getByRole('dialog',{name:'Новый товар'})
 await chooseIngredient(dialog,'Ингредиент','Бананы')
 await dialog.getByLabel('Название',{exact:true}).fill('Товар проверки поиска')
 await dialog.getByLabel('Режим покупки').selectOption('loose')
 await dialog.getByRole('button',{name:'Сохранить',exact:true}).click();await expect(dialog).toHaveCount(0)
 const card=catalogue.getByRole('heading',{name:'Товар проверки поиска',exact:true})
 await expect(card).toBeVisible()
 await exercise(page,search,async()=>{
  await expect(card).toHaveCount(0);await expect(products).toHaveText('Товары (0)');await expect(products).toHaveAttribute('aria-pressed','true')
 },async()=>{
  await expect(card).toBeVisible();await expect(products).toHaveText('Товары (1)');await expect(products).toHaveAttribute('aria-pressed','true')
 },isMobile)
})

test('recipe live search clears only its query and retains category and sort',async({page,isMobile})=>{
 test.setTimeout(90000)
 await setup(page);await nav(page,'Рецепты').click()
 await openNewRecipe(page)
 const dialog=page.getByRole('dialog',{name:'Новый рецепт'})
 await dialog.getByLabel('Название рецепта').fill('Рецепт проверки поиска')
 await chooseIngredient(dialog,'Ингредиент 1','Гречневая крупа сухая')
 await dialog.getByLabel('Количество 1').fill('100')
 await dialog.getByRole('button',{name:'Завтрак',exact:true}).click()
 await dialog.getByRole('button',{name:'Сохранить рецепт'}).click();await expect(dialog).toHaveCount(0)
 const search=page.getByRole('searchbox',{name:'Поиск рецептов'})
 const category=page.getByRole('region',{name:'Умные фильтры'}).getByRole('button',{name:'Завтрак',exact:true})
 const sort=page.getByRole('combobox',{name:'Сортировка моих рецептов'})
 await category.click();await sort.selectOption('title:asc')
 await exercise(page,search,async()=>{
  await expect(page.getByText('Найдено: 0',{exact:true})).toBeVisible()
  await expect(category).toHaveAttribute('aria-pressed','true');await expect(sort).toHaveValue('title:asc')
 },async()=>{
  await expect(page.getByRole('heading',{name:'Рецепт проверки поиска',exact:true})).toBeVisible()
  await expect(page.getByText('Найдено: 1',{exact:true})).toBeVisible()
  await expect(category).toHaveAttribute('aria-pressed','true');await expect(sort).toHaveValue('title:asc')
 },isMobile)
})

test('ready recipes use the same quiet search paint and compact aligned sort; help leaves the filter rows',async({page,isMobile},info)=>{
 test.setTimeout(90000)
 await setup(page);await nav(page,'Рецепты').click()
 const shelf=page.getByRole('region',{name:'Готовые рецепты UniTools'})
 await expect(shelf.getByRole('status')).toHaveText('Найдено: 501 из 501')
 const search=shelf.getByRole('searchbox',{name:'Поиск готовых рецептов'})
 const sort=shelf.getByRole('combobox',{name:'Сортировка готовых рецептов'})
 const help=shelf.getByRole('button',{name:'Фильтр «Без мяса» — пояснение',exact:true})
 await expect(shelf.locator('header').getByRole('button',{name:'Фильтр «Без мяса» — пояснение',exact:true})).toHaveCount(1)
 await expect(help).toHaveCount(1);await expect(shelf.getByRole('link',{name:'CC BY-SA 4.0'})).toBeVisible()
 await sort.selectOption('title:asc')
 for(const theme of ['light','dark']){
  await page.evaluate(theme=>document.documentElement.dataset.theme=theme,theme)
  for(const [width,scale] of [[320,'200%'],[430,'100%']] as const){
   await page.setViewportSize({width,height:850});await page.evaluate(scale=>document.documentElement.style.fontSize=scale,scale)
   await search.blur();await paint(search,false);await alignedSort(search,sort)
   const helpBounds=await help.boundingBox();expect(helpBounds!.width).toBe(48);expect(helpBounds!.height).toBe(48)
   if(isMobile)await search.tap();else await search.focus()
   await contour(search);await paint(search,true)
   await search.fill('Spaghetti carbonara')
   await expect(shelf.getByRole('status')).toHaveText('Найдено: 1 из 501')
   await paint(search,true);await alignedSort(search,sort)
   await page.screenshot({path:info.outputPath('starter-search-'+theme+'-'+width+'.png')})
   await shelf.getByRole('button',{name:'Очистить поиск',exact:true}).click()
   await expect(search).toHaveValue('');await expect(search).toBeFocused();await expect(sort).toHaveValue('title:asc')
   await expect(shelf.getByRole('status')).toHaveText('Найдено: 501 из 501')
  }
 }
 await page.emulateMedia({forcedColors:'active'})
 await alignedSort(search,sort)
 const forcedTarget=await sort.boundingBox()
 expect(forcedTarget!.width).toBeGreaterThanOrEqual(48);expect(forcedTarget!.height).toBeGreaterThanOrEqual(48)
 await sort.focus();await expect(sort).toBeFocused()
 const forcedOutline=await sort.evaluate(el=>{const css=getComputedStyle(el.parentElement!);return {style:css.outlineStyle,width:css.outlineWidth,expected:css.getPropertyValue('--stroke-focus').trim()}})
 expect(forcedOutline.style).toBe('solid');expect(forcedOutline.width).toBe(forcedOutline.expected)
 await help.click()
 await expect(shelf.getByRole('note',{name:'Фильтр «Без мяса» — пояснение'})).toContainText('проверяйте состав')
 await page.keyboard.press('Escape')
 await expect(help).toHaveAttribute('aria-expanded','false')
})
