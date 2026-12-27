import type { Ingredient } from '../../domain/catalogue/types'
import { validateIngredient } from '../../domain/catalogue/validation'
import type { MoreFoodDatabase } from './repository'
import { starterIngredients } from './seed'
import { usdaSeedRows, type UsdaSeedRow } from './usda-seed-data'

const oldSeeds = () => new Map(starterIngredients().map(item => [item.id, item]))
const retrievedAt = '2026-12-27' // Official SR Legacy April 2018 CSV archive extraction date.

export function ingredientFromUsda(row: UsdaSeedRow, previous?: Ingredient): Ingredient {
  const id = 'seed:' + row.slug
  const source = {
    source: 'seed' as const,
    sourceId: row.fdcId,
    sourceUrl: `https://fdc.nal.usda.gov/food-details/${row.fdcId}/nutrients`,
    license: 'CC0-1.0',
    retrievedAt,
  }
  const nutrition = {
    basis: 'per100g' as const,
    kcal: row.kcal,
    proteinG: row.proteinG,
    fatG: row.fatG,
    carbsG: row.carbsG,
  }
  if (previous) {
    // Only the original built-in row (never a live user row) is passed here.
    return validateIngredient({ ...previous, ...source, defaultNutrition: nutrition })
  }
  if (!row.name || !row.category || !row.baseUnit) throw new Error('Missing reviewed Russian metadata for ' + row.fdcId)
  return validateIngredient({
    id, name: row.name, category: row.category, baseUnit: row.baseUnit, aliases: row.aliases ?? [],
    ...source, defaultNutrition: nutrition,
  })
}

/** Initial install uses both the old reviewed vocabulary and sourced data; original IDs are retained. */
export function expandedStarterIngredients(): Ingredient[] {
  const ingredients = oldSeeds()
  for (const row of usdaSeedRows) {
    const id = 'seed:' + row.slug
    ingredients.set(id, ingredientFromUsda(row, ingredients.get(id)))
  }
  return [...ingredients.values()]
}

/** Existing v1 databases only receive entirely new IDs. Deleted/edited v1 items are never touched. */
export function additionalStarterIngredients(): Ingredient[] {
  const previous = oldSeeds()
  return usdaSeedRows.filter(row => !previous.has('seed:' + row.slug)).map(row => ingredientFromUsda(row))
}

/** Seed markers are independent of Dexie schema version. This is safe across schema migrations. */
export async function initializeExpandedCatalogueSeed(db: MoreFoodDatabase): Promise<void> {
  await db.transaction('rw', [db.ingredients, db.catalogueMeta], async () => {
    if (await db.catalogueMeta.get('seed:v2')) return
    const hasV1 = Boolean(await db.catalogueMeta.get('seed:v1'))
    const rows = hasV1 ? additionalStarterIngredients() : expandedStarterIngredients()
    for (const ingredient of rows) {
      // Only missing IDs are inserted, including on fresh install with preexisting user rows.
      if (!(await db.ingredients.get(ingredient.id))) await db.ingredients.add(ingredient)
    }
    if (!hasV1) await db.catalogueMeta.add({ key: 'seed:v1', value: 'complete' })
    await db.catalogueMeta.add({ key: 'seed:v2', value: 'complete' })
  })
}
