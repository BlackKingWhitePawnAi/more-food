import {discardChangedDraft} from './question-helper'
import {presentBarcode} from './barcode-camera-helper'
import { expect, test, type Locator } from '@playwright/test'
import { readFile } from 'node:fs/promises'

async function checkAlignment(scope: Locator) {
  const problems = await scope.evaluate(el => {
    const errors: string[] = []
    for (const item of [el, ...el.querySelectorAll('button, fieldset, label, h2, h3, dl, strong, input, select, textarea')]) {
      if (!(item instanceof HTMLElement) || !item.getClientRects().length || item.clientWidth < 2) continue
      if (item.scrollWidth > item.clientWidth + 2 && !['INPUT', 'SELECT', 'TEXTAREA'].includes(item.tagName)) {
        errors.push(item.tagName + ': ' + item.textContent?.slice(0, 60))
      }
      if (item instanceof HTMLButtonElement) {
        const box = item.getBoundingClientRect()
        if (box.height < 47.5 || box.width < 47.5) errors.push('Small target: ' + item.textContent)
        const contents = item.firstElementChild
        if (contents instanceof HTMLElement) {
          const rect = contents.getBoundingClientRect()
          if(item.getAttribute('aria-haspopup')==='listbox'){
            // A searchable select intentionally has a left-aligned value and
            // trailing arrow, unlike a centered action button.
            const arrow=item.lastElementChild?.getBoundingClientRect()
            if(!arrow||rect.left<box.left-1||arrow.right>box.right+1||rect.right>arrow.left+1||
                Math.abs(box.y+box.height/2-rect.y-rect.height/2)>2||
                Math.abs(box.y+box.height/2-arrow.y-arrow.height/2)>2){
              errors.push('Select alignment: '+item.textContent)
            }
          } else if (Math.abs(box.x + box.width / 2 - rect.x - rect.width / 2) > 2 ||
              Math.abs(box.y + box.height / 2 - rect.y - rect.height / 2) > 2) {
            errors.push('Off-center: ' + item.textContent)
          }
        }
      }
    }
    return errors
  })
  expect(problems).toEqual([])
}

for (const width of [320, 360, 393, 430]) {
  test('tools align controls at ' + width + 'px including enlarged text', async ({page, isMobile}, testInfo) => {
    test.skip(!isMobile)
    await page.setViewportSize({width, height: 800})
    await page.goto('./')
    for (const size of ['100%', '150%']) {
      await page.evaluate(value => {document.documentElement.style.fontSize = value}, size)
      await page.getByRole('button', { name:'Настройки', exact:true }).click()
      const settings = page.getByRole('dialog', {name:'Настройки'})
      const backup = settings.getByRole('region',{name:'Резервная копия'})
      const downloadPromise = page.waitForEvent('download')
      await backup.getByRole('button', {name:'Скачать копию'}).click()
      const download = await downloadPromise
      const path = await download.path()
      expect(path).not.toBeNull()
      await backup.locator('input[type=file]').setInputFiles({name:'more-food-backup-'+'long-filename-'.repeat(8)+'.json', mimeType:'application/json', buffer:await readFile(path!)})
      await expect(backup.getByText('Файл проверен')).toBeVisible()
      await checkAlignment(backup)
      await backup.getByRole('button',{name:'Отмена', exact:true}).scrollIntoViewIfNeeded()
      await page.screenshot({path:testInfo.outputPath('backup-'+size+'.png')})
      await backup.getByRole('button',{name:'Отмена', exact:true}).click()
      await settings.getByRole('button',{name:'Готово'}).click()

      await page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name:'Продукты',exact:true}).click()
      await presentBarcode(page,'4006381333931')
      await page.getByRole('button',{name:'Сканировать товар',exact:true}).click()
      const scanner = page.getByRole('dialog',{name:'Сканировать товар'})
      await expect(scanner.getByRole('region',{name:'Результат сканирования'})).toBeVisible({timeout:20000})
      const result = scanner.getByRole('region',{name:'Результат сканирования'})
      await expect(result).toContainText('GTIN: 4006381333931')
      await checkAlignment(scanner)
      await result.scrollIntoViewIfNeeded()
      await page.screenshot({path:testInfo.outputPath('scanner-'+size+'.png')})
      // The stack can contain several notices. Dismiss each visible card by
      // its own control, without relying on a singleton close button.
      while(await scanner.locator('[data-notice-visible=true]').count()){
        await scanner.locator('[data-notice-visible=true]').first().getByRole('button',{name:'Закрыть уведомление'}).click()
      }
      await scanner.getByRole('button',{name:'Закрыть сканер'}).click()
      await page.getByRole('button',{name:'Распознать этикетку по фото',exact:true}).click()
      const ocr = page.getByRole('region',{name:'Распознавание этикетки'})
      await ocr.getByLabel('Текст лицевой стороны').fill('Наименование: Тест\nМасса нетто: 250 г')
      await ocr.getByRole('button',{name:'Извлечь поля из текста'}).click()
      await expect(ocr.getByLabel('Название товара')).toHaveValue('Тест')
      await checkAlignment(ocr)
      await ocr.getByRole('button',{name:'Подтвердить и открыть карточку товара'}).scrollIntoViewIfNeeded()
      await page.screenshot({path:testInfo.outputPath('ocr-'+size+'.png')})
      await ocr.getByRole('button',{name:'Отмена',exact:true}).click();await discardChangedDraft(page)
    }
  })
}

for (const width of [320, 360]) {
  test('inline OCR fits '+width+'px at 200% text size', async ({page, isMobile},testInfo) => {
    test.skip(!isMobile)
    await page.setViewportSize({width,height:800})
    await page.goto('./')
    await page.evaluate(() => {document.documentElement.style.fontSize='200%'})
    await page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name:'Продукты',exact:true}).click()
    await page.getByRole('button',{name:'Распознать этикетку по фото',exact:true}).click()
    const ocr = page.getByRole('region',{name:'Распознавание этикетки'})
    await ocr.getByLabel('Текст лицевой стороны').fill('Наименование: Тест\nМасса нетто: 250 г')
    await ocr.getByRole('button',{name:'Извлечь поля из текста'}).click()
    await expect(ocr.getByLabel('Название товара')).toHaveValue('Тест')
    await checkAlignment(ocr)
    expect(await ocr.evaluate(el => {
      const outer=el.getBoundingClientRect()
      return [...el.children].every(child=>{
        const rect=child.getBoundingClientRect()
        return rect.left>=outer.left-1 && rect.right<=outer.right+1
      }) && document.documentElement.scrollWidth<=document.documentElement.clientWidth+1
    })).toBe(true)
    await ocr.getByRole('button',{name:'Подтвердить и открыть карточку товара'}).scrollIntoViewIfNeeded()
    await page.screenshot({path:testInfo.outputPath('ocr-200%.png')})
  })
}
