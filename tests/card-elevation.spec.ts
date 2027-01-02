import { expect, test, type Locator } from '@playwright/test'

test.beforeEach(async({page})=>{await page.addInitScript(()=>localStorage.setItem('more-food:theme:v1',JSON.stringify({version:1,mode:'light',start:'20:00',end:'07:00'})))})

async function expectRaised(card: Locator) {
  await expect(card).toBeVisible()
  const surface = await card.evaluate(el => {
    const css = getComputedStyle(el)
    return { border: css.borderTopColor, width: css.borderTopWidth, shadow: css.boxShadow }
  })
  expect(surface.width === '0px' || surface.border === 'rgba(0, 0, 0, 0)').toBe(true)
  expect(surface.shadow).not.toBe('none')
}

async function expectOutlined(card: Locator) {
  await expect(card).toBeVisible()
  const surface=await card.evaluate(el=>{const css=getComputedStyle(el);return {border:css.borderTopColor,width:css.borderTopWidth,shadow:css.boxShadow}})
  expect(surface).toEqual({border:'rgb(213, 221, 206)',width:'1px',shadow:'none'})
}

for (const width of [320,393]) {
  test(`major elevation, nested outlined cards and visible form controls at ${width}px`, async ({page}, info) => {
    await page.setViewportSize({width,height:800})
    await page.goto('./')
    await page.getByRole('button',{name:'Настройки',exact:true}).click()
    const settings=page.getByRole('dialog',{name:'Настройки'})
    await expectRaised(settings)
    await expectOutlined(settings.getByRole('region',{name:'Установка и офлайн-доступ'}))
    await expectOutlined(settings.getByRole('region',{name:'Резервная копия'}))
    await page.screenshot({path:info.outputPath(`settings-${width}.png`)})
    await page.keyboard.press('Escape')
    await page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name:'Продукты',exact:true}).click()
    await page.evaluate(()=>Object.defineProperty(navigator.mediaDevices,'getUserMedia',{configurable:true,value:async()=>{throw new DOMException('Denied','NotAllowedError')}}))
    await page.getByRole('button',{name:'Сканировать товар',exact:true}).click()
    const scanner=page.getByRole('dialog',{name:'Сканировать товар'})
    await expectRaised(scanner)
    await expect(scanner.getByTestId('scanner-error')).toContainText('Камера недоступна')
    const field=scanner.getByRole('button',{name:'Включить камеру',exact:true})
    await expect(field.locator('../..')).toBeVisible()
    await expect(scanner.getByRole('button',{name:'Без штрихкода',exact:true})).not.toBeVisible()
    await scanner.getByText('Другие способы',{exact:true}).click()
    await expect(scanner.getByRole('button',{name:'Без штрихкода',exact:true})).toBeVisible()
    await expect(scanner.getByRole('textbox',{name:'Штрихкод'})).toHaveCount(0)
    await page.keyboard.press('Tab')
    await field.focus()
    await expect(field).toBeFocused()
    const control=await field.evaluate(el=>({width:el.getBoundingClientRect().width,height:el.getBoundingClientRect().height,outline:getComputedStyle(el).outlineWidth,outlineStyle:getComputedStyle(el).outlineStyle}))
    expect(parseFloat(control.outline)).toBeGreaterThanOrEqual(2)
    expect(control.outlineStyle).not.toBe('none')
    expect(control.width).toBeGreaterThanOrEqual(48)
    expect(control.height).toBeGreaterThanOrEqual(48)
    await page.screenshot({path:info.outputPath(`scanner-${width}.png`)})
    await scanner.getByRole('button',{name:'Закрыть сканер'}).click()
    await page.getByRole('button',{name:'Распознать этикетку по фото',exact:true}).click()
    const shell=page.getByRole('dialog',{name:'Распознавание этикетки'})
    await expectRaised(shell)
    const ocr=shell.getByRole('region',{name:'Распознавание этикетки'})
    await expectOutlined(ocr.getByRole('heading',{name:'Фото этикетки',exact:true}).locator('../..'))
    await expectOutlined(ocr.getByRole('heading',{name:'Распознанный текст / ручной ввод',exact:true}).locator('../..'))
    await ocr.getByRole('heading',{name:'Фото этикетки',exact:true}).scrollIntoViewIfNeeded()
    await page.screenshot({path:info.outputPath(`ocr-${width}.png`)})
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+1)).toBe(true)
  })
}
