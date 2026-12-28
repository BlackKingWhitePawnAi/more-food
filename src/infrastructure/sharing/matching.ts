import type { Ingredient, Product, IngredientDraft, ProductDraft } from '../../domain/catalogue/types'
import { normalizeSearch, validateIngredient, validateProduct } from '../../domain/catalogue/validation'
import { ShareError } from '../../domain/sharing/codec'
import type { ShareCatalog, ShareIngredient, ShareProduct } from '../../domain/sharing/schema'
import { canonicalJson, ingredientDTO, productDTO } from './snapshots'

export interface CatalogueMatch {
  ingredientIds: Map<string, string>; productIds: Map<string, string>
  newIngredients: Ingredient[]; newProducts: Product[]
}
/** A conflict is explicit, rather than silently changing existing catalog.
 * UI may ask for a compatible choice; different barcode/package/nutrients
 * cannot be accepted as equivalent by this matching routine. */
export class ShareMatchConflict extends ShareError {
  constructor(readonly ref: string, readonly candidates: readonly string[], message: string) { super(message) }
}
export interface ShareMatchChoices { ingredients?: Readonly<Record<string, string>>; products?: Readonly<Record<string, string>> }
function same(value: unknown, other: unknown): boolean { return canonicalJson(value) === canonicalJson(other) }
function ingredientIdentity(a: ShareIngredient, b: ShareIngredient): boolean {
  if (a.sourceId && b.sourceId && a.source === b.source && (a.source === 'seed' || a.source === 'off')) return a.sourceId === b.sourceId
  // Name only identifies possible conflicts, never equivalence.
  return normalizeSearch(a.name) === normalizeSearch(b.name)
}
function ingredientCompatible(a: ShareIngredient, b: ShareIngredient): boolean {
  return a.baseUnit === b.baseUnit && a.densityGPerMl === b.densityGPerMl && a.pieceWeightG === b.pieceWeightG && same(a.defaultNutrition, b.defaultNutrition)
}
function productIdentity(a: ShareProduct, b: ShareProduct): boolean {
  if (a.gtin14 || b.gtin14) return a.gtin14 !== undefined && a.gtin14 === b.gtin14
  if (a.sourceId && b.sourceId && a.source === b.source && (a.source === 'seed' || a.source === 'off')) return a.sourceId === b.sourceId
  return normalizeSearch(a.name) === normalizeSearch(b.name) && normalizeSearch(a.brand ?? '') === normalizeSearch(b.brand ?? '')
}
function productCompatible(a: ShareProduct, b: ShareProduct): boolean {
  return a.gtin14 === b.gtin14 && a.purchaseMode === b.purchaseMode && a.packageUnit === b.packageUnit && a.packageQty === b.packageQty && a.purchaseStep === b.purchaseStep && same(a.nutrition, b.nutrition) && a.composition === b.composition
}
function choose(ref: string, candidates: readonly string[], compatible: readonly string[], explicit: string | undefined): string | undefined {
  if (explicit !== undefined) {
    if (!compatible.includes(explicit)) throw new ShareMatchConflict(ref, candidates, 'Выбранная карточка несовместима с данными QR.')
    return explicit
  }
  if (candidates.length === 1 && compatible.length === 1) return compatible[0]
  if (candidates.length > 0) throw new ShareMatchConflict(ref, candidates, 'Нужно разрешить конфликт локальной карточки.')
  return undefined
}
/** Pure deterministic plan for a single recipient transaction. Re-evaluate
 * against current catalogue inside that transaction; no external APIs. */
export function matchShareCatalog(input: ShareCatalog, ingredients: readonly Ingredient[], products: readonly Product[],
  timestamp: string, choices: ShareMatchChoices = {}, uuid: () => string = () => crypto.randomUUID()): CatalogueMatch {
  const ingredientIds = new Map<string, string>(), productIds = new Map<string, string>()
  const newIngredients: Ingredient[] = [], newProducts: Product[] = []
  for (const dto of input.ingredients) {
    const all = [...ingredients, ...newIngredients]
    const candidates = all.filter(row => ingredientIdentity(dto, ingredientDTO(row, dto.ref)))
    const compatible = candidates.filter(row => ingredientCompatible(dto, ingredientDTO(row, dto.ref)))
    let id = choose(dto.ref, candidates.map(r => r.id), compatible.map(r => r.id), choices.ingredients?.[dto.ref])
    if (id === undefined) {
      const { ref, ...fields } = dto
      void ref
      id = uuid()
      if (all.some(row => row.id === id)) throw new ShareError('Конфликт локального идентификатора.')
      newIngredients.push(validateIngredient({ ...fields, id } as IngredientDraft))
    }
    ingredientIds.set(dto.ref, id)
  }
  for (const dto of input.products) {
    const all = [...products, ...newProducts]
    const ingredientId = ingredientIds.get(dto.ingredientRef)
    const ingredient = [...ingredients, ...newIngredients].find(row => row.id === ingredientId)
    if (!ingredient) throw new ShareError('Ингредиент QR не найден.')
    const candidates = all.filter(row => productIdentity(dto, productDTO(row, dto.ref, dto.ingredientRef)))
    // For no-GTIN cards with different confirmed packaging, a new SKU is
    // legitimate; other identically sized but conflicting claims need review.
    const related = candidates.filter(row => Boolean(dto.gtin14 || dto.sourceId && row.source === dto.source && row.sourceId === dto.sourceId)
      || (row.ingredientId === ingredient.id && row.packageQty === dto.packageQty && row.packageUnit === dto.packageUnit && row.purchaseMode === dto.purchaseMode))
    const compatible = related.filter(row => row.ingredientId === ingredient.id && productCompatible(dto, productDTO(row, dto.ref, dto.ingredientRef)))
    let id = choose(dto.ref, related.map(r => r.id), compatible.map(r => r.id), choices.products?.[dto.ref])
    if (id === undefined) {
      const { ref, ingredientRef, gtin14, ...fields } = dto
      void ref; void ingredientRef
      id = uuid()
      if (all.some(row => row.id === id)) throw new ShareError('Конфликт локального идентификатора.')
      newProducts.push(validateProduct({ ...fields, id, ingredientId: ingredient.id, ...(gtin14 === undefined ? {} : { gtin: gtin14 }) } as ProductDraft, ingredient, timestamp))
    }
    productIds.set(dto.ref, id)
  }
  return { ingredientIds, productIds, newIngredients, newProducts }
}
