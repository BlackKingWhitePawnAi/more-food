import {productMenuAction} from './product-menu-helper'
import {discardChangedDraft} from './question-helper'
import { scanProductBarcode,presentBarcode} from './barcode-camera-helper'
import {expect,test,type Page,type Route} from '@playwright/test'
import {readFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {chooseIngredient} from './search-select-helper'

const gtin='4006381333931'
const imageUrl='https://images.openfoodfacts.org/images/products/400/638/133/3931/front_ru.1.400.png'
const imageBytes=readFileSync(fileURLToPath(new URL('./fixtures/scanner/gs1.png',import.meta.url)))
const cors={'access-control-allow-origin':'*','access-control-allow-headers':'X-User-Agent, Accept','access-control-allow-methods':'GET, OPTIONS'}

async function data(page:Page){
  return page.evaluate(()=>new Promise<{products:Array<{photoId?:string}>,photos:Array<Record<string,unknown>>,stockLots:number,stockOperations:number}>((resolve,reject)=>{
    const open=indexedDB.open('more-food');open.onerror=()=>reject(open.error)
    open.onsuccess=()=>{
      const db=open.result
      const transaction=db.transaction(['products','photos','stockLots','stockOperations'],'readonly')
      const products=transaction.objectStore('products').getAll(),photos=transaction.objectStore('photos').getAll()
      const lots=transaction.objectStore('stockLots').count(),operations=transaction.objectStore('stockOperations').count()
      transaction.oncomplete=()=>{db.close();resolve({products:products.result,photos:photos.result,stockLots:lots.result,stockOperations:operations.result})}
      transaction.onerror=()=>{db.close();reject(transaction.error)}
    }
  }))
}

async function mockOff(page:Page,image:'ok'|'fail'|'missing'|'corrupt'='ok'){
  let imageRequests=0,requestCount=0
  await page.route('https://world.openfoodfacts.org/api/v3.6/product/**',async route=>{
    if(route.request().method()==='OPTIONS')return route.fulfill({status:204,headers:cors})
    requestCount++
    await route.fulfill({status:200,headers:cors,contentType:'application/json',body:JSON.stringify({
      status:'success',result:{id:'product_found'},product:{
        code:gtin,product_name_ru:'Фото тест OFF',quantity:'500 г',product_quantity:500,product_quantity_unit:'g',
        ...(image==='missing'?{}:{image_front_url:imageUrl}),
      }
    })})
  })
  await page.route(imageUrl,async(route:Route)=>{
    imageRequests++
    await route.fulfill({status:image==='fail'?404:200,headers:cors,contentType:image==='fail'?'text/plain':'image/png',body:image==='fail'?'missing':image==='corrupt'?imageBytes.subarray(0,33):imageBytes})
  })
  return {get images(){return imageRequests},get requests(){return requestCount}}
}

async function openDraft(page:Page){
  await page.goto('./')
  await page.getByTestId('pwa-status').waitFor()
  await page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name:'Продукты',exact:true}).click()
  const screen=page.getByRole('region',{name:'Каталог продуктов'})
  await presentBarcode(page,gtin)
  await screen.getByRole('button',{name:'Сканировать товар',exact:true}).click()
  const scanner=page.getByRole('dialog',{name:'Сканировать товар'})
  await expect(scanner.getByRole('region',{name:'Результат сканирования'})).toBeVisible({timeout:20000})
  await scanner.getByRole('button',{name:'Найти в Open Food Facts'}).click()
  const draft=scanner.getByRole('region',{name:'Черновик Open Food Facts'})
  await draft.getByRole('checkbox').check()
  await draft.getByRole('button',{name:'Открыть черновик с данными OFF'}).click()
  const form=screen.locator('form')
  await chooseIngredient(form,'Ингредиент','Гречневая крупа сухая')
  return {screen,form,photo:form.getByRole('region',{name:'Фото из Open Food Facts'})}
}

