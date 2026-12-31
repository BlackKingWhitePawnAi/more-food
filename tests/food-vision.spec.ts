import {readFile} from 'node:fs/promises'
import {expect,test,type Page} from '@playwright/test'
import {fileURLToPath} from 'node:url'
import {readFileSync} from 'node:fs'
import {foodLabels} from '../src/infrastructure/vision/labels'

async function open(page:Page){
 await page.getByRole('button',{name:'Открыть сканер'}).click()
 return page.getByRole('dialog',{name:'Сканер',exact:true})
}
async function originalImage(page:Page){
 const base64=await page.evaluate(()=>{
  const c=document.createElement('canvas');c.width=224;c.height=224
  const p=c.getContext('2d')!;p.fillStyle='#f9f4d2';p.fillRect(0,0,224,224)
  p.fillStyle='#936442';p.beginPath();p.arc(112,112,70,0,2*Math.PI);p.fill()
  p.fillStyle='#d2c477';p.fillRect(100,90,28,42)
  return c.toDataURL('image/png').split(',')[1]!
 })
 return {name:'original-geometric-fixture.png',mimeType:'image/png',buffer:Buffer.from(base64,'base64')}
}
function fixture(name:'plain-qr.png'|'fiscal-qr.svg'){
 return 'data:image/'+(name.endsWith('.svg')?'svg+xml':'png')+';base64,'+readFileSync(fileURLToPath(new URL('./fixtures/scanner/'+name,import.meta.url))).toString('base64')
}
async function fixturePng(page:Page,name:'plain-qr.png'|'fiscal-qr.svg'){
 const base64=await page.evaluate(async src=>{
  const c=document.createElement('canvas');c.width=600;c.height=600
  const img=new Image();img.src=src;await img.decode()
  const ctx=c.getContext('2d')!;ctx.fillStyle='white';ctx.fillRect(0,0,600,600)
  ctx.imageSmoothingEnabled=false;const scale=Math.min(500/img.width,500/img.height)
  ctx.drawImage(img,(600-img.width*scale)/2,(600-img.height*scale)/2,img.width*scale,img.height*scale)
  return c.toDataURL('image/png').split(',')[1]!
 },fixture(name))
 return {name:name.replace('.svg','.png'),mimeType:'image/png',buffer:Buffer.from(base64,'base64')}
}
async function counts(page:Page){
 return page.evaluate(()=>new Promise<Record<string,number>>((resolve,reject)=>{
  const r=indexedDB.open('more-food')
  r.onerror=()=>reject(r.error)
  r.onsuccess=()=>{
   const db=r.result,keys=['ingredients','products','recipes','stockLots','stockOperations','mealPlans'],tx=db.transaction(keys,'readonly')
   const values=keys.map(k=>tx.objectStore(k).count())
   tx.oncomplete=()=>{db.close();resolve(Object.fromEntries(keys.map((k,i)=>[k,values[i]!.result])))}
   tx.onerror=()=>reject(tx.error)
  }
 }))
}
async function denyCamera(page:Page){
 await page.addInitScript(()=>Object.defineProperty(navigator.mediaDevices,'getUserMedia',{value:async()=>{throw new DOMException('No permission','NotAllowedError')}}))
}
/** One real canvas stream, switchable between original geometric pixels and
 * existing non-personal test QR images. The production code decoder is never
 * mocked. Counts explicitly prove background inference keeps the camera live. */
