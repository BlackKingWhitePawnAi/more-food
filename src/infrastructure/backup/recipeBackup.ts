import type { MoreFoodDatabase } from '../catalogue/repository'
import type { RecipeRecord, RecipeItemRecord } from '../recipes/types'
import { normalizeQuantity, type ConversionFactors, type InputUnit, type PackageBasis, type Quantity } from '../../domain/quantities'
import { isRecipeCategory,isRecipeOrigin,cloneRecipeOrigin,isRecipeIngredientIntent,recipeIntentError, type RecipeCategory,type RecipeIngredientIntent } from '../../domain/recipes'
import type { NutritionSources } from '../../domain/nutrition'
import { type CatalogueBackupData, catalogueBackupCodec, decodeNutrition } from './catalogueBackup'
import { exportDatabaseBackup, restoreDatabaseBackup } from './databaseBackup'
import {
  BackupError, type BackupCodec, asObject, exactKeys, stringField, finiteNumber,
  rowsField, optionalString, requireUnique, isoTimestamp,
} from './format'

export interface RecipeBackupData extends CatalogueBackupData {
  recipes: RecipeRecord[]
  recipeItems: RecipeItemRecord[]
}

export const RECIPE_TABLES = ['ingredients', 'products', 'photos', 'catalogueMeta', 'recipes', 'recipeItems'] as const
const INPUT_UNITS: readonly InputUnit[] = ['g', 'kg', 'ml', 'l', 'pcs', 'package', 'percent']

export function readQuantity(input: unknown, path: string, allowZero = false): Quantity {
  const row = asObject(input, path)
  exactKeys(row, ['milli', 'unit'], path)
  const milli = finiteNumber(row.milli, path + '.milli')
  const unit = row.unit
  if (!Number.isSafeInteger(milli) || milli < 0 || (!allowZero && milli === 0) ||
      (unit !== 'g' && unit !== 'ml' && unit !== 'pcs')) {
    throw new BackupError(path + ': некорректное количество.',{kind:'quantity',path})
  }
  return { milli, unit }
}

export function readPositive(value: unknown, path: string): number {
  const amount = finiteNumber(value, path)
  if (amount <= 0) throw new BackupError(path + ': требуется положительное число.',{kind:'positiveNumber',path})
  return amount
}

export function readFactors(input: unknown, path: string): ConversionFactors {
  const row = asObject(input, path)
  exactKeys(row, ['densityGPerMl', 'pieceWeightG'], path)
  return {
    ...(row.densityGPerMl === undefined ? {} : { densityGPerMl: readPositive(row.densityGPerMl, path + '.densityGPerMl') }),
    ...(row.pieceWeightG === undefined ? {} : { pieceWeightG: readPositive(row.pieceWeightG, path + '.pieceWeightG') }),
  }
}
export function readPackageBasis(input: unknown, path: string): PackageBasis {
  const row = asObject(input, path)
  exactKeys(row, ['productId', 'quantity'], path)
  const quantity = readQuantity(row.quantity, path + '.quantity')
  if (quantity.unit === 'pcs' && quantity.milli % 1000 !== 0) {
    throw new BackupError(path + ': фасовка в штуках должна быть целой.',{kind:'wholePackage',path})
  }
  return { productId: stringField(row.productId, path + '.productId', true), quantity }
}

export function readNutritionSources(input: unknown, path: string): NutritionSources {
  const row = asObject(input, path)
  exactKeys(row, ['label', 'product', 'ingredient'], path)
  return {
    ...(row.label === undefined ? {} : { label: decodeNutrition(row.label, path + '.label') }),
    ...(row.product === undefined ? {} : { product: decodeNutrition(row.product, path + '.product') }),
    ...(row.ingredient === undefined ? {} : { ingredient: decodeNutrition(row.ingredient, path + '.ingredient') }),
  }
}

export function readCookedYield(input: unknown, path: string): Quantity {
  const quantity = readQuantity(input, path)
  if (quantity.unit !== 'g') throw new BackupError(path + ': масса готового блюда указывается в граммах.',{kind:'cookedWeight',path})
  return quantity
}

export function readRecipeCategory(value: unknown, path: string): { category?: RecipeCategory } {
  if (value === undefined) return {}
  if (!isRecipeCategory(value)) throw new BackupError(path + ': неизвестная категория рецепта.',{kind:'recipeCategory',path})
  return { category: value }
}

