import {importWizard,importShell,startIngredients,confirmIngredient,removeIngredient,saveImport} from './recipe-import-helper'
import {expect,test,type Page} from '@playwright/test'
import {chooseIngredient} from './search-select-helper'
const openRecipes=async(page:Page)=>{await page.goto('./');await page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name:'Рецепты',exact:true}).click()}
const library=(page:Page)=>page.getByRole('region',{name:'Готовые рецепты UniTools'})
async function records(page:Page){
  return page.evaluate(()=>new Promise<{recipes:Record<string,unknown>[];items:Record<string,unknown>[];stock:number;products:number;ingredients:number}>((resolve,reject)=>{
    const req=indexedDB.open('more-food');req.onerror=()=>reject(req.error);req.onsuccess=()=>{
      const db=req.result,tx=db.transaction(['recipes','recipeItems','stockOperations','products','ingredients'],'readonly')
      const recipes=tx.objectStore('recipes').getAll(),items=tx.objectStore('recipeItems').getAll(),stock=tx.objectStore('stockOperations').count(),products=tx.objectStore('products').count(),ingredients=tx.objectStore('ingredients').count()
      tx.oncomplete=()=>{db.close();resolve({recipes:recipes.result,items:items.result,stock:stock.result,products:products.result,ingredients:ingredients.result})};tx.onerror=()=>{db.close();reject(tx.error)}
    }
  }))
}
test('all 501 source recipes searchable and filtered, lazy offline library with no writes',async({page,context,isMobile})=>{
  if(isMobile)await page.setViewportSize({width:320,height:800})
  await page.goto('./')
  await expect(page.getByTestId('pwa-status')).toHaveText('Офлайн-доступ готов')
  await page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name:'Рецепты',exact:true}).click()
  const shelf=library(page)
  await expect(shelf.getByRole('status')).toContainText('Найдено: 501 из 501')
  const before=await records(page);expect(before.recipes).toEqual([])
  await expect(shelf.getByRole('heading',{level:3})).toHaveCount(24)
  await shelf.getByRole('button',{name:/Показать ещё/}).click()
  await expect(shelf.getByRole('heading',{level:3})).toHaveCount(48)
  await shelf.getByRole('button',{name:'Завтрак',exact:true}).click();await expect(shelf.getByRole('status')).toContainText('Найдено: 25 из 501')
  await shelf.getByRole('button',{name:'Десерт',exact:true}).click()
  const orCount=Number((await shelf.getByRole('status').textContent())?.match(/Найдено: (\d+)/)?.[1]);expect(orCount).toBeGreaterThan(25)
  await shelf.getByRole('button',{name:'До 30 мин',exact:true}).click()
  const andCount=Number((await shelf.getByRole('status').textContent())?.match(/Найдено: (\d+)/)?.[1]);expect(andCount).toBeGreaterThan(0);expect(andCount).toBeLessThan(orCount)
  await shelf.getByRole('button',{name:'Сбросить фильтры'}).click()
  await shelf.getByLabel('Поиск готовых рецептов').fill('Italy')
  await expect(shelf.getByRole('status')).not.toContainText('501 из 501')
  await shelf.getByLabel('Поиск готовых рецептов').fill('Spaghetti carbonara')
  await expect(shelf.getByRole('status')).toContainText('Найдено: 1 из 501')
  const trigger=shelf.getByRole('button',{name:'Открыть рецепт Спагетти карбонара'})
  if(isMobile){await page.addStyleTag({content:'html{font-size:200%}'});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true)}
  await trigger.click()
  const detail=page.getByRole('dialog',{name:'Спагетти карбонара',exact:true})
  await expect(detail.getByText('По вкусу',{exact:true})).toBeVisible()
  await expect(detail.getByText('690',{exact:true})).toBeVisible()
  expect(await detail.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true)
  await page.keyboard.press('Escape');await expect(trigger).toBeFocused()
  expect(await records(page)).toEqual(before)
  await context.setOffline(true)
  await page.reload()
  await page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name:'Рецепты',exact:true}).click()
  await expect(shelf.getByRole('status')).toContainText('Найдено: 501 из 501')
  expect(await records(page)).toEqual(before)
})
test('the ready-recipe card opens from its body or title, with a single keyboard action and no writes',async({page,isMobile})=>{
  if(isMobile)await page.setViewportSize({width:320,height:800})
  await openRecipes(page)
  const shelf=library(page)
  await expect(shelf.getByRole('status')).toContainText('Найдено: 501 из 501')
  await shelf.getByLabel('Поиск готовых рецептов').fill('Spaghetti carbonara')
  await expect(shelf.getByRole('status')).toContainText('Найдено: 1 из 501')
  const card=shelf.getByTestId('starter-recipe-card')
  const trigger=card.getByRole('button',{name:'Открыть рецепт Спагетти карбонара',exact:true})
  const detail=page.getByRole('dialog',{name:'Спагетти карбонара',exact:true})
  const before=await records(page)
  await expect(card.getByRole('button')).toHaveCount(1)
  await expect(card.getByText('Открыть рецепт',{exact:true})).toHaveCount(0)
  await expect(trigger).toHaveAttribute('aria-haspopup','dialog')
  expect((await trigger.boundingBox())?.height).toBeGreaterThanOrEqual(48)
  // A real click (not a programmatic button click) on the card's content.
  await card.getByText('≈ КБЖУ на порцию по источнику',{exact:true}).click()
  await expect(detail).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(detail).toHaveCount(0)
  await expect(trigger).toBeFocused()
  await card.getByText('Спагетти карбонара',{exact:true}).click()
  await expect(detail).toBeVisible()
  await detail.getByRole('button',{name:'Закрыть готовый рецепт'}).click()
  await expect(trigger).toBeFocused()
  for(const key of ['Enter','Space']){
    await trigger.press(key)
    await expect(detail).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(detail).toHaveCount(0)
    await expect(trigger).toBeFocused()
  }
  expect(await records(page)).toEqual(before)
})
test('ready recipe nutrition metrics use two equal columns and two rows at normal and enlarged text',async({page,isMobile},testInfo)=>{
  await openRecipes(page)
  const shelf=library(page)
  await shelf.getByLabel('Поиск готовых рецептов').fill('Spaghetti carbonara')
  await expect(shelf.getByRole('status')).toContainText('Найдено: 1 из 501')
  const card=shelf.getByTestId('starter-recipe-card')
  const metrics=card.locator('[aria-label="Справочное КБЖУ на порцию (оценка)"]')
  const check=async()=>{
    const geometry=await metrics.evaluate(el=>{
      const cells=[...el.children].map(cell=>{const r=cell.getBoundingClientRect();return {x:r.x,y:r.y,w:r.width,h:r.height,overflow:cell.scrollWidth>cell.clientWidth+1}})
      return {cells,overflow:el.scrollWidth>el.clientWidth+1,documentOverflow:document.documentElement.scrollWidth>innerWidth+1}
    })
    const [k,b,f,c]=geometry.cells
    expect(geometry.cells).toHaveLength(4)
    expect(Math.abs(k!.y-b!.y)).toBeLessThan(1)
    expect(Math.abs(f!.y-c!.y)).toBeLessThan(1)
    expect(f!.y).toBeGreaterThan(k!.y)
    expect(Math.abs(k!.x-f!.x)).toBeLessThan(1)
    expect(Math.abs(b!.x-c!.x)).toBeLessThan(1)
    expect(Math.abs(k!.w-b!.w)).toBeLessThan(1)
    expect(geometry.cells.every(cell=>!cell.overflow)).toBe(true)
    expect(geometry.overflow).toBe(false)
    expect(geometry.documentOverflow).toBe(false)
  }
  for(const [label,value] of [['Калории','690 ккал'],['Белки','32 г'],['Жиры','34 г'],['Углеводы','62 г']]){
    const cell=metrics.getByText(label!,{exact:true}).locator('..')
    await expect(cell).toContainText(value!)
  }
  if(isMobile)await page.setViewportSize({width:393,height:800})
  await check()
  await card.screenshot({path:testInfo.outputPath('nutrition-card-normal.png')})
  if(isMobile)await page.setViewportSize({width:320,height:800})
  await page.addStyleTag({content:'html{font-size:200%}'})
  await check()
  await card.screenshot({path:testInfo.outputPath('nutrition-card-large.png')})
})
test('dragging on a recipe card does not open it or intercept a real section swipe',async({page,isMobile})=>{
  if(isMobile)await page.setViewportSize({width:393,height:800})
  await openRecipes(page)
  const shelf=library(page)
  const search=shelf.getByLabel('Поиск готовых рецептов')
  await expect(shelf.getByRole('status')).toContainText('Найдено: 501 из 501')
  await search.fill('Spaghetti carbonara')
  await search.blur()
  await expect(shelf.getByRole('status')).toContainText('Найдено: 1 из 501')
  const card=shelf.getByTestId('starter-recipe-card')
  const trigger=card.getByRole('button',{name:'Открыть рецепт Спагетти карбонара',exact:true})
  const detail=page.getByRole('dialog',{name:'Спагетти карбонара',exact:true})
  const before=await records(page)
  await card.scrollIntoViewIfNeeded()
  // Start/end within the same padding region: some browsers send a click even
  // after a drag, and there is no text selection to suppress it.
  const body=await card.boundingBox()
  expect(body).not.toBeNull()
  const start={x:body!.x+body!.width*.75,y:body!.y+5}
  const end={x:body!.x+body!.width*.25,y:start.y}
  for(const point of [start,end]){
    expect(await card.evaluate((el,p)=>document.elementFromPoint(p.x,p.y)===el,point)).toBe(true)
  }
  async function dragMouse(from:{x:number;y:number},to:{x:number;y:number}){
    await page.mouse.move(from.x,from.y)
    await page.mouse.down()
    await page.mouse.move(to.x,to.y,{steps:8})
    // Return to the original point; total movement still invalidates a tap.
    await page.mouse.move(from.x,from.y,{steps:8})
    await page.mouse.up()
    await expect(detail).toHaveCount(0)
  }
  await dragMouse(start,end)
  await trigger.scrollIntoViewIfNeeded()
  const title=await trigger.boundingBox()
  expect(title).not.toBeNull()
  await dragMouse({x:title!.x+title!.width*.75,y:title!.y+title!.height/2},{x:title!.x+title!.width*.25,y:title!.y+title!.height/2})
  if(isMobile){
    // Chromium retargets touches very close to native controls, so start
    // well inside the noninteractive nutrition metrics, not near the title.
    const metrics=card.locator('[aria-label="Справочное КБЖУ на порцию (оценка)"]')
    await metrics.scrollIntoViewIfNeeded()
    const area=await metrics.boundingBox()
    expect(area).not.toBeNull()
    const leftSwipe={x:area!.x+area!.width*.75,y:area!.y+area!.height/2}
    expect(await metrics.evaluate((el,p)=>el.contains(document.elementFromPoint(p.x,p.y)),leftSwipe)).toBe(true)
    const cdp=await page.context().newCDPSession(page)
    try{
      await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{...leftSwipe,id:0}]})
      await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:leftSwipe.x-30,y:leftSwipe.y,id:0}]})
      await cdp.send('Input.dispatchTouchEvent',{type:'touchCancel',touchPoints:[]})
      await expect(detail).toHaveCount(0)
      // Verify the actual touchstart target too (touch hit adjustment can
      // differ from elementFromPoint). The swipe must begin on card content.
      await page.evaluate(()=>{
        document.addEventListener('touchstart',event=>{
          const target=event.target
          document.documentElement.dataset.cardSwipeBody=String(target instanceof Element&&Boolean(target.closest('[data-testid="starter-recipe-card"]'))&&!target.closest('button'))
        },{capture:true,once:true,passive:true})
      })
      await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{...leftSwipe,id:0}]})
      for(const fraction of [.25,.5,.75,1])await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:leftSwipe.x-area!.width*.5*fraction,y:leftSwipe.y,id:0}]})
      await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})
    }finally{await cdp.detach()}
    await expect(page.locator('html')).toHaveAttribute('data-card-swipe-body','true')
    const nav=page.getByRole('navigation',{name:'Основная навигация'})
    await expect(nav.getByRole('button',{name:'Продукты',exact:true})).toHaveAttribute('aria-current','page')
    await expect(detail).toHaveCount(0)
    await nav.getByRole('button',{name:'Рецепты',exact:true}).click()
    // A subsequent real tap must work (no stale cancellation state).
    await metrics.getByText('Углеводы',{exact:true}).tap()
  }else{
    await card.getByText('≈ КБЖУ на порцию по источнику',{exact:true}).click()
  }
  await expect(detail).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(trigger).toBeFocused()
  expect(await records(page)).toEqual(before)
})
test('source transfer uses fullscreen review and saves only an attributed explicit copy',async({page,isMobile})=>{
  test.setTimeout(60000)
  if(isMobile)await page.setViewportSize({width:320,height:800})
  const external:string[]=[]
  page.on('request',req=>{const url=new URL(req.url());if(url.protocol==='https:'||url.protocol==='http:'&&url.hostname!=='127.0.0.1')external.push(url.href)})
  await openRecipes(page)
  const shelf=library(page)
  await expect(shelf.getByRole('status')).toContainText('Найдено: 501 из 501')
  const before=await records(page)
  await shelf.getByLabel('Поиск готовых рецептов').fill('Spaghetti carbonara')
  await shelf.getByRole('button',{name:'Открыть рецепт Спагетти карбонара'}).click()
  await page.getByRole('dialog',{name:'Спагетти карбонара',exact:true}).getByRole('button',{name:'Проверить исходные меры'}).click()
  const review=importWizard(page)
  await expect(review.getByLabel('Название',{exact:true})).toHaveValue('Спагетти карбонара')
  await expect(review.getByText(/Справочное КБЖУ источника/)).toContainText('690')
  expect(await records(page)).toEqual(before)
  // Existing dialog's discard decision preserves the review on refusal.
  await importShell(page).getByRole('button',{name:'Закрыть импорт рецепта'}).click()
  await page.getByRole('dialog',{name:'Закрыть без сохранения?'}).getByRole('button',{name:'Продолжить редактирование'}).click()
  await expect(review.getByLabel('Название',{exact:true})).toHaveValue('Спагетти карбонара')
  await review.getByLabel('Название',{exact:true}).fill('Моя версия карбонары')
  await startIngredients(review)
  await chooseIngredient(review,'Ингредиент','Макароны сухие')
  await confirmIngredient(review)
  for(let index=2;index<=7;index++){
    if(index===7){
      await expect(review.getByLabel('Количество',{exact:true})).toHaveValue('')
      await expect(review.getByText(/Соль для воды — по вкусу/)).toBeVisible()
    }
    await removeIngredient(page,review,'Другое','Не использую в этой версии')
    await confirmIngredient(review)
  }
  await expect(review.getByText(/Справочное КБЖУ источника/)).toContainText('690')
  await review.getByText('Приготовление',{exact:true}).click()
  await expect(review.getByLabel('Инструкция')).toHaveValue(/./)
  expect(await records(page)).toEqual(before)
  if(isMobile){await page.addStyleTag({content:'html{font-size:200%}'});expect(await review.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true)}
  await saveImport(review)
  await expect(page.getByRole('heading',{name:'Моя версия карбонары'})).toBeVisible()
  const after=await records(page);expect(after.recipes).toHaveLength(1)
  expect(after.recipes[0]).toMatchObject({title:'Моя версия карбонары',recipeOrigin:{kind:'starter',sourceId:'unitools:spaghetti-carbonara',license:'CC BY-SA 4.0',attribution:'UniTools — theunitools.com',originNutrition:{kcal:690,estimated:true}}})
  expect(after.items).toHaveLength(1);expect(after.stock).toBe(before.stock);expect(after.products).toBe(before.products);expect(after.ingredients).toBe(before.ingredients)
  await page.reload()
  await page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name:'Рецепты',exact:true}).click()
  await expect(page.getByRole('heading',{name:'Моя версия карбонары'})).toBeVisible()
  await expect(page.getByText(/Справочное КБЖУ источника/)).toContainText('690')
  await expect(page.getByRole('button',{name:'Мои рецепты (1)',exact:true})).toHaveAttribute('aria-pressed','true')
  expect(await records(page)).toEqual(after);expect(external).toEqual([])
})
test.describe('corrupt source retry',()=>{
  test.use({serviceWorkers:'block'})
  test('rejects a corrupt payload and verifies exactly one fresh retry',async({page})=>{
    let requests=0
    await page.route('**/data/unitools-recipes-v2.json',async route=>{requests++;if(requests===1)await route.fulfill({status:200,contentType:'application/json',body:'{}'});else await route.continue()})
    await openRecipes(page)
    await expect(library(page).getByRole('status')).toContainText('Найдено: 501 из 501')
    expect(requests).toBe(2)
  })
})
test('verified starter dataset uses the deployed project subpath and remains available offline',async({page,context})=>{
  test.setTimeout(90000)
  const base='http://127.0.0.1:4174/more-food/',requests:string[]=[]
  page.on('request',req=>{if(req.url().includes('unitools-recipes-v2.json')||req.url().includes('starter-normalized-v1.json'))requests.push(req.url())})
  await page.goto(base)
  await expect(page.getByTestId('pwa-status')).toHaveText('Офлайн-доступ готов',{timeout:30000})
  await expect.poll(()=>page.evaluate(()=>!!navigator.serviceWorker.controller)).toBe(true)
  await page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name:'Рецепты',exact:true}).click()
  await expect(library(page).getByRole('status')).toContainText('Найдено: 501 из 501')
  expect(requests.length).toBeGreaterThanOrEqual(1)
  expect(requests.every(url=>url===base+'data/unitools-recipes-v2.json'||url===base+'data/starter-normalized-v1.json')).toBe(true)
  expect(requests).toContain(base+'data/starter-normalized-v1.json')
  await context.setOffline(true);await page.reload()
  await expect(page.getByTestId('pwa-status')).toContainText('Без сети',{timeout:30000})
  await page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name:'Рецепты',exact:true}).click()
  await expect(library(page).getByRole('status')).toContainText('Найдено: 501 из 501')
})

