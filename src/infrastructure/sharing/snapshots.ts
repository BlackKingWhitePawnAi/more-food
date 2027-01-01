import type { Ingredient, Product, Provenance } from '../../domain/catalogue/types'
import {cloneRecipeOrigin} from '../../domain/recipes/origin'
import { recipeOperationBlock,recipeShareBlockReason, recipeEvidenceLegacyBlockReason, type ResolvedRecipe } from '../../domain/recipes'
import type { PlanSnapshot, CookedBatchRecord, StockLotRecord, MealPlanRecord } from '../planning/types'
import { convertQuantity } from '../../domain/quantities'
import {ShareError, isTransferId,type ShareFailureCode} from '../../domain/sharing/codec'
import { validateShareEnvelope, type ShareCatalog, type ShareEnvelopeV1, type ShareIngredient, type ShareProduct, type ShareRecipe, type SharedSnapshot } from '../../domain/sharing/schema'

const fail = (message: string,reason?:ShareFailureCode): never => { throw new ShareError(message,reason?{reason}:undefined) }
/** Keep attribution fields for recognized public records only. Manual/label
 * text may contain arbitrary private references: do not export their source
 * ID or URL. No other catalogue metadata crosses the wire. */
function provenance(record: Provenance): Provenance {
  if (record.source !== 'seed' && record.source !== 'off') return { source: record.source }
  return {
    source: record.source,
    ...(record.sourceId === undefined ? {} : { sourceId: record.sourceId }),
    ...(record.sourceUrl === undefined ? {} : { sourceUrl: record.sourceUrl }),
    ...(record.retrievedAt === undefined ? {} : { retrievedAt: record.retrievedAt }),
    ...(record.license === undefined ? {} : { license: record.license }),
  }
}
export function ingredientDTO(record: Ingredient, ref: string): ShareIngredient {
  const { name, aliases, baseUnit, category, densityGPerMl, pieceWeightG, defaultNutrition } = record
  return { ref, name, aliases: [...aliases], baseUnit, ...provenance(record),
    ...(category === undefined ? {} : { category }), ...(densityGPerMl === undefined ? {} : { densityGPerMl }),
    ...(pieceWeightG === undefined ? {} : { pieceWeightG }), ...(defaultNutrition === undefined ? {} : { defaultNutrition: { ...defaultNutrition } }) }
}
export function productDTO(record: Product, ref: string, ingredientRef: string): ShareProduct {
  const { name, brand, gtin14, purchaseMode, packageQty, packageUnit, purchaseStep, fieldSources, nutrition, composition, shelfLifeDays } = record
  return { ref, ingredientRef, name, purchaseMode, packageUnit, ...provenance(record),
    ...(brand === undefined ? {} : { brand }), ...(gtin14 === undefined ? {} : { gtin14 }),
    ...(packageQty === undefined ? {} : { packageQty }), ...(purchaseStep === undefined ? {} : { purchaseStep }),
    ...(fieldSources === undefined ? {} : { fieldSources: { ...fieldSources } }), ...(nutrition === undefined ? {} : { nutrition: { ...nutrition } }),
    ...(composition === undefined ? {} : { composition }), ...(shelfLifeDays === undefined ? {} : { shelfLifeDays }) }
}
class CatalogBuilder {
  private readonly ingredientIds = new Map<string, string>()
  private readonly productIds = new Map<string, string>()
  readonly data: ShareCatalog = { ingredients: [], products: [] }
  constructor(private readonly ingredients: readonly Ingredient[], private readonly products: readonly Product[]) {}
  ingredient(id: string): string {
    const known = this.ingredientIds.get(id)
    if (known) return known
    const record = this.ingredients.find(row => row.id === id)
    if (!record) return fail('Ингредиент не найден.','ingredientMissing')
    const ref = 'i' + (this.ingredientIds.size + 1)
    this.ingredientIds.set(id, ref); this.data.ingredients.push(ingredientDTO(record, ref))
    return ref
  }
  product(id: string): string {
    const known = this.productIds.get(id)
    if (known) return known
    const record = this.products.find(row => row.id === id)
    if (!record) return fail('Товар не найден.','productMissing')
    const ref = 'p' + (this.productIds.size + 1)
    this.productIds.set(id, ref); this.data.products.push(productDTO(record, ref, this.ingredient(record.ingredientId)))
    return ref
  }
  snapshot(snap: PlanSnapshot): SharedSnapshot {
    if(snap.restaurant)fail('Ресторанное блюдо нельзя передать как домашнюю партию.','restaurantBatch')
    const { title, servings, category, perServing,recipeOrigin } = snap
    return { title, servings, perServing: structuredClone(perServing),...(recipeOrigin===undefined?{}:{recipeOrigin:cloneRecipeOrigin(recipeOrigin)}), ...(category === undefined ? {} : { category }),
      items: snap.items.map(item => {
        if (item.normalizedQty === undefined || item.normalizedUnit === undefined) return fail('Снимок приготовления неполон.','snapshotIncomplete')
        return { ingredientRef: this.ingredient(item.ingredientId),
          ...(item.productId === undefined ? {} : { productRef: this.product(item.productId) }),
          normalizedQty: item.normalizedQty, normalizedUnit: item.normalizedUnit }
      }) }
  }
}
export interface ShareContext { ingredients: readonly Ingredient[]; products: readonly Product[] }
export interface ShareIdentity { transferId: string; createdAt: string }
const envelope = ({ transferId, createdAt }: ShareIdentity) => ({ schemaVersion: 1 as const, transferId, createdAt })
export function recipeEnvelope(identity: ShareIdentity, recipe: ResolvedRecipe, c: ShareContext, compatibleWithoutEvidence=false): ShareEnvelopeV1 {
  const blocked=recipeShareBlockReason(recipe)
  if(blocked||recipe.servings===null){const reason=recipeOperationBlock(recipe)?.code;return fail(blocked??'Уточните количество порций.',reason==='invalid'?'recipeEvidenceInvalid':reason==='ingredients'?'recipeIngredientsUnknown':'recipeServingsUnknown')}
  const intents=recipe.ingredientIntents??[]
  if(compatibleWithoutEvidence){
    if(!intents.length)return fail('Для этого рецепта уже используется совместимый QR.','recipeCompatibilityAlready')
    const incompatible=recipeEvidenceLegacyBlockReason(intents)
    if(incompatible)return fail(incompatible,'recipeCompatibilityEstimate')
  }
  const catalog = new CatalogBuilder(c.ingredients, c.products)
  const dto: ShareRecipe = { title: recipe.title, servings: recipe.servings,
    ...(recipe.instructions === undefined ? {} : { instructions: recipe.instructions }),
    ...(recipe.cookedYield === undefined ? {} : { cookedYield: { ...recipe.cookedYield } }),
    ...(recipe.category === undefined ? {} : { category: recipe.category }),
    ...(recipe.recipeOrigin===undefined?{}:{recipeOrigin:cloneRecipeOrigin(recipe.recipeOrigin)}),
    ...(!intents.length||compatibleWithoutEvidence?{}:{ingredientIntents:intents.map(({id,ingredientId,productId,status,...fields})=>{
      void ingredientId;void productId;void status
      return {...structuredClone(fields),itemIndex:recipe.items.findIndex(item=>item.id===id)}
    })}),
    items: recipe.items.map(item => {
      const rawText=item.rawText??(compatibleWithoutEvidence?intents.find(intent=>intent.id===item.id)?.rawText:undefined)
      return ({
      ingredientRef: catalog.ingredient(item.ingredientId),
      ...(item.productId === undefined ? {} : { productRef: catalog.product(item.productId) }),
      inputAmount: item.inputAmount, inputUnit: item.inputUnit, normalizedQty: { ...item.normalizedQty },
      conversionFactors: { ...item.conversionFactors },
      ...(item.packageBasis === undefined ? {} : { packageBasis: { productRef: catalog.product(item.packageBasis.productId), quantity: { ...item.packageBasis.quantity } } }),
      ...(item.nutritionSources === undefined ? {} : { nutritionSources: structuredClone(item.nutritionSources) }),
      ...(rawText === undefined ? {} : { rawText }),
    })}) }
  return validateShareEnvelope({ ...envelope(identity), kind: 'recipe', payload: { ...catalog.data, recipe: dto } })
}
/** Outstanding planned servings are reserved even before confirmation.
 * Use integer thousandths to avoid fractional drift. */
