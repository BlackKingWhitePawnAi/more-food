import {expect,test} from '@playwright/test'
import {RECEIPT_JSON_EXAMPLE} from '../src/domain/receipt/json'
test('local JSON receipt review is explicit, partial imports deduplicate, source changes cannot save stale rows',async({page})=>{
  await page.goto('./')
  await expect(page.getByRole('button',{name:'Открыть сканер'})).toBeEnabled()
  await page.evaluate(()=>new Promise<void>((resolve,reject)=>{
    const req=indexedDB.open('more-food');req.onerror=()=>reject(req.error)
    req.onsuccess=()=>{const db=req.result,tx=db.transaction(['ingredients','products'],'readwrite')
      tx.objectStore('ingredients').add({id:'receipt-i',name:'Молоко JSON',nameNormalized:'молоко json',aliases:[],baseUnit:'ml',source:'manual'})
      tx.objectStore('products').add({id:'receipt-p',ingredientId:'receipt-i',name:'Молоко JSON',packageQty:500000,packageUnit:'ml',purchaseMode:'packaged',gtin14:'04006381333931',updatedAt:'2026-12-28T10:00:00Z',source:'manual'})
      tx.oncomplete=()=>{db.close();resolve()};tx.onerror=()=>{db.close();reject(tx.error)}
    }
  }))
  // Native fixture writes do not broadcast Dexie live-query invalidation.
  await page.reload()
  await expect(page.getByRole('button',{name:'Открыть сканер'})).toBeEnabled()
  const data=JSON.parse(RECEIPT_JSON_EXAMPLE)
  data.items=[{...data.items[0],rawName:'Молоко JSON',rawText:'Молоко JSON 0,5 л',gtin14:'04006381333931',quantity:.5,unit:'l',priceMinor:10000,lineTotalMinor:5000},
    {...data.items[0],rawName:'Молоко JSON',rawText:'Молоко JSON 1 л',gtin14:'04006381333931',quantity:1,unit:'l',priceMinor:10000,lineTotalMinor:10000}]
  const json=JSON.stringify(data)
  await page.getByRole('button',{name:'Открыть сканер'}).click()
  await page.getByRole('dialog',{name:'Сканер',exact:true}).getByText('Другие способы',{exact:true}).click()
  await page.getByRole('button',{name:'Добавить чек без QR'}).click()
  const dialog=page.getByRole('dialog',{name:'Импорт чека'})
  await dialog.getByText('Импорт электронного JSON-чека',{exact:true}).click()
  const field=dialog.getByRole('textbox',{name:'JSON чека',exact:true})
  await field.fill(json)
  await dialog.getByRole('button',{name:'Проверить JSON чека'}).click()
  const rows=dialog.getByRole('group',{name:'Молоко JSON',exact:true})
  await expect(rows).toHaveCount(2)
  await rows.first().getByRole('checkbox',{name:'Добавить в покупки'}).check()
  const save=dialog.getByRole('button',{name:'Добавить в покупки',exact:true})
  await expect(save).toBeDisabled()
  await dialog.getByRole('checkbox',{name:/Подтверждаю, что это чек продажи/}).check()
  await expect(save).toBeEnabled()
  await dialog.getByRole('button',{name:'Проверить JSON чека'}).click()
  const replace=page.getByRole('dialog',{name:'Заменить позиции чека?'})
  await expect(replace.getByRole('button',{name:'Оставить прежние'})).toBeFocused()
  await replace.getByRole('button',{name:'Оставить прежние'}).click()
  await expect(rows.first().getByRole('checkbox',{name:'Добавить в покупки'})).toBeChecked()
  await expect(save).toBeEnabled()
  await field.scrollIntoViewIfNeeded()
  await field.fill(json+' ')
  await expect(save).toBeDisabled()
  await dialog.getByRole('button',{name:'Вернуть прежний JSON'}).click()
  await expect(save).toBeEnabled()
  await save.click()
  await expect(dialog.getByText('Уже добавлено',{exact:true})).toHaveCount(1)
  await rows.last().getByRole('checkbox',{name:'Добавить в покупки'}).check()
  await save.click()
  await expect(dialog.getByText('Уже добавлено',{exact:true})).toHaveCount(2)
  const result=await page.evaluate(()=>new Promise<Record<string,unknown[]>>((resolve,reject)=>{
    const req=indexedDB.open('more-food');req.onerror=()=>reject(req.error);req.onsuccess=()=>{
      const db=req.result,names=['stockLots','stockOperations','receiptImports','mealPlans'],tx=db.transaction(names,'readonly'),reads=names.map(name=>[name,tx.objectStore(name).getAll()] as const)
      tx.oncomplete=()=>{db.close();resolve(Object.fromEntries(reads.map(([name,read])=>[name,read.result])))};tx.onerror=()=>{db.close();reject(tx.error)}
    }
  }))
  expect(result.stockLots).toHaveLength(2);expect(result.stockLots?.map(lot=>(lot as {remainingQty:number}).remainingQty).sort((a,b)=>a-b)).toEqual([500000,1000000])
  expect(result.stockOperations).toHaveLength(2);expect(result.mealPlans).toEqual([])
  await dialog.getByRole('button',{name:'Вернуться к сканеру'}).click();await expect(dialog).toHaveCount(0);await expect(page.getByRole('dialog',{name:'Закрыть без сохранения?'})).toHaveCount(0)
  expect(result.receiptImports).toHaveLength(2);expect(result.receiptImports?.every(row=>(row as {provenance:string}).provenance==='json')).toBe(true)
})
