import { expect,test } from '@playwright/test'

for(const width of [320,360,393,768,1024]) {
  test(`Material shell at ${width}px stays navigable and fits viewport`,async ({page})=>{
    await page.setViewportSize({width,height:800})
    await page.goto('./')
    const nav=page.getByRole('navigation',{name:'Основная навигация'})
    await expect(nav.getByRole('button')).toHaveCount(4)
    for(const name of ['Рацион','Закупки','Рецепты','Продукты']){
      const destination=nav.getByRole('button',{name,exact:true})
      await expect(destination).toBeInViewport()
      const box=await destination.boundingBox()
      expect(box?.height).toBeGreaterThanOrEqual(48)
      expect(box?.width).toBeGreaterThanOrEqual(48)
      await destination.click()
      await expect(destination).toHaveAttribute('aria-current','page')
      await expect(page.getByRole('heading',{name,exact:true})).toBeVisible()
      expect(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth)).toBe(true)
    }
    const settings=page.getByRole('button',{name:'Настройки',exact:true})
    await expect(settings).toBeVisible()
    const box=await settings.boundingBox()
    expect(box?.height).toBeGreaterThanOrEqual(48)
    expect(box?.width).toBeGreaterThanOrEqual(48)
    await settings.focus()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('dialog',{name:'Настройки'})).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog',{name:'Настройки'})).not.toBeVisible()
    await expect(settings).toBeFocused()
    const info=await nav.evaluate(element=>{
      const parent=element.parentElement!
      const bounds=parent.getBoundingClientRect()
      return {position:getComputedStyle(parent).position,width:bounds.width,bottom:bounds.bottom}
    })
    if(width<600){expect(info.position).toBe('fixed');expect(info.bottom).toBe(800)}
    else {expect(info.position).toBe('sticky');expect(info.width).toBe(width<840?104:224)}
  })
}
test('reduced motion and keyboard focus remain accessible',async({page})=>{
  await page.emulateMedia({reducedMotion:'reduce'})
  await page.goto('./')
  const nav=page.getByRole('navigation',{name:'Основная навигация'})
  const first=nav.getByRole('button',{name:'Рацион'})
  const skip=page.getByRole('link',{name:'Перейти к содержимому'})
  // Vite's load event may precede React's initial shell commit.
  // Wait for the real initial controls, without moving keyboard focus.
  await expect(skip).toBeVisible()
  await expect(first).toHaveAttribute('aria-current','page')
  await page.keyboard.press('Tab')
  await expect(skip).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(first).toBeFocused()
  // Focus can settle one animation/style frame after Tab in Chromium. Wait for
  // the exact authored contour, rather than sampling the interim UA outline.
  await expect(first).toHaveCSS('outline-width','2px')
  await expect(first).toHaveCSS('outline-style','solid')
  expect(await first.evaluate(e=>e.matches(':focus-visible'))).toBe(true)
  const transition=await first.evaluate(e=>getComputedStyle(e).transitionDuration)
  expect(parseFloat(transition)).toBeLessThanOrEqual(.00002)
})
test('skip link is hidden until keyboard focus even at 320px and 200% text',async({page})=>{
  await page.setViewportSize({width:320,height:800})
  await page.goto('./')
  const skip=page.getByRole('link',{name:'Перейти к содержимому'})
  await expect(skip).toBeVisible()
  await page.addStyleTag({content:'html{font-size:200%}'})
  await expect.poll(()=>skip.evaluate(el=>el.getBoundingClientRect().bottom)).toBeLessThanOrEqual(0)
  await page.keyboard.press('Tab')
  await expect(skip).toBeFocused()
  await expect(skip).toBeInViewport()
  expect(await skip.evaluate(el=>el.getBoundingClientRect().right<=document.documentElement.clientWidth+0.001)).toBe(true)
})
test('PWA retains cold offline navigation after shell redesign',async({page,context})=>{
  await page.goto('./')
  await expect(page.getByTestId('pwa-status')).toContainText('Офлайн-доступ готов',{timeout:30000})
  await context.setOffline(true)
  await page.close()
  const reopened=await context.newPage()
  await reopened.goto('./')
  await expect(reopened.getByTestId('pwa-status')).toContainText('Без сети')
  await reopened.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name:'Рецепты'}).click()
  await expect(reopened.getByRole('heading',{name:'Рецепты',exact:true})).toBeVisible()
})

test('short landscape rail scrolls independently so every destination and settings remain reachable',async({page})=>{
  await page.setViewportSize({width:768,height:320})
  await page.goto('./')
  const nav=page.getByRole('navigation',{name:'Основная навигация'})
  for(const name of ['Рацион','Закупки','Рецепты','Продукты']){
    const button=nav.getByRole('button',{name,exact:true})
    await button.scrollIntoViewIfNeeded()
    await expect(button).toBeInViewport()
    await button.click()
    await expect(button).toHaveAttribute('aria-current','page')
  }
  const settings=page.getByRole('button',{name:'Настройки',exact:true})
  await settings.scrollIntoViewIfNeeded()
  await expect(settings).toBeInViewport()
  await settings.click()
  await expect(page.getByRole('dialog',{name:'Настройки'})).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(settings).toBeFocused()
})

test('shell removes repetitive technical badges but keeps offline and backup guidance',async({page})=>{
  await page.goto('./')
  await expect(page.getByTestId('pwa-status')).toContainText('Офлайн-доступ готов',{timeout:30000})
  await expect(page.getByText('Локальная версия',{exact:true})).toHaveCount(0)
  await page.getByRole('button',{name:'Настройки',exact:true}).click()
  const dialog=page.getByRole('dialog',{name:'Настройки'})
  await expect(dialog.getByText('Локально',{exact:true})).toHaveCount(0)
  await expect(dialog.getByText('Данные на устройстве',{exact:true})).toHaveCount(0)
  const backup=dialog.getByRole('region',{name:'Резервная копия'})
  await expect(backup.getByText(/Данные хранятся в этом браузере и могут исчезнуть/)).toBeVisible()
  await expect(backup.getByRole('button',{name:'Скачать копию',exact:true})).toBeEnabled()
  await expect(backup.getByText(/Копия не отправляется в интернет/)).toBeVisible()
  await dialog.getByText('Что работает без сети',{exact:true}).click()
  await expect(dialog.getByText(/распознавании этикетки.*может понадобиться интернет/)).toBeVisible()
  await expect(dialog.getByRole('link',{name:'Лицензии и источники'})).toBeVisible()
})