async function liveCamera(page:Page){
 await page.addInitScript(()=>{
  let attempts=0,stops=0
  const canvas=document.createElement('canvas');canvas.width=960;canvas.height=500
  const p=canvas.getContext('2d')!
  async function scene(src?:string){
   if(src){
    const img=new Image();img.src=src;await img.decode()
    p.fillStyle='white';p.fillRect(0,0,960,500);p.imageSmoothingEnabled=false
    const scale=Math.min(900/img.width,440/img.height)
    p.drawImage(img,(960-img.width*scale)/2,(500-img.height*scale)/2,img.width*scale,img.height*scale)
   }else{
    p.fillStyle='#f5e9cf';p.fillRect(0,0,960,500)
    p.fillStyle='#936442';p.beginPath();p.arc(480,250,125,0,2*Math.PI);p.fill()
    p.fillStyle='#d2c477';p.fillRect(450,215,60,70)
   }
  }
  void scene()
  Object.defineProperty(window,'visionCameraScene',{value:scene})
  Object.defineProperty(window,'visionCameraCounts',{value:()=>({attempts,stops})})
  Object.defineProperty(navigator.mediaDevices,'enumerateDevices',{value:async()=>[]})
  Object.defineProperty(navigator.mediaDevices,'getUserMedia',{value:async()=>{
   attempts++
   const stream=canvas.captureStream(12)
   let i=0
   const timer=setInterval(()=>{p.fillStyle=(i++%2?'#f5e9cf':'#f5e9d0');p.fillRect(0,0,1,1)},70)
   const track=stream.getVideoTracks()[0]!,originalStop=track.stop.bind(track)
   track.stop=()=>{stops++;clearInterval(timer);originalStop()}
   return stream
  }})
 })
}
async function cameraStats(page:Page){
 return page.evaluate(()=>Reflect.get(window,'visionCameraCounts')() as {attempts:number;stops:number})
}
async function switchScene(page:Page,name:'plain-qr.png'|'fiscal-qr.svg'){
 await page.evaluate(src=>Reflect.get(window,'visionCameraScene')(src),fixture(name))
}
const modelPath=(u:string)=>new URL(u).pathname
// License notices are ordinary precached legal text, not lazy model or runtime assets.
const modelAssets=(urls:readonly string[])=>urls.filter(u=>modelPath(u).includes('/food-vision/')&&!modelPath(u).includes('/licenses/food-vision/'))
const modelRequested=(urls:readonly string[],name:string)=>urls.some(u=>modelPath(u).endsWith('/food-vision/'+name))
/** Deterministic UI contract fixture: intercept only the model worker's
 * validated inference reply. Real pinned model downloads, verification and
 * worker init still happen; barcode worker and real inference tests are
 * untouched. This fixture tests candidate display, not classifier accuracy. */
async function unionReplyFixture(page:Page){
 await page.addInitScript(({pizza,applePie,productsBytes,dishesBytes})=>{
  const nativePost=Worker.prototype.postMessage,nativeTerminate=Worker.prototype.terminate
  const modes=new WeakMap<Worker,'products'|'dishes'>(),timers=new WeakMap<Worker,number>()
  const runs:{mode:'products'|'dishes';at:number}[]=[]
  let active=0,maxConcurrent=0
  Object.defineProperty(window,'visionRunStats',{value:()=>({runs:[...runs],active,maxConcurrent})})
  Object.defineProperty(Worker.prototype,'postMessage',{configurable:true,value:function(this:Worker,message:unknown,...rest:unknown[]){
   const m=message as {type?:string;model?:ArrayBuffer;pixels?:ArrayBuffer;id?:number}|null
   if(m?.type==='init'&&m.model instanceof ArrayBuffer){
    if(m.model.byteLength===productsBytes)modes.set(this,'products')
    else if(m.model.byteLength===dishesBytes)modes.set(this,'dishes')
   }
   const mode=modes.get(this)
   if(m?.type!=='run'||!mode||!(m.pixels instanceof ArrayBuffer))return Reflect.apply(nativePost,this,[message,...rest])
   if(m.pixels.byteLength!==(mode==='products'?300*300*4:224*224*4))return Reflect.apply(nativePost,this,[message,...rest])
   const logits=Array<number>(101).fill(-12);logits[pizza]=10;logits[applePie]=9
   const result=mode==='products'?[
    {classId:53,score:.94,box:[.08,.08,.42,.42]},
    {classId:59,score:.83,box:[.55,.55,.94,.94]},
   ]:logits
   runs.push({mode,at:performance.now()});active++;maxConcurrent=Math.max(active,maxConcurrent)
   const timer=window.setTimeout(()=>{
    timers.delete(this);active--
    this.dispatchEvent(new MessageEvent('message',{data:{id:m.id,result}}))
   },80)
   timers.set(this,timer)
  }})
  Object.defineProperty(Worker.prototype,'terminate',{configurable:true,value:function(this:Worker){
   const timer=timers.get(this)
   if(timer!==undefined){clearTimeout(timer);timers.delete(this);active--}
   return Reflect.apply(nativeTerminate,this,[])
  }})
 },{pizza:foodLabels.indexOf('pizza'),applePie:foodLabels.indexOf('apple_pie'),productsBytes:9540809,dishesBytes:9835830})
}
async function runStats(page:Page){
 return page.evaluate(()=>Reflect.get(window,'visionRunStats')() as {runs:{mode:string;at:number}[];active:number;maxConcurrent:number})
}

