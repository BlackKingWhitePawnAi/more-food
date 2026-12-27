import { expect, test, type Locator } from '@playwright/test'

async function expectCentered(control: Locator, width?: number) {
  await expect(control).toBeVisible()
  if (width) await control.evaluate((element, value) => { element.style.width = value+'px' }, width)
  const layout = await control.evaluate(element => {
    const icon = element.querySelector('svg')!
    const label = icon.nextElementSibling!
    const host = element.getBoundingClientRect(), glyph = icon.getBoundingClientRect(), text = label.getBoundingClientRect()
    return {
      hostHeight: host.height, hostWidth: host.width,
      dy: Math.abs(glyph.y+glyph.height/2-text.y-text.height/2),
      dx: Math.abs((glyph.left+text.right)/2-(host.left+host.right)/2),
      iconWidth: glyph.width, intendedWidth: Number(icon.getAttribute('width')),
      textFits: label.scrollWidth <= label.clientWidth+1 && text.right <= host.right+1 && glyph.left >= host.left-1,
      labelHeight: text.height,
    }
  })
  expect(layout.dy).toBeLessThan(1.5)
  expect(layout.dx).toBeLessThan(1.5)
  expect(layout.iconWidth).toBe(layout.intendedWidth)
  expect(layout.textFits).toBe(true)
  return layout
}

for (const width of [320,360,393,430,768]) {
  test(`shared control alignment at ${width}px with normal and enlarged text`, async ({page}) => {
    await page.setViewportSize({width,height:800})
    await page.goto('./')
    const nav = page.getByRole('navigation',{name:'Основная навигация'})
    const cook = page.getByRole('button',{name:'Запланировать приготовление'})
    const eat = page.getByRole('button',{name:'Запланировать съесть готовую порцию'})
    const badge = page.getByTestId('pwa-status')
    for (const fontSize of ['100%', '125%']) {
      await page.locator('html').evaluate((element, value) => { element.style.fontSize=value },fontSize)
      for(const button of [cook,eat]) {
        const layout = await expectCentered(button)
        expect(layout.hostWidth).toBeGreaterThanOrEqual(48)
        expect(layout.hostHeight).toBeGreaterThanOrEqual(48)
      }
      const iconTops = await nav.locator('button svg').evaluateAll(icons=>icons.map(icon=>icon.getBoundingClientRect().top))
      if (width<600) expect(Math.max(...iconTops)-Math.min(...iconTops)).toBeLessThan(1)
      await expectCentered(badge)
      expect(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth)).toBe(true)
    }
    // Exercise a genuinely multiline badge in a compact card.
    await page.locator('html').evaluate(element=>{element.style.fontSize='200%'})
    const multiline = await expectCentered(badge,135)
    expect(multiline.labelHeight).toBeGreaterThan(32)
  })
}
