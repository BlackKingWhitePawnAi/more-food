import { expect, test, type Locator } from '@playwright/test'

async function expectRaised(card: Locator) {
  await expect(card).toBeVisible()
  const surface = await card.evaluate(el => {
    const css = getComputedStyle(el)
    return { border: css.borderTopColor, width: css.borderTopWidth, shadow: css.boxShadow }
  })
  expect(surface.width === '0px' || surface.border === 'rgba(0, 0, 0, 0)').toBe(true)
  expect(surface.shadow).not.toBe('none')
}

for (const width of [320,393]) {
  test(`soft card elevation and visible form controls at ${width}px`, async ({page}, info) => {
    await page.setViewportSize({width,height:800})
    await page.goto('./')
    await page.getByRole('button',{name:'Настройки',exact:true}).click()
    const settings=page.getByRole('dialog',{name:'Настройки'})
    await expectRaised(settings)
    await expectRaised(settings.getByRole('region',{name:'Установка и офлайн-доступ'}))
    await expectRaised(settings.getByRole('region',{name:'Резервная копия'}))
    await page.screenshot({path:info.outputPath(`settings-${width}.png`)})
    await page.keyboard.press('Escape')
    await page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name:'Продукты',exact:true}).click()
    await page.getByRole('button',{name:'Сканировать товар',exact:true}).click()
    const scanner=page.getByRole('dialog',{name:'Сканировать товар'})
    await expectRaised(scanner)
    await expectRaised(scanner.getByRole('heading',{name:'Ввод вручную'}).locator('..'))
    const field=scanner.getByRole('textbox',{name:'Штрихкод'})
    await page.keyboard.press('Tab')
    await field.focus()
    await expect(field).toBeFocused()
    const control=await field.evaluate(el=>({border:getComputedStyle(el).borderTopColor,width:getComputedStyle(el).borderTopWidth,outline:getComputedStyle(el).outlineWidth}))
    expect(control.border).not.toBe('rgba(0, 0, 0, 0)')
    expect(parseFloat(control.width)).toBeGreaterThanOrEqual(1)
    expect(parseFloat(control.outline)).toBeGreaterThanOrEqual(2)
    await page.screenshot({path:info.outputPath(`scanner-${width}.png`)})
    await scanner.getByRole('button',{name:'Закрыть сканер'}).click()
    await page.getByRole('button',{name:'Распознать фото этикетки',exact:true}).click()
    const ocr=page.getByRole('region',{name:'Распознавание этикетки'})
    await expectRaised(ocr.getByRole('heading',{name:'Фото этикетки',exact:true}).locator('../..'))
    await expectRaised(ocr.getByRole('heading',{name:'Распознанный текст / ручной ввод',exact:true}).locator('../..'))
    await ocr.getByRole('heading',{name:'Фото этикетки',exact:true}).scrollIntoViewIfNeeded()
    await page.screenshot({path:info.outputPath(`ocr-${width}.png`)})
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+1)).toBe(true)
  })
}
