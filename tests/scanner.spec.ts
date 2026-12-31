import {openNewRecipe} from './recipe-header-helper'
import { presentBarcode } from './barcode-camera-helper'
import { chooseIngredient, ingredientTrigger } from './search-select-helper'
import { expect, test } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const fixture = (name: string) => fileURLToPath(new URL(`./fixtures/scanner/${name}.png`, import.meta.url))
const code = '04006381333931'
const shownCode = '4006381333931'
const scannerName = 'Сканировать товар'

test('camera lookup validates, opens editable local draft, never saves automatically', async ({ page }) => {
  await page.goto('./')
  await page.getByRole('navigation', { name: 'Основная навигация' }).getByRole('button', { name: 'Продукты', exact: true }).click()
  await presentBarcode(page,shownCode)
  await page.getByRole('button', { name: scannerName, exact: true }).click()
  let scanner = page.getByRole('dialog', { name: scannerName })
  await expect(scanner.getByRole('textbox',{name:'Штрихкод'})).toHaveCount(0)
  await expect(scanner.locator('input[type=file]')).toHaveCount(0)
  await expect(scanner.getByRole('region',{name:'Результат сканирования'})).toBeVisible({timeout:20000})
  await expect(scanner.getByRole('region', { name: 'Результат сканирования' })).toContainText('GTIN: '+shownCode)
  await expect(scanner.getByRole('heading', { name: 'Товар не найден в каталоге' })).toBeVisible()
  await scanner.getByRole('button', { name: 'Создать карточку товара' }).click()
  await expect(page.getByRole('group',{name:'Штрихкод GTIN (необязательно)'})).toContainText(shownCode)
  await page.getByRole('button', { name: 'Отмена', exact: true }).click()
  await page.getByRole('button', { name: /^Товары \(/ }).click()
  await expect(page.getByText('Добавьте свою первую товарную карточку.')).toBeVisible()

  await presentBarcode(page,'4006381333931')

  await page.getByRole('button', { name: scannerName, exact: true }).click()
  scanner = page.getByRole('dialog', { name: scannerName })

  await expect(scanner.getByRole('region',{name:'Результат сканирования'})).toBeVisible({timeout:20000})
  await scanner.getByRole('button', { name: 'Создать карточку товара' }).click()
  await chooseIngredient(page,'Ингредиент','Гречневая крупа сухая')
  await page.getByLabel('Название', { exact: true }).fill('Тестовый товар')
  await page.getByLabel('Размер упаковки').fill('500')
  await page.getByRole('button', { name: 'Сохранить', exact: true }).click()
  await expect(page.getByText('Тестовый товар', { exact: true })).toBeVisible()

  await presentBarcode(page,code)

  await page.getByRole('button', { name: scannerName, exact: true }).click()
  scanner = page.getByRole('dialog', { name: scannerName })

  await expect(scanner.getByRole('region',{name:'Результат сканирования'})).toBeVisible({timeout:20000})
  await expect(scanner.getByRole('heading', { name: 'Товар найден', exact: true })).toBeVisible()
  await scanner.getByRole('button', { name: 'Выбрать найденный товар' }).click()
  await expect(page.getByLabel('Название', { exact: true })).toHaveValue('Тестовый товар')
})

test('real local WASM decodes GS1/UPC-E camera frames and ignores QR; no remote requests or serial disclosure', async ({ page }) => {
  const requests: string[] = []
  page.on('request', request => requests.push(request.url()))
  await page.goto('./')
  await page.getByRole('navigation', { name: 'Основная навигация' }).getByRole('button', { name: 'Продукты', exact: true }).click()
  expect(requests.some(url => url.endsWith('.wasm'))).toBe(false)
  await presentBarcode(page,'gs1.png')
  await page.getByRole('button', { name: scannerName, exact: true }).click()
  const scanner = page.getByRole('dialog', { name: scannerName })
  await expect(scanner.getByRole('region',{name:'Результат сканирования'})).toBeVisible({timeout:20000})
  await expect(scanner.getByRole('region', { name: 'Результат сканирования' })).toContainText('GTIN: '+shownCode)
  await expect(scanner).not.toContainText('TESTSERIAL')
  expect(requests.some(url => new URL(url).pathname.endsWith('.wasm'))).toBe(true)
  expect(requests.filter(url => !url.startsWith('http://127.0.0.1:'))).toEqual([])
  while (await scanner.getByRole('button', { name: 'Закрыть уведомление' }).count()) await scanner.getByRole('button', { name: 'Закрыть уведомление' }).first().click()
  await presentBarcode(page,'upce.png',{awaitVideoFrame:true})
  await scanner.getByRole('button', { name: 'Сканировать другой код' }).click()
  await expect(scanner.getByRole('region', { name: 'Результат сканирования' })).toBeVisible({timeout:20000})
  await expect(scanner.getByRole('region', { name: 'Результат сканирования' })).toContainText('GTIN: 042100005264')
  while (await scanner.getByRole('button', { name: 'Закрыть уведомление' }).count()) await scanner.getByRole('button', { name: 'Закрыть уведомление' }).first().click()
  await presentBarcode(page,'plain-qr.png',{awaitVideoFrame:true})
  await scanner.getByRole('button', { name: 'Сканировать другой код' }).click()
  await expect(scanner.getByTestId('scanner-reticle')).toBeVisible()
  await page.waitForTimeout(1200)
  await expect(scanner.getByRole('region', { name: 'Результат сканирования' })).not.toBeVisible()
  expect(requests.filter(url => !url.startsWith('http://127.0.0.1:'))).toEqual([])
})

test('camera denial allows retry and a fake camera stream keeps preview after one accepted code', async ({ page }) => {
  const image = `data:image/png;base64,${readFileSync(fixture('ean13')).toString('base64')}`
  await page.addInitScript(async ({ imageUrl }) => {
    const state = window as Window & { scannerStops?: number; scannerRequests?: number }
    state.scannerStops = 0
    state.scannerRequests = 0
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
      value: async () => {
        state.scannerRequests = (state.scannerRequests ?? 0) + 1
        if (state.scannerRequests === 1) throw new DOMException('Denied', 'NotAllowedError')
        const img = new Image()
        img.src = imageUrl
        await img.decode()
        const canvas = document.createElement('canvas')
        canvas.width = canvas.height = Math.max(img.naturalWidth,img.naturalHeight)
        const ctx=canvas.getContext('2d')!
        ctx.fillStyle='white';ctx.fillRect(0,0,canvas.width,canvas.height)
        ctx.drawImage(img,(canvas.width-img.naturalWidth)/2,(canvas.height-img.naturalHeight)/2)
        const stream = canvas.captureStream(10)
        const track = stream.getVideoTracks()[0]!
        const stop = track.stop.bind(track)
        track.stop = () => { state.scannerStops = (state.scannerStops ?? 0) + 1; stop() }
        return stream
      },
    })
  }, { imageUrl: image })
  await page.goto('./')
  await page.getByRole('navigation', { name: 'Основная навигация' }).getByRole('button', { name: 'Продукты', exact: true }).click()
  await page.getByRole('button', { name: scannerName, exact: true }).click()
  const scanner = page.getByRole('dialog', { name: scannerName })
  await expect(scanner.getByTestId('scanner-error')).toContainText('Камера недоступна')
  await expect(scanner.getByRole('alert')).toHaveCount(1)
  await expect(scanner.getByRole('alert')).toContainText('Камера недоступна')
  await scanner.getByRole('button', { name: 'Закрыть уведомление' }).click()
  await expect(scanner.getByRole('textbox', { name: 'Штрихкод' })).toHaveCount(0)
  await scanner.getByRole('button', { name: 'Включить камеру' }).click()
  await expect(scanner.getByRole('region', { name: 'Результат сканирования' })).toContainText('GTIN: '+shownCode, { timeout: 15_000 })
  await expect.poll(() => page.evaluate(() => (window as Window & { scannerStops?: number }).scannerStops)).toBe(0)
  await expect(scanner.getByTestId('scanner-preview')).toBeVisible()
  await expect(scanner.getByTestId('scanner-preview')).toHaveAttribute('data-scanning','false')
  await expect(scanner.getByRole('button', { name: 'Создать карточку товара' })).toHaveCount(1)
  await expect(scanner.getByRole('button', { name: 'Включить камеру' })).not.toBeVisible()
  await expect(scanner.getByRole('button', { name: 'Сканировать другой код' })).toBeVisible()
})

