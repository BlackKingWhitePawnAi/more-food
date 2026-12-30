import { expect, test } from '@playwright/test'

test('licenses open from the settings dialog under repository hosting without external requests', async ({ page, context }) => {
  const base=new URL(test.info().project.use.baseURL!)
  base.port=String(Number(base.port)+1);base.pathname='/more-food/'
  await page.goto(base.href)
  await page.getByRole('button', { name: 'Настройки', exact: true }).click()
  const requests: string[] = []
  context.on('request', request => requests.push(request.url()))
  const popupPromise = page.waitForEvent('popup')
  await page.getByRole('link', { name: 'Лицензии и источники' }).click()
  const popup = await popupPromise
  await expect(popup).toHaveURL(new URL('licenses/index.html',base).href)
  await expect(popup.getByRole('heading', { name: 'Лицензии и источники' })).toBeVisible()
  await expect(popup.getByText('This software is based in part on the work of the Independent JPEG Group.', { exact: true })).toBeVisible()
  for (const name of ['Лицензия More Food (MIT)', 'Источники стартового каталога USDA', 'Лицензии зависимостей сборки', 'OCR-NOTICES.md', 'libjpeg-README.txt', 'native-sha256.txt', 'wrapper-MIT.txt','echarts-LICENSE.txt','echarts-NOTICE.txt','zrender-LICENSE.txt','tslib-LICENSE.txt','tslib-CopyrightNotice.txt','Источник Material Icons Settings (Outlined)','Material Icons — Apache License 2.0','Исходный Settings SVG 24 px']) {
    const link = popup.getByRole('link', { name, exact: true })
    await expect(link).toBeVisible()
    const href = await link.getAttribute('href')
    expect(href).toBeTruthy()
    const response = await context.request.get(new URL(href!, popup.url()).href)
    expect(response.ok()).toBeTruthy()
    expect((await response.body()).length).toBeGreaterThan(0)
  }
  expect(requests.every(url => url.startsWith(base.origin+'/'))).toBeTruthy()
})