test('manual union photo uses both real models only after explicit input, rejects synthetic non-food and warms offline without writes',async({page,context})=>{
 test.setTimeout(220000)
 const requested:string[]=[],external:string[]=[]
 context.on('request',r=>{requested.push(r.url());if(['http:','https:'].includes(new URL(r.url()).protocol)&&!r.url().startsWith('http://127.0.0.1:'))external.push(r.url())})
 await denyCamera(page)
 await page.goto('./')
 await expect(page.getByTestId('pwa-status')).toContainText('Офлайн-доступ готов',{timeout:45000})
 await expect.poll(()=>page.evaluate(()=>!!navigator.serviceWorker.controller)).toBe(true)
 expect(modelAssets(requested)).toEqual([])
 const before=await counts(page)
 let scanner=await open(page)
 await expect(scanner.getByRole('button',{name:'Загрузить фото'})).toBeEnabled()
 await expect(scanner.getByTestId('scanner-error')).toContainText('Камера недоступна')
 expect(modelAssets(requested)).toEqual([])
 const image=await originalImage(page)
 await scanner.getByTestId('scanner-code-photo-input').setInputFiles(image)
 await page.getByRole('dialog',{name:'Обрезать фото'}).getByRole('button',{name:'Без обрезки',exact:true}).click()
 await expect(scanner.getByText(/Не удалось уверенно распознать еду/)).toBeVisible({timeout:100000})
 expect(modelRequested(requested,'products.onnx')).toBe(true)
 expect(modelRequested(requested,'model.onnx')).toBe(true)
 expect(await counts(page)).toEqual(before)
 expect(external).toEqual([])
 // Both real sessions executed on synthetic non-food, including warmed
 // offline after closing the scanner and reloading the whole app.
 await scanner.getByRole('button',{name:'Закрыть сканер'}).click()
 await context.setOffline(true)
 await page.reload()
 scanner=await open(page)
 await expect(scanner.getByRole('button',{name:'Загрузить фото'})).toBeEnabled()
 await scanner.getByTestId('scanner-code-photo-input').setInputFiles(image)
 await page.getByRole('dialog',{name:'Обрезать фото'}).getByRole('button',{name:'Без обрезки',exact:true}).click()
 await expect(scanner.getByText(/Не удалось уверенно распознать еду/)).toBeVisible({timeout:100000})
 expect(await counts(page)).toEqual(before)
 expect(external).toEqual([])
})

