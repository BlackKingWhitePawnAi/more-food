import { expect, test } from '@playwright/test'

test('all five sections are reachable and settings is separate', async ({ page }) => {
  await page.goto('./')
  const navigation = page.getByRole('navigation', { name: 'Основная навигация' })
  await expect(page.getByRole('heading', { name: 'Рацион', exact: true })).toBeVisible()
  await expect(navigation.getByRole('button')).toHaveCount(5)
  for (const name of ['Закупки', 'Рецепты', 'Продукты', 'Графики', 'Рацион']) {
    await navigation.getByRole('button', { name, exact: true }).click()
    await expect(page.getByRole('heading', { name, exact: true })).toBeVisible()
    await expect(navigation.getByRole('button', { name, exact: true })).toHaveAttribute('aria-current', 'page')
  }
  await page.getByRole('button', { name: 'Настройки', exact: true }).click()
  await expect(page.getByRole('dialog', { name: 'Настройки' })).toBeVisible()
  await page.getByRole('button', { name: 'Готово' }).click()
  await expect(page.getByRole('dialog')).not.toBeVisible()
  await expect(page.getByRole('button', { name: 'Настройки', exact: true })).toBeFocused()
})

test('layout has no horizontal overflow and keeps navigation accessible', async ({ page, isMobile }) => {
  if (isMobile) await page.setViewportSize({ width: 320, height: 680 })
  await page.goto('./')
  const navigation = page.getByRole('navigation', { name: 'Основная навигация' })
  for (const button of await navigation.getByRole('button').all()) {
    await expect(button).toBeInViewport()
  }
  const dimensions = await page.evaluate(() => ({
    width: document.documentElement.clientWidth,
    contentWidth: document.documentElement.scrollWidth,
  }))
  expect(dimensions.contentWidth).toBeLessThanOrEqual(dimensions.width)
})


test('production bundle works under a GitHub Pages project subpath', async ({ page }) => {
  const failed: string[] = []
  page.on('pageerror', (error) => failed.push(error.message))
  page.on('response', (response) => {
    if (response.status() >= 400) failed.push(response.url())
  })
  await page.goto('http://127.0.0.1:4174/more-food/')
  await expect(page.getByRole('heading', { name: 'Рацион', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Закупки', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Закупки', exact: true })).toBeVisible()
  const stylesheet = await page.locator('link[rel=stylesheet]').getAttribute('href')
  expect(stylesheet).toMatch(/^\.\/assets\//)
  expect(failed).toEqual([])
})
