import {expect,test,type Locator,type Page} from '@playwright/test'
import {openNewRecipe,newRecipeTrigger} from './recipe-header-helper'
import {chooseIngredient} from './search-select-helper'

const nav=(page:Page,name:string)=>page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name,exact:true})
const group=(page:Page,name:string)=>page.getByRole('group',{name,exact:true})
const indicator=(g:Locator)=>g.locator('[data-segment-indicator]')
async function setup(page:Page){
 await page.addInitScript(()=>localStorage.setItem('more-food:onboarding:v2',JSON.stringify({version:2,enabled:false,seen:[]})))
 await page.goto('./');await nav(page,'Рецепты').click()
 await expect(group(page,'Раздел рецептов')).toBeVisible()
}
async function aligned(g:Locator){
 await expect(indicator(g)).toHaveCount(1)
 await expect.poll(()=>g.evaluate(el=>{
  const selected=el.querySelector('button[aria-pressed=true]')!,ink=el.querySelector('[data-segment-indicator]')!
  const a=selected.getBoundingClientRect(),b=ink.getBoundingClientRect()
  return Math.max(Math.abs(a.x-b.x),Math.abs(a.y-b.y),Math.abs(a.width-b.width),Math.abs(a.height-b.height))
 })).toBeLessThan(1.1)
}
test('one indicator interpolates position and width, retargets rapid selection, resize and reduced motion',async({page})=>{
 await setup(page);await page.setViewportSize({width:393,height:820})
 const scope=group(page,'Область рецептов'),all=scope.getByRole('button',{name:'Все',exact:true})
 await aligned(scope)
 // Exercise a real DOM activation, then inspect its real CSS transitions
 // at controlled times rather than relying on wall-clock sleeps under CI load.
 const motion=await scope.evaluate(async el=>{
  const ink=el.querySelector<HTMLElement>('[data-segment-indicator]')!,buttons=Array.from(el.querySelectorAll('button'))
  const box=()=>{const r=ink.getBoundingClientRect();return {x:r.x,y:r.y,w:r.width,h:r.height}}
  const start=box()
  buttons.at(-1)!.click()
  await new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve())))
  const animations=ink.getAnimations()
  const types=animations.map(a=>a instanceof CSSTransition?a.transitionProperty:'other')
  animations.forEach(a=>{a.pause();a.currentTime=0})
  const first=box()
  animations.forEach(a=>a.currentTime=Number(a.effect?.getTiming().duration)/2)
  const mid=box()
  animations.forEach(a=>a.finish())
  const end=box()
  return {start,first,mid,end,types}
 })
 expect(motion.types).toContain('transform')
 expect(motion.types.some(x=>x==='width'||x==='inline-size')).toBe(true)
 expect(Math.abs(motion.end.x-motion.first.x)).toBeGreaterThan(10)
 expect(motion.mid.x).toBeGreaterThan(Math.min(motion.first.x,motion.end.x))
 expect(motion.mid.x).toBeLessThan(Math.max(motion.first.x,motion.end.x))
 expect(motion.mid.w).toBeGreaterThan(Math.min(motion.first.w,motion.end.w))
 expect(motion.mid.w).toBeLessThan(Math.max(motion.first.w,motion.end.w))
 await expect(scope.getByRole('button',{name:'Рестораны'})).toHaveAttribute('aria-pressed','true')
 await expect(page.getByRole('region',{name:'Ресторанные рецепты'})).toBeVisible()
 await scope.evaluate(async el=>{
  const buttons=Array.from(el.querySelectorAll('button'))
  for(const index of [0,1,2,0,1]){buttons[index]!.click();await new Promise<void>(resolve=>requestAnimationFrame(()=>resolve()))}
 })
 await expect(scope.getByRole('button',{name:'Домашние'})).toHaveAttribute('aria-pressed','true')
 await aligned(scope)
 await page.setViewportSize({width:320,height:800});await page.evaluate(()=>document.documentElement.style.fontSize='200%')
 await aligned(scope)
 await page.emulateMedia({reducedMotion:'reduce'})
 await all.click();await aligned(scope)
 expect(await indicator(scope).evaluate(el=>el.getAnimations().length)).toBe(0)
 await all.focus();await page.keyboard.press('End');await expect(scope.getByRole('button',{name:'Рестораны'})).toBeFocused()
 await page.keyboard.press('Home');await expect(all).toBeFocused();await page.keyboard.press('ArrowRight')
 await expect(scope.getByRole('button',{name:'Домашние'})).toHaveAttribute('aria-pressed','true');await aligned(scope)
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+1)).toBe(true)
})