test('one smart live camera automatically runs the union, accessible popup deduplicates candidates and QR takes priority',async({page,context})=>{
 test.setTimeout(150000)
 const requested:string[]=[],external:string[]=[]
 context.on('request',r=>{requested.push(r.url());if(['http:','https:'].includes(new URL(r.url()).protocol)&&!r.url().startsWith('http://127.0.0.1:'))external.push(r.url())})
 await liveCamera(page)
 await unionReplyFixture(page)
 await page.goto('./')
 await page.getByRole('button',{name:'Настройки',exact:true}).click()
 await page.getByLabel('Уровень диагностики').selectOption('performance')
 await page.getByRole('button',{name:'Закрыть настройки'}).click()
 expect(modelAssets(requested)).toEqual([])
 const before=await counts(page),scanner=await open(page)
 await expect(scanner.getByTestId('scanner-reticle')).toBeVisible()
 const trigger=scanner.getByTestId('food-candidates-trigger')
 await expect(trigger).toBeVisible({timeout:90000})
 expect(modelRequested(requested,'products.onnx')).toBe(true)
 expect(modelRequested(requested,'model.onnx')).toBe(true)
 expect(await cameraStats(page)).toEqual({attempts:1,stops:0})
 const runs=await runStats(page)
 expect(runs.runs.map(r=>r.mode).slice(0,2).sort()).toEqual(['dishes','products'])
 expect(runs.maxConcurrent).toBe(1)
 expect(runs.runs.length).toBeGreaterThanOrEqual(2)
 await trigger.focus()
 await trigger.press('Enter')
 const popup=scanner.getByRole('region',{name:'Варианты распознавания еды'})
 await expect(popup).toBeVisible()
 await expect(popup.getByRole('button',{name:'Яблоко',exact:true})).toBeVisible()
 await expect(popup.getByRole('button',{name:'Яблочный пирог',exact:true})).toBeVisible()
 await expect(popup.getByRole('button',{name:'Пицца',exact:true})).toHaveCount(1)
 const pizza=popup.locator('[data-testid="food-candidate"][data-candidate-id="pizza"]')
 await expect(pizza).toHaveCount(1)
 await expect(pizza).toContainText('Детектор продуктов')
 await expect(pizza).toContainText('Модель блюд')
 await expect(popup.locator('[data-testid="food-candidate"][data-candidate-id="apple"]')).toContainText('Детектор продуктов')
 await expect(popup.locator('[data-testid="food-candidate"][data-candidate-id="apple_pie"]')).toContainText('Модель блюд')
 // Scores of dissimilar models are not combined or presented as calibrated
 // probabilities. The mock directly exercises union and popup, not accuracy.
 await expect(popup).not.toContainText(/\d+(?:[,.]\d+)?\s*%/)
 expect(await counts(page)).toEqual(before)
 await expect.poll(async()=>(await runStats(page)).active).toBe(0)
 const frozen=(await runStats(page)).runs.length
 await page.waitForTimeout(3400)
 expect((await runStats(page)).runs.length).toBe(frozen)
 expect(await cameraStats(page)).toEqual({attempts:1,stops:0})
 // Code recognition must continue independently even while the candidate
 // sheet is open. Existing unsupported QR fixture must suppress food.
 await switchScene(page,'plain-qr.png')
 await expect(scanner.getByText(/код не поддерживается/i)).toBeVisible({timeout:20000})
 await expect(popup).toHaveCount(0)
 await expect(trigger).toHaveCount(0)
 expect(await cameraStats(page)).toEqual({attempts:1,stops:0})
 // A recognized fiscal QR then wins over food, without a second stream or
 // an automatic purchase/receipt write.
 await switchScene(page,'fiscal-qr.svg')
 await expect(scanner.getByRole('region',{name:'Результат сканирования'})).toBeVisible({timeout:20000})
 await expect(scanner.getByRole('button',{name:'Добавить позиции чека'})).toBeVisible()
 await expect(popup).toHaveCount(0)
 expect(await cameraStats(page)).toEqual({attempts:1,stops:0})
 expect(await counts(page)).toEqual(before)
 expect(external).toEqual([])
 await scanner.getByRole('button',{name:'Закрыть сканер'}).click()
 await page.getByRole('button',{name:'Настройки',exact:true}).click()
 const pending=page.waitForEvent('download')
 await page.getByRole('button',{name:'Скачать журнал',exact:true}).click()
 const file=await pending,log=JSON.parse(await readFile((await file.path())!,'utf8'))
 expect(log.mode).toBe('performance')
 const metrics=log.records.filter((r:{action:string})=>r.action==='inference')
 expect(metrics).toEqual(expect.arrayContaining([
  expect.objectContaining({context:expect.objectContaining({model:'products',processedFrames:expect.any(Number),confidence:expect.any(Number),confidenceSamples:expect.any(Number)})}),
  expect.objectContaining({context:expect.objectContaining({model:'dishes',processedFrames:expect.any(Number),confidence:expect.any(Number),confidenceSamples:expect.any(Number)})})
 ]))
 expect(metrics.every((r:{context:{model:string}})=>r.context.model!=='union')).toBe(true)
 expect(JSON.stringify(log)).not.toMatch(/Яблоко|Пицца|Яблочный пирог/)
 expect(external).toEqual([])
})

test('food photo checks unsupported and supported QR before downloading either model',async({page,context})=>{
 test.setTimeout(60000)
 const requested:string[]=[]
 context.on('request',r=>requested.push(r.url()))
 await denyCamera(page);await page.goto('./')
 const before=await counts(page),scanner=await open(page)
 await expect(scanner.getByTestId('scanner-error')).toContainText('Камера недоступна')
 await scanner.getByTestId('scanner-code-photo-input').setInputFiles(fileURLToPath(new URL('./fixtures/scanner/plain-qr.png',import.meta.url)))
 await page.getByRole('dialog',{name:'Обрезать фото'}).getByRole('button',{name:'Без обрезки',exact:true}).click()
 await expect(scanner.getByRole('alert').filter({hasText:/неподдерживаемый или повреждённый код|код на фото не поддерживается/i})).toBeVisible({timeout:20000})
 await expect(scanner.getByTestId('food-candidates-trigger')).toHaveCount(0)
 expect(modelAssets(requested)).toEqual([])
 await scanner.getByTestId('scanner-code-photo-input').setInputFiles(await fixturePng(page,'fiscal-qr.svg'))
 const crop=page.getByRole('dialog',{name:'Обрезать фото'})
 await crop.getByRole('slider',{name:'Слева обрезка, %'}).fill('4')
 await crop.getByRole('button',{name:'Повернуть результат 90°'}).click()
 await crop.getByRole('button',{name:'Распознать',exact:true}).click()
 await expect(scanner.getByRole('button',{name:'Добавить позиции чека'})).toBeVisible({timeout:20000})
 expect(modelAssets(requested)).toEqual([])
 expect(await counts(page)).toEqual(before)
})