test('normalized starter saves directly in canonical units without manual review',async({page})=>{
  await openRecipes(page)
  const shelf=library(page)
  await expect(shelf.getByRole('status')).toContainText('Найдено: 501 из 501')
  const before=await records(page)
  await shelf.getByLabel('Поиск готовых рецептов').fill('Spaghetti carbonara')
  await shelf.getByRole('button',{name:'Открыть рецепт Спагетти карбонара'}).click()
  const detail=page.getByRole('dialog',{name:'Спагетти карбонара',exact:true})
  await expect(detail.getByText('200 г',{exact:true})).toBeVisible()
  await expect(detail.getByText('По вкусу',{exact:true})).toBeVisible()
  expect(await records(page)).toEqual(before)
  await detail.getByRole('button',{name:'Перенести в мои рецепты'}).click()
  await expect(detail).toHaveCount(0)
  await expect(page.getByRole('heading',{name:'Спагетти карбонара',exact:true})).toBeVisible()
  const after=await records(page)
  expect(after.recipes).toHaveLength(1);expect(after.items).toHaveLength(6)
  expect(after.items.every(item=>['g','ml','pcs'].includes(String(item.inputUnit)))).toBe(true)
  expect(after.products).toBe(before.products);expect(after.stock).toBe(before.stock)
  expect(after.recipes[0]).toMatchObject({recipeOrigin:{sourceId:'unitools:spaghetti-carbonara'}})
})

