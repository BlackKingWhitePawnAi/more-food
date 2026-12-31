import {openPlannedEating} from './meal-action-helper'
import {openNewRecipe} from './recipe-header-helper'
import {openCatalogueCreate} from './catalogue-header-helper'
import {openStockGroup,openShoppingSections} from './stock-group-helper'
import { expect,test,type Locator,type Page,type BrowserContext } from '@playwright/test'
import { chooseIngredient,chooseRecipe } from './search-select-helper'
import { STARTER_DATA_BYTES,STARTER_DATA_SHA256 } from '../src/domain/recipe-templates'
import { NORMALIZED_STARTER_BYTES,NORMALIZED_STARTER_SHA256 } from '../src/domain/recipe-templates/normalized'

const base='http://127.0.0.1:4174/more-food/'
async function warm(page:Page,context:BrowserContext,starter=false){
  await page.goto(base)
  await expect(page.getByTestId('pwa-status')).toContainText('Офлайн-доступ готов',{timeout:30000})
  await expect.poll(()=>page.evaluate(()=>!!navigator.serviceWorker.controller)).toBe(true)
  const verified=await page.evaluate(async()=>{
    const first=(await(await fetch('sw.js')).text()).split('\n')[0]!
    const config=JSON.parse(first.slice('const BUILD = '.length,-1))
    const assets=Object.keys(config.lazy).filter(path=>/zxing_(reader|writer)-.*\.wasm$/.test(path))
    return Promise.all(assets.map(async path=>({path,ok:(await fetch(path)).ok})))
  })
  expect(verified).toHaveLength(2);expect(verified.every(value=>value.ok)).toBe(true)
  if(starter){
    expect(await page.evaluate(async()=>{const response=await fetch('data/unitools-recipes-v2.json'),bytes=await response.arrayBuffer();const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');return {ok:response.ok,bytes:bytes.byteLength,hash}})).toEqual({ok:true,bytes:STARTER_DATA_BYTES,hash:STARTER_DATA_SHA256})
    await expect.poll(()=>page.evaluate(async()=>{for(const name of await caches.keys())if(await (await caches.open(name)).match(new URL('data/unitools-recipes-v2.json',location.href)))return true;return false})).toBe(true)
    expect(await page.evaluate(async()=>{const response=await fetch('data/starter-normalized-v1.json'),bytes=await response.arrayBuffer();const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');return {ok:response.ok,bytes:bytes.byteLength,hash}})).toEqual({ok:true,bytes:NORMALIZED_STARTER_BYTES,hash:NORMALIZED_STARTER_SHA256})
    await expect.poll(()=>page.evaluate(async()=>{for(const name of await caches.keys())if(await (await caches.open(name)).match(new URL('data/starter-normalized-v1.json',location.href)))return true;return false})).toBe(true)
  }
  await context.setOffline(true)
  await page.reload();await expect(page.getByTestId('pwa-status')).toContainText('Без сети')
}
async function tables(page:Page){
  return page.evaluate(async()=>{
    const db=await new Promise<IDBDatabase>((resolve,reject)=>{const req=indexedDB.open('more-food');req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error)})
    const names=['recipes','recipeItems','stockLots','stockOperations','mealPlans','cookedBatches','shareTransfers']
    try{return await new Promise<Record<string,unknown[]>>((resolve,reject)=>{const tx=db.transaction(names),requests=names.map(name=>[name,tx.objectStore(name).getAll()] as const);tx.oncomplete=()=>resolve(Object.fromEntries(requests.map(([name,req])=>[name,req.result])));tx.onerror=()=>reject(tx.error)})}finally{db.close()}
  })
}
async function frames(dialog:Locator){
  const images:Buffer[]=[]
  for(let i=0;i<32;i++){
    const canvas=dialog.getByRole('img',{name:/QR \d+ из \d+/})
    await expect(canvas).toBeVisible()
    await expect.poll(()=>canvas.evaluate((el:HTMLCanvasElement)=>{const pixels=el.getContext('2d')!.getImageData(0,0,el.width,el.height).data;for(let i=0;i<pixels.length;i+=4)if(pixels[i]===0)return true;return false})).toBe(true)
    images.push(await canvas.screenshot({scale:'css'}))
    const next=dialog.getByRole('button',{name:'Далее',exact:true})
    if(!await next.count()||!await next.isEnabled())break
    await next.click()
  }
  return images
}
/** Mock only hardware. The actual displayed sender pixels become a canvas
 * media track decoded by the production Smart Scanner worker. */
async function cameraFrame(page:Page,image:Buffer,install:boolean){
  await page.evaluate(async({url,install})=>{
    type Harness=Window&{qrCamera?:{canvas:HTMLCanvasElement;ctx:CanvasRenderingContext2D}}
    const state=window as Harness
    if(install){
      const canvas=document.createElement('canvas');canvas.width=960;canvas.height=960
      const ctx=canvas.getContext('2d')!;state.qrCamera={canvas,ctx}
      Object.defineProperty(navigator.mediaDevices,'enumerateDevices',{configurable:true,value:async()=>[]})
      Object.defineProperty(navigator.mediaDevices,'getUserMedia',{configurable:true,value:async()=>{
        const stream=canvas.captureStream(12),track=stream.getVideoTracks()[0]!,stop=track.stop.bind(track)
        const interval=setInterval(()=>{ctx.fillStyle='white';ctx.fillRect(0,0,1,1)},70)
        track.stop=()=>{clearInterval(interval);stop()}
        return stream
      }})
    }
    const {canvas,ctx}=state.qrCamera!,img=new Image();img.src=url;await img.decode()
    const scale=Math.max(1,Math.floor(820/Math.max(img.width,img.height)))
    ctx.fillStyle='white';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.imageSmoothingEnabled=false
    ctx.drawImage(img,(canvas.width-img.width*scale)/2,(canvas.height-img.height*scale)/2,img.width*scale,img.height*scale)
  },{url:'data:image/png;base64,'+image.toString('base64'),install})
}
async function createStock(page:Page){
  const go=(name:string)=>page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name,exact:true}).click()
  await go('Продукты');await openCatalogueCreate(page,'product');await chooseIngredient(page,'Ингредиент','Гречневая крупа сухая')
  await page.getByLabel('Название',{exact:true}).fill('QR запас');await page.getByLabel('Размер упаковки').fill('150');await page.getByRole('button',{name:'Сохранить',exact:true}).click()
  await expect(page.getByText('QR запас',{exact:true})).toBeVisible()
  await go('Закупки');await openShoppingSections(page);await page.getByRole('button',{name:'Добавить покупку',exact:true}).click();await chooseIngredient(page,'Товар','QR запас')
  await page.getByRole('textbox',{name:/Количество/}).fill('750');await page.getByRole('button',{name:'Подтвердить покупку'}).click()
  await openStockGroup(page,'QR запас');await expect(page.getByText('QR запас · 750 г',{exact:true})).toBeVisible()
  await page.getByRole('button',{name:'Поделиться',exact:true}).click()
  const dialog=page.getByRole('dialog',{name:'Поделиться через QR'})
  await dialog.getByRole('slider').fill('2');await expect(dialog.getByRole('textbox')).toHaveValue('2');await dialog.getByRole('button',{name:'Показать QR'}).click()
  return {dialog,images:await frames(dialog)}
}
test('offline two profiles: actual screen QR via camera, explicit incoming stock and source debit, replay/self block',async({page,context,browser,isMobile})=>{
  test.setTimeout(90000)
  const recipient=await browser.newContext({viewport:{width:isMobile?360:1280,height:800},isMobile,hasTouch:isMobile})
  const b=await recipient.newPage(),external:string[]=[]
  for(const p of [page,b])p.on('request',req=>{if(/^https?:/.test(req.url())&&!req.url().startsWith(base))external.push(req.url())})
  try{
    await warm(page,context);await warm(b,recipient)
    const {dialog,images}=await createStock(page)
    expect(images).toHaveLength(1)
    expect((await tables(page)).stockLots).toMatchObject([{remainingQty:750000}])
    await cameraFrame(b,images[0]!,true)
    await b.getByRole('button',{name:'Открыть сканер'}).click()
    const scanner=b.getByRole('dialog',{name:'Сканер',exact:true}),preview=scanner.getByRole('region',{name:'Передача MoreFood'})
    await expect(preview.getByText('Всего 2 уп. · 300 г')).toBeVisible({timeout:20000})
    expect((await tables(b)).stockLots).toHaveLength(0)
    await preview.getByRole('button',{name:'Добавить в запасы',exact:true}).click()
    await expect(preview.getByText('Уже добавлено',{exact:true})).toBeVisible()
    const received=await tables(b)
    expect(received.stockLots).toMatchObject([{initialQty:300000,remainingQty:300000}])
    expect(received.stockOperations).toMatchObject([{kind:'share_in'}]);expect(received.mealPlans).toHaveLength(0)
    await scanner.getByRole('button',{name:'Сканировать ещё'}).click()
    await expect(preview.getByText('Уже добавлено',{exact:true})).toBeVisible({timeout:20000})
    expect(await tables(b)).toEqual(received)
    await dialog.getByRole('button',{name:'Поделился',exact:true}).click()
    await openStockGroup(page,'QR запас');await expect(page.getByText('QR запас · 450 г',{exact:true})).toBeVisible()
    const sent=await tables(page)
    expect(sent.stockOperations).toMatchObject([{kind:'purchase'},{kind:'share_out'}]);expect(sent.mealPlans).toHaveLength(0)
    await cameraFrame(page,images[0]!,true);await page.getByRole('button',{name:'Открыть сканер'}).click()
    await expect(page.getByText('Нельзя импортировать собственный QR.',{exact:true})).toBeVisible({timeout:20000})
    expect(await tables(page)).toEqual(sent)
    expect(external).toEqual([])
  }finally{await recipient.close()}
})
test('multipart actual sender recipe: photo fallback accepts out-of-order parts with duplicate, explicit save only',async({page,context,browser,isMobile})=>{
  test.setTimeout(90000)
  const recipient=await browser.newContext({viewport:{width:isMobile?360:1280,height:800},isMobile,hasTouch:isMobile})
  const b=await recipient.newPage()
  try{
    await warm(page,context);await warm(b,recipient)
    await page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name:'Рецепты'}).click()
    await openNewRecipe(page);await page.getByLabel('Название рецепта').fill('Большой QR рецепт')
    await page.getByLabel('Порции').fill('2')
    await chooseIngredient(page,'Ингредиент 1','Гречневая крупа сухая','гречка')
    await page.getByLabel('Количество 1').fill('100')
    // Incompressible synthetic content, no private data.
    const instructions=Array.from({length:160},()=>crypto.randomUUID()).join(' ')
    await page.getByLabel('Приготовление (необязательно)').fill(instructions)
    await page.getByRole('button',{name:'Сохранить рецепт'}).click()
    await expect(page.getByRole('heading',{name:'Большой QR рецепт'})).toBeVisible()
    await page.getByRole('button',{name:'Поделиться',exact:true}).click()
    const images=await frames(page.getByRole('dialog',{name:'Поделиться через QR'}))
    expect(images.length).toBeGreaterThan(2)
    // Stop the initial mock camera; exercise the same scanner photo fallback.
    await cameraFrame(b,images.at(-1)!,true);await b.getByRole('button',{name:'Открыть сканер'}).click()
    const scanner=b.getByRole('dialog',{name:'Сканер',exact:true})
    await expect(scanner.getByText('Получено 1 из '+images.length,{exact:true})).toBeVisible({timeout:20000})
    const file=scanner.getByTestId('scanner-code-photo-input')
    const add=async(image:Buffer)=>{await file.setInputFiles({name:'share.png',mimeType:'image/png',buffer:image});await b.getByRole('dialog',{name:'Обрезать фото',exact:true}).getByRole('button',{name:'Без обрезки',exact:true}).click()}
    await add(images.at(-1)!);await expect(scanner.getByText('Получено 1 из '+images.length,{exact:true})).toBeVisible()
    const before=await tables(b);expect(before.recipes).toHaveLength(0);expect(before.shareTransfers).toHaveLength(0)
    for(let i=images.length-2;i>=0;i--){
      await add(images[i]!)
      if(i>0)await expect(scanner.getByText('Получено '+(images.length-i)+' из '+images.length,{exact:true})).toBeVisible({timeout:20000})
    }
    const preview=scanner.getByRole('region',{name:'Передача MoreFood'})
    await expect(preview.getByRole('heading',{name:'Большой QR рецепт'})).toBeVisible({timeout:20000})
    expect(await tables(b)).toEqual(before)
    await preview.getByRole('button',{name:'Сохранить рецепт'}).click()
    await expect(preview.getByText('Уже добавлено',{exact:true})).toBeVisible()
    const received=await tables(b)
    expect(received.recipes).toMatchObject([{title:'Большой QR рецепт',instructions}])
    expect(received.stockLots).toHaveLength(0);expect(received.mealPlans).toHaveLength(0)
    await scanner.getByRole('button',{name:'Закрыть сканер'}).click()
    await b.reload();await b.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name:'Рецепты'}).click()
    await expect(b.getByRole('heading',{name:'Большой QR рецепт'})).toBeVisible()
  }finally{await recipient.close()}
})
test('attributed cooked portions transfer between offline profiles, B consumes existing batch without fictitious cook or purchase',async({page,context,browser,isMobile})=>{
  test.setTimeout(120000)
  const recipient=await browser.newContext({viewport:{width:isMobile?360:1280,height:800},isMobile,hasTouch:isMobile})
  const b=await recipient.newPage()
  const go=(p:Page,name:string)=>p.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name,exact:true}).click()
  try{
    await warm(page,context,true);await warm(b,recipient)
    await go(page,'Рецепты')
    const shelf=page.getByRole('region',{name:'Готовые рецепты UniTools'})
    await expect(shelf.getByRole('status')).toContainText('Найдено: 501 из 501',{timeout:30000})
    await shelf.getByLabel('Поиск готовых рецептов').fill('Spaghetti carbonara')
    await shelf.getByRole('button',{name:'Открыть рецепт Спагетти карбонара'}).click()
    await page.getByRole('dialog',{name:'Спагетти карбонара',exact:true}).getByRole('button',{name:'Проверить исходные меры'}).click()
    const review=page.getByRole('dialog',{name:'Проверка готового рецепта'})
    await chooseIngredient(review,'Ингредиент строки 1','Макароны сухие')
    for(let index=2;index<=7;index++){
      await review.getByRole('checkbox',{name:'Исключить строку '+index+' из количественного рецепта'}).check()
      await review.getByLabel('Причина исключения '+index).fill('Не использую в этой версии')
    }
    await review.getByRole('button',{name:'Перенести в форму рецепта'}).click()
    const form=page.getByRole('dialog',{name:'Новый рецепт',exact:true})
    await form.getByLabel('Название рецепта').fill('QR адаптация карбонары')
    await form.getByRole('button',{name:'Сохранить рецепт'}).click()
    await expect(page.getByRole('heading',{name:'QR адаптация карбонары'})).toBeVisible()
    await go(page,'Рацион')
    await page.getByRole('button',{name:'Запланировать приготовление'}).click()
    await chooseRecipe(page,'Рецепт','QR адаптация карбонары')
    await page.getByLabel('Приготовить порций').fill('6');await expect(page.getByLabel('Съесть в этот день')).toHaveCount(0)
    await page.getByRole('button',{name:'Добавить приготовление'}).click()
    await page.getByRole('button',{name:'Приготовлено',exact:true}).click()
    await expect(page.getByRole('heading',{name:'Готовые партии'})).toBeVisible()
    const before=await tables(page)
    expect(before.stockOperations).toHaveLength(0);expect(before.cookedBatches).toMatchObject([{remainingServings:6,snapshot:{recipeOrigin:{license:'CC BY-SA 4.0'}}}])
    await page.getByRole('button',{name:'Поделиться',exact:true}).click()
    const dialog=page.getByRole('dialog',{name:'Поделиться через QR'})
    await dialog.getByRole('group',{name:/Партия от/}).getByRole('button',{name:'Больше порций'}).click();await dialog.getByRole('button',{name:'Показать QR'}).click()
    const images=await frames(dialog)
    expect((await tables(page)).cookedBatches).toEqual(before.cookedBatches)
    await cameraFrame(b,images[0]!,true);await b.getByRole('button',{name:'Открыть сканер'}).click()
    const scanner=b.getByRole('dialog',{name:'Сканер',exact:true}),preview=scanner.getByRole('region',{name:'Передача MoreFood'})
    for(let i=1;i<images.length;i++){
      await expect(scanner.getByText('Получено '+i+' из '+images.length,{exact:true})).toBeVisible({timeout:20000})
      await cameraFrame(b,images[i]!,false)
    }
    await expect(preview.getByText(/Источник снимка: UniTools/)).toBeVisible({timeout:20000})
    expect((await tables(b)).cookedBatches).toHaveLength(0)
    await preview.getByRole('button',{name:'Добавить в запасы'}).click()
    await expect(preview.getByText('Уже добавлено',{exact:true})).toBeVisible()
    const received=await tables(b)
    expect(received.cookedBatches).toMatchObject([{remainingServings:2,snapshot:{recipeOrigin:{license:'CC BY-SA 4.0'}}}])
    expect(received.mealPlans).toHaveLength(0);expect(received.recipes).toHaveLength(0);expect(received.stockOperations).toHaveLength(0)
    await dialog.getByRole('button',{name:'Поделился',exact:true}).click()
    await expect(page.getByRole('region',{name:'Готовые блюда'}).getByRole('img',{name:'Доступно порций: 4',exact:true})).toBeVisible()
    expect((await tables(page)).stockOperations).toHaveLength(0)
    await scanner.getByRole('button',{name:'Закрыть сканер'}).click()
    await go(b,'Рацион');await expect(b.getByRole('heading',{name:'Готовые партии'})).toBeVisible()
    await openPlannedEating(b)
    await b.getByRole('combobox',{name:'Партия',exact:true}).click()
    await b.getByRole('listbox',{name:'Партия'}).getByRole('option',{name:/QR адаптация карбонары/}).click()
    await b.getByRole('button',{name:'Запланировать употребление',exact:true}).click();await b.getByRole('button',{name:'Съедено',exact:true}).click()
    await expect(b.getByRole('region',{name:'Готовые блюда'}).getByRole('img',{name:'Доступно порций: 1',exact:true})).toBeVisible()
    const consumed=await tables(b)
    expect(consumed.mealPlans).toMatchObject([{cookServings:0,eatServings:1,status:'cooked'}])
    expect(consumed.stockOperations).toHaveLength(0);expect(consumed.recipes).toHaveLength(0)
  }finally{await recipient.close()}
})
