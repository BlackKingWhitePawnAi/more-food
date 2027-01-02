import {discardChangedDraft} from './question-helper'
import { expect, test, type Page } from '@playwright/test'

async function counts(page:Page) {
  return page.evaluate(()=>new Promise<number[]>((resolve,reject)=>{
    const open=indexedDB.open('more-food')
    open.onerror=()=>reject(open.error)
    open.onsuccess=()=>{
      const db=open.result
      const tables=['products','photos','stockLots','stockOperations']
      const tx=db.transaction(tables,'readonly')
      const requests=tables.map(table=>tx.objectStore(table).count())
      tx.oncomplete=()=>{db.close();resolve(requests.map(request=>request.result))}
      tx.onerror=()=>{db.close();reject(tx.error)}
    }
  }))
}

test('manual review after raw text edit requires fresh confirmation but never forces re-extraction',async({page})=>{
  await page.goto('./')
  await page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name:'Продукты',exact:true}).click()
  await page.getByRole('button',{name:'Распознать этикетку по фото',exact:true}).click()
  const dialog=page.getByRole('region',{name:'Распознавание этикетки'})
  await expect(dialog).toBeVisible()
  const baseline=await counts(page)
  await dialog.getByLabel('Текст лицевой стороны').fill('Наименование: Старое название\nМасса нетто: 100 г\nПищевая ценность на 100 г\nБелки: 2 г')
  await dialog.getByRole('button',{name:'Извлечь поля из текста'}).click()
  const name=dialog.getByRole('textbox',{name:'Название товара',exact:true})
  const net=dialog.getByRole('textbox',{name:'Нетто',exact:true})
  const protein=dialog.getByLabel('Белки, г',{exact:true})
  const checked=dialog.getByRole('checkbox',{name:/Я проверил название/})
  await name.fill('Проверенное вручную')
  await net.fill('250')
  await protein.fill('12.5')
  await checked.check()
  // Raw text is only a source of suggestions, and a later edit must not
  // overwrite manual fields or carry forward prior confirmation.
  await dialog.getByLabel('Текст лицевой стороны').fill('Другой необработанный текст, не перезаписывать поля')
  await expect(checked).not.toBeChecked()
  await expect(name).toHaveValue('Проверенное вручную')
  await expect(net).toHaveValue('250')
  await expect(protein).toHaveValue('12.5')
  const confirm=dialog.getByRole('button',{name:'Подтвердить и открыть карточку товара'})
  await expect(confirm).toBeEnabled()
  await confirm.click()
  await expect(page.getByRole('alert')).toContainText(/подтвердите/i)
  await expect(dialog).toBeVisible()
  await checked.check()
  await confirm.click()
  await expect(dialog).toHaveCount(0)
  const catalogue=page.getByRole('region',{name:'Каталог продуктов'})
  await expect(catalogue.getByRole('textbox',{name:'Название',exact:true})).toHaveValue('Проверенное вручную')
  await expect(catalogue.getByLabel('Размер упаковки')).toHaveValue('250')
  await expect(catalogue.getByLabel('Белки, г',{exact:true})).toHaveValue('12.5')
  expect(await counts(page)).toEqual(baseline)
  await catalogue.getByRole('button',{name:'Отмена',exact:true}).click();await discardChangedDraft(page)
  expect(await counts(page)).toEqual(baseline)
})
