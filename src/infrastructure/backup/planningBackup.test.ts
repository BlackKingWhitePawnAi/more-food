import 'fake-indexeddb/auto'
import { afterEach, describe, expect, it } from 'vitest'
import { MoreFoodDatabase } from '../catalogue/repository'
import { PlanningRepository } from '../planning/repository'
import type { ResolvedRecipe } from '../../domain/recipes'
import { normalizeRecipeItem } from '../../domain/recipes'
import { validateIngredient, validateProduct } from '../../domain/catalogue/validation'
import { planningBackupCodec, exportPlanningBackup, restorePlanningBackup, inspectPlanningBackup } from './planningBackup'
import { recipeBackupCodec } from './recipeBackup'
import { catalogueBackupCodec } from './catalogueBackup'
import { BackupError, serializeBackup, deserializeBackup } from './format'

const now = '2026-12-27T09:00:00.000Z'
const date = '2026-12-27'
const next = '2026-12-28'
const databases: MoreFoodDatabase[] = []

class TestDatabase extends MoreFoodDatabase {
  constructor() {
    super('full-backup-' + crypto.randomUUID())
    databases.push(this)
  }
}
afterEach(async () => {
  for (const db of databases.splice(0)) {
    db.close()
    await db.delete()
  }
})

async function populate(db: TestDatabase) {
  const ingredient = validateIngredient({ id: 'i1', name: 'Гречка', aliases: [], baseUnit: 'g', source: 'manual' })
  const product = validateProduct({
    id: 'p1', ingredientId: 'i1', name: 'Крупа', packageUnit: 'g', packageQty: 900_000,
    purchaseMode: 'packaged', source: 'manual',
  }, ingredient, now)
  await db.ingredients.add(ingredient)
  await db.products.add(product)
  // Older package snapshot 800g is intentionally different from current SKU's 900g.
  const item = normalizeRecipeItem({
    id: 'ri1', ingredientId: ingredient.id, productId: product.id,
    inputAmount: '1/2', inputUnit: 'package',
    packageBasis: { productId: product.id, quantity: { milli: 800_000, unit: 'g' } },
  }, {
    ingredientId: ingredient.id, productId: product.id, baseUnit: 'g',
    nutritionSources: { ingredient: { basis: 'per100g', kcal: 340, proteinG: null, fatG: null, carbsG: null } },
  })
  if (!item.ok) throw new Error(item.error.message)
  const recipe: ResolvedRecipe = { id: 'r1', title: 'Гречка', servings: 2, items: [item.value] }
  const { items, ...record } = recipe
  await db.recipes.add({ ...record, createdAt: now, updatedAt: now })
  await db.recipeItems.add({ ...items[0]!, recipeId: recipe.id, order: 0 })
  const planning = new PlanningRepository(db, () => now, () => next)
  await planning.saveSettings([1, 3, 5], 14)
  await planning.purchase({ key: 'purchase1', productId: product.id, quantity: 900_000, unit: 'g', purchasedOn: date })
  await planning.scheduleCooking({ id: 'cook1', recipe, date, cookServings: 2, eatServings: 1 })
  await planning.scheduleEating({ id: 'eat1', batchId: 'cook1', date: next, servings: 1 })
  await planning.markCooked('cook1', date)
  await planning.markCooked('eat1', next)
  await planning.adjust({ key: 'adjust1', lotId: 'purchase:purchase1', remainingQty: 450_000, note: 'тест' })
  await db.catalogueMeta.add({ key: 'seed:v1', value: 'complete' })
}

async function example() {
  const db = new TestDatabase()
  await populate(db)
  return { db, backup: await exportPlanningBackup(db, now) }
}

// This is a local corruption fixture only; production parser accepts unknown, never trusts it.
type TableRow = Record<string, unknown>
type Envelope = { schemaVersion: number; tables: Record<string, TableRow[]> }
function corrupt(text: string, mutate: (envelope: Envelope) => void): string {
  const parsed = JSON.parse(text) as Envelope
  mutate(parsed)
  return JSON.stringify(parsed)
}

