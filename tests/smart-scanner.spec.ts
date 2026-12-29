import { expect, test, type Page } from '@playwright/test'
import {chooseIngredient} from './search-select-helper'
import { presentBarcode } from './barcode-camera-helper'

async function counts(page: Page) {
  return page.evaluate(()=>new Promise<Record<string,number>>((resolve,reject)=>{
    const request=indexedDB.open('more-food')
    request.onerror=()=>reject(request.error)
    request.onsuccess=()=>{
      const db=request.result
      const stores=['products','stockLots','stockOperations','mealPlans','receiptImports']
      const tx=db.transaction(stores,'readonly')
      const all=stores.map(table=>[table,tx.objectStore(table).count()] as const)
      tx.oncomplete=()=>{db.close();resolve(Object.fromEntries(all.map(([table,count])=>[table,count.result])))}
      tx.onerror=()=>{db.close();reject(tx.error)}
    }
  }))
}

async function seed(page: Page, waitForOffline = false) {
  await page.goto('./')
  await expect(page.getByRole('button',{name:'Открыть сканер'})).toBeEnabled()
  // An immediate fixture reload can interrupt the first worker installation
  // on a slow CI browser. The offline scenario waits for the real app status
  // (active worker controlling the page) before replacing that first page.
  if(waitForOffline)await expect(page.getByTestId('pwa-status')).toHaveText('Офлайн-доступ готов',{timeout:30000})
  await page.evaluate(()=>new Promise<void>((resolve,reject)=>{
    const request=indexedDB.open('more-food')
    request.onerror=()=>reject(request.error)
    request.onsuccess=()=>{
      const db=request.result,tx=db.transaction(['ingredients','products'],'readwrite')
      tx.objectStore('ingredients').add({id:'scanner-i',name:'Молоко тест',nameNormalized:'молоко тест',aliases:[],baseUnit:'ml',source:'manual'})
      tx.objectStore('products').add({id:'scanner-p',ingredientId:'scanner-i',name:'Молоко тест',brand:'Проба',packageQty:500000,packageUnit:'ml',purchaseMode:'packaged',
        gtin14:'04006381333931',updatedAt:'2026-12-28T10:00:00Z',source:'manual',nutrition:{basis:'per100ml',kcal:55,proteinG:3,fatG:2.5,carbsG:4.5}})
      tx.oncomplete=()=>{db.close();resolve()}
      tx.onerror=()=>{db.close();reject(tx.error)}
    }
  }))
  // Native IndexedDB fixture writes do not emit Dexie mutation events. Reload
  // so all live catalogue queries observe the same already-persisted data.
  await page.reload()
  await expect(page.getByRole('button',{name:'Открыть сканер'})).toBeEnabled()
  if(waitForOffline)await expect(page.getByTestId('pwa-status')).toHaveText('Офлайн-доступ готов',{timeout:30000})
}

