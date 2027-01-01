import {isHomeRecipe,isHomeRecipeItem} from '../recipes/types'
import 'fake-indexeddb/auto'
import { afterEach, describe, expect, it } from 'vitest'
import { CatalogueRepository, MoreFoodDatabase } from '../catalogue/repository'
import type { MealPlanRecord, PlanSnapshot } from '../planning/types'
import { calculateNutrition } from '../../domain/nutrition'
import { PlanningRepository } from '../planning/repository'
import {ReceiptRepository} from '../planning/receiptRepository'
import {parseFiscalQr,fiscalReceiptId} from '../../domain/receipt/fiscal'
import type {NormalizedReceipt} from '../../domain/receipt/types'
import type { RecipeCategory, ResolvedRecipe } from '../../domain/recipes'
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

async function populate(db: TestDatabase,category?:RecipeCategory) {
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
  const recipe: ResolvedRecipe = { id: 'r1', title: 'Гречка', servings: 2, items: [item.value], ...(category===undefined?{}:{category}) }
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
type Envelope = { localePreference?:unknown; schemaVersion: number; tables: Record<string, TableRow[]> }
function corrupt(text: string, mutate: (envelope: Envelope) => void): string {
  const parsed = JSON.parse(text) as Envelope
  mutate(parsed)
  if(parsed.schemaVersion<17)delete parsed.localePreference
  return JSON.stringify(parsed)
}

// Seed the new wire format independently of the scheduling writer, which is tested separately.
async function mixedPlan() {
  const db = new TestDatabase()
  await populate(db)
  const ingredient = validateIngredient({ id:'i2', name:'Вода', aliases:[], baseUnit:'ml', source:'manual' })
  await db.ingredients.add(ingredient)
  const generic = normalizeRecipeItem({
    id:'ri2', ingredientId:ingredient.id, inputAmount:'250', inputUnit:'ml',
  }, { ingredientId:ingredient.id, baseUnit:'ml' })
  if (!generic.ok) throw new Error(generic.error.message)
  const pinned = (await db.recipeItems.get('ri1'))!
  if(pinned.sourceKind==='restaurant')throw new Error('Expected home fixture')
  const { recipeId: _recipeId, order: _order, ...pinnedItem } = pinned
  void _recipeId; void _order
  const recipe = { id:'mixed-recipe', title:'Смешанный рецепт', servings:2,
    items:[{...pinnedItem,id:'ri-mixed-pinned'}, generic.value] } satisfies ResolvedRecipe
  const nutrition=calculateNutrition(recipe)
  if (!nutrition.ok) throw new Error(nutrition.error.message)
  const snapshot:PlanSnapshot = { title:recipe.title, servings:recipe.servings,
    items: recipe.items.map(item=>({ ingredientId:item.ingredientId,
      ...(item.productId ? {productId:item.productId} : {}), normalizedQty:item.normalizedQty.milli, normalizedUnit:item.normalizedQty.unit })),
    perServing:nutrition.value.perServing }
  const { items, ...record } = recipe
  await db.recipes.add({...record,createdAt:now,updatedAt:now})
  await db.recipeItems.bulkAdd(items.map((item,order)=>({...item,recipeId:recipe.id,order})))
  const dates=[date,next]
  // Two independent occurrences model a repeated schedule. Actual copy/eat APIs
  // exercise persisted snapshot preservation without relying on the new writer.
  const rows:MealPlanRecord[]=dates.map((day,index)=>({id:'mixed-'+index,batchId:'mixed-'+index,
    date:day,recipeId:recipe.id,cookServings:3,eatServings:1,status:'planned',snapshot:structuredClone(snapshot)}))
  await db.mealPlans.bulkAdd(rows)
  const planning = new PlanningRepository(db,()=>now,()=>next)
  await planning.copyMeal({sourceId:'mixed-0',id:'mixed-copy',date:next})
  await planning.scheduleEating({id:'mixed-eat',batchId:'mixed-0',date:next,servings:1})
  await planning.copyMeal({sourceId:'mixed-eat',id:'mixed-eat-copy',date:next})
  await planning.skipMeal('mixed-1')
  return {db,backup:await exportPlanningBackup(db,now),snapshot}
}

function snapshotItems(row:TableRow): TableRow[] {
  return (row.snapshot as {items:TableRow[]}).items
}

describe('generic ingredient snapshots', () => {
  it('round-trips mixed SKU and generic plans, repeated occurrences, copies and dependent eating alongside cooked history', async () => {
    const {backup,snapshot}=await mixedPlan()
    const preview=inspectPlanningBackup(backup)
    expect(preview.sourceVersion).toBe(18)
    const mixed=preview.data.mealPlans.filter(meal=>meal.recipeId==='mixed-recipe')
    expect(mixed).toHaveLength(5)
    for (const event of mixed) {
      expect(event.snapshot).toEqual(snapshot)
      expect(event.snapshot.items[1]).toEqual({ingredientId:'i2',normalizedQty:250_000,normalizedUnit:'ml'})
      expect(Object.hasOwn(event.snapshot.items[1]!, 'productId')).toBe(false)
    }
    expect(mixed.find(event=>event.id==='mixed-1')?.status).toBe('skipped')
    expect(mixed.find(event=>event.id==='mixed-eat-copy')?.batchId).toBe('mixed-0')
    expect(preview.data.cookedBatches).toHaveLength(1)
    expect(preview.data.stockOperations).toHaveLength(3)
    expect(preview.data.products.map(x=>x.id)).toEqual(['p1'])
    const target=new TestDatabase()
    await restorePlanningBackup(target,backup)
    expect(await exportPlanningBackup(target,now)).toBe(backup)
  })
  it('rejects malformed generic rows and mismatched dependent snapshots without changing existing data', async () => {
    const {db,backup}=await mixedPlan()
    const mutations:Array<(item:TableRow)=>void>=[
      item=>{item.ingredientId='missing'},
      item=>{item.normalizedUnit='g'},
      item=>{item.normalizedQty=0},
      item=>{item.normalizedQty=1.5},
      item=>{delete item.normalizedQty},
      item=>{item.productId='missing'},
      item=>{item.productId='p1'}, // wrong ingredient
      item=>{item.productId=null},
      item=>{item.productId=''},
      item=>{item.fakeField='unknown'},
      item=>{item.normalizedQty=249_999}, // valid quantity, but disagrees with parent's frozen snapshot
    ]
    for(const mutate of mutations) {
      const invalid=corrupt(backup, x=>mutate(snapshotItems(x.tables.mealPlans!.find(m=>m.id==='mixed-eat')!)[1]!))
      expect(()=>inspectPlanningBackup(invalid)).toThrow(BackupError)
      await expect(restorePlanningBackup(db,invalid)).rejects.toThrow(BackupError)
      expect(await exportPlanningBackup(db,now)).toBe(backup)
    }
  })
  it('rejects a tampered selected SKU in actual cooking, actual eating or a cooked batch', async () => {
    const {db,backup}=await mixedPlan()
    for(const [table,id] of [['mealPlans','cook1'],['mealPlans','eat1'],['cookedBatches','cook1']] as const) {
      const invalid=corrupt(backup,x=>{delete snapshotItems(x.tables[table]!.find(row=>row.id===id)!)[0]!.productId})
      expect(()=>inspectPlanningBackup(invalid)).toThrow(BackupError)
      await expect(restorePlanningBackup(db,invalid)).rejects.toThrow(BackupError)
      expect(await exportPlanningBackup(db,now)).toBe(backup)
    }
  })
  it('restores historical v3 backup without inventing receipt records',async()=>{
    const {backup}=await example()
    const old=corrupt(backup,x=>{x.schemaVersion=3;delete x.tables.notifications;delete x.tables.notificationSettings;delete x.tables.receiptImports;delete x.tables.receiptAliases;delete x.tables.venues;delete x.tables.menuImports;delete x.tables.shareTransfers;delete x.tables.cookingSeries})
    expect(inspectPlanningBackup(old).sourceVersion).toBe(3)
    const target=new TestDatabase();await restorePlanningBackup(target,old)
    expect(await exportPlanningBackup(target,now)).toBe(backup)
  })
  it('round-trips v5 and restores v4 actual mixed and no-SKU cooking, norms and imported receipt history',async()=>{
    const {db,snapshot}=await mixedPlan()
    const planning=new PlanningRepository(db,()=>now,()=>next)
    await planning.saveManualNutritionTargets({kcal:2000,proteinG:100,fatG:50,carbsG:250})
    const fiscal=parseFiscalQr('t=20261227T1205&s=150.00&fn=9999078900001234&i=0015482&fp=1234567890&n=1')!
    const receipt:NormalizedReceipt={id:fiscalReceiptId(fiscal),fiscal,operation:'sale',merchant:'Учебный магазин',inn:null,date:fiscal.date,totalMinor:fiscal.totalMinor,
      items:[{id:'line-1',rawName:'Крупа',rawText:'Крупа 900 г',gtin14:null,quantity:900,unit:'g',priceMinor:15000,lineTotalMinor:15000,kind:'item',provenance:'ocr'}],warnings:[],provenance:'ocr'}
    await new ReceiptRepository(planning).import({receipt,purchasedOn:date,lines:[{itemId:'line-1',productId:'p1',quantity:900_000,unit:'g'}],acceptPossibleOverlap:true})
    await planning.markCooked('mixed-0',date);await planning.markCooked('mixed-eat',next)
    const ingredient=(await db.ingredients.get('i2'))!
    const row=normalizeRecipeItem({id:'generic-only-row',ingredientId:'i2',inputAmount:100,inputUnit:'ml'},{ingredientId:'i2',baseUnit:ingredient.baseUnit})
    if(!row.ok)throw new Error(row.error.message)
    const recipe:ResolvedRecipe={id:'generic-only',title:'Без товара',servings:2,items:[row.value]}
    await db.recipes.add({id:recipe.id,title:recipe.title,servings:recipe.servings,createdAt:now,updatedAt:now})
    await db.recipeItems.add({...row.value,recipeId:recipe.id,order:0})
    const [planned]=await planning.scheduleCooking({id:'generic-only-cook',recipe,date,cookServings:2,eatServings:1})
    await planning.markCooked('generic-only-cook',date)
    const text=await exportPlanningBackup(db,now),preview=inspectPlanningBackup(text),actual=preview.data
    expect(preview.sourceVersion).toBe(18)
    expect(actual.cookedBatches.find(b=>b.id==='mixed-0')?.snapshot).toEqual(snapshot)
    expect(actual.cookedBatches.find(b=>b.id==='generic-only-cook')?.snapshot).toEqual(planned!.snapshot)
    expect(actual.stockOperations.some(o=>o.referenceId==='generic-only-cook')).toBe(false)
    const mixed=actual.stockOperations.find(o=>o.referenceId==='mixed-0')!
    expect(mixed.lines.every(line=>line.productId==='p1')).toBe(true)
    expect(actual.receiptImports).toHaveLength(1)
    expect(actual.settings[0]?.nutritionGoals).toMatchObject({mode:'manual',targets:{kcal:2000}})
    const target=new TestDatabase();await restorePlanningBackup(target,text)
    expect(await exportPlanningBackup(target,now)).toBe(text)
    const legacy4=corrupt(text,x=>{x.schemaVersion=4;delete x.tables.notifications;delete x.tables.notificationSettings;delete x.tables.venues;delete x.tables.menuImports;delete x.tables.shareTransfers;delete x.tables.cookingSeries})
    await restorePlanningBackup(target,legacy4)
    expect(await exportPlanningBackup(target,now)).toBe(text)
    const missing=corrupt(text,x=>{x.tables.stockOperations=x.tables.stockOperations!.filter(o=>o.referenceId!=='mixed-0')})
    expect(()=>inspectPlanningBackup(missing)).toThrow(BackupError)
    const invalidScaled=corrupt(text,x=>{for(const table of ['mealPlans','cookedBatches']){const row=x.tables[table]!.find(o=>o.id==='generic-only-cook')!;(row.snapshot as TableRow).servings=1000;snapshotItems(row)[0]!.normalizedQty=1}})
    expect(()=>inspectPlanningBackup(invalidScaled)).toThrow(BackupError)
    const forged=corrupt(text,x=>{const op=x.tables.stockOperations!.find(o=>o.referenceId==='mixed-0')!;op.referenceId='generic-only-cook'})
    await expect(restorePlanningBackup(target,forged)).rejects.toThrow(BackupError)
    expect(await exportPlanningBackup(target,now)).toBe(text)
  })
  it('round-trips both skipped and planned dependents before and after binding and rejects differing snapshots', async () => {
    const {db,snapshot}=await mixedPlan()
    const planning=new PlanningRepository(db,()=>now,()=>next)
    await planning.skipMeal('mixed-eat-copy')
    const unbound=await exportPlanningBackup(db,now)
    const target=new TestDatabase()
    await restorePlanningBackup(target,unbound)
    expect(await exportPlanningBackup(target,now)).toBe(unbound)
    expect((await target.mealPlans.get('mixed-eat-copy'))?.snapshot.items[1]?.productId).toBeUndefined()
    const catalogue=new CatalogueRepository(db,()=>now)
    for(const id of ['water','other-water']) {
      await catalogue.saveProduct({id,ingredientId:'i2',name:id,packageUnit:'ml',packageQty:1_000_000,purchaseMode:'packaged',source:'manual'})
    }
    // Exact wire state after atomic late binding; every nonactual dependent shares the cook snapshot.
    const bound={...snapshot,items:snapshot.items.map(item=>item.ingredientId==='i2'?{...item,productId:'water'}:item)}
    await db.transaction('rw',db.mealPlans,async()=>{
      await db.mealPlans.update('mixed-0',{snapshot:bound})
      await db.mealPlans.update('mixed-eat',{snapshot:bound})
      await db.mealPlans.update('mixed-eat-copy',{snapshot:bound})
    })
    const text=await exportPlanningBackup(db,now)
    await restorePlanningBackup(target,text)
    expect(await exportPlanningBackup(target,now)).toBe(text)
    expect((await target.mealPlans.get('mixed-eat-copy'))?.snapshot.items[1]?.productId).toBe('water')
    expect((await target.mealPlans.get('mixed-eat'))?.snapshot.items[1]?.productId).toBe('water')
    for(const [id,mutate] of [
      ['mixed-eat', (item:TableRow)=>{delete item.productId}],
      ['mixed-eat-copy',(item:TableRow)=>{delete item.productId}],
      ['mixed-eat-copy',(item:TableRow)=>{item.productId='other-water'}],
      ['mixed-eat-copy',(item:TableRow)=>{item.normalizedQty=249_999}],
    ] as const) {
      const bad=corrupt(text,x=>mutate(snapshotItems(x.tables.mealPlans!.find(m=>m.id===id)!)[1]!))
      expect(()=>inspectPlanningBackup(bad)).toThrow(BackupError)
      await expect(restorePlanningBackup(target,bad)).rejects.toThrow(BackupError)
      expect(await exportPlanningBackup(target,now)).toBe(text)
    }
    await planning.purchase({key:'bound-rice',productId:'p1',quantity:900_000,unit:'g',purchasedOn:date})
    await planning.purchase({key:'bound-water',productId:'water',quantity:1_000_000,unit:'ml',purchasedOn:date})
    await planning.markCooked('mixed-0',date)
    await planning.markCooked('mixed-eat',next)
    const cooked=await exportPlanningBackup(db,now)
    const actual=inspectPlanningBackup(cooked).data
    expect(actual.cookedBatches.find(batch=>batch.id==='mixed-0')?.remainingServings).toBe(1)
    const consumed=actual.stockOperations.find(op=>op.referenceId==='mixed-0'&&op.kind==='consume')
    expect(consumed?.lines.filter(line=>line.productId==='water').reduce((sum,line)=>sum+line.consumedQty,0)).toBe(375_000)
    await restorePlanningBackup(target,cooked)
    expect(await exportPlanningBackup(target,now)).toBe(cooked)
  })
  it('retains frozen ingredient references without treating unassigned rows as references to candidate products', async () => {
    const {backup}=await mixedPlan()
    const target=new TestDatabase()
    await restorePlanningBackup(target,backup)
    const catalogue=new CatalogueRepository(target,()=>now)
    // This ingredient is frozen in historical plans even after the live recipe is edited.
    await target.recipeItems.delete('ri2')
    await catalogue.saveProduct({id:'water',ingredientId:'i2',name:'Вода 1 л',packageUnit:'ml',packageQty:1_000_000,purchaseMode:'packaged',source:'manual'})
    await catalogue.setPreferredProduct('i2','water')
    await catalogue.deleteProduct('water')
    expect(await target.products.get('water')).toBeUndefined()
    expect((await target.ingredients.get('i2'))?.preferredProductId).toBeUndefined()
    await expect(catalogue.deleteIngredient('i2')).rejects.toThrow(/календаре/)
    expect(await target.ingredients.get('i2')).toBeDefined()
    await expect(catalogue.deleteProduct('p1')).rejects.toThrow(/календаре/)
    expect(await target.products.get('p1')).toBeDefined()
    expect(inspectPlanningBackup(await exportPlanningBackup(target,now)).data.mealPlans).toHaveLength(7)
  })
})

describe('full local-first backup', () => {
  it('exports every current table from the actual planning writer and restores identical bytes', async () => {
    const { backup } = await example()
    const parsed = deserializeBackup(planningBackupCodec, backup)
    expect(parsed.recipeItems[0]?.normalizedQty?.milli).toBe(400_000)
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
  it('validates v2 codec with pinned package and rejects v2 under the current codec', async () => {
    const { backup } = await example()
    const parsed = deserializeBackup(planningBackupCodec, backup)
    const v2 = {
      ingredients: parsed.ingredients, products: parsed.products, photos: parsed.photos,
      catalogueMeta: parsed.catalogueMeta, recipes: parsed.recipes.filter(isHomeRecipe), recipeItems: parsed.recipeItems.filter(isHomeRecipeItem),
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
    const v2 = { ...v1, recipes: old.recipes.filter(isHomeRecipe), recipeItems: old.recipeItems.filter(isHomeRecipeItem) }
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
  it('does not mutate current data on unknown newer version', async () => {
    const { db, backup } = await example()
    const future = corrupt(backup, x => { x.schemaVersion = 19;delete x.localePreference })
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

describe('optional recipe category backup',()=>{
  it('round-trips category on current recipe and different frozen category on actual plan/batch',async()=>{
    const db=new TestDatabase()
    await populate(db,'breakfast')
    await db.recipes.update('r1',{category:'dinner'})
    const backup=await exportPlanningBackup(db,now)
    const preview=inspectPlanningBackup(backup)
    expect(preview.data.recipes[0]?.category).toBe('dinner')
    expect(preview.data.mealPlans.map(row=>row.snapshot.category)).toEqual(['breakfast','breakfast'])
    expect(preview.data.cookedBatches[0]?.snapshot.category).toBe('breakfast')
    const target=new TestDatabase()
    await restorePlanningBackup(target,backup)
    expect(await exportPlanningBackup(target,now)).toBe(backup)
    const {recipes,recipeItems,ingredients,products,photos,catalogueMeta}=preview.data
    const v2={recipes:recipes.filter(isHomeRecipe),recipeItems:recipeItems.filter(isHomeRecipeItem),ingredients,products,photos,catalogueMeta}
    const v2text=await serializeBackup(recipeBackupCodec,v2,now)
    expect(inspectPlanningBackup(v2text).data.recipes[0]?.category).toBe('dinner')
    for(const mutate of [
      (x:Envelope)=>{x.tables.recipes![0]!.category='unknown'},
      (x:Envelope)=>{x.tables.recipes![0]!.category=null},
      (x:Envelope)=>{(x.tables.mealPlans![0]!.snapshot as TableRow).category=42},
      (x:Envelope)=>{(x.tables.cookedBatches![0]!.snapshot as TableRow).category='snack'},
      (x:Envelope)=>{delete (x.tables.mealPlans!.find(row=>row.id==='eat1')!.snapshot as TableRow).category},
    ]) {
      const malformed=corrupt(backup,mutate)
      expect(()=>inspectPlanningBackup(malformed)).toThrow(BackupError)
      await expect(restorePlanningBackup(db,malformed)).rejects.toThrow(BackupError)
      expect(await exportPlanningBackup(db,now)).toBe(backup)
    }
  })
  it('legacy recipe and snapshot data stay uncategorized without invented properties',async()=>{
    const {backup}=await example()
    const old=inspectPlanningBackup(backup).data
    expect(old.recipes.every(row=>!Object.hasOwn(row,'category'))).toBe(true)
    expect(old.mealPlans.every(row=>!Object.hasOwn(row.snapshot,'category'))).toBe(true)
    expect(old.cookedBatches.every(row=>!Object.hasOwn(row.snapshot,'category'))).toBe(true)
  })
})

describe('product field provenance across backup versions',()=>{
  it('retains mixed field origins and attribution through v3 export/restore and v1/v2 migration',async()=>{
    const {db,backup:legacy}=await example()
    const old=inspectPlanningBackup(legacy).data
    expect(Object.hasOwn(old.products[0]!,'fieldSources')).toBe(false)
    const original=old.products[0]!
    const imported={...original,source:'off' as const,sourceId:'4006381333931',sourceUrl:'https://world.openfoodfacts.org/product/4006381333931',retrievedAt:now,
      license:'ODbL-1.0',fieldSources:{name:'label' as const,package:'off' as const}}
    await db.products.put(imported)
    const backup=await exportPlanningBackup(db,now)
    const target=new TestDatabase()
    await restorePlanningBackup(target,backup)
    expect(await target.products.get(imported.id)).toEqual(imported)
    expect(await exportPlanningBackup(target,now)).toBe(backup)
    const {ingredients,photos,catalogueMeta,recipes,recipeItems}=inspectPlanningBackup(backup).data
    const v1={ingredients,products:[imported],photos,catalogueMeta},v2={...v1,recipes:recipes.filter(isHomeRecipe),recipeItems:recipeItems.filter(isHomeRecipeItem)}
    for(const prior of [await serializeBackup(catalogueBackupCodec,v1,now),await serializeBackup(recipeBackupCodec,v2,now)]){
      await restorePlanningBackup(target,prior)
      expect(await target.products.get(imported.id)).toEqual(imported)
      expect(await target.mealPlans.count()).toBe(0)
    }
    await restorePlanningBackup(target,backup)
    const bad=corrupt(backup,x=>{x.tables.products![0]!.fieldSources={name:'unexpected'}})
    await expect(restorePlanningBackup(target,bad)).rejects.toThrow(BackupError)
    expect(await exportPlanningBackup(target,now)).toBe(backup)
    await restorePlanningBackup(target,legacy)
    expect(Object.hasOwn((await target.products.get(imported.id))!,'fieldSources')).toBe(false)
  })
})


describe('local OFF photo through full backup',()=>{
  it('preserves photo blob and independent image attribution through user export/restore',async()=>{
    const {db}=await example()
    const image={id:'off-image',blob:new Blob([Uint8Array.of(1,2,3)],{type:'image/jpeg'}),mimeType:'image/jpeg',source:'off' as const,
      sourceId:'4607047610733',sourceUrl:'https://images.openfoodfacts.org/images/products/460/704/761/0733/front_ru.6.400.jpg',
      productSourceUrl:'https://world.openfoodfacts.org/product/4607047610733',retrievedAt:now,license:'CC BY-SA 3.0',
      attribution:'Open Food Facts contributors'}
    const catalogue=new CatalogueRepository(db,()=>now)
    const existing=(await db.products.get('p1'))!
    const {updatedAt: _updatedAt,gtin14: _gtin14,...draft}=existing
    void _updatedAt;void _gtin14
    await catalogue.saveProduct({...draft,photoId:image.id},image)
    const backup=await exportPlanningBackup(db,now),target=new TestDatabase()
    await restorePlanningBackup(target,backup)
    expect(await exportPlanningBackup(target,now)).toBe(backup)
    expect((await target.photos.get(image.id))?.productSourceUrl).toBe(image.productSourceUrl)
    expect(new Uint8Array(await (await target.photos.get(image.id))!.blob.arrayBuffer())).toEqual(Uint8Array.of(1,2,3))
    const bad=corrupt(backup,e=>{e.tables.photos![0]!.productSourceUrl='https://evil.test'})
    await expect(restorePlanningBackup(target,bad)).rejects.toThrow(BackupError)
    expect(await exportPlanningBackup(target,now)).toBe(backup)
  })
})

describe('direct-stock eating and existing inventory backup',()=>{
  async function directExample(){
    const {db}=await example(),repo=new PlanningRepository(db,()=>now,()=>next)
    await repo.addExistingStock({key:'home',productId:'p1',quantity:600_000,unit:'g',purchasedOn:date,expiresOn:next})
    await repo.scheduleDirectEating({id:'direct-actual',lotId:'purchase:home',date,quantity:200_000,unit:'g'})
    await repo.scheduleDirectEating({id:'direct-plan',lotId:'purchase:home',date:next,quantity:300_000,unit:'g',slot:'Перекус'})
    await repo.markCooked('direct-actual',date)
    return {db,repo,backup:await exportPlanningBackup(db,now)}
  }
  it('round trips direct plan and actual, existing stock note and exact consume, without recipe or cooked batch links',async()=>{
    const {backup}=await directExample(),data=inspectPlanningBackup(backup).data
    expect(data.cookedBatches).toHaveLength(1)
    const plan=data.mealPlans.find(m=>m.id==='direct-plan')!
    expect(plan).toMatchObject({status:'planned',directProduct:{lotId:'purchase:home',productId:'p1',ingredientId:'i1',quantity:300_000,unit:'g'},cookServings:0,eatServings:1,slot:'Перекус'})
    expect(Object.hasOwn(plan,'recipeId')).toBe(false);expect(Object.hasOwn(plan,'batchId')).toBe(false)
    expect(data.stockOperations.find(o=>o.id==='purchase:home')).toMatchObject({kind:'purchase',note:'Запас дома'})
    expect(data.stockOperations.find(o=>o.id==='eat-stock:direct-actual')).toMatchObject({kind:'consume',referenceId:'direct-actual',lines:[{lotId:'purchase:home',beforeQty:600_000,afterQty:400_000,consumedQty:200_000}]})
    const target=new TestDatabase();await restorePlanningBackup(target,backup)
    expect(await exportPlanningBackup(target,now)).toBe(backup)
    const repo=new PlanningRepository(target,()=>now,()=>next)
    await repo.markCooked('direct-plan',next)
    expect((await repo.stock()).find(l=>l.id==='purchase:home')?.remainingQty).toBe(100_000)
    expect(await repo.batches()).toHaveLength(1)
  })
  it('accepts real stock correction after planning (deficit stays actionable); legacy v3 remains unchanged',async()=>{
    const {db,repo}=await directExample()
    await repo.adjust({key:'discard-home',lotId:'purchase:home',discard:true,remainingQty:0})
    const backup=await exportPlanningBackup(db,now),target=new TestDatabase()
    await restorePlanningBackup(target,backup);expect(await exportPlanningBackup(target,now)).toBe(backup)
    const restored=new PlanningRepository(target,()=>now,()=>next)
    await expect(restored.markCooked('direct-plan',next)).rejects.toThrow()
    const legacy=await example();await restorePlanningBackup(target,legacy.backup)
    expect(await exportPlanningBackup(target,now)).toBe(legacy.backup)
    expect((await restored.meals()).every(m=>!m.directProduct)).toBe(true)
  })
  it('rejects noncanonical or damaged home receipt tags and a recipe consume relabelled as direct eating',async()=>{
    const {db,backup}=await directExample()
    const receipt=(e:Envelope)=>e.tables.stockOperations!.find(o=>o.id==='purchase:home')!
    const cooking=(e:Envelope)=>e.tables.stockOperations!.find(o=>o.id==='cook:cook1')!
    const expected=JSON.stringify(['existing-stock','p1',600_000,'g',date,next])
    const mutations:Array<(e:Envelope)=>void>=[
      e=>{receipt(e).intent=' '+expected}, // parses as the same tag but violates canonical intent
      e=>{receipt(e).intent='[  '+expected.slice(1);receipt(e).note='Покупка'},
      e=>{receipt(e).intent=expected.replace('existing-stock','existing\\u002dstock')},
      e=>{receipt(e).intent=' [ "existing-stock",'},
      e=>{receipt(e).intent=' [ "existing\\u002dstock",'},
      e=>{receipt(e).intent=' '+expected.replace(next,date)},
      e=>{const op=cooking(e),key='eat-stock:cook1';op.id=key;op.idempotencyKey=key;op.intent=key},
    ]
    for(const mutate of mutations){
      const malformed=corrupt(backup,mutate)
      expect(()=>inspectPlanningBackup(malformed)).toThrow(BackupError)
      await expect(restorePlanningBackup(db,malformed)).rejects.toThrow(BackupError)
    }
    expect(await exportPlanningBackup(db,now)).toBe(backup)
    const legacy=await example()
    await restorePlanningBackup(db,legacy.backup)
    expect(await exportPlanningBackup(db,now)).toBe(legacy.backup)
  })
  it('rejects malformed direct markers, cross-lot substitutions, snapshot, dates, journal and receipt tampering before restore',async()=>{
    const {db,backup}=await directExample()
    const plan=(e:Envelope)=>e.tables.mealPlans!.find(m=>m.id==='direct-plan')!
    const actual=(e:Envelope)=>e.tables.mealPlans!.find(m=>m.id==='direct-actual')!
    const d=(m:TableRow)=>m.directProduct as TableRow
    const snap=(m:TableRow)=>m.snapshot as TableRow
    const consume=(e:Envelope)=>e.tables.stockOperations!.find(o=>o.id==='eat-stock:direct-actual')!
    const receipt=(e:Envelope)=>e.tables.stockOperations!.find(o=>o.id==='purchase:home')!
    const mutations:Array<(e:Envelope)=>void>=[
      e=>{plan(e).directProduct=null},
      e=>{d(plan(e)).unexpected=true},
      e=>{d(plan(e)).lotId='unknown'},
      e=>{d(plan(e)).productId='unknown'},
      e=>{d(plan(e)).ingredientId='unknown'},
      e=>{d(plan(e)).unit='ml'},
      e=>{d(plan(e)).quantity=0},
      e=>{d(plan(e)).quantity=300_000.5},
      e=>{plan(e).recipeId='r1'},
      e=>{plan(e).batchId='cook1'},
      e=>{plan(e).cookServings=1},
      e=>{plan(e).eatServings=2},
      e=>{plan(e).date='2026-12-26'},
      e=>{plan(e).date='2026-12-29'},
      e=>{actual(e).actualDate='2026-12-29'},
      e=>{snap(plan(e)).category='snack'},
      e=>{snap(plan(e)).servings=2},
      e=>{(snap(plan(e)).items as TableRow[])[0]!.normalizedQty=250_000},
      e=>{(snap(plan(e)).items as TableRow[])[0]!.productId=undefined},
      e=>{d(actual(e)).lotId='purchase:purchase1'},
      e=>{consume(e).intent='cook:direct-actual'},
      e=>{consume(e).idempotencyKey='another'},
      e=>{(consume(e).lines as TableRow[])[0]!.consumedQty=199_000},
      e=>{e.tables.stockOperations!.push({...consume(e),id:'duplicate',idempotencyKey:'duplicate'})},
      e=>{e.tables.stockOperations=e.tables.stockOperations!.filter(o=>o.id!=='eat-stock:direct-actual')},
      e=>{receipt(e).note='Покупка'},
      e=>{receipt(e).intent=JSON.stringify(['existing-stock','p1',1,'g',date,next])},
    ]
    for(const mutate of mutations){
      const malformed=corrupt(backup,mutate)
      expect(()=>inspectPlanningBackup(malformed)).toThrow(BackupError)
      await expect(restorePlanningBackup(db,malformed)).rejects.toThrow(BackupError)
    }
    expect(await exportPlanningBackup(db,now)).toBe(backup)
  })
})

describe('v13/v14 consumption undo migration boundary',()=>{
  const voidedAt='2026-12-28T12:00:00.000Z'
  // These synthetic exports contain no groups, so they are also valid historical v14 fixtures.
  const asV14=(backup:string)=>corrupt(backup,e=>{e.schemaVersion=14})
  const asV13=(backup:string)=>corrupt(backup,e=>{e.schemaVersion=13})

  it('restores valid v13 facts and backup reminder settings, but rejects a v14 stock undo relabelled as v13 before writing',async()=>{
    const {db}=await example()
    const repo=new PlanningRepository(db,()=>voidedAt,()=>next)
    await repo.addExistingStock({key:'undo-home',productId:'p1',quantity:600_000,unit:'g',purchasedOn:date,expiresOn:next})
    await repo.recordStockEating({id:'undo-direct',lotId:'purchase:undo-home',date,quantity:200_000,unit:'g',actualTime:'09:15'})
    const before=await exportPlanningBackup(db,voidedAt,true)
    const beforeV14=asV14(before),legacy=asV13(beforeV14),preview=inspectPlanningBackup(legacy)
    expect(inspectPlanningBackup(beforeV14).sourceVersion).toBe(14)
    expect(preview.sourceVersion).toBe(13)
    expect(preview.data).toEqual(inspectPlanningBackup(before).data)
    expect(preview.data.notificationSettings[0]?.backupSchedule?.lastExportAt).toBe(voidedAt)
    expect(preview.data.mealPlans.find(m=>m.id==='undo-direct')).toMatchObject({actualTime:'09:15',status:'cooked'})
    const target=new TestDatabase()
    await restorePlanningBackup(target,legacy)
    expect(await exportPlanningBackup(target,voidedAt)).toBe(before)

    await repo.voidConsumption('undo-direct')
    const after=await exportPlanningBackup(db,voidedAt,true),afterV14=asV14(after),current=inspectPlanningBackup(afterV14)
    expect(current.sourceVersion).toBe(14)
    expect(inspectPlanningBackup(after).sourceVersion).toBe(18)
    expect(current.data).toEqual(inspectPlanningBackup(after).data)
    expect(current.data.mealPlans.find(m=>m.id==='undo-direct')).toMatchObject({consumptionVoidedAt:voidedAt,status:'cooked',actualTime:'09:15'})
    expect(current.data.stockLots.find(l=>l.id==='purchase:undo-home')?.remainingQty).toBe(600_000)
    expect(current.data.stockOperations.find(o=>o.id==='undo-eat:undo-direct')).toMatchObject({
      kind:'reversal',referenceId:'eat-stock:undo-direct',
      lines:[{lotId:'purchase:undo-home',beforeQty:400_000,afterQty:600_000,consumedQty:0}],
    })
    const mislabeled=asV13(afterV14)
    expect(()=>inspectPlanningBackup(mislabeled)).toThrow(/неизвестное поле consumptionVoidedAt/)
    await expect(restorePlanningBackup(target,mislabeled)).rejects.toThrow(BackupError)
    expect(await exportPlanningBackup(target,voidedAt)).toBe(before)
    await restorePlanningBackup(target,afterV14)
    expect(await exportPlanningBackup(target,voidedAt)).toBe(after)
    await restorePlanningBackup(target,after)
    expect(await exportPlanningBackup(target,voidedAt)).toBe(after)
  })

  it('accepts a compensated ready-food portion starting in v14, without requiring a stock reversal',async()=>{
    const {db}=await example()
    const repo=new PlanningRepository(db,()=>voidedAt,()=>next)
    await repo.voidConsumption('eat1')
    const backup=await exportPlanningBackup(db,voidedAt),historical=asV14(backup),preview=inspectPlanningBackup(historical)
    expect(preview.sourceVersion).toBe(14)
    expect(inspectPlanningBackup(backup).sourceVersion).toBe(18)
    expect(preview.data).toEqual(inspectPlanningBackup(backup).data)
    expect(preview.data.mealPlans.find(m=>m.id==='eat1')).toMatchObject({consumptionVoidedAt:voidedAt,status:'cooked'})
    expect(preview.data.cookedBatches.find(b=>b.id==='cook1')?.remainingServings).toBe(1)
    expect(preview.data.stockOperations).toHaveLength(3)
    const target=new TestDatabase()
    await restorePlanningBackup(target,historical)
    expect(await exportPlanningBackup(target,voidedAt)).toBe(backup)
    await restorePlanningBackup(target,backup)
    expect(await exportPlanningBackup(target,voidedAt)).toBe(backup)
    expect(()=>inspectPlanningBackup(asV13(historical))).toThrow(/неизвестное поле consumptionVoidedAt/)
  })
})

describe('starter recipe provenance in backups',()=>{
  const origin={kind:'starter',sourceId:'unitools:spaghetti-carbonara',revision:'2f554073f7e730b18d707fe1164d18308f6ec16c',
    sourceUrl:'https://theunitools.com/en/data',license:'CC BY-SA 4.0',attribution:'UniTools — theunitools.com',
    originNutrition:{kcal:500,proteinG:null,fatG:0,carbsG:10,estimated:true}} as const
  it('roundtrips optional origin including true zero and null, rejects unsafe or fabricated provenance atomically',async()=>{
    const {db}=await example()
    await db.recipes.update('r1',row=>{if(row.sourceKind==='restaurant')throw Error('expected home recipe');row.recipeOrigin=origin})
    const backup=await exportPlanningBackup(db,now)
    const preview=inspectPlanningBackup(backup)
    expect(preview.data.recipes.find(r=>r.sourceKind!=='restaurant')?.recipeOrigin).toEqual(origin)
    const target=new TestDatabase()
    await restorePlanningBackup(target,backup)
    expect(await exportPlanningBackup(target,now)).toBe(backup)
    const {recipes,recipeItems,ingredients,products,photos,catalogueMeta}=preview.data
    const legacyCompatible=await serializeBackup(recipeBackupCodec,{recipes:recipes.filter(r=>r.sourceKind!=='restaurant'),recipeItems:recipeItems.filter(r=>r.sourceKind!=='restaurant'),ingredients,products,photos,catalogueMeta},now)
    expect(inspectPlanningBackup(legacyCompatible).data.recipes.find(r=>r.sourceKind!=='restaurant')?.recipeOrigin).toEqual(origin)
    for (const invalid of [
      null,{...origin,sourceUrl:'https://example.org/'},{...origin,sourceId:'unitools:../malicious'},
      {...origin,license:'MIT'},{...origin,attribution:''},{...origin,revision:'unverified'},
      {...origin,unexpected:true},{...origin,originNutrition:{...origin.originNutrition,estimated:false}},
      {...origin,originNutrition:{...origin.originNutrition,kcal:-1}},
      {...origin,originNutrition:{...origin.originNutrition,proteinG:'0'}},
      {...origin,originNutrition:{...origin.originNutrition,carbsG:undefined}},
    ]){
      const tampered=corrupt(backup,envelope=>{envelope.tables.recipes![0]!.recipeOrigin=invalid})
      expect(()=>inspectPlanningBackup(tampered)).toThrow(BackupError)
      await expect(restorePlanningBackup(db,tampered)).rejects.toThrow(BackupError)
      expect(await exportPlanningBackup(db,now)).toBe(backup)
    }
  })
  it('old backups remain valid without source metadata',async()=>{
    const {backup}=await example()
    expect(inspectPlanningBackup(backup).data.recipes.every(recipe=>!Object.hasOwn(recipe,'recipeOrigin'))).toBe(true)
  })
})

describe('indefinite cooking rules v7 backup',()=>{
  it('round-trips rule, materialized exceptions, late SKU binding and rejects altered frozen snapshots',async()=>{
    const {db}=await example()
    const {RecipeRepository}=await import('../recipes/repository')
    const saved=await new RecipeRepository(db,()=>now).save({id:'series-recipe',title:'Гречка по понедельникам',servings:2,
      items:[{id:'series-item',ingredientId:'i1',inputAmount:100,inputUnit:'g'},{id:'series-item-2',ingredientId:'i1',inputAmount:50,inputUnit:'g'}]})
    await db.products.add(validateProduct({id:'p2',ingredientId:'i1',name:'Крупа другая',purchaseMode:'loose',packageUnit:'g',source:'manual'},(await db.ingredients.get('i1'))!,now))
    const repo=new PlanningRepository(db,()=>now,()=>next)
    const rule=await repo.createCookingSeries({id:'weekly',recipe:saved,start:next,days:[1,4],cookServings:2,eatServings:2})
    await repo.assignProduct({mealId:'weekly:'+next,ingredientId:'i1',productId:'p1'})
    await repo.moveMeal('weekly:2026-12-31','2027-01-01')
    await repo.skipMeal('weekly:2027-01-04')
    const preview=await repo.previewDisableCookingSeries(rule.id)
    await repo.disableCookingSeries(rule.id,preview)
    // An explicitly retained moved event may later be moved back to its original
    // date; immutable evidence preserves that legitimate exception.
    await repo.moveMeal('weekly:2026-12-31','2026-12-31')
    const backup=await exportPlanningBackup(db,now),data=inspectPlanningBackup(backup).data
    expect(data.cookingSeries).toMatchObject([{id:'weekly',disabledFrom:next,snapshot:{items:[{ingredientId:'i1'},{ingredientId:'i1'}]}}])
    expect(data.mealPlans.find(m=>m.id==='weekly:'+next)).toMatchObject({status:'skipped',recurrence:{seriesId:'weekly',originalDate:next},snapshot:{items:[{ingredientId:'i1',productId:'p1'},{ingredientId:'i1',productId:'p1'}]}})
    const target=new TestDatabase();await restorePlanningBackup(target,backup)
    expect(await exportPlanningBackup(target,now)).toBe(backup)
    for(const mutate of [
      (e:Envelope)=>{e.tables.cookingSeries![0]!.weekdays=[4,1]},
      (e:Envelope)=>{e.tables.cookingSeries![0]!.recipeId='missing'},
      (e:Envelope)=>{e.tables.cookingSeries!.push(e.tables.cookingSeries![0]!)},
      (e:Envelope)=>{delete e.tables.mealPlans!.find(m=>m.id==='weekly:'+next)!.recurrence},
      (e:Envelope)=>{(e.tables.mealPlans!.find(m=>m.id==='weekly:'+next)!.recurrence as TableRow).seriesId='missing'},
      (e:Envelope)=>{(e.tables.mealPlans!.find(m=>m.id==='weekly:'+next)!.recurrence as TableRow).originalDate='2026-12-29'},
      (e:Envelope)=>{const snap=e.tables.mealPlans!.find(m=>m.id==='weekly:'+next)!.snapshot as TableRow;(snap.items as TableRow[])[0]!.normalizedQty=999},
      (e:Envelope)=>{const snap=e.tables.mealPlans!.find(m=>m.id==='weekly:'+next)!.snapshot as TableRow;delete (snap.items as TableRow[])[1]!.productId},
      (e:Envelope)=>{const snap=e.tables.mealPlans!.find(m=>m.id==='weekly:'+next)!.snapshot as TableRow;(snap.items as TableRow[])[1]!.productId='p2'},
      (e:Envelope)=>{e.tables.cookingSeries![0]!.retainedOccurrences=[]},
      (e:Envelope)=>{const retained=e.tables.cookingSeries![0]!.retainedOccurrences as TableRow[];retained[0]!.dateAtStop='2026-12-31'},
      (e:Envelope)=>{const row=structuredClone(e.tables.mealPlans!.find(m=>m.id==='weekly:'+next)!);row.id='weekly:2027-01-07';row.batchId=row.id;row.date='2027-01-07';row.recurrence={seriesId:'weekly',originalDate:'2027-01-07'};row.status='planned';e.tables.mealPlans!.push(row)},

    ]){
      const bad=corrupt(backup,mutate)
      expect(()=>inspectPlanningBackup(bad)).toThrow(BackupError)
      await expect(restorePlanningBackup(target,bad)).rejects.toThrow(BackupError)
      expect(await exportPlanningBackup(target,now)).toBe(backup)
    }
  })
  it('legacy v4 backup migrates without series or new records; old versions reject injected series fields',async()=>{
    const {db,backup}=await example(),legacy=corrupt(backup,e=>{e.schemaVersion=4;delete e.tables.notifications;delete e.tables.notificationSettings;delete e.tables.cookingSeries;delete e.tables.venues;delete e.tables.menuImports;delete e.tables.shareTransfers})
    const preview=inspectPlanningBackup(legacy)
    expect(preview.sourceVersion).toBe(4);expect(preview.data.cookingSeries).toEqual([])
    const target=new TestDatabase();await restorePlanningBackup(target,legacy)
    expect(await exportPlanningBackup(target,now)).toBe(await exportPlanningBackup(db,now))
    expect(()=>inspectPlanningBackup(corrupt(legacy,e=>{e.tables.cookingSeries=[]}))).toThrow(BackupError)
    expect(()=>inspectPlanningBackup(corrupt(legacy,e=>{e.tables.mealPlans![0]!.recurrence={seriesId:'x',originalDate:date}}))).toThrow(BackupError)
  })
})

describe('stopped series retains dependency evidence',()=>{
 it('preserves retained cook even after dependent skip and rejects fabricated/missing proof',async()=>{
   const {db}=await example()
   const {RecipeRepository}=await import('../recipes/repository')
   const recipe=(await new RecipeRepository(db).get('r1'))!
   const repo=new PlanningRepository(db,()=>now,()=>next)
   await repo.createCookingSeries({id:'dep-series',recipe,start:next,days:[1],cookServings:2,eatServings:1})
   const id='dep-series:'+next
   await repo.scheduleEating({id:'dependent-eating',batchId:id,date:next,servings:1})
   const plan=await repo.previewDisableCookingSeries('dep-series')
   await repo.disableCookingSeries('dep-series',plan)
   await repo.skipMeal('dependent-eating')
   const backup=await exportPlanningBackup(db,now)
   expect(inspectPlanningBackup(backup).data.cookingSeries[0]?.retainedOccurrences).toEqual([{id,dateAtStop:next,reason:'dependency',dependencyIds:['dependent-eating']}])
   const target=new TestDatabase();await restorePlanningBackup(target,backup)
   expect(await exportPlanningBackup(target,now)).toBe(backup)
   const bad=corrupt(backup,e=>{(e.tables.cookingSeries![0]!.retainedOccurrences as TableRow[])[0]!.dependencyIds=['invented']})
   expect(()=>inspectPlanningBackup(bad)).toThrow(/доказательство/)
   await expect(restorePlanningBackup(target,bad)).rejects.toThrow(BackupError)
   expect(await exportPlanningBackup(target,now)).toBe(backup)
 })
})

describe('locale preference in V18 and strict legacy V17',()=>{
 it('round-trips only display preference and preserves the complete existing table payload',async()=>{
  const {db,backup}=await example()
  const manual={version:1 as const,mode:'manual' as const,locale:'ru'}
  const text=await exportPlanningBackup(db,now,false,manual)
  const preview=inspectPlanningBackup(text)
  expect(inspectPlanningBackup(backup).sourceVersion).toBe(18)
  expect(preview.sourceVersion).toBe(18)
  expect(preview.localePreference).toEqual(manual)
  expect(preview.data).toEqual(inspectPlanningBackup(backup).data)
  expect(JSON.parse(text).tables).toEqual(JSON.parse(backup).tables)
  expect(await restorePlanningBackup(db,text)).toEqual(manual)
  expect(await exportPlanningBackup(db,now)).toEqual(backup)
  const legacy=JSON.parse(text);legacy.schemaVersion=17
  expect(await restorePlanningBackup(db,JSON.stringify(legacy))).toEqual(manual)
  legacy.schemaVersion=16;delete legacy.localePreference
  expect(await restorePlanningBackup(db,JSON.stringify(legacy))).toBeUndefined()
 })
 it('preserves the exported reminder projection and compensated consumption in V18',async()=>{
  const {db}=await example()
  const voidedAt='2026-12-28T12:00:00.000Z'
  const repo=new PlanningRepository(db,()=>voidedAt,()=>next)
  await repo.voidConsumption('eat1')
  const localBefore=await exportPlanningBackup(db,voidedAt)
  const baseline=await exportPlanningBackup(db,voidedAt,true)
  const preference={version:1 as const,mode:'system' as const}
  const text=await exportPlanningBackup(db,voidedAt,true,preference)
  const preview=inspectPlanningBackup(text)
  expect(preview.sourceVersion).toBe(18)
  expect(preview.localePreference).toEqual(preference)
  expect(preview.data).toEqual(inspectPlanningBackup(baseline).data)
  expect(preview.data.notificationSettings[0]?.backupSchedule?.lastExportAt).toBe(voidedAt)
  expect(preview.data.mealPlans.find(m=>m.id==='eat1')?.consumptionVoidedAt).toBe(voidedAt)
  expect(preview.data.cookedBatches.find(b=>b.id==='cook1')?.remainingServings).toBe(1)
  expect(await exportPlanningBackup(db,voidedAt)).toBe(localBefore)
  const target=new TestDatabase()
  expect(await restorePlanningBackup(target,text)).toEqual(preference)
  expect(await exportPlanningBackup(target,voidedAt)).toBe(baseline)
 })
 it('rejects malformed, smuggled or missing metadata before touching any table',async()=>{
  const {db,backup}=await example()
  const text=await exportPlanningBackup(db,now,false,{version:1,mode:'system'})
  for(const invalid of [null,{version:2,mode:'system'},{version:1,mode:'system',locale:'ru'},{version:1,mode:'manual',locale:'../private'},{version:1,mode:'manual',locale:'en',cache:{private:'text'}}]){
   const row=JSON.parse(text);row.localePreference=invalid
   await expect(restorePlanningBackup(db,JSON.stringify(row))).rejects.toThrow(/настройка языка/)
   expect(await exportPlanningBackup(db,now)).toEqual(backup)
  }
  const missing=JSON.parse(text);delete missing.localePreference
  await expect(restorePlanningBackup(db,JSON.stringify(missing))).rejects.toThrow(/настройка языка/)
  const old=JSON.parse(backup);old.schemaVersion=16;old.localePreference={version:1,mode:'system'}
  await expect(restorePlanningBackup(db,JSON.stringify(old))).rejects.toThrow(/неизвестное поле/)
  expect(await exportPlanningBackup(db,now)).toEqual(backup)
 })
})
