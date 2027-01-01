import type { IngredientDraft, ProductDraft, Nutrition, Provenance } from '../catalogue/types'
import { normalizeGTIN, validateIngredient, validateProduct, hasValidOffFieldProvenance } from '../catalogue/validation'
import { isLocalDate } from '../forecast'
import { NUTRIENT_KEYS, type NutritionSources, type NutritionTotals } from '../nutrition'
import { normalizeQuantity, convertQuantity, type Quantity, type ConversionFactors, type InputUnit, type PackageBasis } from '../quantities'
import { isRecipeCategory,isRecipeIngredientIntent,recipeIntentError,type RecipeIngredientIntent,type RecipeCategory } from '../recipes'
import {isRecipeOrigin,type RecipeOrigin} from '../recipes/origin'
import { ShareError, isTransferId, SHARE_LIMITS } from './codec'

/** All IDs below are envelope-local aliases, never source database PKs.
 * Explicit mapping from these aliases to fresh/local matched IDs belongs to
 * the transactional import use case. No photos/profile/history/price fields. */
export type ShareIngredient = Omit<IngredientDraft, 'id'> & { ref: string }
export type ShareProduct = Omit<ProductDraft, 'id' | 'ingredientId' | 'photoId' | 'gtin'> & { ref: string; ingredientRef: string; gtin14?: string }
export interface ShareCatalog { ingredients: ShareIngredient[]; products: ShareProduct[] }
export interface ShareRecipeItem {
  ingredientRef: string; productRef?: string; inputAmount: number | string; inputUnit: InputUnit
  normalizedQty: Quantity; conversionFactors: ConversionFactors
  packageBasis?: { productRef: string; quantity: Quantity }; nutritionSources?: NutritionSources; rawText?: string
}
/** Source evidence uses the quantitative row's envelope index, never a local ID. */
export type ShareRecipeIntent=Omit<RecipeIngredientIntent,'id'|'ingredientId'|'productId'|'status'> & {itemIndex:number}
export interface ShareRecipe {
  title:string;servings:number;instructions?:string;cookedYield?:Quantity;category?:RecipeCategory;recipeOrigin?:RecipeOrigin
  items: ShareRecipeItem[]
  ingredientIntents?: ShareRecipeIntent[]
}
export interface SharedSnapshot {
  title:string;servings:number;category?:RecipeCategory;perServing:NutritionTotals;recipeOrigin?:RecipeOrigin
  items: { ingredientRef: string; productRef?: string; normalizedQty: number; normalizedUnit: Quantity['unit'] }[]
}
export interface SharedCookedLot { portions: number; cookedDate: string; expiresOn?: string; snapshot: SharedSnapshot }
export interface SharedProductLot { units?: number; quantity: number; purchasedOn: string; expiresOn?: string; openedOn?: string }
export type ShareEnvelopeV1 = { schemaVersion: 1; transferId: string; createdAt: string } & (
  | { kind: 'recipe'; payload: ShareCatalog & { recipe: ShareRecipe } }
  | { kind: 'cooked_batch'; payload: ShareCatalog & { lots: SharedCookedLot[] } }
  | { kind: 'product_stock'; payload: ShareCatalog & { productRef: string; lots: SharedProductLot[] } }
)
type Row = Record<string, unknown>
const invalid = (field: string): never => { throw new ShareError('Некорректные данные QR: ' + field,{reason:'invalidField',field}) }
function object(value: unknown, keys: readonly string[], field: string): Row {
  if (typeof value !== 'object' || value === null || Array.isArray(value) || Object.getPrototypeOf(value) !== Object.prototype) invalid(field)
  const row = value as Row
  if (Object.keys(row).some(key => !keys.includes(key))) invalid(field)
  return row
}
function array(value: unknown, max: number, field: string): unknown[] {
  if (!Array.isArray(value) || value.length > max) invalid(field)
  return value as unknown[]
}
function string(value: unknown, field: string, max = 200, empty = false): string {
  if (typeof value !== 'string' || value.length > max || (!empty && !value.trim())) invalid(field)
  return value as string
}
function number(value: unknown, field: string, min = 0, max = Number.MAX_SAFE_INTEGER, integer = false): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max || (integer && !Number.isSafeInteger(value))) invalid(field)
  return value as number
}
const positive = (value: unknown, field: string) => number(value, field, Number.MIN_VALUE)
const count = (value: unknown, field: string) => number(value, field, 1, Number.MAX_SAFE_INTEGER, true)
function unit(value: unknown): Quantity['unit'] {
  if (value !== 'g' && value !== 'ml' && value !== 'pcs') invalid('единица')
  return value as Quantity['unit']
}
function quantity(value: unknown): Quantity {
  const row = object(value, ['milli', 'unit'], 'количество')
  return { milli: count(row.milli, 'количество'), unit: unit(row.unit) }
}
function date(value: unknown): string {
  if (typeof value !== 'string' || !isLocalDate(value)) invalid('дата')
  return value as string
}
function timestamp(value: unknown): void {
  if (typeof value !== 'string' || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString() !== value) invalid('время')
}
function optionalText(row: Row, key: string, max = 10000): void {
  if (row[key] !== undefined) string(row[key], key, max, true)
}
function optionalNumbers(row: Row, keys: readonly string[]): void {
  for (const key of keys) if (row[key] !== undefined) positive(row[key], key)
}
function ref(value: unknown): string {
  if (typeof value !== 'string' || !/^[ip][1-9][0-9]{0,2}$/.test(value)) invalid('ссылка')
  return value as string
}
function nutrition(value: unknown): Nutrition {
  const row = object(value, ['basis', ...NUTRIENT_KEYS], 'КБЖУ')
  if (row.basis !== 'per100g' && row.basis !== 'per100ml') invalid('база КБЖУ')
  for (const key of NUTRIENT_KEYS) if (row[key] !== null) number(row[key], key)
  return row as unknown as Nutrition
}
const provenance = ['source', 'sourceId', 'sourceUrl', 'retrievedAt', 'license']
function validateProvenance(row: Row): void {
  if(row.source==='manual'||row.source==='label'){
    if(['sourceId','sourceUrl','license','retrievedAt'].some(key=>row[key]!==undefined))invalid('лишние сведения источника')
    return
  }
  if(row.source==='off'){
    if(!hasValidOffFieldProvenance(row as unknown as Provenance))invalid('источник OFF')
    return
  }
  if(row.source!=='seed')invalid('источник')
  if(row.sourceId!==undefined&&!/^[a-zA-Z0-9_-]{1,200}$/.test(string(row.sourceId,'источник')))invalid('источник')
  if(row.sourceUrl!==undefined&&(typeof row.sourceId!=='string'||!/^\d+$/.test(row.sourceId)||row.sourceUrl!=='https://fdc.nal.usda.gov/food-details/'+row.sourceId+'/nutrients'))invalid('ссылка справочника')
  if(row.license!==undefined&&row.license!=='MIT'&&row.license!=='CC0-1.0')invalid('лицензия справочника')
  if(row.retrievedAt!==undefined&&!(typeof row.retrievedAt==='string'&&isLocalDate(row.retrievedAt)))timestamp(row.retrievedAt)
}
function catalog(payload: Row) {
  const ingredients = new Map<string, ShareIngredient>(), products = new Map<string, ShareProduct>(), gtins = new Set<string>()
  for (const input of array(payload.ingredients, 256, 'ингредиенты')) {
    const row = object(input, ['ref', 'name', 'aliases', 'category', 'baseUnit', 'densityGPerMl', 'pieceWeightG', 'defaultNutrition', ...provenance], 'ингредиент')
    const id = ref(row.ref)
    if (!id.startsWith('i') || ingredients.has(id)) invalid('дублирование ингредиента')
    string(row.name, 'название')
    array(row.aliases, 100, 'синонимы').forEach(alias => string(alias, 'синоним'))
    optionalText(row, 'category', 200); unit(row.baseUnit)
    optionalNumbers(row, ['densityGPerMl', 'pieceWeightG']); validateProvenance(row)
    if (row.defaultNutrition !== undefined) nutrition(row.defaultNutrition)
    const { ref: alias, ...fields } = row
    void alias
    validateIngredient({ ...fields, id } as unknown as IngredientDraft)
    ingredients.set(id, row as unknown as ShareIngredient)
  }
  for (const input of array(payload.products, 256, 'товары')) {
    const row = object(input, ['ref', 'ingredientRef', 'name', 'brand', 'gtin14', 'packageQty', 'packageUnit', 'purchaseMode', 'purchaseStep', 'nutrition', 'composition', 'shelfLifeDays', 'fieldSources', ...provenance], 'товар')
    const id = ref(row.ref), ingredientId = ref(row.ingredientRef), ingredient = ingredients.get(ingredientId)
    if (!id.startsWith('p') || products.has(id) || !ingredient) invalid('ссылка товара')
    string(row.name, 'название'); optionalText(row, 'brand', 200); optionalText(row, 'composition')
    unit(row.packageUnit); validateProvenance(row)
    if (row.nutrition !== undefined) nutrition(row.nutrition)
    if (row.gtin14 !== undefined) {
      const gtin = string(row.gtin14, 'GTIN', 14)
      if (normalizeGTIN(gtin) !== gtin || gtins.has(gtin)) invalid('GTIN')
      gtins.add(gtin)
    }
    const { ref: alias, ingredientRef, gtin14, ...fields } = row
    void alias; void ingredientRef
    const { ref: ingredientAlias, ...ingredientFields } = ingredient!
    void ingredientAlias
    validateProduct({ ...fields, id, ingredientId, ...(gtin14 === undefined ? {} : { gtin: gtin14 }) } as unknown as ProductDraft,
      validateIngredient({ ...ingredientFields, id: ingredientId }), '2000-01-01T00:00:00.000Z')
    products.set(id, row as unknown as ShareProduct)
  }
  return { ingredients, products, usedIngredients: new Set<string>(), usedProducts: new Set<string>() }
}
function itemRefs(row: Row, c: ReturnType<typeof catalog>) {
  const ingredient = c.ingredients.get(ref(row.ingredientRef))
  const product = row.productRef === undefined ? undefined : c.products.get(ref(row.productRef))
  if (!ingredient || (row.productRef !== undefined && (!product || product.ingredientRef !== row.ingredientRef))) invalid('связь позиции')
  c.usedIngredients.add(row.ingredientRef as string)
  if (product) c.usedProducts.add(row.productRef as string)
  return { ingredient: ingredient!, product }
}
function commonRecipe(row: Row): void {
  string(row.title, 'название', 1000); positive(row.servings, 'порции')
  if (row.category !== undefined && !isRecipeCategory(row.category)) invalid('категория')
  if(row.recipeOrigin!==undefined&&!isRecipeOrigin(row.recipeOrigin))invalid('источник рецепта')
  if (row.cookedYield !== undefined && quantity(row.cookedYield).unit !== 'g') invalid('выход блюда')
}
function recipe(value: unknown, c: ReturnType<typeof catalog>): void {
  const row = object(value, ['title', 'servings', 'instructions', 'cookedYield', 'category','recipeOrigin', 'items','ingredientIntents'], 'рецепт')
  commonRecipe(row); optionalText(row, 'instructions', 100000)
  const items = array(row.items, 256, 'состав')
  if (!items.length) invalid('пустой состав')
  for (const value of items) {
    const item = object(value, ['ingredientRef', 'productRef', 'inputAmount', 'inputUnit', 'normalizedQty', 'conversionFactors', 'packageBasis', 'nutritionSources', 'rawText'], 'позиция рецепта')
    const { ingredient } = itemRefs(item, c), normalized = quantity(item.normalizedQty)
    if (normalized.unit !== ingredient.baseUnit) invalid('базовая единица')
    const factors = object(item.conversionFactors, ['densityGPerMl', 'pieceWeightG'], 'коэффициенты'); optionalNumbers(factors, ['densityGPerMl', 'pieceWeightG'])
    let basis: PackageBasis | undefined
    if (item.packageBasis !== undefined) {
      const b = object(item.packageBasis, ['productRef', 'quantity'], 'фасовка')
      if (!item.productRef || b.productRef !== item.productRef || !['package', 'percent'].includes(String(item.inputUnit))) invalid('фасовка позиции')
      basis = { productId: ref(b.productRef), quantity: quantity(b.quantity) }
    }
    if ((item.inputUnit === 'package' || item.inputUnit === 'percent') && !basis) invalid('фасовка обязательна')
    if (!['g', 'ml', 'pcs', 'kg', 'l', 'package', 'percent'].includes(String(item.inputUnit))) invalid('единица ввода')
    if (typeof item.inputAmount !== 'number' && typeof item.inputAmount !== 'string') invalid('количество ввода')
    const result = normalizeQuantity({ amount: item.inputAmount as number | string, unit: item.inputUnit as InputUnit }, { baseUnit: ingredient.baseUnit, ...factors as ConversionFactors, ...(basis ? { packageBasis: basis } : {}) })
    if (!result.ok || result.value.milli !== normalized.milli) invalid('нормализованное количество')
    if (item.nutritionSources !== undefined) {
      const sources = object(item.nutritionSources, ['label', 'product', 'ingredient'], 'источники КБЖУ')
      Object.values(sources).forEach(nutrition)
    }
    optionalText(item, 'rawText', 10000)
  }
  if(row.ingredientIntents!==undefined){
    const evidence=array(row.ingredientIntents,100,'исходные сведения рецепта')
    const records=(items as ShareRecipeItem[]).map((item,index)=>({id:String(index),ingredientId:item.ingredientRef,productId:item.productRef,inputAmount:item.inputAmount,inputUnit:item.inputUnit}))
    const intents:RecipeIngredientIntent[]=evidence.map(value=>{
      const source=object(value,['itemIndex','rawText','name','sourceQuantity','sourceUnit','unitText','sourceAmountText','sourceRangeText','section','note','sourceLine','componentIndex','selectedAmount','selectedUnit','provenance'],'исходный ингредиент')
      const {itemIndex,...fields}=source
      const index=number(itemIndex,'индекс исходного ингредиента',0,items.length-1,true)
      const target=records[index]!
      const intent={...fields,id:target.id,ingredientId:target.ingredientId,...(target.productId?{productId:target.productId}:{}),status:'resolved'}
      if(!isRecipeIngredientIntent(intent))return invalid('исходный ингредиент')
      return intent
    })
    const error=recipeIntentError({servings:row.servings as number,items:records,ingredientIntents:intents})
    if(error)invalid(error)
  }
}
function snapshot(value: unknown, c: ReturnType<typeof catalog>): void {
  const row = object(value, ['title', 'servings', 'category', 'items', 'perServing','recipeOrigin'], 'снимок')
  commonRecipe(row)
  const items = array(row.items, 256, 'состав снимка')
  if (!items.length) invalid('состав снимка')
  for (const value of items) {
    const item = object(value, ['ingredientRef', 'productRef', 'normalizedQty', 'normalizedUnit'], 'позиция снимка')
    const { ingredient } = itemRefs(item, c)
    count(item.normalizedQty, 'количество')
    if (unit(item.normalizedUnit) !== ingredient.baseUnit) invalid('единица снимка')
  }
  const totals = object(row.perServing, NUTRIENT_KEYS, 'КБЖУ снимка')
  for (const key of NUTRIENT_KEYS) {
    const v = object(totals[key], ['known', 'status', 'estimated', 'knownItems', 'missingItems'], 'итог КБЖУ')
    const known = number(v.known, key), k = number(v.knownItems, 'известно', 0, items.length, true), m = number(v.missingItems, 'неизвестно', 0, items.length, true)
    if (k + m !== items.length || v.status !== (k === 0 ? 'unknown' : m === 0 ? 'complete' : 'partial') || typeof v.estimated !== 'boolean' || (k === 0 && (known !== 0 || v.estimated))) invalid('неполнота КБЖУ')
  }
}
export function validateShareEnvelope(input: unknown): ShareEnvelopeV1 {
  try {
    const row = object(input, ['schemaVersion', 'transferId', 'createdAt', 'kind', 'payload'], 'конверт')
    if (row.schemaVersion !== 1 || !isTransferId(row.transferId)) invalid('версия или ID')
    timestamp(row.createdAt)
    if (row.kind !== 'recipe' && row.kind !== 'cooked_batch' && row.kind !== 'product_stock') invalid('вид передачи')
    const payload = object(row.payload, ['ingredients', 'products', ...(row.kind === 'recipe' ? ['recipe'] : row.kind === 'cooked_batch' ? ['lots'] : ['productRef', 'lots'])], 'данные')
    const c = catalog(payload)
    if (row.kind === 'recipe') recipe(payload.recipe, c)
    else {
      const lots = array(payload.lots, 256, 'партии')
      if (!lots.length) invalid('партии')
      let total = 0
      if (row.kind === 'cooked_batch') {
        for (const value of lots) {
          const lot = object(value, ['portions', 'cookedDate', 'expiresOn', 'snapshot'], 'готовая партия')
          const portions=count(lot.portions,'порции')
          if(!Number.isSafeInteger(portions*1000))invalid('слишком много порций')
          total += portions*1000
          const cooked = date(lot.cookedDate)
          if (lot.expiresOn !== undefined && date(lot.expiresOn) < cooked) invalid('срок партии')
          snapshot(lot.snapshot, c)
        }
      } else {
        const product = c.products.get(ref(payload.productRef))
        if (!product) invalid('передаваемый товар')
        const ingredient = c.ingredients.get(product!.ingredientRef)!
        if (c.products.size !== 1 || c.ingredients.size !== 1) invalid('лишний каталог товара')
        c.usedProducts.add(product!.ref); c.usedIngredients.add(ingredient.ref)
        const one = product!.purchaseMode === 'packaged' && product!.packageQty !== undefined
          ? convertQuantity({ milli: product!.packageQty, unit: product!.packageUnit }, ingredient.baseUnit, ingredient)
          : ingredient.baseUnit === 'pcs' && product!.purchaseMode === 'loose' ? { ok: true as const, value: { milli: 1000, unit: 'pcs' } } : undefined
        for (const value of lots) {
          const lot = object(value, ['units', 'quantity', 'purchasedOn', 'expiresOn', 'openedOn'], 'товарная партия')
          const qty = count(lot.quantity, 'базовое количество')
          // Legacy whole-package snapshots retain the exact multiplicative
          // check. A measured lot omits units; older clients reject it safely.
          if(lot.units!==undefined){
            const units=count(lot.units,'целые единицы')
            if(!one?.ok||one.value.milli<=0||BigInt(units)*BigInt(one.value.milli)!==BigInt(qty))invalid('фасовка не совпадает')
          }
          total += qty
          const purchased = date(lot.purchasedOn)
          if (lot.expiresOn !== undefined && date(lot.expiresOn) < purchased) invalid('срок товара')
          if (lot.openedOn !== undefined && date(lot.openedOn) < purchased) invalid('вскрытие')
        }
      }
      if (!Number.isSafeInteger(total)) invalid('суммарное количество')
    }
    if (c.usedIngredients.size !== c.ingredients.size || c.usedProducts.size !== c.products.size) invalid('лишние записи каталога')
    if(new TextEncoder().encode(JSON.stringify(input)).byteLength>SHARE_LIMITS.jsonBytes)invalid('данные слишком большие для QR')
    // All nested objects have strict keys and validated primitives. Return a
    // defensive independent snapshot; no foreign row is persisted here.
    return structuredClone(input) as ShareEnvelopeV1
  } catch (error) {
    if (error instanceof ShareError) throw error
    throw new ShareError('Некорректные данные QR MoreFood.',{reason:'invalidEnvelope'})
  }
}
