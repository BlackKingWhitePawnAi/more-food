import {openNewRecipe} from './recipe-header-helper'
import {catalogueCreateTrigger,openCatalogueCreate} from './catalogue-header-helper'
import { chooseIngredient } from './search-select-helper'
import { expect, test } from '@playwright/test'

test('core local data operations work after disconnecting an already loaded app', async ({ page, context }) => {
  await page.goto('./')
  const nav = page.getByRole('navigation', { name: 'Основная навигация' })
  await nav.getByRole('button', { name: 'Продукты', exact: true }).click()
  await expect(catalogueCreateTrigger(page)).toBeEnabled()
  await context.setOffline(true)
  await openCatalogueCreate(page,'ingredient')
  await page.getByLabel('Название', { exact: true }).fill('Офлайн ингредиент')
  await page.getByRole('button', { name: 'Сохранить', exact: true }).click()
  await expect(page.getByText('Офлайн ингредиент', { exact: true })).toBeVisible()
  await nav.getByRole('button', { name: 'Рецепты', exact: true }).click()
  await openNewRecipe(page)
  await page.getByLabel('Название рецепта').fill('Офлайн рецепт')
  await chooseIngredient(page,'Ингредиент 1','Офлайн ингредиент','Офлайн ингредиент')
  await page.getByLabel('Количество 1').fill('100')
  await page.getByRole('button', { name: 'Сохранить рецепт' }).click()
  await expect(page.getByRole('heading', { name: 'Офлайн рецепт', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Настройки', exact: true }).click()
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Скачать копию' }).click()
  expect((await download).suggestedFilename()).toMatch(/\.json$/)
  await context.setOffline(false)
})
