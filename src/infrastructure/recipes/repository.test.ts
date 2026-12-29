import 'fake-indexeddb/auto'
import Dexie from 'dexie'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { calculateNutrition } from '../../domain/nutrition'
import type { RecipeCategory, RecipeDraft } from '../../domain/recipes'
import { CatalogueRepository, MoreFoodDatabase } from '../catalogue/repository'
import { RecipeRepository } from './repository'
import { PlanningRepository } from '../planning/repository'

let db: MoreFoodDatabase
let catalogue: CatalogueRepository
let recipes: RecipeRepository
let dbName: string

const chicken = { id: 'chicken', name: 'Курица', aliases: [], baseUnit: 'g' as const, source: 'manual' as const }
const buckwheat = { id: 'buckwheat', name: 'Гречка', aliases: [], baseUnit: 'g' as const, source: 'manual' as const }
const pack = { id: 'pack', ingredientId: 'buckwheat', name: 'Тестовая упаковка', purchaseMode: 'packaged' as const, packageQty: 800_000, packageUnit: 'g' as const, source: 'label' as const, nutrition: { basis: 'per100g' as const, kcal: 100, proteinG: 4, fatG: null, carbsG: 20 } }

const draft: RecipeDraft = { id: 'recipe', title: 'Гречка с курицей', servings: 2, items: [
  { id: 'r1', ingredientId: 'buckwheat', productId: 'pack', inputAmount: '1/2', inputUnit: 'package' },
  { id: 'r2', ingredientId: 'chicken', inputAmount: 500, inputUnit: 'g' },
] }

beforeEach(async () => {
  dbName = `recipe-test-${crypto.randomUUID()}`
  db = new MoreFoodDatabase(dbName)
  catalogue = new CatalogueRepository(db)
  recipes = new RecipeRepository(db, () => '2026-12-27T00:00:00.000Z')
  await catalogue.saveIngredient(chicken)
  await catalogue.saveIngredient(buckwheat)
  await catalogue.saveProduct(pack)
})
afterEach(async () => { db.close(); await Dexie.delete(dbName) })