test('recipe sorting orders each nutrient and title without writing data, catalogue has one outline',async({page,isMobile})=>{
 if(isMobile)await page.setViewportSize({width:320,height:800})
 await openRecipes(page)
 const shelf=library(page),cards=shelf.getByTestId('starter-recipe-card')
 await expect(shelf.getByRole('status')).toContainText('501 из 501')
 const before=await records(page)
 const sort=shelf.getByLabel('Сортировка готовых рецептов',{exact:true})
 for(const [key,label] of [['kcal','Калории'],['proteinG','Белки'],['fatG','Жиры'],['carbsG','Углеводы']]){
  for(const direction of ['asc','desc']){
   await sort.selectOption(key+':'+direction)
   const values=await cards.evaluateAll((nodes,label)=>nodes.map(el=>{
    const metric=[...el.querySelectorAll('small')].find(x=>x.textContent===label)?.parentElement
    // Cards render using Intl.NumberFormat('ru'); accept only an entire
    // nonnegative localized number (including optional space grouping).
    const text=metric?.querySelector('strong')?.textContent?.trim()??''
    if(!/^(?:\d+|\d{1,3}(?:[ \u00a0\u202f]\d{3})+)(?:,\d+)?$/.test(text))return NaN
    return Number(text.replace(/[ \u00a0\u202f]/g,'').replace(',','.'))
   }),label)
   expect(values.length).toBe(24);expect(values.every(Number.isFinite)).toBe(true)
   expect(values.every((v,i)=>i===0||(direction==='asc'?v>=values[i-1]!:v<=values[i-1]!))).toBe(true)
  }
 }
 const collator=new Intl.Collator('ru',{numeric:true,sensitivity:'base'})
 for(const direction of ['asc','desc']){
  await sort.selectOption('title:'+direction)
  const titles=await cards.locator('h3 button span').allTextContents()
  expect(titles.every((v,i)=>i===0||(direction==='asc'?collator.compare(titles[i-1]!,v)<=0:collator.compare(titles[i-1]!,v)>=0))).toBe(true)
 }
 await shelf.getByLabel('Поиск готовых рецептов').fill('Spaghetti carbonara')
 await expect(cards).toHaveCount(1)
 await expect(shelf.getByText('Категории источника — любые выбранные',{exact:false})).toHaveCount(0)
 if(isMobile){await page.addStyleTag({content:'html{font-size:200%}'});await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true)}
 await page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name:'Продукты',exact:true}).click()
 const group=page.getByRole('group',{name:'Вид каталога'})
 await expect(group).toBeVisible()
 expect(await group.evaluate(el=>getComputedStyle(el).borderTopWidth)).toBe('0px')
 await group.getByRole('button',{name:/Товары/}).click()
 await expect(group.getByRole('button',{name:/Товары/})).toHaveAttribute('aria-pressed','true')
 expect(await records(page)).toEqual(before)
})
