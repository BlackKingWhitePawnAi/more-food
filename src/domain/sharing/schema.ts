import {legacyShareFields} from '../../i18n/messages/share-phase-c.ru'
import type {ShareFieldCode} from './codec'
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
type Field = string | {code:ShareFieldCode; text:string}
const field = (code:ShareFieldCode):Field=>({code,text:legacyShareFields[code]})
const invalid = (field: Field): never => { const text=typeof field==='string'?field:field.text; throw new ShareError('Некорректные данные QR: ' + text,{reason:'invalidField',field:text,...(typeof field==='string'?{}:{fieldCode:field.code})}) }
function object(value: unknown, keys: readonly string[], field: Field): Row {
  if (typeof value !== 'object' || value === null || Array.isArray(value) || Object.getPrototypeOf(value) !== Object.prototype) invalid(field)
  const row = value as Row
  if (Object.keys(row).some(key => !keys.includes(key))) invalid(field)
  return row
}
function array(value: unknown, max: number, field: Field): unknown[] {
  if (!Array.isArray(value) || value.length > max) invalid(field)
  return value as unknown[]
}
function string(value: unknown, field: Field, max = 200, empty = false): string {
  if (typeof value !== 'string' || value.length > max || (!empty && !value.trim())) invalid(field)
  return value as string
}
function number(value: unknown, field: Field, min = 0, max = Number.MAX_SAFE_INTEGER, integer = false): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max || (integer && !Number.isSafeInteger(value))) invalid(field)
  return value as number
}
const positive = (value: unknown, field: Field) => number(value, field, Number.MIN_VALUE)
const count = (value: unknown, field: Field) => number(value, field, 1, Number.MAX_SAFE_INTEGER, true)
function unit(value: unknown): Quantity['unit'] {
  if (value !== 'g' && value !== 'ml' && value !== 'pcs') invalid(field('unit'))
  return value as Quantity['unit']
}
function quantity(value: unknown): Quantity {
  const row = object(value, ['milli', 'unit'], field('quantity'))
  return { milli: count(row.milli, field('quantity')), unit: unit(row.unit) }
}
function date(value: unknown): string {
  if (typeof value !== 'string' || !isLocalDate(value)) invalid(field('date'))
  return value as string
}
function timestamp(value: unknown): void {
  if (typeof value !== 'string' || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString() !== value) invalid(field('timestamp'))
}
function optionalText(row: Row, key: 'category'|'brand'|'composition'|'instructions'|'rawText', max = 10000): void {
  if (row[key] !== undefined) string(row[key],key==='category'?{code:'category',text:key}:field(key==='composition'?'compositionText':key),max,true)
}
function optionalNumbers(row: Row, keys: readonly ('densityGPerMl'|'pieceWeightG')[]): void {
  for (const key of keys) if (row[key] !== undefined) positive(row[key],field(key))
}
function ref(value: unknown): string {
  if (typeof value !== 'string' || !/^[ip][1-9][0-9]{0,2}$/.test(value)) invalid(field('reference'))
  return value as string
}
function nutrition(value: unknown): Nutrition {
  const row = object(value, ['basis', ...NUTRIENT_KEYS], field('nutrition'))
  if (row.basis !== 'per100g' && row.basis !== 'per100ml') invalid(field('nutritionBasis'))
  for (const key of NUTRIENT_KEYS) if (row[key] !== null) number(row[key],field(key))
  return row as unknown as Nutrition
}
const provenance = ['source', 'sourceId', 'sourceUrl', 'retrievedAt', 'license']
function validateProvenance(row: Row): void {
  if(row.source==='manual'||row.source==='label'){
    if(['sourceId','sourceUrl','license','retrievedAt'].some(key=>row[key]!==undefined))invalid(field('extraProvenance'))
    return
  }
  if(row.source==='off'){
    if(!hasValidOffFieldProvenance(row as unknown as Provenance))invalid(field('offSource'))
    return
  }
  if(row.source!=='seed')invalid(field('source'))
  if(row.sourceId!==undefined&&!/^[a-zA-Z0-9_-]{1,200}$/.test(string(row.sourceId,field('source'))))invalid(field('source'))
  if(row.sourceUrl!==undefined&&(typeof row.sourceId!=='string'||!/^\d+$/.test(row.sourceId)||row.sourceUrl!=='https://fdc.nal.usda.gov/food-details/'+row.sourceId+'/nutrients'))invalid(field('catalogueUrl'))
  if(row.license!==undefined&&row.license!=='MIT'&&row.license!=='CC0-1.0')invalid(field('catalogueLicense'))
  if(row.retrievedAt!==undefined&&!(typeof row.retrievedAt==='string'&&isLocalDate(row.retrievedAt)))timestamp(row.retrievedAt)
}
function catalog(payload: Row) {
  const ingredients = new Map<string, ShareIngredient>(), products = new Map<string, ShareProduct>(), gtins = new Set<string>()
  for (const input of array(payload.ingredients, 256, field('ingredients'))) {
    const row = object(input, ['ref', 'name', 'aliases', 'category', 'baseUnit', 'densityGPerMl', 'pieceWeightG', 'defaultNutrition', ...provenance], field('ingredient'))
    const id = ref(row.ref)
    if (!id.startsWith('i') || ingredients.has(id)) invalid(field('duplicateIngredient'))
    string(row.name, field('name'))
    array(row.aliases, 100, field('aliases')).forEach(alias => string(alias, field('alias')))
    optionalText(row, 'category', 200); unit(row.baseUnit)
    optionalNumbers(row, ['densityGPerMl', 'pieceWeightG']); validateProvenance(row)
    if (row.defaultNutrition !== undefined) nutrition(row.defaultNutrition)
    const { ref: alias, ...fields } = row
    void alias
    validateIngredient({ ...fields, id } as unknown as IngredientDraft)
    ingredients.set(id, row as unknown as ShareIngredient)
  }
  for (const input of array(payload.products, 256, field('products'))) {
    const row = object(input, ['ref', 'ingredientRef', 'name', 'brand', 'gtin14', 'packageQty', 'packageUnit', 'purchaseMode', 'purchaseStep', 'nutrition', 'composition', 'shelfLifeDays', 'fieldSources', ...provenance], field('product'))
    const id = ref(row.ref), ingredientId = ref(row.ingredientRef), ingredient = ingredients.get(ingredientId)
    if (!id.startsWith('p') || products.has(id) || !ingredient) invalid(field('productReference'))
    string(row.name, field('name')); optionalText(row, 'brand', 200); optionalText(row, 'composition')
    unit(row.packageUnit); validateProvenance(row)
    if (row.nutrition !== undefined) nutrition(row.nutrition)
    if (row.gtin14 !== undefined) {
      const gtin = string(row.gtin14,field('gtin'),14)
      if (normalizeGTIN(gtin) !== gtin || gtins.has(gtin)) invalid(field('gtin'))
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
  if (!ingredient || (row.productRef !== undefined && (!product || product.ingredientRef !== row.ingredientRef))) invalid(field('itemLink'))
  c.usedIngredients.add(row.ingredientRef as string)
  if (product) c.usedProducts.add(row.productRef as string)
  return { ingredient: ingredient!, product }
}
function commonRecipe(row: Row): void {
  string(row.title, field('name'), 1000); positive(row.servings, field('servings'))
  if (row.category !== undefined && !isRecipeCategory(row.category)) invalid(field('category'))
  if(row.recipeOrigin!==undefined&&!isRecipeOrigin(row.recipeOrigin))invalid(field('recipeOrigin'))
  if (row.cookedYield !== undefined && quantity(row.cookedYield).unit !== 'g') invalid(field('cookedYield'))
}
function recipe(value: unknown, c: ReturnType<typeof catalog>): void {
  const row = object(value, ['title', 'servings', 'instructions', 'cookedYield', 'category','recipeOrigin', 'items','ingredientIntents'], field('recipe'))
  commonRecipe(row); optionalText(row, 'instructions', 100000)
  const items = array(row.items, 256, field('composition'))
  if (!items.length) invalid(field('emptyComposition'))
  for (const value of items) {
    const item = object(value, ['ingredientRef', 'productRef', 'inputAmount', 'inputUnit', 'normalizedQty', 'conversionFactors', 'packageBasis', 'nutritionSources', 'rawText'], field('recipeItem'))
    const { ingredient } = itemRefs(item, c), normalized = quantity(item.normalizedQty)
    if (normalized.unit !== ingredient.baseUnit) invalid(field('baseUnit'))
    const factors = object(item.conversionFactors, ['densityGPerMl', 'pieceWeightG'], field('factors')); optionalNumbers(factors, ['densityGPerMl', 'pieceWeightG'])
    let basis: PackageBasis | undefined
    if (item.packageBasis !== undefined) {
      const b = object(item.packageBasis, ['productRef', 'quantity'], field('packaging'))
      if (!item.productRef || b.productRef !== item.productRef || !['package', 'percent'].includes(String(item.inputUnit))) invalid(field('itemPackaging'))
      basis = { productId: ref(b.productRef), quantity: quantity(b.quantity) }
    }
    if ((item.inputUnit === 'package' || item.inputUnit === 'percent') && !basis) invalid(field('packagingRequired'))
    if (!['g', 'ml', 'pcs', 'kg', 'l', 'package', 'percent'].includes(String(item.inputUnit))) invalid(field('inputUnit'))
    if (typeof item.inputAmount !== 'number' && typeof item.inputAmount !== 'string') invalid(field('inputAmount'))
    const result = normalizeQuantity({ amount: item.inputAmount as number | string, unit: item.inputUnit as InputUnit }, { baseUnit: ingredient.baseUnit, ...factors as ConversionFactors, ...(basis ? { packageBasis: basis } : {}) })
    if (!result.ok || result.value.milli !== normalized.milli) invalid(field('normalizedQuantity'))
    if (item.nutritionSources !== undefined) {
      const sources = object(item.nutritionSources, ['label', 'product', 'ingredient'], field('nutritionSources'))
      Object.values(sources).forEach(nutrition)
    }
    optionalText(item, 'rawText', 10000)
  }
  if(row.ingredientIntents!==undefined){
    const evidence=array(row.ingredientIntents,100,field('recipeEvidence'))
    const records=(items as ShareRecipeItem[]).map((item,index)=>({id:String(index),ingredientId:item.ingredientRef,productId:item.productRef,inputAmount:item.inputAmount,inputUnit:item.inputUnit}))
    const intents:RecipeIngredientIntent[]=evidence.map(value=>{
      const source=object(value,['itemIndex','rawText','name','sourceQuantity','sourceUnit','unitText','sourceAmountText','sourceRangeText','section','note','sourceLine','componentIndex','selectedAmount','selectedUnit','provenance'],field('ingredientEvidence'))
      const {itemIndex,...fields}=source
      const index=number(itemIndex,field('ingredientEvidenceIndex'),0,items.length-1,true)
      const target=records[index]!
      const intent={...fields,id:target.id,ingredientId:target.ingredientId,...(target.productId?{productId:target.productId}:{}),status:'resolved'}
      if(!isRecipeIngredientIntent(intent))return invalid(field('ingredientEvidence'))
      return intent
    })
    const error=recipeIntentError({servings:row.servings as number,items:records,ingredientIntents:intents})
    if(error)invalid({code:'evidenceInvalid',text:error})
  }
}
function snapshot(value: unknown, c: ReturnType<typeof catalog>): void {
  const row = object(value, ['title', 'servings', 'category', 'items', 'perServing','recipeOrigin'], field('snapshot'))
  commonRecipe(row)
  const items = array(row.items, 256, field('snapshotComposition'))
  if (!items.length) invalid(field('snapshotComposition'))
  for (const value of items) {
    const item = object(value, ['ingredientRef', 'productRef', 'normalizedQty', 'normalizedUnit'], field('snapshotItem'))
    const { ingredient } = itemRefs(item, c)
    count(item.normalizedQty, field('quantity'))
    if (unit(item.normalizedUnit) !== ingredient.baseUnit) invalid(field('snapshotUnit'))
  }
  const totals = object(row.perServing, NUTRIENT_KEYS, field('snapshotNutrition'))
  for (const key of NUTRIENT_KEYS) {
    const v = object(totals[key], ['known', 'status', 'estimated', 'knownItems', 'missingItems'], field('nutritionTotal'))
    const known = number(v.known,field(key)), k = number(v.knownItems, field('known'), 0, items.length, true), m = number(v.missingItems, field('unknown'), 0, items.length, true)
    if (k + m !== items.length || v.status !== (k === 0 ? 'unknown' : m === 0 ? 'complete' : 'partial') || typeof v.estimated !== 'boolean' || (k === 0 && (known !== 0 || v.estimated))) invalid(field('nutritionCompleteness'))
  }
}
export function validateShareEnvelope(input: unknown): ShareEnvelopeV1 {
  try {
    const row = object(input, ['schemaVersion', 'transferId', 'createdAt', 'kind', 'payload'], field('envelope'))
    if (row.schemaVersion !== 1 || !isTransferId(row.transferId)) invalid(field('versionOrId'))
    timestamp(row.createdAt)
    if (row.kind !== 'recipe' && row.kind !== 'cooked_batch' && row.kind !== 'product_stock') invalid(field('transferKind'))
    const payload = object(row.payload, ['ingredients', 'products', ...(row.kind === 'recipe' ? ['recipe'] : row.kind === 'cooked_batch' ? ['lots'] : ['productRef', 'lots'])], field('payload'))
    const c = catalog(payload)
    if (row.kind === 'recipe') recipe(payload.recipe, c)
    else {
      const lots = array(payload.lots, 256, field('lots'))
      if (!lots.length) invalid(field('lots'))
      let total = 0
      if (row.kind === 'cooked_batch') {
        for (const value of lots) {
          const lot = object(value, ['portions', 'cookedDate', 'expiresOn', 'snapshot'], field('cookedBatch'))
          const portions=count(lot.portions,field('servings'))
          if(!Number.isSafeInteger(portions*1000))invalid(field('servingsTooMany'))
          total += portions*1000
          const cooked = date(lot.cookedDate)
          if (lot.expiresOn !== undefined && date(lot.expiresOn) < cooked) invalid(field('batchExpiry'))
          snapshot(lot.snapshot, c)
        }
      } else {
        const product = c.products.get(ref(payload.productRef))
        if (!product) invalid(field('sharedProduct'))
        const ingredient = c.ingredients.get(product!.ingredientRef)!
        if (c.products.size !== 1 || c.ingredients.size !== 1) invalid(field('extraProductCatalogue'))
        c.usedProducts.add(product!.ref); c.usedIngredients.add(ingredient.ref)
        const one = product!.purchaseMode === 'packaged' && product!.packageQty !== undefined
          ? convertQuantity({ milli: product!.packageQty, unit: product!.packageUnit }, ingredient.baseUnit, ingredient)
          : ingredient.baseUnit === 'pcs' && product!.purchaseMode === 'loose' ? { ok: true as const, value: { milli: 1000, unit: 'pcs' } } : undefined
        for (const value of lots) {
          const lot = object(value, ['units', 'quantity', 'purchasedOn', 'expiresOn', 'openedOn'], field('stockLot'))
          const qty = count(lot.quantity, field('baseQuantity'))
          // Legacy whole-package snapshots retain the exact multiplicative
          // check. A measured lot omits units; older clients reject it safely.
          if(lot.units!==undefined){
            const units=count(lot.units,field('wholeUnits'))
            if(!one?.ok||one.value.milli<=0||BigInt(units)*BigInt(one.value.milli)!==BigInt(qty))invalid(field('packagingMismatch'))
          }
          total += qty
          const purchased = date(lot.purchasedOn)
          if (lot.expiresOn !== undefined && date(lot.expiresOn) < purchased) invalid(field('productExpiry'))
          if (lot.openedOn !== undefined && date(lot.openedOn) < purchased) invalid(field('opened'))
        }
      }
      if (!Number.isSafeInteger(total)) invalid(field('totalQuantity'))
    }
    if (c.usedIngredients.size !== c.ingredients.size || c.usedProducts.size !== c.products.size) invalid(field('extraCatalogue'))
    if(new TextEncoder().encode(JSON.stringify(input)).byteLength>SHARE_LIMITS.jsonBytes)invalid(field('qrTooLarge'))
    // All nested objects have strict keys and validated primitives. Return a
    // defensive independent snapshot; no foreign row is persisted here.
    return structuredClone(input) as ShareEnvelopeV1
  } catch (error) {
    if (error instanceof ShareError) throw error
    throw new ShareError('Некорректные данные QR MoreFood.',{reason:'invalidEnvelope'})
  }
}