describe('recipe persistence', () => {
  it('refreshes only the edited recipe ingredient fallback atomically while retaining SKU, quantities and frozen plans', async()=>{
    const oldNutrition={basis:'per100g' as const,kcal:200,proteinG:8,fatG:5,carbsG:15}
    await catalogue.saveIngredient({...buckwheat,defaultNutrition:oldNutrition})
    const original=await recipes.save({...draft,items:[draft.items[0]!,{id:'base',ingredientId:buckwheat.id,inputUnit:'g',inputAmount:100}]})
    const other=await recipes.save({...draft,id:'other',items:[{id:'other-line',ingredientId:buckwheat.id,inputUnit:'g',inputAmount:100}]})
    const plan=new PlanningRepository(db,()=> '2026-12-27T00:00:00.000Z',()=> '2026-12-27')
    const [before]=await plan.scheduleCooking({id:'before',date:'2026-12-27',recipe:original,cookServings:2,eatServings:1})
    const changed={...buckwheat,name:'Гречка уточнённая',defaultNutrition:{...oldNutrition,kcal:300,fatG:0}}
    await catalogue.saveIngredient(changed,{refreshRecipeId:original.id})
    const updated=(await recipes.get(original.id))!
    expect(updated.items[0]?.nutritionSources).toEqual({label:pack.nutrition,ingredient:changed.defaultNutrition})
    expect(updated.items[1]?.nutritionSources).toEqual({ingredient:changed.defaultNutrition})
    expect(updated.items.map(item=>({qty:item.normalizedQty,package:item.packageBasis,factors:item.conversionFactors})))
      .toEqual(original.items.map(item=>({qty:item.normalizedQty,package:item.packageBasis,factors:item.conversionFactors})))
    const n=calculateNutrition(updated)
    expect(n.ok&&n.value.whole.kcal.known).toBe(700)
    expect(n.ok&&n.value.whole.fatG.known).toBe(0)
    expect(await recipes.get(other.id)).toEqual(other)
    expect(await db.mealPlans.get('before')).toEqual(before)
    const [after]=await plan.scheduleCooking({id:'after',date:'2026-12-28',recipe:updated,cookServings:2,eatServings:1})
    expect(after!.snapshot.perServing.kcal.known).toBe(350)
    expect(await db.products.get('pack')).toMatchObject({nutrition:pack.nutrition})
    await catalogue.saveIngredient({...buckwheat,defaultNutrition:undefined},{refreshRecipeId:original.id})
    const cleared=(await recipes.get(original.id))!
    expect(cleared.items[0]?.nutritionSources).toEqual({label:pack.nutrition})
    expect(cleared.items[1]?.nutritionSources?.ingredient).toBeUndefined()
    expect(await db.mealPlans.get('before')).toEqual(before)
    expect(await db.mealPlans.get('after')).toEqual(after)
    await expect(catalogue.saveIngredient(changed,{refreshRecipeId:'missing'})).rejects.toThrow(/больше не связан/)
    expect((await db.ingredients.get(buckwheat.id))?.name).toBe(buckwheat.name)
    const fail=()=>{throw Error('synthetic row failure')}
    db.recipeItems.hook('updating',fail)
    try{await expect(catalogue.saveIngredient(changed,{refreshRecipeId:original.id})).rejects.toThrow('synthetic row failure')}
    finally{db.recipeItems.hook('updating').unsubscribe(fail)}
    expect(await recipes.get(original.id)).toEqual(cleared)
    expect((await db.ingredients.get(buckwheat.id))?.name).toBe(buckwheat.name)
  })

  it('normalizes and atomically saves ordered rows, reloads from another connection, preserves nutrition unknowns', async () => {
    const saved = await recipes.save(draft)
    expect(saved.items.map(item => item.normalizedQty)).toEqual([
      { milli: 400_000, unit: 'g' }, { milli: 500_000, unit: 'g' },
    ])
    expect(saved.items[0]?.packageBasis?.quantity.milli).toBe(800_000)
    const anotherDb = new MoreFoodDatabase(dbName)
    try {
      const loaded = await new RecipeRepository(anotherDb).get(saved.id)
      expect(loaded).toEqual(saved)
      expect(await new RecipeRepository(anotherDb).list()).toEqual([saved])
      const nutrition = calculateNutrition(saved)
      expect(nutrition.ok).toBe(true)
      if (nutrition.ok) {
        expect(nutrition.value.whole.kcal).toMatchObject({ known: 400, status: 'partial' })
        expect(nutrition.value.perServing.kcal.known).toBe(200)
        expect(nutrition.value.whole.fatG.status).toBe('unknown')
      }
    } finally { anotherDb.close() }
  })

  it('persists optional category, edits it, removes the key and rolls back invalid edits',async()=>{
    const first=await recipes.save({...draft,category:'breakfast'})
    expect((await recipes.get(draft.id))?.category).toBe('breakfast')
    expect((await recipes.list())[0]?.category).toBe('breakfast')
    const second=await recipes.save({...draft,category:'dessert'})
    expect(second.category).toBe('dessert')
    expect(second.createdAt).toBe(first.createdAt)
    await expect(recipes.save({...draft,category:'unknown' as RecipeCategory})).rejects.toThrow(/категория/)
    expect(await recipes.get(draft.id)).toEqual(second)
    await recipes.save({...draft,category:undefined})
    expect(Object.hasOwn((await recipes.get(draft.id))!,'category')).toBe(false)
    expect(Object.hasOwn((await db.recipes.get(draft.id))!,'category')).toBe(false)
  })

  it('retains a pinned basis during an ordinary edit and adopts current basis only explicitly', async () => {
    await recipes.save(draft)
    await catalogue.saveProduct({ ...pack, packageQty: 900_000 })
    const changed = await recipes.save({ ...draft, title: 'Новое название' })
    expect(changed.items[0]?.normalizedQty.milli).toBe(400_000)
    expect(changed.items[0]?.packageBasis?.quantity.milli).toBe(800_000)
    const refreshed = await recipes.save(draft, { refreshPackageBasisFor: ['r1'] })
    expect(refreshed.items[0]?.normalizedQty.milli).toBe(450_000)
    expect(refreshed.items[0]?.packageBasis?.quantity.milli).toBe(900_000)
  })

  it('ignores a fabricated package basis supplied in a new draft and accepts percent and decimal comma', async () => {
    const saved = await recipes.save({ ...draft, items: [{
      id: 'r1', ingredientId: 'buckwheat', productId: 'pack', inputAmount: '12,5', inputUnit: 'percent',
      packageBasis: { productId: 'pack', quantity: { milli: 2, unit: 'g' } },
    }] })
    expect(saved.items[0]?.normalizedQty.milli).toBe(100_000)
    expect(saved.items[0]?.packageBasis?.quantity.milli).toBe(800_000)
  })

  it('rejects invalid ingredient, incompatible dimensions and package without SKU', async () => {
    await expect(recipes.save({ ...draft, items: [{ id: 'x', ingredientId: 'unknown', inputAmount: 1, inputUnit: 'g' }] })).rejects.toThrow('Позиция 1')
    await expect(recipes.save({ ...draft, items: [{ id: 'x', ingredientId: 'chicken', inputAmount: 100, inputUnit: 'ml' }] })).rejects.toThrow('плотность')
    await expect(recipes.save({ ...draft, items: [{ id: 'x', ingredientId: 'chicken', inputAmount: 50, inputUnit: 'percent' }] })).rejects.toThrow('упаковку')
    expect(await recipes.list()).toEqual([])
  })

  it('blocks catalog deletion while referenced, then deletes both recipe tables and permits catalog cleanup', async () => {
    await recipes.save(draft)
    await expect(catalogue.deleteIngredient('chicken')).rejects.toThrow('используется в рецепте')
    await expect(catalogue.deleteProduct('pack')).rejects.toThrow('используется в рецепте')
    await recipes.delete(draft.id)
    expect(await db.recipeItems.count()).toBe(0)
    expect(await recipes.list()).toEqual([])
    await catalogue.deleteProduct('pack')
    await catalogue.deleteIngredient('chicken')
    expect(await db.products.get('pack')).toBeUndefined()
    expect(await db.ingredients.get('chicken')).toBeUndefined()
  })

  it('rolls back edits if any row ID conflicts with another recipe', async () => {
    const original = await recipes.save(draft)
    const second = await recipes.save({ ...draft, id: 'recipe2', items: [{ ...draft.items[0]!, id: 'other-row' }] })
    await expect(recipes.save({
      ...draft, title: 'Несохранённое изменение',
      items: [{ ...draft.items[0]!, id: 'other-row' }],
    })).rejects.toThrow('конфликт идентификаторов')
    expect(await recipes.get(draft.id)).toEqual(original)
    expect(await recipes.get(second.id)).toEqual(second)
  })
})

