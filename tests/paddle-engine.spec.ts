import {expect,test,type Page,type Locator} from '@playwright/test'
import {writeFile} from 'node:fs/promises'

async function openOcr(page:Page){
  await page.goto('./')
  await page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name:'Продукты',exact:true}).click()
  await page.getByRole('region',{name:'Каталог продуктов'}).getByRole('button',{name:'Распознать этикетку по фото',exact:true}).click()
  return page.getByRole('region',{name:'Распознавание этикетки'})
}
const syntheticLines=['MIXED MILK','МОЛОКО','МАССА НЕТТО 500 Г','БЕЛКИ 3.2 Г','ЖИРЫ 2.5 Г']
async function fixture(page:Page){
  return Buffer.from(await page.evaluate(lines=>{
    const canvas=document.createElement('canvas');canvas.width=1400;canvas.height=680
    const ctx=canvas.getContext('2d')!;ctx.fillStyle='white';ctx.fillRect(0,0,canvas.width,canvas.height)
    ctx.fillStyle='black';ctx.font='bold 72px Arial, sans-serif'
    lines.forEach((line,index)=>ctx.fillText(line,45,100+index*125))
    return canvas.toDataURL('image/png').split(',')[1]!
  },syntheticLines),'base64')
}
async function selectPhoto(page:Page,dialog:Locator,bytes:Buffer){
  const picker=page.waitForEvent('filechooser')
  await dialog.getByRole('group',{name:'Лицевая сторона',exact:true}).getByRole('button',{name:'Выбрать файл'}).click()
  await (await picker).setFiles({name:'synthetic-mixed-label.png',mimeType:'image/png',buffer:bytes})
  await page.getByRole('dialog',{name:'Обрезать фото',exact:true}).getByRole('button',{name:'Без обрезки',exact:true}).click()
  await expect(dialog.getByRole('group',{name:'Лицевая сторона',exact:true}).getByRole('img')).toBeVisible()
}
async function choosePaddle(dialog:Locator){
  await dialog.getByText('PaddleOCR (экспериментальный)',{exact:true}).click()
  await expect(dialog.getByRole('radio',{name:'PaddleOCR (экспериментальный)'})).toBeChecked()
  await expect(dialog.getByRole('group',{name:'Языки распознавания'})).toHaveCount(0)
}
async function records(page:Page){
  return page.evaluate(()=>new Promise<number[]>((resolve,reject)=>{
    const open=indexedDB.open('more-food');open.onerror=()=>reject(open.error);open.onsuccess=()=>{
      const db=open.result,tx=db.transaction(['products','photos','stockLots','stockOperations'],'readonly'),all=['products','photos','stockLots','stockOperations'].map(name=>tx.objectStore(name).count())
      tx.oncomplete=()=>{db.close();resolve(all.map(r=>r.result))};tx.onerror=()=>{db.close();reject(tx.error)}
    }
  }))
}
test.describe('actual synthetic engine comparison without controlling SW',()=>{
  test.use({locale:'ru-RU',serviceWorkers:'block'})
  test('Paddle and Tesseract recognize the same local Cyrillic/Latin image, no fallback or upload',async({page,context,isMobile},info)=>{
    test.setTimeout(180000)
    if(isMobile)await page.setViewportSize({width:320,height:800})
    const requests:string[]=[]
    context.on('request',request=>requests.push(request.url()))
    const dialog=await openOcr(page),before=await records(page),bytes=await fixture(page)
    await expect(dialog.getByRole('radio',{name:'Tesseract (по умолчанию)'})).toBeChecked()
    expect(requests.filter(url=>url.includes('/ocr/paddle/'))).toEqual([])
    await choosePaddle(dialog);await selectPhoto(page,dialog,bytes)
    const raw=dialog.getByLabel('Текст лицевой стороны')
    const run=async()=>{
      const start=Date.now();await dialog.getByRole('button',{name:'Распознать текст',exact:true}).click()
      await expect(raw).toHaveValue(/МОЛОКО/i,{timeout:120000})
      await expect(dialog.getByRole('button',{name:'Распознать текст',exact:true})).toBeEnabled({timeout:120000})
      return {text:await raw.inputValue(),wallMs:Date.now()-start}
    }
    const paddle=await run()
    expect(paddle.text).toMatch(/500/)
    expect(requests.filter(url=>url.includes('/ocr/lang/'))).toEqual([])
    await dialog.getByText('Диагностика распознавания',{exact:true}).click()
    const paddleDiagnostics=await dialog.getByText(/PaddleOCR 0\.4\.2/).locator('..').textContent()
    expect(paddleDiagnostics).toContain('WASM')
    await dialog.getByText('Tesseract (по умолчанию)',{exact:true}).click()
    // A second engine reads the same unchanged photo. Do not edit its OCR raw
    // value: manual text is deliberately protected from re-extraction.
    const secondLanguage=dialog.getByRole('combobox',{name:'Второй язык (необязательно)',exact:true})
    await secondLanguage.click();await secondLanguage.fill('English')
    await dialog.getByRole('option',{name:'Английский · English',exact:true}).click()
    const tesseract=await run()
    const tesseractDiagnostics=await dialog.getByText(/Tesseract .*WASM/).locator('..').textContent()
    expect(tesseractDiagnostics).toContain('WASM')
    const resultPath=info.outputPath('synthetic-comparison.json')
    await writeFile(resultPath,JSON.stringify({fixture:syntheticLines,paddle,paddleDiagnostics,tesseract,tesseractDiagnostics},null,2))
    await info.attach('synthetic-comparison.json',{path:resultPath,contentType:'application/json'})
    expect(await records(page)).toEqual(before)
    expect(requests.every(url=>url.startsWith(new URL(page.url()).origin+'/')||url.startsWith('blob:')||url.startsWith('data:'))).toBe(true)
    if(isMobile)expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true)
  })
})
test('explicit Paddle selection loads optional verified models, works again offline after cached download',async({page,context})=>{
  test.setTimeout(180000)
  const requests:{url:string;worker:boolean}[]=[]
  let paddleWorkers=0
  page.on('worker',worker=>{if(worker.url().includes('/ocr/paddle/verified-worker.js'))paddleWorkers++})
  context.on('request',request=>requests.push({url:request.url(),worker:Boolean(request.serviceWorker())}))
  const dialog=await openOcr(page)
  await expect(page.getByTestId('pwa-status')).toContainText('Офлайн-доступ готов',{timeout:30000})
  expect(requests.filter(r=>r.url.includes('/ocr/paddle/'))).toEqual([])
  const bytes=await fixture(page);await choosePaddle(dialog);await selectPhoto(page,dialog,bytes)
  const raw=dialog.getByLabel('Текст лицевой стороны')
  await dialog.getByRole('button',{name:'Распознать текст',exact:true}).click()
  await expect(raw).toHaveValue(/МОЛОКО/i,{timeout:120000})
  await expect(dialog.getByRole('button',{name:'Распознать текст',exact:true})).toBeEnabled({timeout:120000})
  const networkBefore=requests.filter(r=>r.worker&&r.url.includes('/ocr/paddle/')).length
  expect(networkBefore).toBeGreaterThan(0)
  const workersBefore=paddleWorkers
  expect(workersBefore).toBeGreaterThan(0)
  await context.setOffline(true)
  await dialog.getByRole('button',{name:'Распознать текст',exact:true}).click()
  await expect(dialog.getByRole('button',{name:'Распознать текст',exact:true})).toBeEnabled({timeout:120000})
  await expect(raw).toHaveValue(/МОЛОКО/i)
  await expect(dialog.getByTestId('ocr-error')).toHaveCount(0)
  expect(paddleWorkers).toBe(workersBefore+1)
  expect(requests.filter(r=>r.worker&&r.url.includes('/ocr/paddle/'))).toHaveLength(networkBefore)
  expect(requests.filter(r=>r.url.includes('/ocr/lang/'))).toHaveLength(0)
})