test('header scans product from video, buying affects stock and eating affects only the diary',async({page})=>{
  await seed(page)
  const before=await counts(page)
  await presentBarcode(page,'4006381333931')
  await page.getByRole('button',{name:'Открыть сканер'}).click()
  const scanner=page.getByRole('dialog',{name:'Сканер',exact:true})
  await expect(scanner.getByText('Молоко тест · Проба',{exact:true})).toBeVisible({timeout:20000})
  expect(await counts(page)).toEqual(before)
  await scanner.getByRole('button',{name:'Купил',exact:true}).click()
  const purchase=page.getByRole('dialog',{name:'Добавить покупку'})
  await expect(purchase.getByRole('textbox',{name:/Количество/})).toHaveValue('500')
  await purchase.getByText('Упаковки по 500 мл',{exact:true}).click()
  await expect(purchase.getByRole('radio',{name:'Упаковки по 500 мл'})).toBeChecked()
  await purchase.getByRole('textbox',{name:'Количество упаковок'}).fill('1.5')
  await purchase.getByRole('button',{name:'Подтвердить покупку'}).click()
  await expect(purchase.getByRole('textbox',{name:'Количество упаковок'})).toHaveAttribute('aria-invalid','true')
  expect(await counts(page)).toEqual(before)
  await purchase.getByRole('textbox',{name:'Количество упаковок'}).fill('2')
  await purchase.getByRole('button',{name:'Подтвердить покупку'}).click()
  await expect(scanner.getByRole('button',{name:'Выпить сейчас'})).toBeVisible()
  const purchased={...before,stockLots:before.stockLots!+1,stockOperations:before.stockOperations!+1}
  expect(await counts(page)).toEqual(purchased)
  await scanner.getByRole('button',{name:'Выпить сейчас'}).click()
  const eating=page.getByRole('dialog',{name:'Выпить сейчас'})
  await eating.getByText('Доля упаковки',{exact:true}).click()
  await expect(eating.getByRole('radio',{name:'Доля упаковки'})).toBeChecked()
  await eating.getByRole('textbox',{name:/Количество/}).fill('1/4')
  await eating.getByRole('button',{name:'Записать в дневник'}).click()
  await expect(scanner.getByRole('button',{name:'Купил',exact:true})).toBeVisible()
  expect(await counts(page)).toEqual({...purchased,mealPlans:before.mealPlans!+1})
  const saved=await page.evaluate(()=>new Promise<number>((resolve,reject)=>{const r=indexedDB.open('more-food');r.onerror=()=>reject(r.error);r.onsuccess=()=>{const db=r.result,tx=db.transaction('mealPlans'),all=tx.objectStore('mealPlans').getAll();tx.oncomplete=()=>{db.close();resolve(all.result[0].snapshot.items[0].normalizedQty)}}}))
  expect(saved).toBe(125000)
  const stock=await page.evaluate(()=>new Promise<number>((resolve,reject)=>{const r=indexedDB.open('more-food');r.onerror=()=>reject(r.error);r.onsuccess=()=>{const db=r.result,tx=db.transaction('stockLots'),all=tx.objectStore('stockLots').getAll();tx.oncomplete=()=>{db.close();resolve(all.result[0].remainingQty)}}}))
  expect(stock).toBe(1000000)
  await scanner.getByRole('button',{name:'Закрыть сканер'}).click()
  await page.getByRole('button',{name:'Рацион',exact:true}).click()
  const day=page.getByRole('region',{name:'Блюда выбранной даты'})
  await expect(day.getByText('Выпито: 125 мл · вне запасов',{exact:true})).toBeVisible()
  expect(await counts(page)).toEqual({...purchased,mealPlans:before.mealPlans!+1})

})

test('fiscal QR decodes offline and one selected receipt line can only be imported once',async({page,context})=>{
  test.setTimeout(90000)
  await seed(page,true)
  const before=await counts(page)
  await presentBarcode(page,'fiscal-qr.svg')
  await page.getByRole('button',{name:'Открыть сканер'}).click()
  const scanner=page.getByRole('dialog',{name:'Сканер',exact:true})
  await expect(scanner.getByRole('button',{name:'Добавить позиции чека'})).toBeVisible({timeout:20000})
  await expect(page.getByTestId('pwa-status')).toHaveText('Офлайн-доступ готов',{timeout:30000})
  await expect.poll(()=>page.evaluate(()=>!!navigator.serviceWorker.controller)).toBe(true)
  await context.setOffline(true)
  await expect(page.getByTestId('pwa-status')).toContainText('Без сети',{timeout:30000})
  await presentBarcode(page,'fiscal-qr.svg')
  await scanner.getByRole('button',{name:'Сканировать ещё'}).click()
  await expect(scanner.getByRole('button',{name:'Добавить позиции чека'})).toBeVisible({timeout:20000})
  await scanner.getByRole('button',{name:'Добавить позиции чека'}).click()
  const receipt=page.getByRole('dialog',{name:'Импорт чека'})
  await expect(receipt.getByText(/Реквизиты распознаны/)).toBeVisible()
  expect(await counts(page)).toEqual(before)
  await receipt.getByRole('button',{name:'Ввести позицию вручную'}).click()
  const row=receipt.getByRole('group',{name:'Позиция чека'})
  await row.getByRole('textbox',{name:'Название в чеке'}).fill('Молоко тест')
  await row.getByRole('textbox',{name:'Количество'}).fill('500')
  await row.getByRole('combobox',{name:'Единица'}).selectOption('ml')
  await chooseIngredient(row,'Товар из каталога','Молоко тест · Проба')
  await receipt.getByRole('button',{name:'Добавить в покупки',exact:true}).click()
  await expect(receipt.getByText('Уже добавлено',{exact:true})).toBeVisible()
  const imported={...before,stockLots:before.stockLots!+1,stockOperations:before.stockOperations!+1,receiptImports:before.receiptImports!+1}
  expect(await counts(page)).toEqual(imported)
  await receipt.getByRole('button',{name:'Добавить в покупки',exact:true}).click()
  expect(await counts(page)).toEqual(imported)
})


