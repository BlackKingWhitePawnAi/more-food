import { chooseIngredient } from './search-select-helper'
import { expect, test, type Page } from '@playwright/test'

async function openOcr(page: Page) {
  await page.goto('http://127.0.0.1:4174/more-food/')
  await page.getByRole('navigation', { name: 'Основная навигация' }).getByRole('button', { name: 'Продукты', exact: true }).click()
  const catalogue = page.getByRole('region', {name:'Каталог продуктов'})
  await catalogue.getByRole('button', {name:'Распознать фото этикетки',exact:true}).click()
  return page.getByRole('region',{name:'Распознавание этикетки'})
}
async function counts(page:Page) {
  return page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve,reject) => {
      const request = indexedDB.open('more-food')
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    try {
      const tables = ['products','photos','stockLots'].filter(name=>db.objectStoreNames.contains(name))
      const results = await Promise.all(tables.map(name=>new Promise<[string,number]>((resolve,reject)=>{
        const request=db.transaction(name,'readonly').objectStore(name).count()
        request.onsuccess=()=>resolve([name,request.result])
        request.onerror=()=>reject(request.error)
      })))
      return Object.fromEntries(results)
    } finally {db.close()}
  })
}

test('local OCR of a synthetic Russian label under Pages base, then explicit product save', async ({page,context}) => {
  test.setTimeout(150000)
  const requests:string[]=[]
  context.on('request',request=>requests.push(request.url()))
  const dialog=await openOcr(page)
  await expect(page.getByTestId('pwa-status')).toContainText('Офлайн-доступ готов',{timeout:30000})
  const baseline=await counts(page)
  // Generated fixture; no real user/brand information, deterministic high contrast.
  const encoded = await page.evaluate(() => {
    const canvas=document.createElement('canvas');canvas.width=1600;canvas.height=860
    const ctx=canvas.getContext('2d')!
    ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height)
    ctx.fillStyle='#000';ctx.font='52px Arial, sans-serif'
    const lines=['Наименование: Тестовый продукт','Бренд: Тест','Масса нетто: 500 г','Масса брутто: 520 г','Пищевая ценность на 100 г','Энергия: 350 ккал','Белки: 12,5 г','Жиры: 0 г','Углеводы: 68,4 г','Состав: гречневая крупа']
    lines.forEach((line,i)=>ctx.fillText(line,40,65+i*78))
    return canvas.toDataURL('image/png').split(',')[1]!
  })
  await dialog.locator('input[type=file]').first().setInputFiles({name:'synthetic-label.png',mimeType:'image/png',buffer:Buffer.from(encoded,'base64')})
  await dialog.getByRole('button',{name:'Распознать текст локально'}).click()
  await expect(dialog.getByLabel('Нетто',{exact:true})).toHaveValue('500',{timeout:120000})
  await expect(dialog.getByLabel('Энергия, ккал')).toHaveValue('350')
  await expect(dialog.getByLabel('База КБЖУ')).toHaveValue('per100g')
  // New Worker on second recognition, with network disabled after local assets
  // have been cached by the active service worker.
  await context.setOffline(true)
  await dialog.getByLabel('Текст лицевой стороны').fill('')
  await dialog.getByRole('button',{name:'Распознать текст локально'}).click()
  await expect(dialog.getByLabel('Текст лицевой стороны')).toHaveValue(/500/,{timeout:120000})
  await expect(dialog.getByLabel('Нетто',{exact:true})).toHaveValue('500')
  await context.setOffline(false)
  // Real OCR can recognize printed zero as letter О. Correction is explicit.
  await dialog.getByLabel('Жиры, г').fill('0')
  await dialog.getByLabel(/Я проверил название/).check()
  await dialog.getByRole('button',{name:'Подтвердить и открыть карточку товара'}).click()
  const screen=page.getByRole('region',{name:'Каталог продуктов'})
  await expect(screen.getByLabel('Размер упаковки')).toHaveValue('500')
  expect(await counts(page)).toEqual(baseline)
  // User confirms mapping and final product save separately.
  await chooseIngredient(screen,'Ингредиент','Гречневая крупа сухая')
  await screen.getByRole('button',{name:'Сохранить',exact:true}).click()
  await expect(screen.getByText('Тест · Тестовый продукт',{exact:true})).toBeVisible()
  expect(await counts(page)).toEqual({...baseline,products:baseline['products']!+1,photos:baseline['photos']!+1})
  expect(requests.some(url=>url.includes('/more-food/ocr/lang/rus.traineddata.gz'))).toBeTruthy()
  expect(requests.every(url=>url.startsWith('http://127.0.0.1:4174/')||url.startsWith('blob:'))).toBeTruthy()
})

test('manual label review works without OCR or automatic writes',async ({page,context})=>{
  const requests:string[]=[]
  context.on('request',request=>requests.push(request.url()))
  const dialog=await openOcr(page)
  const baseline=await counts(page)
  await dialog.getByLabel('Текст лицевой стороны').fill('Наименование: Мой продукт\nМасса нетто: 250 г')
  await dialog.getByLabel('Текст оборотной стороны').fill('Пищевая ценность на 100 г\nБелки: 10,5 г\nЖиры: 0 г')
  await dialog.getByRole('button',{name:'Извлечь поля из текста'}).click()
  await expect(dialog.getByLabel('Название товара')).toHaveValue('Мой продукт')
  await expect(dialog.getByLabel('Белки, г')).toHaveValue('10.5')
  await expect(dialog.getByLabel('Жиры, г')).toHaveValue('0')
  await expect(dialog.getByLabel('Углеводы, г')).toHaveValue('')
  await dialog.getByLabel(/Я проверил название/).check()
  await dialog.getByRole('button',{name:'Подтвердить и открыть карточку товара'}).click()
  expect(await counts(page)).toEqual(baseline)
  await page.getByRole('region',{name:'Каталог продуктов'}).getByRole('button',{name:'Отмена',exact:true}).click()
  expect(await counts(page)).toEqual(baseline)
  expect(requests.some(url=>url.includes('/ocr/')&&!url.includes('/ocr/licenses/'))).toBeFalsy()
})