test('simple barcode camera never loads food assets, and a QR-first smart camera waits for a clean frame',async({page,context})=>{
 test.setTimeout(60000)
 const requested:string[]=[]
 context.on('request',r=>requested.push(r.url()))
 await liveCamera(page);await page.goto('./')
 const before=await counts(page)
 await page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name:'Продукты',exact:true}).click()
 await page.getByRole('button',{name:'Сканировать товар',exact:true}).click()
 const simple=page.getByRole('dialog',{name:'Сканировать товар',exact:true})
 await expect(simple.getByTestId('scanner-reticle')).toBeVisible()
 // Give the genuine decoder several complete frames of non-food pixels.
 // This is intentionally a bounded observation, not a mocked mode flag.
 await page.waitForTimeout(3500)
 expect(modelAssets(requested)).toEqual([])
 await expect(simple.getByRole('region',{name:'Распознавание еды'})).toHaveCount(0)
 expect(await cameraStats(page)).toEqual({attempts:1,stops:0})
 await simple.getByRole('button',{name:'Закрыть сканер'}).click()
 await expect(simple).toHaveCount(0)
 await switchScene(page,'plain-qr.png')
 const smart=await open(page)
 await expect(smart.getByText(/код не поддерживается/i)).toBeVisible({timeout:20000})
 expect(modelAssets(requested)).toEqual([])
 await expect(smart.getByTestId('food-candidates-trigger')).toHaveCount(0)
 await switchScene(page,'fiscal-qr.svg')
 await expect(smart.getByRole('button',{name:'Добавить позиции чека'})).toBeVisible({timeout:20000})
 expect(modelAssets(requested)).toEqual([])
 expect(await cameraStats(page)).toEqual({attempts:2,stops:1})
 expect(await counts(page)).toEqual(before)
})