test('recipes actions, live search, filters and AI shimmer work with the same compact header in both themes',async({page},info)=>{
 await setup(page)
 const library=group(page,'Раздел рецептов')
 await library.getByRole('button',{name:/Мои рецепты/}).click()
 const add=newRecipeTrigger(page),ai=page.getByRole('button',{name:'Импорт с ИИ',exact:true})
 expect(await page.getByTestId('recipe-header-actions').getByRole('button').count()).toBe(3)
 await add.focus();await page.keyboard.press('ArrowDown');await expect(page.getByRole('menuitem',{name:'Добавить рецепт'})).toBeFocused()
 await page.keyboard.press('Escape');await expect(add).toBeFocused()
 await openNewRecipe(page)
 const form=page.getByRole('dialog',{name:'Новый рецепт'})
 await form.getByLabel('Название рецепта').fill('Каша проверки')
 await chooseIngredient(form,'Ингредиент 1','Гречневая крупа сухая')
 await form.getByLabel('Количество 1').fill('100')
 await form.getByRole('button',{name:'Завтрак',exact:true}).click()
 await form.getByRole('button',{name:'Сохранить рецепт'}).click()
 await expect(form).toHaveCount(0)
 const search=page.getByRole('searchbox',{name:'Поиск рецептов'})
 await search.fill('гречка');await expect(page.getByRole('heading',{name:'Каша проверки'})).toBeVisible()
 await search.fill('нет такого');await expect(page.getByText('Найдено: 0',{exact:true})).toBeVisible()
 await search.clear();await expect(page.getByText('Найдено: 1',{exact:true})).toBeVisible()
 const sort=page.getByRole('combobox',{name:'Сортировка моих рецептов'});await sort.focus();await sort.press('ArrowDown');await expect(sort).toHaveValue('title:asc');await sort.selectOption('source')
 const filters=page.getByRole('region',{name:'Умные фильтры'})
 await filters.getByRole('button',{name:'Обед',exact:true}).click()
 await expect(page.getByText('Найдено: 0',{exact:true})).toBeVisible()
 await filters.getByRole('button',{name:'Завтрак',exact:true}).click()
 await expect(page.getByText('Найдено: 1',{exact:true})).toBeVisible()
 await filters.getByRole('button',{name:/Сбросить/}).click()
 await library.getByRole('button',{name:'Готовые рецепты'}).click()
 const starter=page.getByRole('region',{name:'Готовые рецепты UniTools'})
 await expect(starter.getByRole('searchbox',{name:'Поиск готовых рецептов'})).toBeVisible()
 await starter.getByRole('searchbox').fill('карбонара')
 await expect(starter.getByRole('heading',{name:'Спагетти карбонара'})).toBeVisible()
 const starterSearch=starter.getByRole('searchbox',{name:'Поиск готовых рецептов'})
 await starter.getByRole('button',{name:'Очистить поиск',exact:true}).click();await expect(starterSearch).toHaveValue('');await expect(starterSearch).toBeFocused()
 await expect(starter.getByRole('button',{name:'Очистить поиск',exact:true})).toHaveCount(0)
 await library.getByRole('button',{name:/Мои рецепты/}).click()
 await aligned(library)
 const shimmer=await ai.evaluate(el=>{
  const animation=el.getAnimations({subtree:true}).find(a=>a instanceof CSSAnimation&&a.animationName.includes('aiShimmer'))!
  animation.pause()
  animation.currentTime=0;const first=getComputedStyle(el,'::before').backgroundPosition
  animation.currentTime=Number(animation.effect?.getTiming().duration)/2;const mid=getComputedStyle(el,'::before').backgroundPosition
  animation.play()
  const style=getComputedStyle(el,'::before'),foreground=getComputedStyle(el)
  return {first,mid,image:style.backgroundImage,foreground:foreground.color}
 })
 expect(shimmer.first).not.toBe(shimmer.mid);expect(shimmer.image).toContain('linear-gradient')
 await ai.click();await expect(page.getByRole('dialog')).toBeVisible();await page.keyboard.press('Escape')
 await expect(ai).toBeFocused()
 await page.emulateMedia({reducedMotion:'reduce'})
 expect(await ai.evaluate(el=>getComputedStyle(el,'::before').animationName)).toBe('none')
 for(const theme of ['light','dark']){
  await page.evaluate(theme=>{document.documentElement.dataset.theme=theme},theme)
  for(const [width,scale] of [[360,'100%'],[393,'100%'],[430,'100%'],[320,'200%']] as const){
   await page.setViewportSize({width,height:820});await page.evaluate(scale=>document.documentElement.style.fontSize=scale,scale)
   await aligned(library);await aligned(group(page,'Область рецептов'))
   const metrics=await page.locator('[data-segmented-control]').evaluateAll(els=>els.flatMap(el=>Array.from(el.querySelectorAll('button')).filter(b=>b.getClientRects().length>0).map(b=>({width:b.getBoundingClientRect().width,height:b.getBoundingClientRect().height,overflow:b.scrollWidth-b.clientWidth}))))
   expect(metrics.every(m=>m.width>=48&&m.height>=48&&m.overflow<=1)).toBe(true)
   const rects=await page.getByTestId('recipe-header-actions').evaluate(root=>Array.from(root.querySelectorAll('button')).filter(b=>b.getClientRects().length).map(b=>{
    const r=b.getBoundingClientRect(),paint=getComputedStyle(b,'::before'),inset=parseFloat(paint.left)
    const label=b.querySelector(':scope > span > span')!,range=document.createRange();range.selectNodeContents(label)
    const fragments=Array.from(range.getClientRects()).filter(rect=>rect.width>0)
    return {label:label.textContent,lines:new Set(fragments.map(rect=>Math.round(rect.top))).size,row:r.y,inside:[...fragments,...Array.from(b.querySelectorAll('svg')).map(svg=>svg.getBoundingClientRect())].every(box=>box.left>=r.left+inset-1&&box.right<=r.right-inset+1&&box.top>=r.top+inset-1&&box.bottom<=r.bottom-inset+1)}
   }))
   expect(rects.every(r=>r.inside),JSON.stringify({width,scale,rects})).toBe(true)
   expect(rects.find(r=>r.label==='Добавить')?.lines).toBe(1)
   if(scale==='100%'&&width>=393)expect(new Set(rects.map(r=>r.row)).size).toBe(1)
   expect(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+1)).toBe(true)
   await page.screenshot({path:info.outputPath('recipes-'+theme+'-'+width+'.png')})
  }
 }
})
test('catalogue, settings and analytics share the same indicator and keyboard selection',async({page})=>{
 await setup(page)
 await nav(page,'Продукты').click()
 const cat=group(page,'Вид каталога')
 await cat.getByRole('button',{name:/Ингредиенты/}).focus();await page.keyboard.press('End')
 await expect(cat.getByRole('button',{name:/Товары/})).toHaveAttribute('aria-pressed','true');await aligned(cat)
 await expect(page.getByRole('list',{name:'Товары'})).toBeAttached()
 await expect(page.getByText('Добавьте свою первую товарную карточку.',{exact:true})).toBeVisible()
 await cat.getByRole('button',{name:/Ингредиенты/}).click();await aligned(cat)
 await page.getByRole('button',{name:'Настройки',exact:true}).filter({visible:true}).click()
 const settings=page.getByRole('dialog',{name:'Настройки'}),theme=settings.getByRole('group',{name:'Режим темы'})
 await theme.getByRole('button',{name:'Тёмная',exact:true}).click();await expect(page.locator('html')).toHaveAttribute('data-theme','dark');await aligned(theme)
 await settings.getByRole('button',{name:'Закрыть настройки'}).click()
 await nav(page,'Графики').click()
 const period=group(page,'Период графиков')
 await period.getByRole('button',{name:'Неделя'}).click();await aligned(period)
 await page.keyboard.press('End');await expect(period.getByRole('button',{name:'Свой период'})).toHaveAttribute('aria-pressed','true')
 await expect(page.getByRole('button',{name:'Применить'})).toBeVisible();await aligned(period)
})