test('OFF photo is requested and selected explicitly, stored locally with credit and reused offline',async({page,context},testInfo)=>{
  await page.addInitScript(()=>{
    const create=URL.createObjectURL,revoke=URL.revokeObjectURL
    const history:{created:string[],revoked:string[]}={created:[],revoked:[]}
    Object.defineProperty(window,'testBlobUrls',{value:history})
    URL.createObjectURL=(blob)=>{const url=create(blob);history.created.push(url);return url}
    URL.revokeObjectURL=(url)=>{history.revoked.push(url);return revoke(url)}
  })
  const mock=await mockOff(page)
  const {screen,form,photo}=await openDraft(page)
  expect(mock.requests).toBe(1);expect(mock.images).toBe(0)
  const before=await data(page)
  expect(before.products).toHaveLength(0);expect(before.photos).toHaveLength(0)
  await photo.getByRole('button',{name:'Загрузить фото OFF'}).click()
  let preview=photo.getByRole('img',{name:'Предпросмотр фотографии товара Open Food Facts'})
  await expect(preview).toHaveAttribute('src',/^blob:/)
  await expect.poll(()=>preview.evaluate((img:HTMLImageElement)=>img.naturalWidth)).toBeGreaterThan(0)
  expect(mock.images).toBe(1)
  expect(await data(page)).toEqual(before)
  const url=await preview.getAttribute('src')
  await photo.getByRole('button',{name:'Не использовать фото OFF'}).click()
  await expect(preview).toHaveCount(0)
  expect(await page.evaluate(value=>(window as Window&{testBlobUrls?:{revoked:string[]}}).testBlobUrls?.revoked.includes(value!),url)).toBe(true)
  await photo.getByRole('button',{name:'Загрузить фото OFF'}).click()
  preview=photo.getByRole('img',{name:'Предпросмотр фотографии товара Open Food Facts'})
  await expect(preview).toHaveAttribute('src',/^blob:/)
  await photo.getByRole('button',{name:'Использовать фото OFF',exact:true}).click()
  await expect(photo.getByText('Фото выбрано и будет сохранено вместе с товаром.',{exact:true})).toBeVisible()
  expect(await data(page)).toEqual(before)
  await photo.screenshot({path:testInfo.outputPath('off-photo-preview.png')})
  await form.getByRole('button',{name:'Сохранить',exact:true}).click()
  const card=screen.getByRole('listitem').filter({hasText:'Фото тест OFF'})
  await expect(card.getByRole('img',{name:'Фото товара'})).toHaveAttribute('src',/^blob:/)
  await expect(card.getByRole('link',{name:'Open Food Facts contributors'})).toHaveAttribute('href','https://world.openfoodfacts.org/product/'+gtin)
  await expect(card.getByRole('link',{name:'CC BY-SA 3.0'})).toBeVisible()
  await expect(card.getByRole('link',{name:'Оригинал фото'})).toHaveAttribute('href',imageUrl)
  const saved=await data(page)
  expect(saved.photos).toHaveLength(1);expect(saved.products).toHaveLength(1)
  expect(saved.photos[0]).toMatchObject({source:'off',sourceId:gtin,sourceUrl:imageUrl,productSourceUrl:'https://world.openfoodfacts.org/product/'+gtin,license:'CC BY-SA 3.0',attribution:'Open Food Facts contributors',mimeType:'image/png',retrievedAt:expect.any(String)})
  expect(saved.products[0]?.photoId).toBe(saved.photos[0]?.id)
  expect(saved.stockLots).toBe(before.stockLots);expect(saved.stockOperations).toBe(before.stockOperations)
  await expect(page.getByTestId('pwa-status')).toContainText('Офлайн-доступ готов')
  await context.setOffline(true)
  await page.reload()
  await page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name:'Продукты',exact:true}).click()
  await screen.getByRole('button',{name:/^Товары/}).click()
  await expect(card.getByRole('img',{name:'Фото товара'})).toHaveAttribute('src',/^blob:/)
  await expect.poll(()=>card.getByRole('img',{name:'Фото товара'}).evaluate((img:HTMLImageElement)=>img.naturalWidth)).toBeGreaterThan(0)
  await expect(card.getByRole('link',{name:'CC BY-SA 3.0'})).toBeVisible()
  expect(mock.images).toBe(2)
  // Replacing a saved OFF image uses a new local blob, deleting old attribution
  // only after the product transaction commits.
  await context.setOffline(false)
  await productMenuAction(card,'Изменить')
  await screen.locator('form').getByLabel('Фото этикетки (до 10 МБ)').setInputFiles({name:'replacement.png',mimeType:'image/png',buffer:imageBytes})
  await screen.locator('form').getByRole('button',{name:'Сохранить',exact:true}).click()
  await expect(card.getByRole('link',{name:'CC BY-SA 3.0'})).toHaveCount(0)
  const replaced=await data(page)
  expect(replaced.photos).toHaveLength(1)
  expect(replaced.photos[0]).toMatchObject({source:'manual'})
  expect(replaced.photos[0]?.id).not.toBe(saved.photos[0]?.id)
  expect(replaced.photos[0]).not.toHaveProperty('sourceUrl')
})