test.describe('cancel experimental engine',()=>{
  test.use({serviceWorkers:'block'})
  test('rejects corrupted WASM without SW or XHR fallback, and permits explicit retry',async({page,context})=>{
    test.setTimeout(180000)
    const dialog=await openOcr(page),before=await records(page)
    await choosePaddle(dialog);await selectPhoto(page,dialog,await fixture(page))
    const requests:string[]=[]
    context.on('request',req=>requests.push(req.url()))
    const wasm='**/ocr/paddle/ort-wasm-simd-threaded.jsep.wasm'
    const requestTypes:string[]=[]
    let corrupt=true
    await context.route(wasm,async route=>{
      requestTypes.push(route.request().resourceType())
      if(corrupt)await route.fulfill({status:200,contentType:'application/wasm',body:Buffer.from([0,97,115,109,1,0,0,0])})
      else await route.continue()
    })
    const run=dialog.getByRole('button',{name:'Распознать текст',exact:true})
    const raw=dialog.getByLabel('Текст лицевой стороны')
    await run.click()
    await expect(dialog.getByTestId('ocr-error')).toBeVisible({timeout:120000})
    await expect(run).toBeEnabled()
    // ORT can retry its own loading strategy; every attempt must use the
    // bounded verified fetch, never its synchronous XMLHttpRequest fallback.
    const rejectedRequests=requestTypes.length
    expect(rejectedRequests).toBeGreaterThanOrEqual(2)
    expect(rejectedRequests).toBeLessThanOrEqual(4)
    expect(requestTypes.every(type=>type==='fetch')).toBe(true)
    await expect(raw).toHaveValue('')
    await expect(dialog.getByRole('radio',{name:'PaddleOCR (экспериментальный)'})).toBeChecked()
    await expect.poll(()=>page.workers().filter(worker=>worker.url().includes('/ocr/paddle/verified-worker.js')).length).toBe(0)
    expect(await records(page)).toEqual(before)
    corrupt=false
    await run.click()
    await expect(raw).toHaveValue(/МОЛОКО/i,{timeout:120000})
    await expect(run).toBeEnabled()
    expect(requestTypes.length).toBeGreaterThan(rejectedRequests)
    expect(requestTypes.every(type=>type==='fetch')).toBe(true)
    expect(requests.filter(url=>url.includes('/ocr/lang/'))).toEqual([])
    expect(await records(page)).toEqual(before)
  })
  test('cancels delayed local model load without switching engines or writing data',async({page,context})=>{
    test.setTimeout(120000)
    const dialog=await openOcr(page),before=await records(page)
    await choosePaddle(dialog);await selectPhoto(page,dialog,await fixture(page))
    let release!:()=>void,seen!:()=>void
    const gate=new Promise<void>(resolve=>{release=resolve}),requestSeen=new Promise<void>(resolve=>{seen=resolve})
    const requests:string[]=[]
    context.on('request',req=>requests.push(req.url()))
    await context.route('**/ocr/paddle/det.tar',async route=>{seen();await gate;await route.abort().catch(()=>{})})
    try{
      await dialog.getByRole('button',{name:'Распознать текст',exact:true}).click()
      await requestSeen
      await dialog.getByRole('button',{name:'Отменить распознавание'}).click()
      await expect(dialog.getByTestId('ocr-error')).toContainText('отменено')
      await expect(dialog.getByRole('button',{name:'Распознать текст',exact:true})).toBeEnabled()
      await expect(dialog.getByRole('radio',{name:'PaddleOCR (экспериментальный)'})).toBeChecked()
      await expect.poll(()=>page.workers().filter(worker=>worker.url().includes('/ocr/paddle/verified-worker.js')).length).toBe(0)
      await expect(dialog.getByLabel('Текст лицевой стороны')).toHaveValue('')
      expect(await records(page)).toEqual(before)
      expect(requests.filter(url=>url.includes('/ocr/lang/'))).toEqual([])
    }finally{release()}
  })
})