test('unknown scanned SKU can be confirmed in a recipe without saving the recipe prematurely', async ({ page }) => {
  await page.goto('./')
  await page.getByRole('navigation', { name: 'Основная навигация' }).getByRole('button', { name: 'Рецепты', exact: true }).click()
  await openNewRecipe(page)
  await page.getByLabel('Название рецепта').fill('Рецепт со сканером')
  await presentBarcode(page,code)
  await page.getByRole('button', { name: 'Сканировать товар 1' }).click()
  const scanner = page.getByRole('dialog', { name: scannerName })
  await expect(scanner.getByRole('region',{name:'Результат сканирования'})).toBeVisible({timeout:20000})
  expect(await page.evaluate(()=>Reflect.get(window,'testBarcodeRequests')())).toBe(1)
  await scanner.getByRole('button', { name: 'Создать карточку товара' }).click()
  const draft = page.getByRole('dialog', { name: 'Добавить товар в рецепт' })
  await expect(draft.getByRole('group',{name:'Штрихкод GTIN (необязательно)'})).toContainText(shownCode)
  await chooseIngredient(draft,'Ингредиент','Гречневая крупа сухая')
  await draft.getByLabel('Название', { exact: true }).fill('Сканированная гречка')
  await draft.getByLabel('Размер упаковки').fill('800')
  await draft.getByRole('button', { name: 'Сохранить', exact: true }).click()
  await expect(draft).not.toBeVisible()
  await expect(page.getByLabel('Название рецепта')).toHaveValue('Рецепт со сканером')
  await expect(ingredientTrigger(page,'Товар 1')).toHaveValue(/Сканированная гречка · 800 г/)
  await page.getByRole('combobox', { name: 'Единица 1', exact: true }).selectOption('percent')
  await page.getByLabel('Количество 1').fill('50')
  await expect(page.getByText('Нормализовано: 400 г')).toBeVisible()
  await page.getByRole('button', { name: 'Сохранить рецепт' }).click()
  await expect(page.getByRole('heading', { name: 'Рецепт со сканером' })).toBeVisible()
})

