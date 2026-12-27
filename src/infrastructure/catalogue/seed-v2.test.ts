import 'fake-indexeddb/auto'
import { afterEach, describe, expect, it } from 'vitest'
import { searchIngredients } from '../../domain/catalogue/search'
import { starterIngredients } from './seed'
import { expandedStarterIngredients, additionalStarterIngredients, ingredientFromUsda, initializeExpandedCatalogueSeed } from './seed-v2'
import { usdaSeedRows } from './usda-seed-data'
import { MoreFoodDatabase } from './repository'

let db: MoreFoodDatabase | undefined
afterEach(async () => { if (db) await db.delete(); db = undefined })

describe('USDA SR Legacy seed v2', () => {
  it('meets target size, unique stable IDs, verified source and raw/cooked separation', () => {
    const expanded = expandedStarterIngredients()
    expect(expanded.length).toBeGreaterThanOrEqual(150)
    expect(expanded.length).toBeLessThanOrEqual(300)
    expect(new Set(expanded.map(item => item.id)).size).toBe(expanded.length)
    expect(new Set(usdaSeedRows.map(row => row.fdcId)).size).toBe(usdaSeedRows.length)
    expect(expanded.filter(item => item.defaultNutrition)).toHaveLength(usdaSeedRows.length)
    for (const item of expanded.filter(item => item.defaultNutrition)) {
      expect(item.license).toBe('CC0-1.0')
      expect(item.sourceUrl).toContain(item.sourceId)
      expect(item.defaultNutrition?.basis).toBe('per100g')
      expect(item.densityGPerMl).toBeUndefined()
      expect(item.pieceWeightG).toBeUndefined()
    }
    expect(searchIngredients(expanded, 'гречка').map(item => item.id)).toEqual(['seed:buckwheat-dry'])
    expect(searchIngredients(expanded, 'гречневая каша').map(item => item.id)).toEqual(['seed:usda-buckwheat-cooked'])
    const raw = expanded.find(item => item.id === 'seed:buckwheat-dry')!
    expect(raw.sourceId).toBe('170685')
    expect(raw.defaultNutrition).toEqual({basis:'per100g',kcal:346,proteinG:11.73,fatG:2.71,carbsG:74.95})
    const cooked = expanded.find(item => item.id === 'seed:usda-buckwheat-cooked')!
    expect(cooked.sourceId).toBe('170686')
    expect(cooked.defaultNutrition).toEqual({basis:'per100g',kcal:92,proteinG:3.38,fatG:.62,carbsG:19.94})
    const salt = expanded.find(item => item.id === 'seed:salt')!
    expect(salt.defaultNutrition?.kcal).toBe(0) // USDA reports 0, not missing.
    // Generic item not accurately mapped to USDA is deliberately unknown, not zero.
    expect(expanded.find(item=>item.id==='seed:milk')?.defaultNutrition).toBeUndefined()
  })

  it('does not coerce missing cells into zero', () => {
    const item = ingredientFromUsda({
      slug:'test-missing',fdcId:'test-fixture',description:'Synthetic test ONLY',name:'Тест',
      category:'Тест',baseUnit:'g',kcal:null,proteinG:null,fatG:0,carbsG:1.5,
    })
    expect(item.defaultNutrition).toEqual({basis:'per100g',kcal:null,proteinG:null,fatG:0,carbsG:1.5})
  })

  it('fresh install populates both markers and does not overwrite existing IDs', async () => {
    db = new MoreFoodDatabase('seed-test-' + crypto.randomUUID())
    const original = starterIngredients()[0]!
    const customized = {...original, name:'Моя запись', nameNormalized:'моя запись'}
    await db.ingredients.add(customized)
    await initializeExpandedCatalogueSeed(db)
    expect(await db.ingredients.get(original.id)).toEqual(customized)
    expect(await db.ingredients.count()).toBe(expandedStarterIngredients().length)
    expect(await db.catalogueMeta.get('seed:v1')).toBeDefined()
    expect(await db.catalogueMeta.get('seed:v2')).toBeDefined()
  })

  it('v1 migration adds only new IDs; user edits and deletions survive and v2 is idempotent', async () => {
    db = new MoreFoodDatabase('seed-test-' + crypto.randomUUID())
    const original = starterIngredients()
    await db.ingredients.bulkAdd(original)
    await db.catalogueMeta.add({key:'seed:v1',value:'complete'})
    const customized = {...original[0]!,name:'Своё название',nameNormalized:'свое название'}
    const deleted = original[1]!
    await db.ingredients.put(customized)
    await db.ingredients.delete(deleted.id)
    const preexisting = {...additionalStarterIngredients()[0]!,name:'Already edited',nameNormalized:'already edited'}
    await db.ingredients.add(preexisting)
    await initializeExpandedCatalogueSeed(db)
    expect(await db.ingredients.get(customized.id)).toEqual(customized)
    expect(await db.ingredients.get(deleted.id)).toBeUndefined()
    expect(await db.ingredients.get(preexisting.id)).toEqual(preexisting)
    expect(await db.ingredients.count()).toBe(original.length - 1 + additionalStarterIngredients().length)
    await db.ingredients.delete(preexisting.id)
    const afterDelete = await db.ingredients.count()
    await initializeExpandedCatalogueSeed(db)
    expect(await db.ingredients.count()).toBe(afterDelete)
    expect(await db.ingredients.get(preexisting.id)).toBeUndefined()
  })
})
