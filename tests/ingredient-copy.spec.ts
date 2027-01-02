import {openCatalogueCreate} from './catalogue-header-helper'
import { expect, test, type Page } from '@playwright/test'
import { chooseIngredient } from './search-select-helper'
import {ingredientAction,ingredientMenuTrigger} from './ingredient-menu-helper'
import type { Ingredient, Product } from '../src/domain/catalogue/types'

async function snapshot(page: Page): Promise<{ ingredients: Ingredient[]; products: Product[] }> {
  return page.evaluate(() => new Promise((resolve, reject) => {
    const open = indexedDB.open('more-food')
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      const tx = db.transaction(['ingredients', 'products'], 'readonly')
      const ingredients = tx.objectStore('ingredients').getAll()
      const products = tx.objectStore('products').getAll()
      tx.oncomplete = () => { db.close(); resolve({ ingredients: ingredients.result, products: products.result }) }
      tx.onerror = () => { db.close(); reject(tx.error) }
    }
  }))
}

test('ingredient copy edits a distinct draft, cancels without writes, and preserves reference credit', async ({ page }) => {
  await page.goto('./')
  await page.getByRole('navigation', { name: 'Основная навигация' }).getByRole('button', { name: 'Продукты', exact: true }).click()
  const originalName = 'Авокадо сырой'
  await openCatalogueCreate(page,'product')
  await chooseIngredient(page, 'Ингредиент', originalName)
  await page.getByLabel('Название', { exact: true }).fill('Авокадо товар для проверки связи')
  await page.getByLabel('Размер упаковки').fill('200')
  await page.getByRole('button', { name: 'Сохранить', exact: true }).click()
  await expect(page.getByText('Авокадо товар для проверки связи', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Любимый ☆' }).click()
  await expect(page.getByRole('button', { name: 'Любимый ★' })).toBeVisible()
  await page.getByRole('button', { name: /^Ингредиенты \(/ }).click()
  const search = page.getByRole('searchbox')
  await search.fill(originalName)
  const originalCard=page.getByRole('listitem').filter({has:page.getByRole('heading',{name:originalName,exact:true})})
  const trigger = ingredientMenuTrigger(originalCard)
  await expect(trigger).toBeEnabled()
  const originalSnapshot = await snapshot(page)
  const original = originalSnapshot.ingredients.find(item => item.name === originalName)!
  expect(original.sourceUrl).toBeTruthy()
  expect(original.aliases.length).toBeGreaterThan(0)
  expect(original.preferredProductId).toBeTruthy()
  expect(originalSnapshot.products.find(item=>item.id===original.preferredProductId)?.ingredientId).toBe(original.id)
  await ingredientAction(originalCard,'Копировать')
  await expect(page.getByRole('heading', { name: 'Копия ингредиента' })).toBeVisible()
  const name = page.getByLabel('Название', { exact: true })
  await expect(name).toBeFocused()
  await expect(name).toHaveValue(originalName + ' (копия)')
  await expect(page.getByLabel('Синонимы через запятую')).toHaveValue('')
  await expect(page.getByLabel('Категория')).toHaveValue(original.category!)
  await expect(page.getByLabel('Основная единица измерения')).toBeEnabled()
  await expect(page.getByLabel('Основная единица измерения')).toHaveValue(original.baseUnit)
  await expect(page.getByLabel('ккал', { exact: true })).toHaveValue(String(original.defaultNutrition?.kcal))
  await expect(page.getByLabel('Белки, г')).toHaveValue(String(original.defaultNutrition?.proteinG))
  await name.fill('Отменённая копия')
  expect(await snapshot(page)).toEqual(originalSnapshot)
  await page.getByRole('button', { name: 'Отмена', exact: true }).click()
  const question=page.getByRole('dialog',{name:'Закрыть без сохранения?'})
  await question.getByRole('button',{name:'Продолжить редактирование'}).click()
  await expect(name).toHaveValue('Отменённая копия')
  expect(await snapshot(page)).toEqual(originalSnapshot)
  await page.getByRole('button', { name: 'Отмена', exact: true }).click()
  await question.getByRole('button',{name:'Не сохранять'}).click()
  await expect(trigger).toBeFocused()
  expect(await snapshot(page)).toEqual(originalSnapshot)

  await ingredientAction(originalCard,'Копировать')
  await page.getByLabel('Основная единица измерения').selectOption('pcs')
  await page.getByLabel('Вес съедобной части одной штуки, г').fill('180')
  await page.getByLabel('Граммов в 1 мл (необязательно)').fill('1.12')
  await page.getByLabel('Белки, г').fill('0')
  await page.getByLabel('Синонимы через запятую').fill('Моя копия авокадо')
  await page.getByRole('button', { name: 'Сохранить', exact: true }).click()
  await expect(page.getByText(originalName + ' (копия)', { exact: true })).toBeVisible()
  const saved = await snapshot(page)
  expect(saved.ingredients).toHaveLength(originalSnapshot.ingredients.length + 1)
  expect(saved.ingredients.find(item => item.id === original.id)).toEqual(original)
  expect(saved.products).toEqual(originalSnapshot.products)
  const copy = saved.ingredients.find(item => item.name === originalName + ' (копия)')!
  expect(copy.id).not.toBe(original.id)
  expect(copy.preferredProductId).toBeUndefined()
  expect(copy).toMatchObject({
    source: original.source, sourceId: original.sourceId, sourceUrl: original.sourceUrl,
    retrievedAt: original.retrievedAt, license: original.license, category: original.category,
    baseUnit: 'pcs', pieceWeightG: 180, densityGPerMl: 1.12, aliases: ['Моя копия авокадо'],
    defaultNutrition: { ...original.defaultNutrition, proteinG: 0 },
  })
  await search.fill(originalName)
  await ingredientAction(originalCard,'Копировать')
  await expect(name).toHaveValue(originalName + ' (копия 2)')
  await page.getByRole('button', { name: 'Отмена', exact: true }).click()
  await expect(question).toHaveCount(0)
  await expect(trigger).toBeFocused()
  expect(await snapshot(page)).toEqual(saved)
  await page.reload()
  await page.getByRole('navigation', { name: 'Основная навигация' }).getByRole('button', { name: 'Продукты', exact: true }).click()
  await expect(page.getByText(copy.name, { exact: true })).toBeVisible()
  const card = page.getByRole('listitem').filter({ has: page.getByText(copy.name, { exact: true }) })
  await ingredientAction(card,'Изменить')
  await expect(page.getByLabel('Основная единица измерения')).toBeDisabled()
  await name.fill('Мой авокадо')
  await page.getByRole('button', { name: 'Сохранить', exact: true }).click()
  await expect(page.getByText('Мой авокадо', { exact: true })).toBeVisible()
  const final = await snapshot(page)
  expect(final.ingredients.find(item => item.id === copy.id)?.name).toBe('Мой авокадо')
  expect(final.ingredients.find(item => item.id === original.id)).toEqual(original)
})

test('ingredient action menu and the copy editor fit 320 px at 200% text', async ({ page }) => {
  await page.goto('./')
  await page.getByRole('navigation', { name: 'Основная навигация' }).getByRole('button', { name: 'Продукты', exact: true }).click()
  await page.getByRole('searchbox').fill('Авокадо сырой')
  const trigger = page.getByRole('button', { name: 'Действия ингредиента Авокадо сырой', exact: true })
  await expect(trigger).toBeEnabled()
  await page.setViewportSize({ width: 320, height: 900 })
  await page.addStyleTag({ content: 'html{font-size:200%}' })
  const card = page.getByRole('listitem').filter({ has: trigger })
  await trigger.click()
  const actions = await card.getByRole('menuitem').evaluateAll(buttons => buttons.map(button => {
    const rect = button.getBoundingClientRect()
    return { width:rect.width, height:rect.height, left:rect.left, right:rect.right }
  }))
  expect(actions).toHaveLength(3)
  for (const action of actions) {
    // DOMRect may report 47.99998474121094 for a CSS 48px target.
    // Round at 0.001 CSS-pixel precision, not to an integer pixel.
    expect(Math.round(action.width * 1000) / 1000).toBeGreaterThanOrEqual(48)
    expect(Math.round(action.height * 1000) / 1000).toBeGreaterThanOrEqual(48)
    expect(action.left).toBeGreaterThanOrEqual(0)
    expect(action.right).toBeLessThanOrEqual(320)
  }
  await card.getByRole('menuitem',{name:'Копировать',exact:true}).click()
  await expect(page.getByRole('heading', { name: 'Копия ингредиента' })).toBeVisible()
  const metrics = await page.locator('main form').evaluate(form => ({
    scroll:form.scrollWidth, client:form.clientWidth,
    document:document.documentElement.scrollWidth, viewport:window.innerWidth,
  }))
  expect(metrics.scroll).toBeLessThanOrEqual(metrics.client+1)
  expect(metrics.document).toBeLessThanOrEqual(metrics.viewport+1)
})