function recipeRow(input: unknown, index: number, includesIntents:boolean): RecipeRecord {
  const path = 'recipes[' + index + ']'
  const row = asObject(input, path)
  exactKeys(row, ['id', 'title', 'servings', 'instructions', 'cookedYield', 'category', 'recipeOrigin', 'createdAt', 'updatedAt',...(includesIntents?['ingredientIntents']:[])], path)
  const title = stringField(row.title, path + '.title', true)
  if (title !== title.trim()) throw new BackupError(path + ': лишние пробелы в названии.',{kind:'titleSpaces',path})
  if(row.recipeOrigin!==undefined&&!isRecipeOrigin(row.recipeOrigin))throw new BackupError(path+'.recipeOrigin: некорректный источник рецепта.',{kind:'recipeOrigin',path:path+'.recipeOrigin'})
  let ingredientIntents:RecipeIngredientIntent[]|undefined
  if(includesIntents&&row.ingredientIntents!==undefined){
    const intents=rowsField(row.ingredientIntents,path+'.ingredientIntents')
    if(intents.length>100||!intents.every(isRecipeIngredientIntent))throw new BackupError(path+': неверные сведения об ингредиентах.',{kind:'ingredientEvidenceInvalid',path:path})
    ingredientIntents=structuredClone(intents)
  }
  return {
    id: stringField(row.id, path + '.id', true), title, servings: includesIntents&&row.servings===null?null:readPositive(row.servings, path + '.servings'),
    ...(ingredientIntents===undefined?{}:{ingredientIntents}),
    ...optionalString(row, 'instructions', path),
    ...(row.cookedYield === undefined ? {} : { cookedYield: readCookedYield(row.cookedYield, path + '.cookedYield') }),
    ...readRecipeCategory(row.category, path + '.category'),
    ...(row.recipeOrigin===undefined?{}:{recipeOrigin:cloneRecipeOrigin(row.recipeOrigin)}),
    createdAt: isoTimestamp(row.createdAt, path + '.createdAt'), updatedAt: isoTimestamp(row.updatedAt, path + '.updatedAt'),
  }
}

function recipeItem(input: unknown, index: number, data: CatalogueBackupData, recipeIds: Set<string>): RecipeItemRecord {
  const path = 'recipeItems[' + index + ']'
  const row = asObject(input, path)
  exactKeys(row, ['id', 'recipeId', 'order', 'ingredientId', 'productId', 'inputAmount', 'inputUnit', 'normalizedQty',
    'packageBasis', 'rawText', 'conversionFactors', 'nutritionSources'], path)
  const recipeId = stringField(row.recipeId, path + '.recipeId', true)
  if (!recipeIds.has(recipeId)) throw new BackupError(path + ': рецепт не найден.',{kind:'recipeMissing',path})
  const ingredientId = stringField(row.ingredientId, path + '.ingredientId', true)
  const ingredient = data.ingredients.find(x => x.id === ingredientId)
  if (!ingredient) throw new BackupError(path + ': ингредиент не найден.',{kind:'ingredientMissing',path})
  const productId = row.productId === undefined ? undefined : stringField(row.productId, path + '.productId', true)
  if (productId && !data.products.some(x => x.id === productId && x.ingredientId === ingredientId)) {
    throw new BackupError(path + ': товар не найден или не относится к ингредиенту.',{kind:'productIngredient',path})
  }
  const inputUnit = row.inputUnit
  if (typeof inputUnit !== 'string' || !INPUT_UNITS.includes(inputUnit as InputUnit)) {
    throw new BackupError(path + ': неизвестная единица ввода.',{kind:'inputUnit',path})
  }
  const amount = row.inputAmount
  const inputAmount = typeof amount === 'number' ? finiteNumber(amount, path + '.inputAmount') :
    stringField(amount, path + '.inputAmount', true)
  const normalizedQty = readQuantity(row.normalizedQty, path + '.normalizedQty')
  if (normalizedQty.unit !== ingredient.baseUnit) throw new BackupError(path + ': базовая единица не соответствует ингредиенту.',{kind:'baseUnit',path})
  const conversionFactors = readFactors(row.conversionFactors, path + '.conversionFactors')
  const packageBasis = row.packageBasis === undefined ? undefined : readPackageBasis(row.packageBasis, path + '.packageBasis')
  const isPackage = inputUnit === 'package' || inputUnit === 'percent'
  if (isPackage ? (!productId || !packageBasis || packageBasis.productId !== productId) : packageBasis !== undefined) {
    throw new BackupError(path + ': неверная ссылка на сохранённую фасовку.',{kind:'savedPackagingRef',path})
  }
  // Recompute from the saved factors and package snapshot, not mutable today’s catalog.
  const recomputed = normalizeQuantity(
    { amount: inputAmount, unit: inputUnit as InputUnit },
    { baseUnit: ingredient.baseUnit, ...conversionFactors, ...(packageBasis ? { packageBasis } : {}) },
  )
  if (!recomputed.ok || recomputed.value.milli !== normalizedQty.milli || recomputed.value.unit !== normalizedQty.unit) {
    throw new BackupError(path + ': сохранённое количество не соответствует вводу.',{kind:'savedAmount',path})
  }
  const order = finiteNumber(row.order, path + '.order')
  if (!Number.isSafeInteger(order) || order < 0) throw new BackupError(path + ': неверный порядок позиции.',{kind:'itemOrder',path})
  return {
    id: stringField(row.id, path + '.id', true), recipeId, order, ingredientId, inputAmount,
    inputUnit: inputUnit as InputUnit, normalizedQty, conversionFactors,
    ...(productId === undefined ? {} : { productId }),
    ...(packageBasis === undefined ? {} : { packageBasis }),
    ...optionalString(row, 'rawText', path),
    ...(row.nutritionSources === undefined ? {} : { nutritionSources: readNutritionSources(row.nutritionSources, path + '.nutritionSources') }),
  }
}