test('manual replacement of selected OFF photo takes precedence and clears image attribution',async({page})=>{
  const mock=await mockOff(page)
  const {screen,form,photo}=await openDraft(page)
  await photo.getByRole('button',{name:'Загрузить фото OFF'}).click()
  await photo.getByRole('button',{name:'Использовать фото OFF',exact:true}).click()
  await form.getByLabel('Фото этикетки (до 10 МБ)').setInputFiles({name:'manual.png',mimeType:'image/png',buffer:imageBytes})
  await expect(photo.getByRole('button',{name:'Использовать фото OFF',exact:true})).toBeDisabled()
  await form.getByRole('button',{name:'Убрать выбранное фото'}).click()
  await expect(photo.getByRole('button',{name:'Использовать фото OFF',exact:true})).toBeEnabled()
  await photo.getByRole('button',{name:'Использовать фото OFF',exact:true}).click()
  await form.getByLabel('Фото этикетки (до 10 МБ)').setInputFiles({name:'manual.png',mimeType:'image/png',buffer:imageBytes})
  expect((await data(page)).photos).toHaveLength(0)
  await form.getByRole('button',{name:'Сохранить',exact:true}).click()
  const card=screen.getByRole('listitem').filter({hasText:'Фото тест OFF'})
  await expect(card.getByRole('img',{name:'Фото товара'})).toHaveAttribute('src',/^blob:/)
  await expect(card.getByRole('link',{name:'CC BY-SA 3.0'})).toHaveCount(0)
  const saved=await data(page)
  expect(saved.photos).toHaveLength(1)
  expect(saved.photos[0]).toMatchObject({source:'manual'})
  expect(saved.photos[0]).not.toHaveProperty('sourceUrl')
  expect(saved.photos[0]).not.toHaveProperty('productSourceUrl')
  expect(saved.photos[0]).not.toHaveProperty('attribution')
  expect(mock.images).toBe(1)
})

test('failed or unselected OFF image never blocks saving a product without a photo',async({page})=>{
  const mock=await mockOff(page,'fail')
  const {screen,form,photo}=await openDraft(page)
  await photo.getByRole('button',{name:'Загрузить фото OFF'}).click()
  await expect(photo.getByText(/Фото Open Food Facts недоступно/)).toBeVisible()
  await expect(photo.getByRole('img')).toHaveCount(0)
  expect((await data(page)).photos).toHaveLength(0)
  await form.getByRole('button',{name:'Сохранить',exact:true}).click()
  await expect(screen.getByRole('listitem').filter({hasText:'Фото тест OFF'})).toBeVisible()
  expect((await data(page)).photos).toHaveLength(0)
  expect(mock.images).toBe(1)
})

test('preview alone does not attach an OFF image',async({page})=>{
  const mock=await mockOff(page)
  const {screen,form,photo}=await openDraft(page)
  await photo.getByRole('button',{name:'Загрузить фото OFF'}).click()
  await expect(photo.getByRole('button',{name:'Использовать фото OFF',exact:true})).toBeEnabled()
  await form.getByRole('button',{name:'Сохранить',exact:true}).click()
  await expect(screen.getByRole('listitem').filter({hasText:'Фото тест OFF'})).toBeVisible()
  expect((await data(page)).photos).toHaveLength(0)
  expect(mock.images).toBe(1)
})

test('image decoder failure leaves no selectable or saved photo',async({page})=>{
  await mockOff(page,'corrupt')
  const {screen,form,photo}=await openDraft(page)
  await photo.getByRole('button',{name:'Загрузить фото OFF'}).click()
  await expect(photo.getByText(/Фото не удалось открыть/)).toBeVisible()
  await expect(photo.getByRole('button',{name:'Использовать фото OFF',exact:true})).toHaveCount(0)
  await form.getByRole('button',{name:'Сохранить',exact:true}).click()
  await expect(screen.getByRole('listitem').filter({hasText:'Фото тест OFF'})).toBeVisible()
  expect((await data(page)).photos).toHaveLength(0)
})

test('closing an unsaved image preview revokes its object URL and writes nothing',async({page})=>{
  await page.addInitScript(()=>{
    const revoke=URL.revokeObjectURL
    const history:string[]=[]
    Object.defineProperty(window,'testRevokedPhotoUrls',{value:history})
    URL.revokeObjectURL=(url)=>{history.push(url);revoke(url)}
  })
  await mockOff(page)
  const {form,photo}=await openDraft(page)
  const before=await data(page)
  await photo.getByRole('button',{name:'Загрузить фото OFF'}).click()
  const preview=photo.getByRole('img',{name:'Предпросмотр фотографии товара Open Food Facts'})
  await expect(preview).toHaveAttribute('src',/^blob:/)
  const url=await preview.getAttribute('src')
  await photo.getByRole('button',{name:'Использовать фото OFF',exact:true}).click()
  await form.getByRole('button',{name:'Отмена',exact:true}).click();await discardChangedDraft(page)
  await expect(form).toHaveCount(0)
  expect(await data(page)).toEqual(before)
  expect(await page.evaluate(value=>(window as Window&{testRevokedPhotoUrls?:string[]}).testRevokedPhotoUrls?.includes(value!),url)).toBe(true)
})

