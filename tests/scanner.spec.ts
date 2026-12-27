import { chooseIngredient } from './search-select-helper'
import { expect, test } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const fixture = (name: string) => fileURLToPath(new URL(`./fixtures/scanner/${name}.png`, import.meta.url))
const code = '04006381333931'
const shownCode = '4006381333931'
const scannerName = 'Сканировать товар'

test('manual lookup validates, opens editable local draft, never saves automatically', async ({ page }) => {
  await page.goto('./')
  await page.getByRole('navigation', { name: 'Основная навигация' }).getByRole('button', { name: 'Продукты', exact: true }).click()
  await page.getByRole('button', { name: scannerName, exact: true }).click()
  let scanner = page.getByRole('dialog', { name: scannerName })
  await scanner.getByRole('textbox', { name: 'Штрихкод' }).fill('4006381333932')
  await scanner.getByRole('button', { name: 'Найти в каталоге' }).click()
  await expect(scanner.getByRole('alert')).toContainText('контрольный')
  await scanner.getByRole('textbox', { name: 'Штрихкод' }).fill('4006381333931')
  await scanner.getByRole('button', { name: 'Найти в каталоге' }).click()
  await expect(scanner.getByRole('region', { name: 'Результат сканирования' })).toContainText('GTIN: '+shownCode)
  await expect(scanner.getByRole('heading', { name: 'Товар не найден в локальном каталоге' })).toBeVisible()
  await scanner.getByRole('button', { name: 'Создать карточку товара' }).click()
  await expect(page.getByLabel('Штрихкод GTIN (необязательно)')).toHaveValue(shownCode)
  await page.getByRole('button', { name: 'Отмена', exact: true }).click()
  await page.getByRole('button', { name: /^Товары \(/ }).click()
  await expect(page.getByText('Добавьте свою первую товарную карточку.')).toBeVisible()

  await page.getByRole('button', { name: scannerName, exact: true }).click()
  scanner = page.getByRole('dialog', { name: scannerName })
  await scanner.getByRole('textbox', { name: 'Штрихкод' }).fill('4006381333931')
  await scanner.getByRole('button', { name: 'Найти в каталоге' }).click()
  await scanner.getByRole('button', { name: 'Создать карточку товара' }).click()
  await chooseIngredient(page,'Ингредиент','Гречневая крупа сухая')
  await page.getByLabel('Название', { exact: true }).fill('Тестовый товар')
  await page.getByLabel('Размер упаковки').fill('500')
  await page.getByRole('button', { name: 'Сохранить', exact: true }).click()
  await expect(page.getByText('Тестовый товар', { exact: true })).toBeVisible()

  await page.getByRole('button', { name: scannerName, exact: true }).click()
  scanner = page.getByRole('dialog', { name: scannerName })
  await scanner.getByRole('textbox', { name: 'Штрихкод' }).fill(code)
  await scanner.getByRole('button', { name: 'Найти в каталоге' }).click()
  await expect(scanner.getByRole('heading', { name: 'Товар найден', exact: true })).toBeVisible()
  await scanner.getByRole('button', { name: 'Выбрать найденный товар' }).click()
  await expect(page.getByLabel('Название', { exact: true })).toHaveValue('Тестовый товар')
})

test('real local WASM decodes GS1/UPC-E photos and ignores QR; no remote requests or serial disclosure', async ({ page }) => {
  const requests: string[] = []
  page.on('request', request => requests.push(request.url()))
  await page.goto('./')
  await page.getByRole('navigation', { name: 'Основная навигация' }).getByRole('button', { name: 'Продукты', exact: true }).click()
  expect(requests.some(url => url.endsWith('.wasm'))).toBe(false)
  await page.getByRole('button', { name: scannerName, exact: true }).click()
  const scanner = page.getByRole('dialog', { name: scannerName })
  await scanner.getByLabel('Фото штрихкода').setInputFiles(fixture('gs1'))
  await expect(scanner.getByRole('region', { name: 'Результат сканирования' })).toContainText('GTIN: '+shownCode)
  await expect(scanner).not.toContainText('TESTSERIAL')
  expect(requests.some(url => new URL(url).pathname.endsWith('.wasm'))).toBe(true)
  expect(requests.filter(url => !url.startsWith('http://127.0.0.1:'))).toEqual([])
  if (await scanner.getByRole('button', { name: 'Закрыть уведомление' }).count()) await scanner.getByRole('button', { name: 'Закрыть уведомление' }).click()
  await scanner.getByRole('button', { name: 'Сканировать другой код' }).click()
  await scanner.getByLabel('Фото штрихкода').setInputFiles(fixture('upce'))
  await expect(scanner.getByRole('region', { name: 'Результат сканирования' })).toContainText('GTIN: 042100005264')
  if (await scanner.getByRole('button', { name: 'Закрыть уведомление' }).count()) await scanner.getByRole('button', { name: 'Закрыть уведомление' }).click()
  await scanner.getByRole('button', { name: 'Сканировать другой код' }).click()
  await scanner.getByLabel('Фото штрихкода').setInputFiles(fixture('plain-qr'))
  await expect(scanner.getByTestId('scanner-error')).toContainText('не найден корректный товарный штрихкод')
  await expect(scanner.getByRole('alert')).toHaveCount(1)
  await expect(scanner.getByRole('alert')).toContainText('не найден корректный товарный штрихкод')
  await expect(scanner.getByRole('region', { name: 'Результат сканирования' })).not.toBeVisible()
  expect(requests.filter(url => !url.startsWith('http://127.0.0.1:'))).toEqual([])
})

test('camera denial has manual fallback and a fake camera stream stops after one accepted code', async ({ page }) => {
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
        canvas.width = img.naturalWidth
        canvas.height = img.naturalHeight
        canvas.getContext('2d')!.drawImage(img, 0, 0)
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
  await scanner.getByRole('button', { name: 'Включить камеру' }).click()
  await expect(scanner.getByTestId('scanner-error')).toContainText('Камера недоступна')
  await expect(scanner.getByRole('alert')).toHaveCount(1)
  await expect(scanner.getByRole('alert')).toContainText('Камера недоступна')
  await scanner.getByRole('button', { name: 'Закрыть уведомление' }).click()
  await expect(scanner.getByRole('textbox', { name: 'Штрихкод' })).toBeVisible()
  await scanner.getByRole('button', { name: 'Включить камеру' }).click()
  await expect(scanner.getByRole('region', { name: 'Результат сканирования' })).toContainText('GTIN: '+shownCode, { timeout: 15_000 })
  await expect.poll(() => page.evaluate(() => (window as Window & { scannerStops?: number }).scannerStops)).toBe(1)
  await expect(scanner.getByRole('button', { name: 'Создать карточку товара' })).toHaveCount(1)
  await expect(scanner.getByRole('button', { name: 'Включить камеру' })).toBeVisible()
})

test('unknown scanned SKU can be confirmed in a recipe without saving the recipe prematurely', async ({ page }) => {
  await page.goto('./')
  await page.getByRole('navigation', { name: 'Основная навигация' }).getByRole('button', { name: 'Рецепты', exact: true }).click()
  await page.getByRole('button', { name: 'Добавить рецепт' }).click()
  await page.getByLabel('Название рецепта').fill('Рецепт со сканером')
  await page.getByRole('button', { name: 'Сканировать товар 1' }).click()
  const scanner = page.getByRole('dialog', { name: scannerName })
  await scanner.getByRole('textbox', { name: 'Штрихкод' }).fill(code)
  await scanner.getByRole('button', { name: 'Найти в каталоге' }).click()
  await scanner.getByRole('button', { name: 'Создать карточку товара' }).click()
  const draft = page.getByRole('dialog', { name: 'Добавить товар в рецепт' })
  await expect(draft.getByLabel('Штрихкод GTIN (необязательно)')).toHaveValue(shownCode)
  await chooseIngredient(draft,'Ингредиент','Гречневая крупа сухая')
  await draft.getByLabel('Название', { exact: true }).fill('Сканированная гречка')
  await draft.getByLabel('Размер упаковки').fill('800')
  await draft.getByRole('button', { name: 'Сохранить', exact: true }).click()
  await expect(draft).not.toBeVisible()
  await expect(page.getByLabel('Название рецепта')).toHaveValue('Рецепт со сканером')
  await expect(page.getByRole('combobox', { name: 'Товар 1', exact: true }).locator('option:checked')).toHaveText('Сканированная гречка · 800 г')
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
  await page.getByRole('button', { name: scannerName, exact: true }).click()
  const scanner = page.getByRole('dialog', { name: scannerName })
  await scanner.getByLabel('Фото штрихкода').setInputFiles(fixture('ean13'))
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
  await scanner.getByRole('button', { name: 'Включить камеру' }).click()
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
  await page.getByRole('button',{name:scannerName,exact:true}).click()
  let scanner=page.getByRole('dialog',{name:scannerName})
  await scanner.getByRole('textbox',{name:'Штрихкод'}).fill(canonical)
  await scanner.getByRole('button',{name:'Найти в каталоге'}).click()
  const result=scanner.getByRole('region',{name:'Результат сканирования'})
  await expect(result.getByText('GTIN: '+readable,{exact:true})).toBeVisible()
  await expect(result).not.toContainText(canonical)
  await scanner.getByRole('button',{name:'Создать карточку товара'}).click()
  await expect(page.getByLabel('Штрихкод GTIN (необязательно)')).toHaveValue(readable)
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
  await page.getByRole('button',{name:scannerName,exact:true}).click()
  scanner=page.getByRole('dialog',{name:scannerName})
  await scanner.getByRole('textbox',{name:'Штрихкод'}).fill(readable)
  await scanner.getByRole('button',{name:'Найти в каталоге'}).click()
  await expect(scanner.getByRole('heading',{name:'Товар найден',exact:true})).toBeVisible()
  await scanner.getByRole('button',{name:'Выбрать найденный товар'}).click()
  await expect(page.getByLabel('Штрихкод GTIN (необязательно)')).toHaveValue(readable)
})