test('lazy decoder and reader WASM also resolve under a project subpath', async ({ page, baseURL }) => {
  const nested = new URL(baseURL!)
  nested.port = String(Number(nested.port) + 1)
  nested.pathname = '/more-food/'
  const requests: string[] = []
  page.on('request', request => requests.push(request.url()))
  await page.goto(nested.href)
  await page.getByRole('navigation', { name: 'Основная навигация' }).getByRole('button', { name: 'Продукты', exact: true }).click()
  await presentBarcode(page,'ean13.png')
  await page.getByRole('button', { name: scannerName, exact: true }).click()
  const scanner = page.getByRole('dialog', { name: scannerName })
  await expect(scanner.getByRole('region',{name:'Результат сканирования'})).toBeVisible({timeout:20000})
  await expect(scanner.getByRole('region', { name: 'Результат сканирования' })).toContainText('GTIN: '+shownCode)
  expect(requests.some(url => url.startsWith(`${nested.origin}/more-food/assets/`) && url.endsWith('.wasm'))).toBe(true)
  expect(requests.filter(url => !url.startsWith(nested.origin))).toEqual([])
})

test('camera permission resolving after close cannot leave the stream running', async ({ page }) => {
  await page.addInitScript(() => {
    const state = window as Window & { scannerRelease?: () => void; scannerStops?: number }
    state.scannerStops = 0
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
      value: () => new Promise<MediaStream>(resolve => {
        state.scannerRelease = () => {
          const canvas = document.createElement('canvas')
          canvas.width = 20; canvas.height = 20
          const stream = canvas.captureStream(5)
          const track = stream.getVideoTracks()[0]!
          const stop = track.stop.bind(track)
          track.stop = () => { state.scannerStops = (state.scannerStops ?? 0) + 1; stop() }
          resolve(stream)
        }
      }),
    })
  })
  await page.goto('./')
  await page.getByRole('navigation', { name: 'Основная навигация' }).getByRole('button', { name: 'Продукты', exact: true }).click()
  await page.getByRole('button', { name: scannerName, exact: true }).click()
  const scanner = page.getByRole('dialog', { name: scannerName })
  await expect(scanner.getByRole('status')).toContainText('Ожидание разрешения')
  await scanner.getByRole('button', { name: 'Закрыть сканер' }).click()
  await page.evaluate(() => (window as Window & { scannerRelease?: () => void }).scannerRelease?.())
  await expect.poll(() => page.evaluate(() => (window as Window & { scannerStops?: number }).scannerStops)).toBe(1)
  await expect(scanner).not.toBeVisible()
})