test.describe('without service worker',()=>{
 test.use({serviceWorkers:'block'})
 test('closing cancels delayed automatic model load; reopened scanner resumes automatically',async({page})=>{
  test.setTimeout(150000)
  await liveCamera(page);await unionReplyFixture(page)
  let attempts=0
  await page.route('**/food-vision/products.onnx',async route=>{
   attempts++;await new Promise(resolve=>setTimeout(resolve,2200));await route.continue().catch(()=>{})
  })
  await page.goto('./')
  const before=await counts(page),scanner=await open(page)
  const vision=scanner.getByRole('region',{name:'Распознавание еды'})
  await expect(vision.getByRole('progressbar',{name:'Прогресс распознавания'})).toBeVisible({timeout:20000})
  await expect.poll(()=>attempts).toBeGreaterThan(0)
  await expect(vision.getByRole('button',{name:/Остановить распознавание еды|Включить распознавание еды/})).toHaveCount(0)
  await scanner.getByRole('button',{name:'Закрыть сканер'}).click()
  await expect(scanner).toHaveCount(0)
  expect(await cameraStats(page)).toEqual({attempts:1,stops:1})
  const reopened=await open(page)
  await expect(reopened.getByTestId('food-candidates-trigger')).toBeVisible({timeout:90000})
  await switchScene(page,'fiscal-qr.svg')
  await expect(reopened.getByRole('button',{name:'Добавить позиции чека'})).toBeVisible({timeout:20000})
  expect(await cameraStats(page)).toEqual({attempts:2,stops:1})
  expect(await counts(page)).toEqual(before)
 })

 for(const cameraAvailable of [false,true])test(`corrupt product model remains a partial failure, successful dish model is available and explicit retry verifies correct bytes (${cameraAvailable?'live camera':'no camera'})`,async({page})=>{
  test.setTimeout(150000)
  if(cameraAvailable)await liveCamera(page);else await denyCamera(page)
  await unionReplyFixture(page)
  let attempts=0
  await page.route('**/food-vision/products.onnx',async route=>{
   attempts++
   if(attempts<=2)await route.fulfill({body:'not the pinned model',contentType:'application/octet-stream'})
   else await route.continue()
  })
  await page.goto('./')
  // Prevent live model warming before choosing the synthetic photo. The
  // genuine code decoder rejects this unsupported QR and keeps the camera.
  if(cameraAvailable)await switchScene(page,'plain-qr.png')
  const before=await counts(page),scanner=await open(page)
  if(cameraAvailable)await expect(scanner.getByText(/код не поддерживается/i)).toBeVisible({timeout:20000})
  const vision=scanner.getByRole('region',{name:'Распознавание еды'})
  await scanner.getByTestId('scanner-code-photo-input').setInputFiles(await originalImage(page))
  await page.getByRole('dialog',{name:'Обрезать фото'}).getByRole('button',{name:'Без обрезки',exact:true}).click()
  await expect(vision.getByText(/Не все модели доступны/)).toBeVisible({timeout:90000})
  await expect(vision.getByText(/Размер ONNX-файла/)).toBeVisible()
  expect(attempts).toBe(2)
  await expect.poll(async()=>(await runStats(page)).runs.map(r=>r.mode)).toContain('dishes')
  expect((await runStats(page)).runs.map(r=>r.mode)).not.toContain('products')
  // Explicit manual photo opens the popup itself when inference completes.
  // Wait for that state; the live-camera trigger is not part of this path.
  const popup=scanner.getByRole('region',{name:'Варианты распознавания еды'})
  await expect(popup.getByRole('button',{name:'Пицца',exact:true})).toBeVisible({timeout:90000})
  await expect(popup.getByRole('button',{name:'Яблоко',exact:true})).toHaveCount(0)
  await popup.getByRole('button',{name:'Закрыть варианты'}).click()
  await expect(scanner.getByRole('button',{name:'Загрузить фото'})).toBeVisible()
  // Dismissing the candidate list is not abandoning the uploaded photo.
  await expect(vision.getByText(/Не все модели доступны/)).toBeVisible()
  await vision.getByRole('button',{name:'Варианты распознавания еды'}).click()
  await expect(popup.getByRole('button',{name:'Пицца',exact:true})).toBeVisible()
  await popup.getByRole('button',{name:'Закрыть варианты'}).click()
  expect(attempts).toBe(2)
  await vision.getByRole('button',{name:'Повторить загрузку моделей'}).click()
  await expect.poll(()=>attempts).toBeGreaterThan(2)
  await expect(vision.getByText(/Не все модели доступны/)).toHaveCount(0,{timeout:90000})
  // Retrying the failed model also reuses the already checked manual photo.
  await expect.poll(async()=>(await runStats(page)).runs.map(r=>r.mode)).toContain('products')
  await expect(popup.getByRole('button',{name:'Яблоко',exact:true})).toBeVisible({timeout:90000})
  const pizza=popup.locator('[data-testid="food-candidate"][data-candidate-id="pizza"]')
  await expect(pizza).toContainText('Детектор продуктов')
  await expect(pizza).toContainText('Модель блюд')
  if(cameraAvailable){
   expect(await cameraStats(page)).toEqual({attempts:1,stops:0})
   await popup.getByRole('button',{name:'Закрыть варианты'}).click()
   await switchScene(page,'fiscal-qr.svg')
   await expect(scanner.getByRole('button',{name:'Добавить позиции чека'})).toBeVisible({timeout:20000})
   expect(await cameraStats(page)).toEqual({attempts:1,stops:0})
  }
  expect(await counts(page)).toEqual(before)
 })
})

