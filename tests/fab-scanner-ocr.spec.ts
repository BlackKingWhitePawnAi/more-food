import {assertRussianOcrUi,useRussianOcrUi} from './ocr-ui-language-helper'
import {openNewRecipe} from './recipe-header-helper'
import {catalogueCreateTrigger,openCatalogueCreate} from './catalogue-header-helper'
import {discardChangedDraft,fabDiscardQuestion} from './question-helper'
import {expect,test,type Page} from '@playwright/test'

const navigate=(page:Page,name:string)=>page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name,exact:true}).click()
const fab=(page:Page)=>page.getByRole('button',{name:'Незавершённые дела: 1'})
const panel=(page:Page)=>page.getByRole('region',{name:'Незавершённые операции'})
async function resume(page:Page){await fab(page).click();await panel(page).getByRole('button',{name:'Продолжить'}).click()}
async function counts(page:Page){
  return page.evaluate(()=>new Promise<number[]>((resolve,reject)=>{
    const request=indexedDB.open('more-food');request.onerror=()=>reject(request.error)
    request.onsuccess=()=>{const db=request.result,tx=db.transaction(['products','photos','stockLots'],'readonly')
      const all=['products','photos','stockLots'].map(name=>tx.objectStore(name).count())
      tx.oncomplete=()=>{db.close();resolve(all.map(q=>q.result))};tx.onerror=()=>{db.close();reject(tx.error)}
    }
  }))
}
test.describe('OCR retained while minimized',()=>{
  test.use({locale:'en-US',serviceWorkers:'block'})
  test.beforeEach(async({page})=>useRussianOcrUi(page))
  test('real recognition finishes hidden with no unrelated notification, then resumes editable draft',async({page,context})=>{
    test.setTimeout(150000)
    let arrived!:()=>void,release!:()=>void
    const requested=new Promise<void>(resolve=>arrived=resolve),gate=new Promise<void>(resolve=>release=resolve)
    const urls:string[]=[]
    context.on('request',request=>urls.push(request.url()))
    await context.route('**/ocr/lang/eng.traineddata.gz',async route=>{arrived();await gate;await route.continue().catch(()=>{})})
    await page.goto('./');await assertRussianOcrUi(page,'en-US');await navigate(page,'Продукты')
    const screen=page.getByRole('region',{name:'Каталог продуктов'})
    await screen.getByRole('button',{name:'Распознать этикетку по фото',exact:true}).click()
    const shell=page.getByRole('dialog',{name:'Распознавание этикетки',exact:true})
    await expect(shell).toBeVisible()
    const ocr=shell.getByRole('region',{name:'Распознавание этикетки'})
    const baseline=await counts(page)
    const bytes=Buffer.from(await page.evaluate(()=>{
      const canvas=document.createElement('canvas');canvas.width=1350;canvas.height=450
      const ctx=canvas.getContext('2d')!;ctx.fillStyle='white';ctx.fillRect(0,0,1350,450);ctx.fillStyle='black';ctx.font='bold 72px Arial'
      ctx.fillText('MILK PRODUCT',60,130);ctx.fillText('NET WEIGHT 500 G',60,260);ctx.fillText('FAT 3.2 G',60,375)
      return canvas.toDataURL('image/png').split(',')[1]!
    }),'base64')
    const picker=page.waitForEvent('filechooser')
    await ocr.getByRole('group',{name:'Лицевая сторона'}).getByRole('button',{name:'Выбрать файл'}).click()
    await (await picker).setFiles({name:'synthetic-fab-ocr.png',mimeType:'image/png',buffer:bytes})
    await page.getByRole('dialog',{name:'Обрезать фото'}).getByRole('button',{name:'Без обрезки',exact:true}).click()
    await ocr.getByRole('button',{name:'Распознать текст',exact:true}).click()
    await requested
    await shell.getByRole('button',{name:'Свернуть',exact:true}).click()
    await expect(shell).not.toBeVisible()
    await expect(catalogueCreateTrigger(screen)).toBeDisabled()
    await expect(screen.getByRole('button',{name:'Распознать этикетку по фото',exact:true})).toBeDisabled()
    await fab(page).click()
    await expect(panel(page).getByText('Выполняется',{exact:true})).toBeVisible()
    await navigate(page,'Рецепты')
    await openNewRecipe(page)
    const unrelated=page.getByRole('dialog',{name:'Новый рецепт',exact:true})
    await expect(unrelated).toBeVisible()
    release()
    // Wait for the hidden actual OCR result using the mounted textarea, not
    // a fake completion event. No success toast may leak into the unrelated editor.
    await expect(page.locator('dialog:not([open])').filter({has:page.locator('textarea')}).locator('textarea').first()).toHaveValue(/MILK PRODUCT/i,{timeout:120000})
    await expect(unrelated.locator('[data-notification-host]')).not.toContainText('Текст распознан')
    expect(await counts(page)).toEqual(baseline)
    await unrelated.getByRole('button',{name:'Отмена',exact:true}).click()
    await expect(fab(page)).toBeVisible()
    await fab(page).click()
    await expect(panel(page).getByText('Готово к проверке',{exact:true})).toBeVisible()
    await panel(page).getByRole('button',{name:'Продолжить'}).click()
    await expect(shell).toBeVisible()
    await expect(ocr.getByLabel('Текст лицевой стороны')).toHaveValue(/MILK PRODUCT/i)
    await ocr.getByRole('button',{name:'Отмена',exact:true}).click();await discardChangedDraft(page)
    await expect(fab(page)).toHaveCount(0)
    expect(await counts(page)).toEqual(baseline)
    expect(urls.every(url=>url.startsWith(new URL(page.url()).origin+'/')||url.startsWith('blob:'))).toBe(true)
  })
  test('cancel minimized OCR terminates the worker and revokes draft image URL',async({page,context})=>{
    test.setTimeout(90000)
    await page.addInitScript(()=>{
      const urls:string[]=[]
      Object.defineProperty(window,'revokedOcrUrls',{value:urls})
      const revoke=URL.revokeObjectURL.bind(URL)
      URL.revokeObjectURL=url=>{urls.push(url);revoke(url)}
    })
    let arrived!:()=>void,release!:()=>void
    const requested=new Promise<void>(resolve=>arrived=resolve),gate=new Promise<void>(resolve=>release=resolve)
    await context.route('**/ocr/lang/eng.traineddata.gz',async route=>{arrived();await gate;await route.abort().catch(()=>{})})
    await page.goto('./');await assertRussianOcrUi(page,'en-US');await navigate(page,'Продукты')
    await page.getByRole('button',{name:'Распознать этикетку по фото',exact:true}).click()
    const shell=page.getByRole('dialog',{name:'Распознавание этикетки',exact:true})
    const ocr=shell.getByRole('region',{name:'Распознавание этикетки'})
    const bytes=Buffer.from(await page.evaluate(()=>{
      const c=document.createElement('canvas');c.width=900;c.height=300
      const ctx=c.getContext('2d')!;ctx.fillStyle='white';ctx.fillRect(0,0,900,300);ctx.fillStyle='black';ctx.font='bold 60px Arial';ctx.fillText('MILK',50,120)
      return c.toDataURL('image/png').split(',')[1]!
    }),'base64')
    const picker=page.waitForEvent('filechooser')
    await ocr.getByRole('group',{name:'Лицевая сторона'}).getByRole('button',{name:'Выбрать файл'}).click()
    await (await picker).setFiles({name:'synthetic-cancel.png',mimeType:'image/png',buffer:bytes})
    await page.getByRole('dialog',{name:'Обрезать фото'}).getByRole('button',{name:'Без обрезки',exact:true}).click()
    const source=await ocr.getByRole('img',{name:'Фото: Лицевая сторона'}).getAttribute('src')
    expect(source).toMatch(/^blob:/)
    const baseline=await counts(page)
    const workerEvent=page.waitForEvent('worker')
    await ocr.getByRole('button',{name:'Распознать текст',exact:true}).click()
    const worker=await workerEvent,closed=worker.waitForEvent('close')
    await requested
    await shell.getByRole('button',{name:'Свернуть',exact:true}).click()
    await navigate(page,'Рацион')
    await fab(page).click()
    await panel(page).getByRole('button',{name:'Отменить',exact:true}).click()
    await fabDiscardQuestion(page).getByRole('button',{name:'Отменить операцию'}).click()
    release()
    await closed
    await expect.poll(()=>page.evaluate(()=>((window as unknown as {revokedOcrUrls:string[]}).revokedOcrUrls))).toContain(source)
    await expect(fab(page)).toHaveCount(0)
    expect(await counts(page)).toEqual(baseline)
  })

})

