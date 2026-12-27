import { expect, test, type Page } from '@playwright/test'

async function recipeCount(page: Page): Promise<number> {
  return page.evaluate(() => new Promise<number>((resolve, reject) => {
    const open = indexedDB.open('more-food')
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      const request = db.transaction('recipes', 'readonly').objectStore('recipes').count()
      request.onerror = () => { db.close(); reject(request.error) }
      request.onsuccess = () => { db.close(); resolve(request.result) }
    }
  }))
}

test('imports confirmed package rows and optional exclusion into an editable form, saving only on explicit Save', async ({ page }) => {
  await page.goto('./')
  const navigation = page.getByRole('navigation', { name: 'Основная навигация' })
  await navigation.getByRole('button', { name: 'Продукты', exact: true }).click()
  await page.getByRole('button', { name: 'Добавить товар' }).click()
  await page.getByRole('combobox', { name: 'Ингредиент', exact: true }).selectOption({ label: 'Гречневая крупа сухая' })
  await page.getByLabel('Название', { exact: true }).fill('Гречка тестовая для импорта')
  await page.getByLabel('Бренд', { exact: true }).fill('Учебный')
  await page.getByLabel('Размер упаковки').fill('800')
  await page.getByRole('button', { name: 'Сохранить', exact: true }).click()
  await expect(page.getByRole('listitem').filter({ hasText: 'Гречка тестовая для импорта' })).toBeVisible()

  await navigation.getByRole('button', { name: 'Рецепты', exact: true }).click()
  const importRecipe = async (title: string, testReason: boolean) => {
    await page.getByRole('button', { name: 'Импорт из текста' }).click()
    await page.getByLabel('Текст рецепта').fill(`${title} (2 порции)\nГречка Учебный — 1/2 пачки (800 г)\nСоль — по вкусу\nСмешать всё.`)
    await page.getByRole('button', { name: 'Распознать текст' }).click()
    await expect(page.getByLabel('Название из текста')).toHaveValue(title)
    await expect(page.getByLabel('Порции из текста')).toHaveValue('2')
    await expect(page.getByLabel('Количество строки 1')).toHaveValue('1/2')
    await expect(page.getByLabel('Единица строки 1')).toHaveValue('package')
    await expect(page.getByLabel('Товар строки 1').locator('option:checked')).toContainText('Гречка тестовая для импорта')
    await expect(page.getByText('Соль — по вкусу', { exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Сохранить рецепт' })).toHaveCount(0)
    const transfer = page.getByRole('button', { name: 'Перенести в форму рецепта' })
    await expect(transfer).toBeDisabled()
    await page.getByLabel('Подтверждаю данные строки 1').check()
    await page.getByLabel('Исключить строку 2 из количественного рецепта').check()
    if (testReason) {
      await page.getByLabel('Подтверждаю исключение строки 2').check()
      await transfer.click()
      await expect(page.getByRole('alert')).toContainText('причину исключения')
    }
    await page.getByLabel('Причина исключения 2').fill('по вкусу')
    await expect(transfer).toBeDisabled()
    await page.getByLabel('Подтверждаю исключение строки 2').check()
    await transfer.click()
    await expect(page.getByLabel('Название рецепта')).toHaveValue(title)
    await expect(page.getByText('Нормализовано: 400 г')).toBeVisible()
    await expect(page.getByLabel('Приготовление (необязательно)')).toHaveValue('Смешать всё.\n\nНе участвует в расчёте закупок:\n- Соль — по вкусу (причина: по вкусу)')
    await expect(page.getByLabel('Ингредиент 2', { exact: true })).toHaveCount(0)
  }

  await importRecipe('Импортированный гарнир', true)
  expect(await recipeCount(page)).toBe(0)
  // Editable form remains the final authority: change amount before saving.
  await page.getByLabel('Количество 1').fill('1/4')
  await expect(page.getByText('Нормализовано: 200 г')).toBeVisible()
  await page.getByRole('button', { name: 'Сохранить рецепт' }).click()
  await expect(page.getByRole('heading', { name: 'Импортированный гарнир' })).toBeVisible()
  await expect(page.getByText('Зафиксированная фасовка: 800 г')).toBeVisible()
  expect(await recipeCount(page)).toBe(1)
  await page.getByRole('article').filter({ hasText: 'Импортированный гарнир' }).getByText('Приготовление', { exact: true }).click()
  await expect(page.getByText('Соль — по вкусу (причина: по вкусу)', { exact: false })).toBeVisible()

  // Another import with the same line offsets must get independent persisted IDs.
  await importRecipe('Импортированный десерт', false)
  expect(await recipeCount(page)).toBe(1)
  await page.getByRole('button', { name: 'Сохранить рецепт' }).click()
  await expect(page.getByRole('heading', { name: 'Импортированный десерт' })).toBeVisible()
  expect(await recipeCount(page)).toBe(2)
  await page.reload()
  await navigation.getByRole('button', { name: 'Рецепты', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Импортированный гарнир' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Импортированный десерт' })).toBeVisible()
})

test('incompatible units and ranges require correction and cancelling the transferred draft writes nothing', async ({ page }) => {
  await page.goto('./')
  await page.getByRole('navigation', { name: 'Основная навигация' }).getByRole('button', { name: 'Рецепты', exact: true }).click()
  await page.getByRole('button', { name: 'Импорт из текста' }).click()
  await page.getByLabel('Текст рецепта').fill('Каша с курицей (2 порции)\nГречка — 100 мл\nКуриная грудка — 2–3 шт.')
  await page.getByRole('button', { name: 'Распознать текст' }).click()
  await expect(page.getByText('Уточните одно значение из диапазона.')).toBeVisible()
  await expect(page.getByLabel('Количество строки 2')).toHaveValue('')
  await page.getByLabel('Количество строки 2').fill('500')
  await page.getByLabel('Единица строки 2').selectOption('g')
  await page.getByLabel('Подтверждаю данные строки 1').check()
  await page.getByLabel('Подтверждаю данные строки 2').check()
  const transfer = page.getByRole('button', { name: 'Перенести в форму рецепта' })
  await transfer.click()
  await expect(page.getByRole('alert')).toContainText('плотность')
  await page.getByLabel('Единица строки 1').selectOption('g')
  await expect(transfer).toBeDisabled()
  await page.getByLabel('Подтверждаю данные строки 1').check()
  await transfer.click()
  await expect(page.getByText('Нормализовано: 100 г')).toBeVisible()
  await expect(page.getByText('Нормализовано: 500 г')).toBeVisible()
  await page.getByRole('button', { name: 'Отмена', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Храните свои рецепты' })).toBeVisible()
  expect(await recipeCount(page)).toBe(0)
})

test('spoon measures require an explicitly typed converted amount', async ({ page }) => {
  await page.goto('./')
  await page.getByRole('navigation', { name: 'Основная навигация' }).getByRole('button', { name: 'Рецепты', exact: true }).click()
  await page.getByRole('button', { name: 'Импорт из текста' }).click()
  await page.getByLabel('Текст рецепта').fill('Соус (2 порции)\nОливковое масло — 1 ст. л.')
  await page.getByRole('button', { name: 'Распознать текст' }).click()
  await expect(page.getByLabel('Количество строки 1')).toHaveValue('')
  await expect(page.getByLabel('Единица строки 1')).toHaveValue('')
  await page.getByLabel('Единица строки 1').selectOption('ml')
  await page.getByLabel('Подтверждаю данные строки 1').check()
  const transfer = page.getByRole('button', { name: 'Перенести в форму рецепта' })
  await transfer.click()
  await expect(page.getByRole('alert')).toContainText('заполните ингредиент, количество и единицу')
  await page.getByLabel('Количество строки 1').fill('15')
  await page.getByLabel('Подтверждаю данные строки 1').check()
  await transfer.click()
  await expect(page.getByText('Нормализовано: 15 мл')).toBeVisible()
  expect(await recipeCount(page)).toBe(0)
})