test('unknown scanned GTIN survives cancelled creation and live camera returns while decoding stays paused',async({page})=>{
  await page.route('https://world.openfoodfacts.org/api/v3.6/product/**',route=>route.fulfill({status:404,headers:{'access-control-allow-origin':'*'},json:{status:'failure'}}))
  await seed(page)
  const before=await counts(page)
  await presentBarcode(page,'4601234567893')
  await page.getByRole('button',{name:'Открыть сканер'}).click()
  const scanner=page.getByRole('dialog',{name:'Сканер',exact:true})
  await expect(scanner.getByRole('region',{name:'Результат сканирования'})).toContainText('GTIN: 4601234567893')
  await scanner.getByRole('button',{name:'Создать товар'}).click()
  const product=page.getByRole('dialog',{name:'Новый товар',exact:true})
  await expect(product).toBeVisible()
  await product.getByRole('button',{name:'Отмена',exact:true}).click()
  await expect(scanner.getByRole('region',{name:'Результат сканирования'})).toContainText('GTIN: 4601234567893')
  await expect(scanner.getByTestId('scanner-preview')).toBeVisible()
  await expect(scanner.getByTestId('scanner-preview')).toHaveAttribute('data-scanning','false')
  await expect(scanner.getByRole('button',{name:'Включить камеру'})).toHaveCount(0)
  await expect(scanner.getByRole('button',{name:'Сканировать ещё'})).toBeVisible()
  expect(await counts(page)).toEqual(before)
  await scanner.getByRole('button',{name:'Создать товар'}).click()
  await chooseIngredient(product,'Ингредиент','Молоко тест')
  await product.getByLabel('Название',{exact:true}).fill('Новый товар сканера')
  await product.getByLabel('Размер упаковки').fill('250')
  await product.getByRole('button',{name:'Сохранить',exact:true}).click()
  await expect(scanner.getByRole('region',{name:'Результат сканирования'})).toContainText('Новый товар сканера')
  await expect(scanner.getByRole('button',{name:'Купил',exact:true})).toBeVisible()
  const created={...before,products:before.products!+1}
  expect(await counts(page)).toEqual(created)
  await presentBarcode(page,'4006381333931')
  await scanner.getByRole('button',{name:'Сканировать ещё'}).click()
  await expect(scanner.getByRole('button',{name:'Купил',exact:true})).toBeVisible()
  expect(await counts(page)).toEqual(created)
})

