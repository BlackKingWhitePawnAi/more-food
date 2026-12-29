import { expect, test, type Locator, type Page } from '@playwright/test'

async function records(page: Page) {
  return page.evaluate(() => new Promise<Record<string, number>>((resolve,reject) => {
    const request = indexedDB.open('more-food')
    request.onerror = () => reject(request.error)
    request.onsuccess = () => {
      const db = request.result
      const names = ['ingredients','products','recipes','recipeItems','mealPlans','stockLots','cookedBatches','stockOperations']
      const tx = db.transaction(names, 'readonly')
      const rows = names.map(name => tx.objectStore(name).count())
      tx.oncomplete = () => { db.close(); resolve(Object.fromEntries(names.map((name,index) => [name, rows[index]!.result]))) }
      tx.onerror = () => { db.close(); reject(tx.error) }
    }
  }))
}

async function expandAndCollapse(page: Page, section: Locator, label: string) {
  const summary = section.locator('summary').filter({hasText:label})
  // Keep the native disclosure element, including its keyboard affordances.
  const item = summary.locator('..')
  await expect(summary).toBeVisible()
  await expect(item).toHaveAttribute('data-expansion-item','true')
  await expect(item).not.toHaveAttribute('open','')
  const geometry = await summary.evaluate(element => {
    const glyph = element.querySelector('[data-expansion-chevron]')!
    const box = element.getBoundingClientRect()
    const arrow = glyph.getBoundingClientRect()
    const text = element.firstElementChild!.getBoundingClientRect()
    const style = getComputedStyle(element)
    return {
      height:box.height,
      fits:text.left>=box.left-1&&text.right<=arrow.left+1&&arrow.right<=box.right+1,
      centered:Math.abs((arrow.top+arrow.bottom)-(box.top+box.bottom))<=2,
      markerHidden:style.listStyleType==='none'&&style.display==='grid',
      pointer:style.cursor,
      noHorizontalOverflow:document.documentElement.scrollWidth<=document.documentElement.clientWidth+1,
    }
  })
  expect(geometry.height).toBeGreaterThanOrEqual(48)
  expect(geometry).toMatchObject({fits:true,centered:true,markerHidden:true,pointer:'pointer',noHorizontalOverflow:true})
  const arrow = summary.locator('[data-expansion-chevron]')
  await expect(arrow).toHaveAttribute('aria-hidden','true')
  const before = await arrow.evaluate(el => getComputedStyle(el).transform)
  await summary.focus()
  await page.keyboard.press('Enter')
  await expect(item).toHaveAttribute('open','')
  await expect(summary).toBeFocused()
  await expect.poll(()=>arrow.evaluate(el=>getComputedStyle(el).transform)).not.toBe(before)
  await page.keyboard.press('Space')
  await expect(item).not.toHaveAttribute('open','')
  await expect(summary).toBeFocused()
  await expect.poll(()=>arrow.evaluate(el=>getComputedStyle(el).transform)).toBe(before)
  await summary.click()
  await expect(item).toHaveAttribute('open','')
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+1)).toBe(true)
  await summary.click()
  await expect(item).not.toHaveAttribute('open','')
}

test('shared expansion items work across actual pages, dialogs and keyboard without data writes',async({page,isMobile})=>{
  test.setTimeout(90_000)
  await page.emulateMedia({reducedMotion:'reduce'})
  await page.setViewportSize({width:isMobile?320:1000,height:800})
  await page.route('https://tile.openstreetmap.org/**',route=>route.fulfill({contentType:'image/png',body:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+nmv0AAAAASUVORK5CYII=','base64')}))
  await page.addInitScript(()=>Object.defineProperty(navigator.mediaDevices,'getUserMedia',{value:async()=>{throw new DOMException('Denied','NotAllowedError')}}))
  await page.goto('./')
  await expect(page.getByTestId('pwa-status')).toHaveText('Офлайн-доступ готов',{timeout:30_000})
  if(await page.getByRole('button',{name:'Пропустить все обзоры'}).isVisible())await page.getByRole('button',{name:'Пропустить все обзоры'}).click()
  if(isMobile)await page.locator('html').evaluate(el=>{el.style.fontSize='200%'})
  const before=await records(page)
  const nav=page.getByRole('navigation',{name:'Основная навигация'})
  await page.getByRole('button',{name:'Настройки',exact:true}).click()
  const settings=page.getByRole('dialog',{name:'Настройки',exact:true})
  await expandAndCollapse(page,settings,'Что работает без сети')
  await settings.getByRole('button',{name:'Закрыть настройки'}).click()

  await nav.getByRole('button',{name:'Графики',exact:true}).click()
  await expandAndCollapse(page,page.getByRole('region',{name:'Итоги КБЖУ'}),'Сравнение с предыдущим периодом')

  await nav.getByRole('button',{name:'Рецепты',exact:true}).click()
  await page.getByRole('button',{name:'Импорт с ИИ'}).click()
  const importer=page.getByRole('dialog',{name:'Импорт рецептов с ИИ'})
  await expandAndCollapse(page,importer,'Промпт и формат JSON')
  await page.keyboard.press('Escape')
  await expect(importer).toHaveCount(0)

  await page.getByRole('button',{name:'Карта',exact:true}).click()
  const map=page.getByRole('region',{name:'Карта заведений',exact:true})
  await expandAndCollapse(page,map,'Подходит под мой запрос')
  await expect(map.getByText('Выбрать область вручную',{exact:true})).toHaveCount(0)
  await page.getByRole('button',{name:'Назад к разделу'}).click()

  await page.getByRole('button',{name:'Открыть сканер',exact:true}).click()
  const scanner=page.getByRole('dialog',{name:'Сканер',exact:true})
  await expect(scanner.getByTestId('scanner-error')).toContainText('Камера недоступна')
  await expandAndCollapse(page,scanner,'Другие способы')
  await scanner.getByText('Другие способы',{exact:true}).click()
  await expandAndCollapse(page,scanner,'Ввести штрихкод вручную')
  await scanner.getByRole('button',{name:'Найти еду вручную'}).click()
  const candidates=scanner.getByTestId('food-candidates-popup')
  await expandAndCollapse(page,candidates,'Модели и лицензии')
  await candidates.getByRole('button',{name:'Закрыть варианты'}).click()
  await scanner.getByRole('button',{name:'Закрыть сканер'}).click()
  await expect(scanner).toHaveCount(0)
  expect(await page.locator('details:not([data-expansion-item])').count()).toBe(0)
  expect(await records(page)).toEqual(before)
})