test('missing OFF image allows local photo without an image network request',async({page})=>{
  const mock=await mockOff(page,'missing')
  const {form,photo}=await openDraft(page)
  await expect(photo.getByText(/В Open Food Facts нет доступного фото/)).toBeVisible()
  await expect(photo.getByRole('button',{name:'Загрузить фото OFF'})).toHaveCount(0)
  await expect(form.getByLabel('Фото этикетки (до 10 МБ)')).toBeVisible()
  expect(mock.images).toBe(0)
})

test('OFF image alone requires acknowledgement when user corrects GTIN',async({page})=>{
  await mockOff(page)
  const {screen,form,photo}=await openDraft(page)
  // All imported data fields are replaced manually; image is the only OFF data retained.
  await form.getByLabel('Название',{exact:true}).fill('Исправлено вручную')
  await form.getByLabel('Размер упаковки',{exact:true}).fill('600')
  await scanProductBarcode(page,'4607047610733',form)
  await photo.getByRole('button',{name:'Загрузить фото OFF'}).click()
  await photo.getByRole('button',{name:'Использовать фото OFF',exact:true}).click()
  const acknowledgement=form.getByLabel('Я проверил товар и подтверждаю новый GTIN для оставшихся данных OFF.')
  await expect(acknowledgement).toBeVisible()
  await form.getByRole('button',{name:'Сохранить',exact:true}).click()
  await expect(page.getByRole('alert')).toContainText('Подтвердите новый GTIN')
  expect((await data(page)).photos).toHaveLength(0)
  await acknowledgement.check()
  await form.getByRole('button',{name:'Сохранить',exact:true}).click()
  const card=screen.getByRole('listitem').filter({hasText:'Исправлено вручную'})
  await expect(card.getByRole('link',{name:'Оригинал фото'})).toHaveAttribute('href',imageUrl)
  expect((await data(page)).photos[0]).toMatchObject({sourceId:gtin,productSourceUrl:'https://world.openfoodfacts.org/product/'+gtin})
})

test('OCR review does not replace selected OFF image without explicit photo choice',async({page})=>{
  await mockOff(page)
  const {screen,form,photo}=await openDraft(page)
  await photo.getByRole('button',{name:'Загрузить фото OFF'}).click()
  await photo.getByRole('button',{name:'Использовать фото OFF',exact:true}).click()
  await form.getByRole('button',{name:'Прочитать этикетку по фото'}).click()
  const review=screen.getByRole('region',{name:'Прочитать этикетку'})
  const picker=page.waitForEvent('filechooser')
  await review.getByRole('group',{name:'Лицевая сторона'}).getByRole('button',{name:'Выбрать файл'}).click()
  await (await picker).setFiles({name:'label.png',mimeType:'image/png',buffer:imageBytes})
  await page.getByRole('dialog',{name:'Обрезать фото'}).getByRole('button',{name:'Без обрезки',exact:true}).click()
  await expect(review.getByRole('group',{name:'Лицевая сторона',exact:true}).getByRole('img')).toBeVisible()
  await review.getByLabel('Текст лицевой стороны').fill('Наименование: Фото тест OFF\nМасса нетто: 500 г')
  await review.getByRole('button',{name:'Извлечь поля из текста'}).click()
  await review.getByLabel(/Проверил название/).check()
  await review.getByRole('button',{name:'Подтвердить и открыть карточку товара'}).click()
  const choice=form.getByRole('region',{name:'Выбор фотографии'})
  await expect(choice).toBeVisible()
  await expect(photo.getByText('Фото выбрано и будет сохранено вместе с товаром.',{exact:true})).toBeVisible()
  expect((await data(page)).photos).toHaveLength(0)
  await choice.getByRole('button',{name:'Использовать фото этикетки вместо фото из Open Food Facts'}).click()
  await expect(photo.getByRole('button',{name:'Использовать фото OFF',exact:true})).toBeEnabled()
  await form.getByRole('button',{name:'Сохранить',exact:true}).click()
  const card=screen.getByRole('listitem').filter({hasText:'Фото тест OFF'})
  await expect(card.getByRole('img',{name:'Фото товара'})).toBeVisible()
  await expect(card.getByRole('link',{name:'CC BY-SA 3.0'})).toHaveCount(0)
  expect((await data(page)).photos[0]).toMatchObject({source:'label'})
})