describe('full local-first backup', () => {
  it('exports every v3 table from the actual planning writer and restores identical bytes', async () => {
    const { backup } = await example()
    const parsed = deserializeBackup(planningBackupCodec, backup)
    expect(parsed.recipeItems[0]?.normalizedQty.milli).toBe(400_000)
    expect(parsed.products[0]?.packageQty).toBe(900_000)
    expect(parsed.stockLots[0]?.remainingQty).toBe(450_000)
    expect(parsed.cookedBatches[0]?.remainingServings).toBe(0)
    expect(parsed.stockOperations).toHaveLength(3)
    expect(parsed.mealPlans).toHaveLength(2)
    expect(parsed.settings[0]?.shoppingWeekdays).toEqual([1, 3, 5])
    const target = new TestDatabase()
    await restorePlanningBackup(target, backup)
    expect(await exportPlanningBackup(target, now)).toEqual(backup)
  })
  it('validates v2 codec with pinned package and rejects v2 under v3 codec rather than silently dropping tables', async () => {
    const { backup } = await example()
    const parsed = deserializeBackup(planningBackupCodec, backup)
    const v2 = {
      ingredients: parsed.ingredients, products: parsed.products, photos: parsed.photos,
      catalogueMeta: parsed.catalogueMeta, recipes: parsed.recipes, recipeItems: parsed.recipeItems,
    }
    const text = await serializeBackup(recipeBackupCodec, v2, now)
    expect(deserializeBackup(recipeBackupCodec, text)).toEqual(v2)
    expect(() => deserializeBackup(planningBackupCodec, text)).toThrow(/Версия/)
  })
  it('migrates valid v1/v2 backups only after explicit restore and exposes empty later tables in preview', async () => {
    const { db, backup } = await example()
    const old = deserializeBackup(planningBackupCodec, backup)
    const v1 = {
      ingredients: old.ingredients, products: old.products, photos: old.photos, catalogueMeta: old.catalogueMeta,
    }
    const v2 = { ...v1, recipes: old.recipes, recipeItems: old.recipeItems }
    const first = await serializeBackup(catalogueBackupCodec, v1, now)
    const second = await serializeBackup(recipeBackupCodec, v2, now)
    expect(inspectPlanningBackup(first).sourceVersion).toBe(1)
    expect(inspectPlanningBackup(first).data.recipes).toEqual([])
    expect(inspectPlanningBackup(second).sourceVersion).toBe(2)
    expect(inspectPlanningBackup(second).data.stockLots).toEqual([])
    expect(await exportPlanningBackup(db, now)).toEqual(backup)
    await restorePlanningBackup(db, second)
    expect(await db.recipes.count()).toBe(1)
    expect(await db.table('stockLots').count()).toBe(0)
    await restorePlanningBackup(db, first)
    expect(await db.recipes.count()).toBe(0)
    expect(await db.products.count()).toBe(1)
  })
  it('does not mutate v3 data on unknown newer version', async () => {
    const { db, backup } = await example()
    const future = corrupt(backup, x => { x.schemaVersion = 4 })
    await expect(restorePlanningBackup(db, future)).rejects.toThrow(/Версия/)
    expect(await exportPlanningBackup(db, now)).toEqual(backup)
  })
  it('rejects invalid recipe, frozen amount, and orphan links', async () => {
    const { backup } = await example()
    const mutations: Array<(x: Envelope) => void> = [
      x => { x.tables.recipeItems![0]!.recipeId = 'unknown' },
      x => { x.tables.recipeItems![0]!.productId = 'unknown' },
      x => { x.tables.recipeItems![0]!.normalizedQty = { milli: 450_000, unit: 'g' } },
      x => { x.tables.recipeItems![0]!.order = 2 },
      x => { x.tables.recipeItems = [] },
      x => { x.tables.mealPlans![0]!.recipeId = 'unknown' },
    ]
    for (const mutate of mutations) {
      const bad = corrupt(backup, mutate)
      expect(() => deserializeBackup(planningBackupCodec, bad)).toThrow(BackupError)
    }
  })
  it('rejects invalid stock, journal, meal/batch links, and settings', async () => {
    const { backup } = await example()
    const mutations: Array<(x: Envelope) => void> = [
      x => { x.tables.stockLots![0]!.remainingQty = -1 },
      x => { x.tables.stockLots![0]!.remainingQty = 451_000 },
      x => { x.tables.stockLots![0]!.expiresOn = '2026-12-26' },
      x => { x.tables.stockOperations!.push({ ...x.tables.stockOperations![0], id: 'other-id' }) },
      x => { x.tables.stockOperations!.splice(0, 1) },
      x => { x.tables.cookedBatches![0]!.remainingServings = 1 },
      x => { x.tables.mealPlans![0]!.batchId = 'unknown' },
      x => { x.tables.settings![0]!.horizonDays = 32 },
      x => { x.tables.settings![0]!.shoppingWeekdays = [1, 1] },
      x => { x.tables.stockOperations![0]!.lines = [{ lotId: 'missing', productId: 'p1', unit: 'g', beforeQty: 0, afterQty: 1, consumedQty: 0 }] },
    ]
    for (const mutate of mutations) {
      const bad = corrupt(backup, mutate)
      expect(() => deserializeBackup(planningBackupCodec, bad)).toThrow(BackupError)
    }
  })
  it('rejects a recalibrated balance whose cook operation under-consumes the frozen recipe', async () => {
    const { backup } = await example()
    const bad = corrupt(backup, x => {
      const lot = x.tables.stockLots![0]!
      lot.remainingQty = 849_999
      const consume = x.tables.stockOperations!.find(op => op.kind === 'consume')!
      consume.lines = [{ lotId: lot.id, productId: lot.productId, unit: 'g',
        beforeQty: 900_000, afterQty: 899_999, consumedQty: 1 }]
      const adjust = x.tables.stockOperations!.find(op => op.kind === 'adjust')!
      adjust.lines = [{ lotId: lot.id, productId: lot.productId, unit: 'g',
        beforeQty: 899_999, afterQty: 849_999, consumedQty: 50_000 }]
    })
    expect(() => deserializeBackup(planningBackupCodec, bad)).toThrow(/списание не соответствует/)
  })
  it('rejects a net-correct journal whose movements cannot form a contiguous path', async () => {
    const { backup } = await example()
    const bad = corrupt(backup, x => {
      const lot = x.tables.stockLots![0]!
      const adjust = x.tables.stockOperations!.find(op => op.kind === 'adjust')!
      adjust.lines = [{ lotId: lot.id, productId: lot.productId, unit: 'g',
        beforeQty: 200_000, afterQty: 150_000, consumedQty: 50_000 }]
    })
    expect(() => deserializeBackup(planningBackupCodec, bad)).toThrow(/последовательность движений/)
  })
  it('round-trips actual adjustment and untouched purchase reversals', async () => {
    const { db } = await example()
    const planning = new PlanningRepository(db, () => now, () => next)
    await planning.reverseOperation({ key: 'undo-adjust', operationId: 'adjust:adjust1' })
    await planning.purchase({ key: 'extra', productId: 'p1', quantity: 900_000, unit: 'g', purchasedOn: date })
    await planning.reverseOperation({ key: 'undo-extra', operationId: 'purchase:extra' })
    await planning.setBatchExpiry({ batchId: 'cook1', expiresOn: next })
    const text = await exportPlanningBackup(db, now)
    const parsed = deserializeBackup(planningBackupCodec, text)
    expect(parsed.stockLots.find(x => x.id === 'purchase:purchase1')?.remainingQty).toBe(500_000)
    expect(parsed.stockLots.find(x => x.id === 'purchase:extra')).toMatchObject({ remainingQty: 0, state: 'discarded' })
    expect(parsed.stockOperations.filter(x => x.kind === 'reversal')).toHaveLength(2)
    const target = new TestDatabase()
    await restorePlanningBackup(target, text)
    expect(await exportPlanningBackup(target, now)).toEqual(text)
    // An exact inverse must reference its original adjustment, never a cook.
    for (const mutate of [
      (x: Envelope) => { x.tables.stockOperations!.find(op => op.id === 'reverse:undo-adjust')!.referenceId = 'cook:cook1' },
      (x: Envelope) => {
        const original = x.tables.stockOperations!.find(op => op.id === 'reverse:undo-adjust')!
        x.tables.stockOperations!.push({ ...original, id: 'repeat-reversal', idempotencyKey: 'repeat-reversal' })
      },
      (x: Envelope) => {
        const original = x.tables.stockOperations!.find(op => op.id === 'reverse:undo-adjust')!
        original.lines = [{ lotId: 'purchase:purchase1', productId: 'p1', unit: 'g', beforeQty: 450_000, afterQty: 499_999, consumedQty: 0 }]
      },
      (x: Envelope) => {
        x.tables.stockLots!.find(lot => lot.id === 'purchase:extra')!.state = 'active'
      },
    ]) {
      expect(() => deserializeBackup(planningBackupCodec, corrupt(text, mutate))).toThrow(BackupError)
    }
  })
  it('rejects a cooked batch whose expiry predates actual eating', async () => {
    const { backup } = await example()
    const invalid = corrupt(backup, x => { x.tables.cookedBatches![0]!.expiresOn = date })
    expect(() => deserializeBackup(planningBackupCodec, invalid)).toThrow(/связь употребления/)
  })
  it('rolls back all earlier table changes if final settings write fails', async () => {
    const { db, backup } = await example()
    const replacement = corrupt(backup, x => { x.tables.settings![0]!.horizonDays = 7 })
    const reject = () => { throw new Error('forced settings write failure') }
    const table = db.table('settings')
    table.hook('creating', reject)
    try { await expect(restorePlanningBackup(db, replacement)).rejects.toThrow('forced settings write failure') }
    finally { table.hook('creating').unsubscribe(reject) }
    expect(await exportPlanningBackup(db, now)).toEqual(backup)
  })
})
