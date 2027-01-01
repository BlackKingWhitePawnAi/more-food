import {selectPlannedAction} from './planned-meal-menu-helper'
import {openNewRecipe} from './recipe-header-helper'
import {openCatalogueCreate} from './catalogue-header-helper'
import {openStockGroup,openShoppingSections} from './stock-group-helper'
import {test,expect,type Locator,type Page} from '@playwright/test'

test.beforeEach(async({page})=>{await page.addInitScript(()=>localStorage.setItem('more-food:theme:v1',JSON.stringify({version:1,mode:'light',start:'20:00',end:'07:00'})))})
import {writeFileSync} from 'node:fs'
import {chooseIngredient,chooseRecipe} from './search-select-helper'
const baseline=process.env.COMPACT_BASELINE==='1'
const go=(page:Page,name:string)=>page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name,exact:true}).click()
async function dismiss(page:Page){const close=page.getByRole('button',{name:'Закрыть уведомление'}).first();for(let i=0;i<5&&await close.isVisible();i++)await close.click()}
async function radius(locator:Locator,pseudo=false){
 return locator.evaluate((el,paint)=>parseFloat(getComputedStyle(el,paint?'::before':undefined).borderTopLeftRadius),pseudo)
}
async function geometry(scope:Locator){
 return scope.evaluate(el=>{
   const rect=el.getBoundingClientRect()
   const buttons=[...el.querySelectorAll<HTMLElement>('button')].filter(button=>button.getClientRects().length&&!button.hidden&&!button.hasAttribute('data-calendar-day')&&!button.className.toString().includes('heatCell'))
   const tooSmall=buttons.map(button=>({name:button.getAttribute('aria-label')??button.textContent,width:button.getBoundingClientRect().width,height:button.getBoundingClientRect().height}))
     .filter(button=>button.width<47.9||button.height<47.9)
   return {document:document.documentElement.scrollWidth,viewport:document.documentElement.clientWidth,
     scroll:el.scrollWidth,client:el.clientWidth,width:rect.width,tooSmall}
 })
}
test('compact visual system uses the existing palette, consistent rectangular controls and readable populated charts',async({page,isMobile},info)=>{
 test.setTimeout(120000)
 await page.setViewportSize(isMobile?{width:390,height:844}:{width:1280,height:900})
 await page.clock.setFixedTime(new Date('2026-03-15T10:00:00Z'))
 await page.goto('./')
 await expect(page.getByRole('region',{name:'Дневной прогресс КБЖУ',exact:true})).toBeVisible()
 const mode=baseline?'before':'after',metrics:Record<string,unknown>={}
 async function capture(name:string,scope?:Locator){
  await page.evaluate(()=>scrollTo(0,0))
  if(scope){await scope.scrollIntoViewIfNeeded();await scope.screenshot({path:info.outputPath(mode+'-'+name+'.png')})}
  else await page.screenshot({path:info.outputPath(mode+'-'+name+'.png')})
 }
 const tokens=await page.locator('html').evaluate(el=>{
   const css=getComputedStyle(el);return Object.fromEntries(['--primary','--secondary','--on-primary','--surface','--radius-small','--radius-control','--radius-card','--radius-dialog','--target'].map(name=>[name,css.getPropertyValue(name).trim()]))
 })
 metrics.tokens=tokens
 expect(tokens['--primary']).toBe('#2d7a40');expect(tokens['--secondary']).toBe('#ffd747')
 expect(['#fff','#ffffff']).toContain(tokens['--on-primary']);expect(tokens['--target']).toBe('48px')
 if(!baseline)expect(tokens).toMatchObject({'--radius-small':'4px','--radius-control':'8px','--radius-card':'12px','--radius-dialog':'16px'})
 await go(page,'Продукты')
 await openCatalogueCreate(page,'product')
 const product=page.getByRole('dialog',{name:'Новый товар'})
 await chooseIngredient(product,'Ингредиент','Гречневая крупа сухая')
 await product.getByLabel('Название',{exact:true}).fill('Гречка для примера')
 await product.getByLabel('Размер упаковки').fill('400')
 metrics.productDialog={radius:await radius(product),input:await radius(product.getByLabel('Название',{exact:true})),button:await radius(product.getByRole('button',{name:'Сохранить',exact:true}),true)}
 if(!baseline)expect(metrics.productDialog).toEqual({radius:16,input:8,button:8})
 await capture('product-form',product)
 await product.getByRole('button',{name:'Сохранить',exact:true}).click()
 await expect(page.getByText('Гречка для примера',{exact:true})).toBeVisible();await expect(page.locator('[data-notification-host]')).toBeVisible();await dismiss(page)
 await capture('products')
 await go(page,'Рецепты')
 await openNewRecipe(page)
 const recipe=page.getByRole('dialog',{name:'Новый рецепт'})
 await recipe.getByLabel('Название рецепта').fill('Гречка с овощами')
 await recipe.getByLabel('Порции').fill('2')
 await chooseIngredient(recipe,'Ингредиент 1','Гречневая крупа сухая')
 await chooseIngredient(recipe,'Товар 1','Гречка для примера · 400 г')
 await recipe.getByLabel('Количество 1').fill('200')
 await recipe.getByRole('button',{name:'Обед',exact:true}).click()
 await recipe.getByRole('button',{name:'Сохранить рецепт'}).click()
 await expect(page.getByRole('heading',{name:'Гречка с овощами',exact:true})).toBeVisible();await expect(page.locator('[data-notification-host]')).toBeVisible();await dismiss(page)
 const recipeCard=page.getByRole('article').filter({hasText:'Гречка с овощами'})
 metrics.recipeCard={radius:await radius(recipeCard),shadow:await recipeCard.evaluate(el=>getComputedStyle(el).boxShadow)}
 if(!baseline)expect(metrics.recipeCard).toMatchObject({radius:12})
 await capture('recipes')
 await go(page,'Рацион')
 await page.getByRole('button',{name:'Запланировать приготовление'}).click()
 await chooseRecipe(page,'Рецепт','Гречка с овощами')
 await page.getByRole('button',{name:'Добавить приготовление'}).click()
 await expect(page.getByRole('region',{name:'Блюда выбранной даты'})).toContainText('Гречка с овощами');await expect(page.locator('[data-notification-host]')).toBeVisible();await dismiss(page)
 await selectPlannedAction(page,'Копировать')
 await page.getByLabel('Дата копии').fill('2026-03-17')
 await page.getByRole('button',{name:'Создать копию'}).click();await expect(page.locator('[data-notification-host]')).toContainText('Копия добавлена в календарь.');await dismiss(page)
 await page.getByLabel('Выбранная дата').fill('2026-03-15')
 await go(page,'Закупки');await openShoppingSections(page)
 await page.getByRole('button',{name:'Заполнить форму покупки'}).first().click()
 // Supply enough for both independent cooking dates.
 await page.getByRole('dialog',{name:'Добавить покупку'}).getByLabel(/Количество/).fill('400')
 await page.getByRole('button',{name:'Подтвердить покупку'}).click()
 await openStockGroup(page,'Гречка для примера');await expect(page.getByText('Гречка для примера · 400 г',{exact:true})).toBeVisible();await expect(page.locator('[data-notification-host]')).toBeVisible();await dismiss(page)
 await capture('shopping')
 await go(page,'Рацион')
 await page.getByRole('button',{name:'Приготовлено',exact:true}).click()
 await expect(page.locator('[data-notification-host]')).toContainText('Приготовление подтверждено; сырьё списано.');await dismiss(page)
 await expect(page.getByTestId('day-kcal-actual')).toHaveText('0')
 const day=page.getByRole('region',{name:'Блюда выбранной даты'})
 await expect(day.getByText('Приготовлено',{exact:true})).toBeVisible()
 await expect(day.getByTestId('meal-card-metadata').filter({hasText:/^Обед · 2 порц\.$/})).toBeVisible()
 await expect(day.getByText(/Съедено:/)).toHaveCount(0)
 await capture('calendar')
 await page.getByTestId('ready-food-card').getByRole('button',{name:'Съесть',exact:true}).click()
 await expect(page.locator('[data-notification-host]')).toContainText('Съедено: 1 порц.');await dismiss(page)
 await go(page,'Графики')
 const charts=page.getByRole('region',{name:'Графики рациона'}),summary=charts.getByRole('region',{name:'Итоги КБЖУ'})
 await expect(summary).toContainText('Записей в дневнике: 1.')
 await capture('analytics')
 const energy=charts.getByRole('region',{name:'Энергия по дням'})
 await expect(energy).toBeVisible();await expect(energy.locator('svg').first()).toBeVisible();await energy.getByLabel('Дата / период').selectOption({label:'15 марта'});await capture('chart',energy)
 if(isMobile){
  await page.setViewportSize({width:320,height:800})
  await page.addStyleTag({content:'html{font-size:200%}'})
  for(const section of ['Рацион','Закупки','Рецепты','Продукты','Графики']){
   await go(page,section)
   const measured=await geometry(page.locator('main'))
   const title=page.getByRole('heading',{level:1,name:section,exact:true})
   const titleLines=await title.evaluate(el=>{const r=document.createRange();r.selectNodeContents(el);return [...r.getClientRects()].filter(rect=>rect.width>0&&rect.height>0).length})
   metrics['320-200-'+section]={...measured,titleLines}
   if(!baseline){expect(measured.document).toBeLessThanOrEqual(measured.viewport+1);expect(measured.scroll).toBeLessThanOrEqual(measured.client+1);expect(measured.tooSmall).toEqual([]);expect(titleLines,section).toBe(1)}
  }
  await capture('analytics-320-200')
  await go(page,'Продукты')
  await openCatalogueCreate(page,'product')
  await expect(product).toBeVisible()
  const modal=await geometry(product)
  metrics.modal320=modal
  if(!baseline){expect(modal.scroll).toBeLessThanOrEqual(modal.client+1);expect(modal.tooSmall).toEqual([])}
  await capture('modal-320-200',product)
  await product.getByLabel('Название',{exact:true}).fill('Черновик для вопроса')
  const close=product.getByRole('button',{name:'Закрыть карточку товара'})
  await close.click()
  const question=page.getByRole('dialog',{name:'Закрыть без сохранения?',exact:true}),safe=question.getByRole('button',{name:'Продолжить редактирование'})
  await expect(safe).toBeFocused()
  const questionGeometry=await geometry(question);metrics.question320=questionGeometry
  if(!baseline){expect(questionGeometry.scroll).toBeLessThanOrEqual(questionGeometry.client+1);expect(questionGeometry.tooSmall).toEqual([]);expect(await radius(question)).toBe(16)}
  await capture('question-320-200',question)
  await safe.click();await expect(close).toBeFocused();await expect(product.getByLabel('Название',{exact:true})).toHaveValue('Черновик для вопроса')
  // Validation notice at enlarged text: message stays readable, close remains ≥48px.
  await product.getByRole('button',{name:'Сохранить',exact:true}).click()
  const host=page.locator('[data-notification-host]')
  await expect(host).toBeVisible()
  const notice=await host.evaluate(el=>{const message=el.querySelector<HTMLElement>('div[aria-hidden=true]')!,button=el.querySelector('button')!,box=message.getBoundingClientRect(),b=button.getBoundingClientRect()
    return {messageWidth:box.width,hostWidth:el.getBoundingClientRect().width,dismissWidth:b.width,dismissHeight:b.height,textBelow:box.top>=b.bottom-1}})
  metrics.notice320=notice
  if(!baseline){expect(notice.textBelow).toBe(true);expect(notice.messageWidth).toBeGreaterThan(notice.hostWidth*.85);expect(notice.dismissWidth).toBeGreaterThanOrEqual(48);expect(notice.dismissHeight).toBeGreaterThanOrEqual(48)}
  await capture('notice-320-200',host)
  await dismiss(page)
  await product.getByRole('button',{name:'Отмена',exact:true}).click()
  await question.getByRole('button',{name:'Не сохранять'}).click()
  await expect(product).toHaveCount(0)
 }
 writeFileSync(info.outputPath(mode+'-geometry.json'),JSON.stringify(metrics,null,2))
})