test('readable GTIN keeps required zeros and canonical identity in catalogue', async ({ page }) => {
  const canonical='04607047610733', readable='4607047610733'
  await page.goto('./')
  await page.getByRole('navigation', { name:'Основная навигация' }).getByRole('button',{name:'Продукты',exact:true}).click()
  await presentBarcode(page,canonical)
  await page.getByRole('button',{name:scannerName,exact:true}).click()
  let scanner=page.getByRole('dialog',{name:scannerName})
  await expect(scanner.getByRole('region',{name:'Результат сканирования'})).toBeVisible({timeout:20000})
  const result=scanner.getByRole('region',{name:'Результат сканирования'})
  await expect(result.getByText('GTIN: '+readable,{exact:true})).toBeVisible()
  await expect(result).not.toContainText(canonical)
  await scanner.getByRole('button',{name:'Создать карточку товара'}).click()
  await expect(page.getByRole('group',{name:'Штрихкод GTIN (необязательно)'})).toContainText(readable)
  await chooseIngredient(page,'Ингредиент','Гречневая крупа сухая')
  await page.getByLabel('Название',{exact:true}).fill('Проверка отображения GTIN')
  await page.getByLabel('Размер упаковки').fill('500')
  await page.getByRole('button',{name:'Сохранить',exact:true}).click()
  const card=page.getByRole('listitem').filter({hasText:'Проверка отображения GTIN'})
  await expect(card.getByText('GTIN: '+readable,{exact:true})).toBeVisible()
  const stored=await page.evaluate(()=>new Promise<string>((resolve,reject)=>{
    const open=indexedDB.open('more-food')
    open.onerror=()=>reject(open.error)
    open.onsuccess=()=>{
      const db=open.result
      const tx=db.transaction('products','readonly')
      const all=tx.objectStore('products').getAll()
      tx.oncomplete=()=>{db.close();resolve(all.result.find(item=>item.name==='Проверка отображения GTIN')?.gtin14)}
      tx.onerror=()=>{db.close();reject(tx.error)}
    }
  }))
  expect(stored).toBe(canonical)
  await presentBarcode(page,readable)
  await page.getByRole('button',{name:scannerName,exact:true}).click()
  scanner=page.getByRole('dialog',{name:scannerName})
  await expect(scanner.getByRole('region',{name:'Результат сканирования'})).toBeVisible({timeout:20000})
  await expect(scanner.getByRole('heading',{name:'Товар найден',exact:true})).toBeVisible()
  await scanner.getByRole('button',{name:'Выбрать найденный товар'}).click()
  await expect(page.getByRole('group',{name:'Штрихкод GTIN (необязательно)'})).toContainText(readable)
})


test('square camera ignores a real barcode outside its visible crop and scans it when centered',async({page})=>{
  await page.goto('./')
  await page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name:'Продукты',exact:true}).click()
  await presentBarcode(page,shownCode,{outsidePreview:true})
  await page.getByRole('button',{name:scannerName,exact:true}).click()
  const scanner=page.getByRole('dialog',{name:scannerName,exact:true})
  const result=scanner.getByRole('region',{name:'Результат сканирования'})
  await expect(scanner.getByTestId('scanner-reticle')).toBeVisible()
  await page.waitForTimeout(1500)
  await expect(result).toHaveCount(0)
  await presentBarcode(page,shownCode)
  await expect(result).toContainText('GTIN: '+shownCode,{timeout:20000})
})
