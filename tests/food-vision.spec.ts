import {expect,test,type Page} from '@playwright/test'
import {fileURLToPath} from 'node:url'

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
async function counts(page:Page){
 return page.evaluate(()=>new Promise<number[]>((resolve,reject)=>{
  const r=indexedDB.open('more-food')
  r.onerror=()=>reject(r.error)
  r.onsuccess=()=>{
   const db=r.result,keys=['products','stockLots','stockOperations','mealPlans'],tx=db.transaction(keys,'readonly')
   const values=keys.map(k=>tx.objectStore(k).count())
   tx.oncomplete=()=>{db.close();resolve(values.map(v=>v.result))}
   tx.onerror=()=>reject(tx.error)
  }
 }))
}
test('opt-in product mode runs the real local detector, no eager assets or writes, warmed offline works',async({page,context})=>{
 test.setTimeout(150000)
 const requested:string[]=[],external:string[]=[]
 context.on('request',r=>{requested.push(r.url());if(['http:','https:'].includes(new URL(r.url()).protocol)&&!r.url().startsWith('http://127.0.0.1:'))external.push(r.url())})
 await page.addInitScript(()=>{
  Object.defineProperty(navigator.mediaDevices,'getUserMedia',{value:async()=>{throw new DOMException('No permission','NotAllowedError')}})
 })
 await page.goto('./')
 await expect(page.getByTestId('pwa-status')).toContainText('Офлайн-доступ готов',{timeout:45000})
 await expect.poll(()=>page.evaluate(()=>!!navigator.serviceWorker.controller)).toBe(true)
 expect(requested.filter(u=>new URL(u).pathname.startsWith('/food-vision/'))).toEqual([])
 const before=await counts(page)
 let scanner=await open(page)
 expect(requested.filter(u=>new URL(u).pathname.startsWith('/food-vision/'))).toEqual([])
 await scanner.getByRole('button',{name:'Еда (эксперимент)'}).click()
 let vision=scanner.getByRole('region',{name:'Распознавание еды'})
 await expect(vision.getByText('Модель готова.')).toBeVisible({timeout:45000})
 expect(requested.some(u=>new URL(u).pathname.endsWith('/food-vision/products.onnx'))).toBe(true)
 expect(requested.some(u=>new URL(u).pathname.endsWith('/food-vision/model.onnx'))).toBe(false)
 const image=await originalImage(page)
 await vision.locator('input[type=file]').setInputFiles(image)
 await expect(vision.getByText(/Не удалось уверенно распознать еду/)).toBeVisible({timeout:90000})
 expect(await counts(page)).toEqual(before)
 expect(external).toEqual([])
 // Real model was executed; synthetic geometric pixels do not establish label accuracy.
 await scanner.getByRole('button',{name:'Закрыть сканер'}).click()
 await context.setOffline(true)
 await page.reload()
 scanner=await open(page)
 await scanner.getByRole('button',{name:'Еда (эксперимент)'}).click()
 vision=scanner.getByRole('region',{name:'Распознавание еды'})
 await expect(vision.getByText('Модель готова.')).toBeVisible({timeout:45000})
 await vision.locator('input[type=file]').setInputFiles(image)
 await expect(vision.getByText(/Не удалось уверенно распознать еду/)).toBeVisible({timeout:90000})
 expect(await counts(page)).toEqual(before)
 expect(external).toEqual([])
})
test('same live camera supports explicit food capture and unsupported QR blocks food inference',async({page})=>{
 test.setTimeout(120000)
 await page.addInitScript(()=>{
  let attempts=0,stops=0
  Object.defineProperty(window,'visionCameraCounts',{value:()=>({attempts,stops})})
  Object.defineProperty(navigator.mediaDevices,'enumerateDevices',{value:async()=>[]})
  Object.defineProperty(navigator.mediaDevices,'getUserMedia',{value:async()=>{
   attempts++
   const canvas=document.createElement('canvas');canvas.width=400;canvas.height=300
   const p=canvas.getContext('2d')!;p.fillStyle='#f5e9cf';p.fillRect(0,0,400,300)
   p.fillStyle='#936442';p.beginPath();p.arc(200,150,85,0,2*Math.PI);p.fill()
   const stream=canvas.captureStream(12)
   const timer=setInterval(()=>{p.fillStyle='#936442';p.fillRect(200,150,1,1)},70)
   const track=stream.getVideoTracks()[0]!,originalStop=track.stop.bind(track)
   track.stop=()=>{stops++;clearInterval(timer);originalStop()}
   return stream
  }})
 })
 await page.goto('./')
 const scanner=await open(page)
 await expect(scanner.getByRole('button',{name:'Остановить камеру'})).toBeVisible()
 await scanner.getByRole('button',{name:'Еда (эксперимент)'}).click()
 const vision=scanner.getByRole('region',{name:'Распознавание еды'})
 await expect(vision.getByText('Модель готова.')).toBeVisible({timeout:45000})
 await expect(vision.getByRole('button',{name:'Распознать кадр камеры'})).toBeEnabled()
 const before=await counts(page)
 await vision.getByRole('button',{name:'Распознать кадр камеры'}).click()
 await expect(vision.getByText(/Не удалось уверенно распознать еду/)).toBeVisible({timeout:90000})
 const camera=await page.evaluate(()=>Reflect.get(window,'visionCameraCounts')())
 expect(camera).toEqual({attempts:1,stops:1})
 await vision.locator('input[type=file]').setInputFiles(fileURLToPath(new URL('./fixtures/scanner/plain-qr.png',import.meta.url)))
 await expect(vision.getByRole('alert')).toContainText('неподдерживаемый или повреждённый код',{timeout:20000})
 await expect(vision.getByText('Возможные варианты',{exact:true})).toHaveCount(0)
 expect(await counts(page)).toEqual(before)
})
test.describe('without service worker',()=>{
 test.use({serviceWorkers:'block'})
 test('cancel a delayed model request and retry; code scanner remains accessible',async({page,context})=>{
 test.setTimeout(90000)
 await page.goto('./')
 await page.route('**/food-vision/products.onnx',async route=>{
  await new Promise(resolve=>setTimeout(resolve,1800))
  await route.continue().catch(()=>{})
 })
 const scanner=await open(page)
 await scanner.getByRole('button',{name:'Еда (эксперимент)'}).click()
 let vision=scanner.getByRole('region',{name:'Распознавание еды'})
 await expect(vision.getByRole('progressbar')).toBeVisible()
 await vision.getByRole('button',{name:'Отменить распознавание'}).click()
 await expect(vision.getByRole('button',{name:/Загрузить модель/})).toBeEnabled()
 await expect(vision.getByRole('progressbar')).toHaveCount(0)
 await scanner.getByRole('button',{name:'Вернуться к кодам'}).click()
 await expect(scanner.getByRole('button',{name:'Загрузить фото кода'})).toBeVisible()
 await context.setOffline(false)
 await scanner.getByRole('button',{name:'Еда (эксперимент)'}).click()
 vision=scanner.getByRole('region',{name:'Распознавание еды'})
 await expect(vision.getByText('Модель готова.')).toBeVisible({timeout:45000})
})

 test('corrupt model cannot initialize and barcode path stays usable',async({page})=>{
  test.setTimeout(60000)
  let attempts=0
  await page.route('**/food-vision/products.onnx',async route=>{attempts++;await route.fulfill({body:'not the pinned model',contentType:'application/octet-stream'})})
  await page.goto('./')
  const scanner=await open(page)
  await scanner.getByRole('button',{name:'Еда (эксперимент)'}).click()
  const vision=scanner.getByRole('region',{name:'Распознавание еды'})
  await expect(vision.getByRole('alert')).toContainText('Размер ONNX-файла')
  expect(attempts).toBe(2)
  await expect(vision.getByRole('button',{name:'Выбрать фото еды'})).toBeDisabled()
  await scanner.getByRole('button',{name:'Вернуться к кодам'}).click()
  await expect(scanner.getByRole('button',{name:'Загрузить фото кода'})).toBeVisible()
 })

})

