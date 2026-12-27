import { expect, test } from '@playwright/test'

test('licenses open from the settings dialog under repository hosting without external requests', async ({ page, context }) => {
  await page.goto('http://127.0.0.1:4174/more-food/')
  await page.getByRole('button', { name: 'Настройки', exact: true }).click()
  const requests: string[] = []
  context.on('request', request => requests.push(request.url()))
  const popupPromise = page.waitForEvent('popup')
  await page.getByRole('link', { name: 'Лицензии и источники' }).click()
  const popup = await popupPromise
  await expect(popup).toHaveURL('http://127.0.0.1:4174/more-food/licenses/index.html')
  await expect(popup.getByRole('heading', { name: 'Лицензии и источники' })).toBeVisible()
  await expect(popup.getByText('This software is based in part on the work of the Independent JPEG Group.', { exact: true })).toBeVisible()
  for (const name of ['Лицензия More Food (MIT)', 'Источники стартового каталога USDA', 'Лицензии зависимостей сборки', 'OCR-NOTICES.md', 'libjpeg-README.txt', 'native-sha256.txt', 'wrapper-MIT.txt']) {
    const link = popup.getByRole('link', { name, exact: true })
    await expect(link).toBeVisible()
    const href = await link.getAttribute('href')
    expect(href).toBeTruthy()
    const response = await context.request.get(new URL(href!, popup.url()).href)
    expect(response.ok()).toBeTruthy()
    expect((await response.body()).length).toBeGreaterThan(0)
  }
  expect(requests.every(url => url.startsWith('http://127.0.0.1:4174/'))).toBeTruthy()
})
