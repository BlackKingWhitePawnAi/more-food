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
  test(`shared control alignment at ${width}px with normal and enlarged text`, async ({page,context}) => {
    await page.setViewportSize({width,height:800})
    await page.goto('./')
    const nav = page.getByRole('navigation',{name:'Основная навигация'})
    const cook = page.getByRole('button',{name:'Запланировать приготовление'})
    const eat = page.getByRole('button',{name:'Добавить употребление'})
    const badge = page.getByTestId('pwa-status')
    await expect(badge).toHaveText('Офлайн-доступ готов',{timeout:30000})
    // The ready announcement remains available to assistive technology, but
    // the compact header no longer paints it. Measure the real offline badge.
    await context.setOffline(true)
    await expect(badge).toHaveText('Без сети')
    for (const fontSize of ['100%', '125%']) {
      await page.locator('html').evaluate((element, value) => { element.style.fontSize=value },fontSize)
      for(const button of [cook,eat]) {
        const layout = await expectCentered(button)
        expect(layout.hostWidth).toBeGreaterThanOrEqual(48)
        expect(layout.hostHeight).toBeGreaterThanOrEqual(48)
      }
      if(width<600){
        const rows=await nav.locator('button').evaluateAll(buttons=>{
          const rows=new Map<number,{icons:number[];fits:boolean}>()
          for(const button of buttons){
            const b=button.getBoundingClientRect(),icon=button.querySelector('svg')!.getBoundingClientRect()
            const label=button.lastElementChild!,range=document.createRange();range.selectNodeContents(label)
            const text=range.getBoundingClientRect(),key=Math.round(b.top)
            const row=rows.get(key)??{icons:[],fits:true}
            row.icons.push(icon.top)
            row.fits&&=range.getClientRects().length===1&&text.left>=b.left-.5&&text.right<=b.right+.5&&icon.bottom<=text.top+.5&&b.width>=48&&b.height>=48
            rows.set(key,row)
          }
          return [...rows.values()]
        })
        expect(rows.flatMap(row=>row.icons)).toHaveLength(5)
        expect(rows.map(row=>row.icons.length)).toEqual(fontSize==='100%'?[5]:width<375?[3,2]:[5])
        for(const row of rows){expect(Math.max(...row.icons)-Math.min(...row.icons)).toBeLessThan(1);expect(row.fits).toBe(true)}
      }
      await expectCentered(badge)
      expect(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth)).toBe(true)
    }
    // Exercise a genuinely multiline badge in a compact card.
    await page.locator('html').evaluate(element=>{element.style.fontSize='200%'})
    await context.setOffline(false)
    await expect(badge).toHaveText('Офлайн-доступ готов')
    await page.getByRole('button',{name:'Настройки',exact:true}).click()
    const readyBadge=page.getByRole('dialog',{name:'Настройки'}).getByText('Офлайн-доступ готов',{exact:true}).locator('..')
    const multiline = await expectCentered(readyBadge,135)
    expect(multiline.labelHeight).toBeGreaterThan(32)
  })
}