test('switches explicitly between independent product and dish models, rejects synthetic non-food and never writes',async({page,context})=>{
 test.setTimeout(150000)
 const models:string[]=[]
 context.on('request',r=>{if(r.url().endsWith('.onnx'))models.push(r.url())})
 await page.addInitScript(()=>Object.defineProperty(navigator.mediaDevices,'getUserMedia',{value:async()=>{throw new DOMException('No permission','NotAllowedError')}}))
 await page.goto('./')
 const before=await counts(page),scanner=await open(page)
 await scanner.getByRole('button',{name:'Еда (эксперимент)'}).click()
 const vision=scanner.getByRole('region',{name:'Распознавание еды'})
 await expect(vision.getByRole('button',{name:'Продукты',exact:true})).toHaveAttribute('aria-pressed','true')
 await expect(vision.getByText('Модель готова.')).toBeVisible({timeout:45000})
 await vision.getByRole('button',{name:'Блюда',exact:true}).click()
 await expect(vision.getByRole('button',{name:'Блюда',exact:true})).toHaveAttribute('aria-pressed','true')
 await expect(vision.getByText('Модель готова.')).toBeVisible({timeout:45000})
 const image=await originalImage(page)
 await vision.locator('input[type=file]').setInputFiles(image)
 await expect(vision.getByText(/Не удалось уверенно распознать еду/)).toBeVisible({timeout:90000})
 await vision.getByRole('button',{name:'Продукты',exact:true}).click()
 await expect(vision.getByText('Модель готова.')).toBeVisible({timeout:45000})
 await vision.locator('input[type=file]').setInputFiles(image)
 await expect(vision.getByText(/Не удалось уверенно распознать еду/)).toBeVisible({timeout:90000})
 expect(models.some(url=>url.endsWith('/products.onnx'))).toBe(true)
 expect(models.some(url=>url.endsWith('/model.onnx'))).toBe(true)
 expect(await counts(page)).toEqual(before)
})