test('scanner releases camera while minimized or hidden and resumes when visible',async({page})=>{
  await page.addInitScript(()=>{
    const state={requests:0,stops:0,release:undefined as undefined|(()=>void)}
    Object.defineProperty(window,'fabCamera',{value:state})
    Object.defineProperty(navigator.mediaDevices,'enumerateDevices',{value:async()=>[]})
    Object.defineProperty(navigator.mediaDevices,'getUserMedia',{value:async()=>{
      const n=++state.requests
      if(n===1)await new Promise<void>(resolve=>{state.release=resolve})
      const canvas=document.createElement('canvas');canvas.width=80;canvas.height=60
      const ctx=canvas.getContext('2d')!;ctx.fillStyle='white';ctx.fillRect(0,0,80,60)
      const stream=canvas.captureStream(10),track=stream.getVideoTracks()[0]!,stop=track.stop.bind(track)
      const timer=setInterval(()=>ctx.fillRect(0,0,1,1),100)
      track.stop=()=>{if(track.readyState==='live')state.stops++;clearInterval(timer);stop()}
      return stream
    }})
  })
  const cameraState=()=>page.evaluate(()=>((window as unknown as Window&{fabCamera:{requests:number;stops:number}}).fabCamera))
  await page.goto('./');await navigate(page,'Продукты')
  await page.getByRole('button',{name:'Сканировать товар',exact:true}).click()
  const scanner=page.getByRole('dialog',{name:'Сканировать товар',exact:true})
  await expect(scanner.getByRole('status')).toContainText('Ожидание разрешения')
  await scanner.getByRole('button',{name:'Свернуть',exact:true}).click()
  await page.evaluate(()=>(window as unknown as Window&{fabCamera:{release:()=>void}}).fabCamera.release())
  await expect.poll(async()=>(await cameraState()).stops).toBe(1)
  await navigate(page,'Рацион');await resume(page)
  await expect(scanner).toBeVisible()
  await expect.poll(async()=>(await cameraState()).requests).toBe(2)
  await expect(scanner.getByTestId('scanner-reticle')).toBeVisible()
  await scanner.getByRole('button',{name:'Свернуть',exact:true}).click()
  await expect.poll(async()=>(await cameraState()).stops).toBe(2)
  await resume(page)
  await expect(scanner).toBeVisible()
  await expect.poll(async()=>(await cameraState()).requests).toBe(3)
  await expect(scanner.getByTestId('scanner-reticle')).toBeVisible()
  await page.evaluate(()=>{Object.defineProperty(document,'hidden',{configurable:true,value:true});document.dispatchEvent(new Event('visibilitychange'))})
  await expect.poll(async()=>(await cameraState()).stops).toBe(3)
  await expect(scanner.getByTestId('scanner-reticle')).not.toBeVisible()
  await page.evaluate(()=>{Object.defineProperty(document,'hidden',{configurable:true,value:false});document.dispatchEvent(new Event('visibilitychange'))})
  await expect.poll(async()=>(await cameraState()).requests).toBe(4)
  await expect(scanner.getByTestId('scanner-reticle')).toBeVisible()
  await page.evaluate(()=>window.dispatchEvent(new PageTransitionEvent('pagehide',{persisted:true})))
  await expect.poll(async()=>(await cameraState()).stops).toBe(4)
  await page.evaluate(()=>window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true})))
  await expect.poll(async()=>(await cameraState()).requests).toBe(5)
  await expect(scanner.getByTestId('scanner-reticle')).toBeVisible()
  await scanner.getByRole('button',{name:'Свернуть',exact:true}).click()
  await fab(page).click();await panel(page).getByRole('button',{name:'Отменить',exact:true}).click()
  await fabDiscardQuestion(page).getByRole('button',{name:'Отменить операцию'}).click()
  await expect(fab(page)).toHaveCount(0)
  await expect(scanner).toHaveCount(0)

  // A nested capture is the same root operation as the product form.
  await openCatalogueCreate(page,'product')
  const product=page.getByRole('dialog',{name:'Новый товар',exact:true})
  await product.getByLabel('Название',{exact:true}).fill('Сохранённый черновик')
  await product.getByRole('button',{name:'Сканировать штрихкод',exact:true}).click()
  await expect(scanner.getByTestId('scanner-reticle')).toBeVisible()
  await scanner.getByRole('button',{name:'Свернуть',exact:true}).click()
  await expect.poll(async()=>(await cameraState()).stops).toBe(6)
  await expect(page.locator('dialog[open]')).toHaveCount(0)
  await expect(fab(page)).toBeVisible()
  await navigate(page,'Рацион');await resume(page)
  await expect(scanner).toBeVisible()
  await expect.poll(async()=>(await cameraState()).requests).toBe(7)
  expect(await page.locator('dialog[open]').count()).toBe(2)
  await scanner.getByRole('button',{name:'Закрыть сканер',exact:true}).click()
  await expect(product.getByLabel('Название',{exact:true})).toHaveValue('Сохранённый черновик')
  await product.getByRole('button',{name:'Отмена',exact:true}).click();await discardChangedDraft(page)
  await expect(fab(page)).toHaveCount(0)
})