test('recipe Add menu uses current viewport in the same activation turn after resize',async({page})=>{
 await page.setViewportSize({width:1280,height:900})
 await setup(page)
 const add=newRecipeTrigger(page),menu=page.getByRole('menu',{name:'Добавить',exact:true})
 await add.click();await expect(menu.getByRole('menuitem',{name:'Добавить рецепт'})).toBeFocused()
 await page.keyboard.press('Escape');await expect(menu).toBeHidden()
 for(const width of [320,393,1280,320]){
  await page.setViewportSize({width,height:760});await page.evaluate(()=>document.documentElement.style.fontSize='200%')
  await add.scrollIntoViewIfNeeded()
  const opening=await add.evaluate(el=>{
   const button=el as HTMLButtonElement,before=scrollY;button.click()
   const panel=document.getElementById(button.getAttribute('aria-controls')!)!,r=panel.getBoundingClientRect(),v=visualViewport
   const left=v?.offsetLeft??0,top=v?.offsetTop??0,w=v?.width??innerWidth,h=v?.height??innerHeight
   return {open:panel.matches(':popover-open'),positioned:panel.hasAttribute('data-positioned'),visibility:getComputedStyle(panel).visibility,fit:r.left>=left&&r.right<=left+w+1&&r.top>=top&&r.bottom<=top+h+1,before,after:scrollY,rect:{left:r.left,right:r.right,top:r.top,bottom:r.bottom},viewport:{left,top,w,h}}
  })
  expect(opening.open).toBe(true);expect(opening.positioned).toBe(true);expect(opening.visibility).toBe('visible')
  expect(opening.fit,JSON.stringify({width,opening})).toBe(true);expect(opening.after).toBe(opening.before)
  await expect(menu.getByRole('menuitem',{name:'Добавить рецепт'})).toBeFocused()
  expect(await page.evaluate(()=>scrollY)).toBe(opening.before)
  await page.keyboard.press('End');await expect(menu.getByRole('menuitem',{name:'Меню заведения через карту'})).toBeFocused()
  await page.keyboard.press('Escape');await expect(menu).toBeHidden();await expect(add).toBeFocused()
  expect(await page.evaluate(()=>scrollY)).toBe(opening.before)
 }
 await openNewRecipe(page);await expect(page.getByRole('dialog',{name:'Новый рецепт'})).toBeVisible()
 await page.keyboard.press('Escape');await expect(page.getByRole('dialog',{name:'Новый рецепт'})).toBeHidden();await expect(add).toBeFocused()
})