export const recipeBackupCodec: BackupCodec<RecipeBackupData> = {
  version: 2,
  async encode(data) {
    // A v2 export must never offer a file its strict reader cannot restore.
    // Whole-app backup v16 has its own encoder and carries all source evidence.
    if (data.recipes.some(row => row.servings === null || row.ingredientIntents !== undefined)) {
      throw new BackupError('Рецепты с исходными сведениями или неизвестными порциями требуют полную резервную копию v16.',{kind:'recipeEvidenceRequiresV16'})
    }
    const { recipes, recipeItems, ...catalogue } = data
    const base = asObject(await catalogueBackupCodec.encode(catalogue), 'tables')
    return { ...base, recipes, recipeItems }
  },
  decode:input=>readRecipeBackup(input,false),
}

export function readRecipeBackup(input:unknown,includesIntents:boolean):RecipeBackupData {
    const row = asObject(input, 'tables')
    exactKeys(row, RECIPE_TABLES, 'tables')
    const { recipes: rawRecipes, recipeItems: rawItems, ...base } = row
    const catalogue = catalogueBackupCodec.decode(base)
    const recipes = rowsField(rawRecipes, 'recipes').map((row,index)=>recipeRow(row,index,includesIntents))
    requireUnique(recipes, x => x.id, 'recipes')
    const recipeIds = new Set(recipes.map(x => x.id))
    const recipeItems = rowsField(rawItems, 'recipeItems').map((x, i) => recipeItem(x, i, catalogue, recipeIds))
    requireUnique(recipeItems, x => x.id, 'recipeItems')
    const rowsByRecipe = new Map<string, RecipeItemRecord[]>()
    for (const item of recipeItems) {
      const values = rowsByRecipe.get(item.recipeId) ?? []
      values.push(item)
      rowsByRecipe.set(item.recipeId, values)
    }
    const ingredientsById=new Set(catalogue.ingredients.map(row=>row.id))
    const productsById=new Map(catalogue.products.map(row=>[row.id,row.ingredientId]))
    for (const recipe of recipes) {
      const rows=rowsByRecipe.get(recipe.id)??[]
      if ((!includesIntents&&!rows.length)||rows.sort((a,b)=>a.order-b.order).some((row,i)=>row.order!==i)) {
        throw new BackupError('Рецепт ' + recipe.id + ': отсутствуют позиции или нарушен их порядок.',{kind:'recipeItemOrder',path:recipe.id})
      }
      const intents=recipe.ingredientIntents
      const invalid=recipeIntentError({...recipe,items:rows})
      if(invalid)throw new BackupError('Рецепт '+recipe.id+': '+invalid,{kind:'recipeEvidenceValidation',path:recipe.id})
      for(const intent of intents??[]){
        if(intent.ingredientId&&!ingredientsById.has(intent.ingredientId))throw new BackupError('Ингредиент импорта не найден.',{kind:'importIngredientMissing'})
        if(intent.productId&&productsById.get(intent.productId)!==intent.ingredientId)throw new BackupError('Товар импорта не соответствует ингредиенту.',{kind:'importProductMismatch'})
      }
    }
    return { ...catalogue, recipes, recipeItems }
}

/** Compatibility API for an actual recipe-only legacy database. The current
 * application must use the full backup API; never offer a truncated export
 * or destructive partial restore for a database with other tables. */
function requireLegacyRecipeDatabase(db: MoreFoodDatabase): void {
  if (db.tables.some(table => !(RECIPE_TABLES as readonly string[]).includes(table.name))) {
    throw new BackupError('Используйте полную резервную копию v16 для этой базы.',{kind:'fullBackupRequired'})
  }
}
export const exportRecipeBackup = async (db: MoreFoodDatabase, exportedAt?: string) => {
  requireLegacyRecipeDatabase(db)
  return exportDatabaseBackup(db, RECIPE_TABLES, recipeBackupCodec, exportedAt)
}
export const restoreRecipeBackup = async (db: MoreFoodDatabase, text: string) => {
  requireLegacyRecipeDatabase(db)
  return restoreDatabaseBackup(db, RECIPE_TABLES, recipeBackupCodec, text)
}