test('confirmed apple ingredient offers eat and buy; selection and cancellation never write, explicit records preserve stock semantics',async({page})=>{
 test.setTimeout(150000)
 await denyCamera(page);await unionReplyFixture(page);await page.goto('./')
 const before=await counts(page),scanner=await open(page)
 await expect(scanner.getByTestId('scanner-error')).toContainText('Камера недоступна')
 await scanner.getByTestId('scanner-code-photo-input').setInputFiles(await originalImage(page))
 await page.getByRole('dialog',{name:'Обрезать фото'}).getByRole('button',{name:'Без обрезки',exact:true}).click()
 const popup=scanner.getByRole('region',{name:'Варианты распознавания еды'})
 await expect(popup.getByRole('button',{name:'Яблоко',exact:true})).toBeVisible({timeout:90000})
 await popup.getByRole('button',{name:'Яблоко',exact:true}).click()
 await popup.getByRole('button',{name:'Ингредиент: Яблоки',exact:true}).click()
 expect(await counts(page)).toEqual(before)
 await popup.getByRole('button',{name:'Съесть',exact:true}).click()
 const eat=page.getByRole('dialog',{name:'Съесть сейчас',exact:true})
 await expect(eat.getByLabel(/^Количество/)).toHaveValue('')
 await expect(eat).toContainText('Яблоки · Без марки')
 await eat.getByRole('button',{name:'Отмена',exact:true}).click()
 const selected=scanner.getByRole('region',{name:'Выбранный ингредиент'})
 await expect(selected).toBeVisible();expect(await counts(page)).toEqual(before)
 await selected.getByRole('button',{name:'Купить',exact:true}).click()
 const buy=page.getByRole('dialog',{name:'Добавить покупку',exact:true})
 await expect(buy.getByLabel(/^Количество/)).toHaveValue('')
 await buy.getByLabel(/^Количество/).fill('300')
 expect(await counts(page)).toEqual(before)
 await buy.getByRole('button',{name:'Подтвердить покупку'}).click()
 await expect(selected).toBeVisible()
 expect(await counts(page)).toEqual({...before,products:before.products!+1,stockLots:before.stockLots!+1,stockOperations:before.stockOperations!+1})
 await selected.getByRole('button',{name:'Съесть',exact:true}).click()
 await eat.getByLabel(/^Количество/).fill('125')
 await expect(eat.getByRole('region',{name:'КБЖУ выбранного количества'})).toBeVisible()
 await eat.getByRole('button',{name:'Записать в дневник'}).click()
 await expect(selected).toBeVisible()
 expect(await counts(page)).toEqual({...before,products:before.products!+1,stockLots:before.stockLots!+1,stockOperations:before.stockOperations!+1,mealPlans:before.mealPlans!+1})
 await page.reload()
 const rows=await page.evaluate(()=>new Promise<Record<string,unknown[]>>((resolve,reject)=>{
  const r=indexedDB.open('more-food');r.onerror=()=>reject(r.error)
  r.onsuccess=()=>{const db=r.result,keys=['products','stockLots','stockOperations','mealPlans'],tx=db.transaction(keys,'readonly'),requests=keys.map(k=>tx.objectStore(k).getAll());tx.oncomplete=()=>{db.close();resolve(Object.fromEntries(keys.map((k,i)=>[k,requests[i]!.result])))};tx.onerror=()=>reject(tx.error)}
 }))
 const generic=rows.products!.find(p=>(p as {id:string}).id==='generic-ingredient:seed:apple')
 expect(generic).toMatchObject({ingredientId:'seed:apple',name:'Яблоки · Без марки',purchaseMode:'loose',packageUnit:'g'})
 for(const field of ['gtin14','brand','packageQty','nutrition'])expect(generic).not.toHaveProperty(field)
 expect(rows.stockLots).toContainEqual(expect.objectContaining({productId:'generic-ingredient:seed:apple',initialQty:300000,remainingQty:300000,unit:'g'}))
 expect(rows.mealPlans).toContainEqual(expect.objectContaining({fromOutsideStock:true,status:'cooked',snapshot:expect.objectContaining({items:[expect.objectContaining({ingredientId:'seed:apple',productId:'generic-ingredient:seed:apple',normalizedQty:125000,normalizedUnit:'g'})]})}))
})

test('live camera keeps automatic inference with stalled video callbacks only when playback proves new frames',async({page})=>{
 test.setTimeout(150000)
 await liveCamera(page);await unionReplyFixture(page)
 // Real canvas stream and barcode worker, with the frame-event delivery
 // failure simulated. The genuine video playback count still advances.
 await page.addInitScript(()=>Object.defineProperty(HTMLVideoElement.prototype,'requestVideoFrameCallback',{configurable:true,value:()=>1}))
 await page.goto('./')
 const before=await counts(page),scanner=await open(page)
 await expect(scanner.getByTestId('food-candidates-trigger')).toBeVisible({timeout:90000})
 const stats=await runStats(page)
 expect(stats.runs.length).toBeGreaterThanOrEqual(2);expect(stats.maxConcurrent).toBe(1)
 expect(await cameraStats(page)).toEqual({attempts:1,stops:0})
 await switchScene(page,'fiscal-qr.svg')
 await expect(scanner.getByRole('button',{name:'Добавить позиции чека'})).toBeVisible({timeout:20000})
 expect(await cameraStats(page)).toEqual({attempts:1,stops:0})
 expect(await counts(page)).toEqual(before)
})