// System fonts can be very wide (e.g. bold DejaVu Sans on Linux). Keep
// normal 2x rem text and dedicate a full header row on narrow viewports.
test('narrow mobile heading and header actions stay readable with wide inherited font and classic scrollbar',async({page,isMobile})=>{
 test.skip(!isMobile,'Mobile header breakpoint only')
 await page.setViewportSize({width:320,height:800})
 await page.goto('./');await go(page,'Продукты')
 const header=page.locator('main > header'),title=header.getByRole('heading',{level:1,name:'Продукты',exact:true})
 await page.addStyleTag({content:'html{scrollbar-gutter:stable} main>header{font-family:"DejaVu Sans",system-ui,sans-serif}'})
 for(const width of [320,360]){
  await page.setViewportSize({width,height:800})
  // The compact 320px breakpoint intentionally uses a smaller base title.
  // Verify 200% relative to the baseline at each individual viewport.
  await page.locator('html').evaluate(el=>{el.style.fontSize='100%'})
  const normalSize=await title.evaluate(el=>parseFloat(getComputedStyle(el).fontSize))
  await page.locator('html').evaluate(el=>{el.style.fontSize='200%'})
  const measured=await header.evaluate(el=>{
   const h=el.querySelector('h1')!,range=document.createRange();range.selectNodeContents(h)
   const head=el.getBoundingClientRect(),text=h.getBoundingClientRect()
   const buttons=[...el.querySelectorAll('button')].filter(b=>b.getClientRects().length).map(b=>b.getBoundingClientRect())
   return {size:parseFloat(getComputedStyle(h).fontSize),lines:[...range.getClientRects()].filter(r=>r.width>0&&r.height>0).length,
    fullWidth:text.width>=head.width-1,below:buttons.every(b=>b.top>=text.bottom),
    targets:buttons.length>=2&&buttons.every(b=>b.width>=47.9&&b.height>=47.9&&b.left>=0&&b.right<=document.documentElement.clientWidth+1),
    fits:document.documentElement.scrollWidth<=document.documentElement.clientWidth+1}
  })
  expect(measured).toEqual({size:normalSize*2,lines:1,fullWidth:true,below:true,targets:true,fits:true})
 }
})