it('upgrades a version 1 database without deleting catalogue data', async () => {
  const name = `recipe-migration-${crypto.randomUUID()}`
  const old = new Dexie(name)
  old.version(1).stores({ ingredients: 'id,nameNormalized,*aliases', products: 'id,ingredientId,&gtin14,photoId', photos: 'id', catalogueMeta: 'key' })
  await old.table('ingredients').put({ ...chicken, nameNormalized: 'курица' })
  await old.table('catalogueMeta').put({ key: 'seed:v1', value: 'complete' })
  old.close()
  const upgraded = new MoreFoodDatabase(name)
  try {
    expect(await upgraded.ingredients.get(chicken.id)).toMatchObject({ name: 'Курица' })
    expect(await upgraded.catalogueMeta.get('seed:v1')).toEqual({ key: 'seed:v1', value: 'complete' })
    expect(await upgraded.recipes.count()).toBe(0)
    expect(await upgraded.recipeItems.count()).toBe(0)
  } finally { upgraded.close(); await Dexie.delete(name) }
})

describe('starter recipe source attribution',()=>{
  const origin = {kind:'starter',sourceId:'unitools:spaghetti-carbonara',revision:'2f554073f7e730b18d707fe1164d18308f6ec16c',
    sourceUrl:'https://theunitools.com/en/data',license:'CC BY-SA 4.0',attribution:'UniTools — theunitools.com',
    originNutrition:{kcal:999,proteinG:99,fatG:null,carbsG:0,estimated:true}} as const
  it('persists attribution, keeps it immutable through editing and supports explicit copy',async()=>{
    const imported=await recipes.save({...draft,recipeOrigin:origin})
    expect(imported.recipeOrigin).toEqual(origin)
    expect((await recipes.get(draft.id))?.recipeOrigin).toEqual(origin)
    const nutrition=calculateNutrition(imported)
    expect(nutrition.ok&&nutrition.value.perServing.kcal).toMatchObject({known:200,status:'partial'})
    const edited=await recipes.save({...draft,title:'Адаптированный гарнир'})
    expect(edited.recipeOrigin).toEqual(origin)
    await expect(recipes.save({...draft,recipeOrigin:{...origin,sourceId:'unitools:different'}})).rejects.toThrow(/источник/)
    expect(await recipes.get(draft.id)).toEqual(edited)
    const copied=await recipes.save({...draft,id:'copy',recipeOrigin:edited.recipeOrigin,items:draft.items.map(row=>({...row,id:'copy-'+row.id}))})
    expect(copied.recipeOrigin).toEqual(origin)
    expect(copied.id).not.toBe(edited.id)
    expect(await recipes.list()).toHaveLength(2)
  })
  it('copies exact frozen rows, source attribution and metadata with fresh IDs and no history',async()=>{
    await catalogue.saveIngredient({...chicken,pieceWeightG:80})
    const originalDraft:RecipeDraft={...draft,category:'lunch',instructions:'Исходная инструкция',cookedYieldG:700,recipeOrigin:origin,
      items:[draft.items[0]!,{...draft.items[1]!,inputAmount:2,inputUnit:'pcs',rawText:'2 штуки'}]}
    const original=await recipes.save(originalDraft)
    await catalogue.saveIngredient({...chicken,pieceWeightG:100})
    await catalogue.saveProduct({...pack,packageQty:900_000,nutrition:{...pack.nutrition,kcal:200}})
    const copied=await recipes.copy(original,{...originalDraft,title:'Копия'})
    expect(copied.id).not.toBe(original.id)
    expect(copied.items.every((item,index)=>item.id!==original.items[index]?.id)).toBe(true)
    expect(copied.items.map(({id,...item})=>{void id;return item})).toEqual(original.items.map(({id,...item})=>{void id;return item}))
    expect(copied).toMatchObject({title:'Копия',category:'lunch',servings:2,cookedYield:{milli:700000,unit:'g'},instructions:'Исходная инструкция',recipeOrigin:origin})
    expect(await recipes.get(original.id)).toEqual(original)
    expect(await db.mealPlans.count()).toBe(0);expect(await db.cookedBatches.count()).toBe(0);expect(await db.stockOperations.count()).toBe(0)
    const refreshed=await recipes.copy(original,{...originalDraft,title:'С новой фасовкой'},{refreshPackageBasisFor:['r1']})
    expect(refreshed.items[0]?.normalizedQty.milli).toBe(450_000)
    expect(refreshed.items[1]?.normalizedQty.milli).toBe(160_000)
    await expect(recipes.copy(original,{...originalDraft,recipeOrigin:{...origin,sourceId:'unitools:different'}})).rejects.toThrow(/источник/)
    const before=await recipes.list()
    const fail=()=>{throw Error('synthetic row fault')}
    db.recipeItems.hook('creating',fail)
    try{await expect(recipes.copy(original,{...originalDraft,title:'Не сохраняется'})).rejects.toThrow('synthetic row fault')}
    finally{db.recipeItems.hook('creating').unsubscribe(fail)}
    expect(await recipes.list()).toEqual(before)
    // Even if two edits share the fixed repository clock, stale source data
    // cannot be silently substituted under an already reviewed copy.
    await recipes.save({...originalDraft,title:'Изменённый исходник'})
    await expect(recipes.copy(original,originalDraft)).rejects.toThrow(/изменился/)
    expect(await recipes.list()).toHaveLength(3)
  })
  it('does not attach invented origin to an existing manual recipe or accept malformed origin',async()=>{
    const manual=await recipes.save(draft)
    await expect(recipes.save({...draft,recipeOrigin:origin})).rejects.toThrow(/источник/)
    expect(await recipes.get(draft.id)).toEqual(manual)
    await expect(recipes.save({...draft,id:'bad',recipeOrigin:{...origin,originNutrition:{...origin.originNutrition,kcal:NaN}}})).rejects.toThrow(/источник/)
    expect(await recipes.list()).toHaveLength(1)
  })
})