test('selected millilitre ingredient offers drink and never guesses mass or creates data on cancel',async({page})=>{
 await denyCamera(page);await unionReplyFixture(page);await page.goto('./')
 const before=await counts(page),scanner=await open(page)
 await scanner.getByTestId('scanner-code-photo-input').setInputFiles(await originalImage(page))
 await page.getByRole('dialog',{name:'Обрезать фото'}).getByRole('button',{name:'Без обрезки',exact:true}).click()
 const popup=scanner.getByRole('region',{name:'Варианты распознавания еды'})
 const search=popup.getByRole('searchbox',{name:'Поиск в своём каталоге'})
 await search.fill('Вода');await popup.getByRole('button',{name:'Очистить поиск',exact:true}).click()
 await expect(search).toHaveValue('');await expect(search).toBeFocused();await search.fill('Вода')
 await popup.getByRole('button',{name:'Ингредиент: Вода',exact:true}).click()
 await expect(popup.getByRole('button',{name:'Съесть',exact:true})).toHaveCount(0)
 await popup.getByRole('button',{name:'Выпить',exact:true}).click()
 const drink=page.getByRole('dialog',{name:'Выпить сейчас',exact:true})
 await expect(drink.getByLabel('Количество, мл')).toHaveValue('')
 expect(await counts(page)).toEqual(before)
 await drink.getByRole('button',{name:'Отмена',exact:true}).click()
 await expect(scanner.getByRole('region',{name:'Выбранный ингредиент'}).getByRole('button',{name:'Выпить',exact:true})).toBeVisible()
 expect(await counts(page)).toEqual(before)
})

test('uploaded photo cancellation restores automatic live decoding on same camera',async({page})=>{
 test.setTimeout(150000)
 await liveCamera(page);await unionReplyFixture(page)
 await page.route('**/food-vision/products.onnx',async route=>{
  await new Promise(resolve=>setTimeout(resolve,2200));await route.continue().catch(()=>{})
 })
 await page.goto('./')
 const scanner=await open(page),before=await counts(page),preview=scanner.getByTestId('scanner-preview')
 await expect(preview).toHaveAttribute('data-scanning','true')
 await scanner.getByTestId('scanner-code-photo-input').setInputFiles(await originalImage(page))
 await page.getByRole('dialog',{name:'Обрезать фото'}).getByRole('button',{name:'Без обрезки',exact:true}).click()
 const cancel=scanner.getByRole('button',{name:'Отменить распознавание еды'})
 await expect(cancel).toBeVisible({timeout:20000})
 await cancel.click()
 await expect(preview).toHaveAttribute('data-scanning','true')
 expect(await cameraStats(page)).toEqual({attempts:1,stops:0})
 await switchScene(page,'fiscal-qr.svg')
 await expect(scanner.getByRole('button',{name:'Добавить позиции чека'})).toBeVisible({timeout:20000})
 await expect(preview).toHaveAttribute('data-scanning','false')
 expect(await counts(page)).toEqual(before)
})

test('crop cancels live inference and keeps the same camera; Escape resets the next editor',async({page})=>{
 test.setTimeout(150000)
 await liveCamera(page);await unionReplyFixture(page)
 await page.route('**/food-vision/products.onnx',async route=>{
  await new Promise(resolve=>setTimeout(resolve,3000));await route.continue().catch(()=>{})
 })
 await page.goto('./')
 const pendingModel=page.waitForRequest('**/food-vision/products.onnx')
 const scanner=await open(page),preview=scanner.getByTestId('scanner-preview')
 await expect(preview).toHaveAttribute('data-scanning','true')
 await pendingModel
 await scanner.getByTestId('scanner-code-photo-input').setInputFiles(await originalImage(page))
 const crop=page.getByRole('dialog',{name:'Обрезать фото'})
 await expect(crop.getByRole('img')).toBeVisible()
 await expect(preview).toHaveAttribute('data-scanning','false')
 await crop.getByRole('slider',{name:'Слева обрезка, %'}).fill('20')
 await crop.getByRole('button',{name:'Повернуть результат 90°'}).click()
 await crop.getByRole('button',{name:'Сбросить'}).click()
 await expect(crop.getByRole('slider',{name:'Слева обрезка, %'})).toHaveValue('0')
 await expect(scanner.getByTestId('food-candidates-popup')).toHaveCount(0)
 expect(await cameraStats(page)).toEqual({attempts:1,stops:0})
 const url=await crop.getByRole('img').getAttribute('src')
 await page.keyboard.press('Escape')
 await expect(crop).toHaveCount(0)
 await expect(preview).toHaveAttribute('data-scanning','true')
 await expect(scanner.getByTestId('food-candidates-trigger')).toBeVisible({timeout:100000})
 await switchScene(page,'fiscal-qr.svg')
 await expect(scanner.getByRole('button',{name:'Добавить позиции чека'})).toBeVisible({timeout:20000})
 expect(await cameraStats(page)).toEqual({attempts:1,stops:0})
 expect(await page.evaluate(async url=>{try{await fetch(url!);return true}catch{return false}},url)).toBe(false)
})