export function freeCookedServings(batch:CookedBatchRecord,meals:readonly MealPlanRecord[]):number{
  const reserved=meals.filter(meal=>meal.status==='planned'&&meal.cookServings===0&&!meal.directProduct&&meal.batchId===batch.id)
    .reduce((sum,meal)=>sum+BigInt(Math.round(meal.eatServings*1000)),0n)
  const available=BigInt(Math.round(batch.remainingServings*1000))-reserved
  return available<=0n?0:Number(available)/1000
}
export interface CookedSelection { batch: CookedBatchRecord; portions: number }
export type StockSelection = { lot: StockLotRecord; units: number; quantity?: never } | { lot: StockLotRecord; quantity: number; units?: never }
function selections(ids: readonly string[]): void {
  if (!ids.length || new Set(ids).size !== ids.length) fail('Выберите разные партии.','distinctLots')
}
export function cookedEnvelope(identity: ShareIdentity, selected: readonly CookedSelection[], c: ShareContext, today: string): ShareEnvelopeV1 {
  selections(selected.map(item => item.batch.id))
  const catalog = new CatalogBuilder(c.ingredients, c.products)
  const lots = selected.map(({ batch, portions }) => {
    if (!Number.isSafeInteger(portions) || portions <= 0 || portions > batch.remainingServings || batch.cookedDate > today || (batch.expiresOn && batch.expiresOn < today)) fail('Готовая партия недоступна или количество изменилось.','batchUnavailable')
    return { portions, cookedDate: batch.cookedDate, ...(batch.expiresOn === undefined ? {} : { expiresOn: batch.expiresOn }), snapshot: catalog.snapshot(batch.snapshot) }
  })
  return validateShareEnvelope({ ...envelope(identity), kind: 'cooked_batch', payload: { ...catalog.data, lots } })
}
export function oneStockUnit(product: Product, ingredient: Ingredient): number {
  if (product.ingredientId !== ingredient.id) return fail('Товар не соответствует ингредиенту.','productMismatch')
  if (product.purchaseMode === 'loose' && ingredient.baseUnit === 'pcs') return 1000
  if (product.purchaseMode !== 'packaged' || product.packageQty === undefined) return fail('Нужна целая упаковка или штука.','wholeUnit')
  const result = convertQuantity({ milli: product.packageQty, unit: product.packageUnit }, ingredient.baseUnit, ingredient)
  if (!result.ok || result.value.milli <= 0) return fail('Нет корректной фасовки.','packagingInvalid')
  return result.value.milli
}
export function stockEnvelope(identity: ShareIdentity, productId: string, selected: readonly StockSelection[], c: ShareContext, today: string): ShareEnvelopeV1 {
  selections(selected.map(item => item.lot.id))
  const product = c.products.find(row => row.id === productId)
  const ingredient = c.ingredients.find(row => row.id === product?.ingredientId)
  if (!product || !ingredient) return fail('Товар не найден.','productMissing')
  const catalog = new CatalogBuilder(c.ingredients, c.products), productRef = catalog.product(productId)
  const lots = selected.map(({lot,units,quantity:measured})=>{
    if((units===undefined)===(measured===undefined))fail('Укажите точно один вид количества.','quantityKind')
    const quantity=units===undefined?measured!:units*oneStockUnit(product,ingredient)
    if ((units!==undefined&&(!Number.isSafeInteger(units)||units<=0)) || !Number.isSafeInteger(quantity) || quantity<=0 || quantity > lot.remainingQty || lot.productId !== productId || lot.unit !== ingredient.baseUnit || lot.state !== 'active' || lot.purchasedOn > today || (lot.openedOn&&lot.openedOn>today) || (lot.expiresOn && lot.expiresOn < today)) fail('Товарная партия недоступна или количество изменилось.','stockUnavailable')
    return { ...(units===undefined?{}:{units}), quantity, purchasedOn: lot.purchasedOn, ...(lot.expiresOn === undefined ? {} : { expiresOn: lot.expiresOn }), ...(lot.openedOn === undefined ? {} : { openedOn: lot.openedOn }) }
  })
  return validateShareEnvelope({ ...envelope(identity), kind: 'product_stock', payload: { ...catalog.data, productRef, lots } })
}
/** Stable content comparison irrespective of object key order. Objects are
 * schema-validated before hashing; array order remains meaningful. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(canonicalJson).join(',') + ']'
  if (typeof value === 'object' && value !== null) return '{' + Object.entries(value).filter(([, v]) => v !== undefined).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([k, v]) => JSON.stringify(k) + ':' + canonicalJson(v)).join(',') + '}'
  return JSON.stringify(value)
}
export async function transferDigest(envelope: ShareEnvelopeV1): Promise<string> {
  const validated = validateShareEnvelope(envelope)
  if (!isTransferId(validated.transferId)) fail('Некорректный ID.','invalidId')
  const encoded = new TextEncoder().encode(canonicalJson(validated))
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', encoded)), byte => byte.toString(16).padStart(2, '0')).join('')
}