test('header eat-now corrects incompatible product nutrition in place before explicit diary write',async({page})=>{
 await seed(page)
 await page.evaluate(()=>new Promise<void>((resolve,reject)=>{const req=indexedDB.open('more-food');req.onsuccess=()=>{const db=req.result,tx=db.transaction('products','readwrite'),store=tx.objectStore('products'),get=store.get('scanner-p');get.onsuccess=()=>store.put({...get.result,nutrition:{basis:'per100g',kcal:30,proteinG:0,fatG:0,carbsG:7.5}});tx.oncomplete=()=>{db.close();resolve()};tx.onerror=()=>reject(tx.error)}}))
 await page.reload();const before=await counts(page)
 await presentBarcode(page,'4006381333931');await page.getByRole('button',{name:'Открыть сканер'}).click()
 const scanner=page.getByRole('dialog',{name:'Сканер',exact:true})
 await scanner.getByRole('button',{name:'Выпить сейчас'}).click({timeout:20000})
 const eating=page.getByRole('dialog',{name:'Выпить сейчас'})
 await eating.getByRole('textbox',{name:/Количество/}).fill('450')
 const preview=eating.getByRole('region',{name:'КБЖУ выбранного количества'})
 await expect(preview).toContainText('КБЖУ указаны на 100 г, количество — в мл.')
 await preview.getByRole('button',{name:'Исправить данные товара'}).click()
 const edit=page.getByRole('dialog',{name:'Исправить данные товара'})
 await edit.getByLabel('На',{exact:true}).selectOption('per100ml')
 await edit.getByRole('button',{name:'Сохранить',exact:true}).click();await expect(edit).toHaveCount(0)
 await expect(eating.getByRole('textbox',{name:/Количество/})).toHaveValue('450')
 await expect(preview).toContainText('ккал: 135 · Б, г: 0 · Ж, г: 0 · У, г: 33,75')
 expect(await counts(page)).toEqual(before)
 await eating.getByRole('button',{name:'Записать в дневник'}).click()
 await expect(scanner.getByRole('button',{name:'Выпить сейчас'})).toBeVisible()
 expect(await counts(page)).toEqual({...before,mealPlans:before.mealPlans!+1})
 await scanner.getByRole('button',{name:'Выпить сейчас'}).click()
 await expect(eating.getByRole('region',{name:'КБЖУ выбранного количества'})).toContainText('ккал: 150')
})

test('changing package during nutrition edit preserves original physical amount from a fraction',async({page})=>{
 await seed(page)
 await page.evaluate(()=>new Promise<void>((resolve,reject)=>{const req=indexedDB.open('more-food');req.onsuccess=()=>{const db=req.result,tx=db.transaction('products','readwrite'),s=tx.objectStore('products'),g=s.get('scanner-p');g.onsuccess=()=>s.put({...g.result,nutrition:{basis:'per100g',kcal:30,proteinG:0,fatG:0,carbsG:7.5}});tx.oncomplete=()=>{db.close();resolve()};tx.onerror=()=>reject(tx.error)}}))
 await page.reload();const before=await counts(page);await presentBarcode(page,'4006381333931')
 await page.getByRole('button',{name:'Открыть сканер'}).click()
 const scanner=page.getByRole('dialog',{name:'Сканер',exact:true});await scanner.getByRole('button',{name:'Выпить сейчас'}).click({timeout:20000})
 const eating=page.getByRole('dialog',{name:'Выпить сейчас'})
 await eating.getByText('Доля упаковки',{exact:true}).click()
 await eating.getByRole('textbox',{name:/Количество/}).fill('1/2')
 const preview=eating.getByRole('region',{name:'КБЖУ выбранного количества'})
 await preview.getByRole('button',{name:'Исправить данные товара'}).click()
 const edit=page.getByRole('dialog',{name:'Исправить данные товара'})
 await edit.getByLabel('Размер упаковки').fill('1000')
 await edit.getByLabel('На',{exact:true}).selectOption('per100ml')
 await edit.getByRole('button',{name:'Сохранить',exact:true}).click();await expect(edit).toHaveCount(0)
 await expect(eating.getByRole('radio',{name:'мл',exact:true})).toBeChecked()
 await expect(eating.getByRole('textbox',{name:/Количество/})).toHaveValue('250')
 await expect(eating.getByText(/Сохранено прежнее количество/)).toBeVisible()
 await expect(preview).toContainText('ккал: 75')
 expect(await counts(page)).toEqual(before)
 await eating.getByRole('button',{name:'Записать в дневник'}).click()
 await expect(scanner.getByRole('button',{name:'Выпить сейчас'})).toBeVisible()
 expect(await counts(page)).toEqual({...before,mealPlans:before.mealPlans!+1})
 const amount=await page.evaluate(()=>new Promise<number>((resolve,reject)=>{const r=indexedDB.open('more-food');r.onerror=()=>reject(r.error);r.onsuccess=()=>{const db=r.result,tx=db.transaction('mealPlans'),all=tx.objectStore('mealPlans').getAll();tx.oncomplete=()=>{db.close();resolve(all.result[0].snapshot.items[0].normalizedQty)}}}))
 expect(amount).toBe(250000)
})
