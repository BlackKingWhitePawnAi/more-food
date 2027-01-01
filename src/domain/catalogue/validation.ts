import type { BaseUnit, Ingredient, IngredientDraft, Nutrition, Photo, Product, ProductDraft, ProductField, ProductFieldSources, Provenance } from './types'

export const units: ReadonlyArray<BaseUnit> = ['g', 'ml', 'pcs']

export type CatalogueFailureReason='gtinLength'|'gtinCheck'|'positiveMilli'|'unknownSource'|'sourceRequired'|'fieldSourcesObject'|'unknownSourceField'|'unknownFieldSource'|'offPhotoLinkOnly'|'offPhotoProvenance'|'offFieldProvenance'|'filledFieldSource'|'nutritionBasis'|'nonnegativeNutrition'|'ingredientIdentity'|'ingredientRequired'|'conversionRequired'|'wholePackage'|'loosePurchaseStep'|'looseBaseUnit'|'wholePurchaseStep'|'unknownPurchaseMode'|'shelfLife'|'baseUnitImmutable'|'ingredientNotLinked'|'ingredientMissing'|'ingredientImmutable'|'photoMismatch'|'photoDuplicate'|'photoMissing'|'gtinDuplicate'|'productMismatch'|'ingredientSeries'|'ingredientHistory'|'ingredientRecipe'|'ingredientProducts'|'productSeries'|'productHistory'|'productRecipe'|'photoTypeSize'|'photoInUse'|'ingredientName'|'productName'|'densityPositive'|'weightPositive'|'packageQuantity'|'purchaseStepQuantity'|'numeric'

export class CatalogueError extends Error {
  constructor(message: string,readonly reason?:CatalogueFailureReason,readonly field?:string) {
    super(message)
    this.name = 'CatalogueError'
  }
}

export function normalizeSearch(text: string): string {
  return text.toLocaleLowerCase('ru').replace(/ё/g, 'е').normalize('NFKC').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
}

/** Validate GS1 check digit before padding; never coerce a barcode into a number. */
export function normalizeGTIN(value: string): string {
  const code = value.trim()
  if (!/^\d+$/.test(code) || ![8, 12, 13, 14].includes(code.length) || !/[1-9]/.test(code)) {
    throw new CatalogueError('Введите корректный GTIN из 8, 12, 13 или 14 цифр.','gtinLength')
  }
  let sum = 0
  for (let i = code.length - 2, position = 1; i >= 0; i--, position++) {
    sum += Number(code.charAt(i)) * (position % 2 === 1 ? 3 : 1)
  }
  if ((10 - sum % 10) % 10 !== Number(code.at(-1))) {
    throw new CatalogueError('Контрольная цифра GTIN неверна.','gtinCheck')
  }
  return code.padStart(14, '0')
}

/** Display an equivalent human-readable code, never change stored identity.
 * With only the padded GTIN-14, the original symbology/length is unknowable.
 * Prefer the shortest supported length that removes only zero padding. */
export function displayGTIN(value: string): string {
  const canonical = normalizeGTIN(value)
  for (const length of [8, 12, 13]) {
    if (/^0*$/.test(canonical.slice(0, -length))) return canonical.slice(-length)
  }
  return canonical
}

export function toMilliQuantity(value: number): number {
  const milli = Math.round(value * 1000)
  if (!Number.isFinite(value) || !Number.isSafeInteger(milli) || milli <= 0 ||
      Math.abs(value * 1000 - milli) > Math.max(1e-8, Math.abs(value * 1000) * Number.EPSILON)) {
    throw new CatalogueError('Количество должно быть положительным, не более трёх знаков после запятой.','positiveMilli')
  }
  return milli
}

function assertQuantity(value: number | undefined, field: string, reason:CatalogueFailureReason): asserts value is number {
  if (value === undefined || !Number.isSafeInteger(value) || value <= 0) {
    throw new CatalogueError(field + ': требуется положительное количество в тысячных долях.',reason)
  }
}

function assertPositive(value: number | undefined, field: string, reason:CatalogueFailureReason): void {
  if (value !== undefined && (!Number.isFinite(value) || value <= 0)) {
    throw new CatalogueError(field + ': требуется положительное число.',reason)
  }
}

function assertName(value: string, field: string, reason:CatalogueFailureReason): string {
  const trimmed = value.trim()
  if (!normalizeSearch(trimmed)) throw new CatalogueError(field + ': введите название.',reason)
  return trimmed
}

function assertSource(value: Provenance): void {
  if (!['seed', 'manual', 'label', 'off'].includes(value.source)) {
    throw new CatalogueError('Неизвестный источник данных.','unknownSource')
  }
  if (value.source === 'off' && !(value.sourceId && value.sourceUrl && value.retrievedAt && value.license)) {
    throw new CatalogueError('Для импортированного товара требуется источник, дата и лицензия.','sourceRequired')
  }
}
const productFields: readonly ProductField[] = ['name', 'brand', 'package', 'composition', 'basis', 'kcal', 'proteinG', 'fatG', 'carbsG']

/** Clone a plain, own-data-property map: do not trust imported keys,
 * custom prototypes, accessors, symbols or arbitrary source strings. */
export function validateFieldSources(value: unknown): ProductFieldSources | undefined {
  if (value === undefined) return undefined
  if (typeof value !== 'object' || value === null || Array.isArray(value) ||
      (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)) {
    throw new CatalogueError('Источники полей товара должны быть объектом.','fieldSourcesObject')
  }
  const result: ProductFieldSources = {}
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== 'string' || !productFields.includes(key as ProductField)) {
      throw new CatalogueError('Неизвестное поле источника товара.','unknownSourceField')
    }
    const descriptor = Object.getOwnPropertyDescriptor(value, key)
    const source: unknown = descriptor && 'value' in descriptor && descriptor.enumerable ? descriptor.value : undefined
    if (source !== 'off' && source !== 'label' && source !== 'manual') {
      throw new CatalogueError('Неизвестный источник поля товара.','unknownFieldSource')
    }
    result[key as ProductField] = source
  }
  return result
}

/** Provenance for fields retrieved from OFF identifies the original product,
 * not a possibly corrected current barcode. Keep legacy rows without field
 * attribution compatible; enforce this boundary for every claimed OFF field. */
export function hasValidOffFieldProvenance(value: Provenance): boolean {
  const {source,sourceId,sourceUrl,retrievedAt,license}=value
  if (source !== 'off' || typeof sourceId !== 'string' || !/^(?:\d{8}|\d{12,14})$/.test(sourceId) ||
      sourceUrl !== 'https://world.openfoodfacts.org/product/' + sourceId ||
      typeof retrievedAt !== 'string' ||
      (license !== 'ODbL 1.0 / DbCL 1.0' && license !== 'ODbL-1.0')) return false
  const date=new Date(retrievedAt)
  if (!Number.isFinite(date.getTime()) || date.toISOString() !== retrievedAt) return false
  try { normalizeGTIN(sourceId); return true }
  catch { return false }
}

export const OFF_PHOTO_LICENSE = 'CC BY-SA 3.0'

/** Accept only exact OFF product image paths for this validated barcode.
 * Use a raw URL allowlist rather than a normalizing URL parser: credentials,
 * ports, query strings, fragments, percent escapes and dot paths are rejected. */
export function isSafeOffImageUrl(value: unknown, sourceId: string): value is string {
  if (typeof value !== 'string' || typeof sourceId !== 'string' ||
      !/^(?:\d{8}|\d{12,14})$/.test(sourceId) || sourceId !== sourceId.trim()) return false
  const match = /^https:\/\/images\.openfoodfacts\.org\/images\/products\/((?:\d{3}\/){3}\d{4,5}|\d{8})\/(?:front(?:_[a-z]{2})?\.[1-9]\d*\.(?:100|200|400|full)|[1-9]\d*(?:\.(?:100|200|400))?)\.(?:jpg|jpeg|png|webp)$/.exec(value)
  if (!match || match[0] !== value) return false
  try { return normalizeGTIN(match[1]!.replaceAll('/', '')) === normalizeGTIN(sourceId) }
  catch { return false }
}

/** Photo bytes remain local. OFF images need a distinct image licence and
 * original product page; a database licence alone does not cover photographs. */
export function validatePhotoProvenance(photo: Photo): void {
  assertSource(photo)
  if (photo.source !== 'off') {
    if (photo.productSourceUrl !== undefined) throw new CatalogueError('Ссылка OFF на товар допустима только для фото из Open Food Facts.','offPhotoLinkOnly')
    return
  }
  const {sourceId,sourceUrl,productSourceUrl,retrievedAt,license,attribution}=photo
  const date = typeof retrievedAt === 'string' ? new Date(retrievedAt) : undefined
  if (typeof sourceId !== 'string' || !isSafeOffImageUrl(sourceUrl,sourceId) ||
      productSourceUrl !== 'https://world.openfoodfacts.org/product/' + sourceId ||
      !date || !Number.isFinite(date.getTime()) || date.toISOString() !== retrievedAt ||
      license !== OFF_PHOTO_LICENSE || typeof attribution !== 'string' || !/open food facts/i.test(attribution)) {
    throw new CatalogueError('Для фото Open Food Facts нужны корректные исходный GTIN, ссылка на фото и товар, дата, авторство и лицензия CC BY-SA 3.0.','offPhotoProvenance')
  }
}

function assertFieldSourceSemantics(draft: ProductDraft, fieldSources: ProductFieldSources | undefined): void {
  if (!fieldSources) return
  if (Object.values(fieldSources).includes('off') && !hasValidOffFieldProvenance(draft)) {
    throw new CatalogueError('Для поля из Open Food Facts нужны корректный исходный GTIN, ссылка, дата получения и лицензия OFF.','offFieldProvenance')
  }
  const nonblank = (value: unknown): boolean => typeof value === 'string' && Boolean(value.trim())
  const knownNutrient = (value: unknown): boolean => typeof value === 'number' && Number.isFinite(value) && value >= 0
  const known: Record<ProductField, boolean> = {
    name: nonblank(draft.name), brand: nonblank(draft.brand), composition: nonblank(draft.composition),
    package: draft.purchaseMode === 'packaged' && typeof draft.packageQty === 'number' &&
      Number.isSafeInteger(draft.packageQty) && draft.packageQty > 0,
    basis: draft.nutrition?.basis === 'per100g' || draft.nutrition?.basis === 'per100ml',
    kcal: knownNutrient(draft.nutrition?.kcal), proteinG: knownNutrient(draft.nutrition?.proteinG),
    fatG: knownNutrient(draft.nutrition?.fatG), carbsG: knownNutrient(draft.nutrition?.carbsG),
  }
  if (productFields.some(field => fieldSources[field] !== undefined && !known[field])) {
    throw new CatalogueError('Источник можно указывать только для заполненного поля товара.','filledFieldSource')
  }
}

function assertNutrition(value: Nutrition | undefined): void {
  if (!value) return
  if (value.basis !== 'per100g' && value.basis !== 'per100ml') {
    throw new CatalogueError('Укажите базу пищевой ценности.','nutritionBasis')
  }
  if ([value.kcal, value.proteinG, value.fatG, value.carbsG].some(n => n !== null && (!Number.isFinite(n) || n < 0))) {
    throw new CatalogueError('Пищевая ценность не может быть отрицательной; неизвестное значение оставьте пустым.','nonnegativeNutrition')
  }
}

export function canConvertUnit(from: BaseUnit, to: BaseUnit, ingredient: Ingredient): boolean {
  if (from === to) return true
  const required = new Set([from, to])
  if (required.has('ml') && !(ingredient.densityGPerMl && ingredient.densityGPerMl > 0)) return false
  if (required.has('pcs') && !(ingredient.pieceWeightG && ingredient.pieceWeightG > 0)) return false
  return true
}

export function validateIngredient(draft: IngredientDraft): Ingredient {
  const name = assertName(draft.name, 'Ингредиент', 'ingredientName')
  if (!draft.id.trim() || !units.includes(draft.baseUnit)) throw new CatalogueError('Неверные ID или единица ингредиента.','ingredientIdentity')
  assertPositive(draft.densityGPerMl, 'Плотность', 'densityPositive')
  assertPositive(draft.pieceWeightG, 'Вес штуки', 'weightPositive')
  assertNutrition(draft.defaultNutrition)
  assertSource(draft)
  const aliases = [...new Map(draft.aliases.map(alias => [normalizeSearch(alias), alias.trim()])).entries()]
    .filter(([key]) => key !== '' && key !== normalizeSearch(name))
    .map(([, alias]) => alias)
  return { ...draft, name, nameNormalized: normalizeSearch(name), aliases }
}

export function validateProduct(draft: ProductDraft, ingredient: Ingredient, updatedAt: string): Product {
  const { gtin, fieldSources: inputFieldSources, ...rest } = draft
  const fieldSources = validateFieldSources(inputFieldSources)
  const name = assertName(draft.name, 'Товар', 'productName')
  if (!draft.id.trim() || draft.ingredientId !== ingredient.id || !units.includes(draft.packageUnit)) {
    throw new CatalogueError('Товар должен быть связан с существующим ингредиентом.','ingredientRequired')
  }
  if (!canConvertUnit(draft.packageUnit, ingredient.baseUnit, ingredient)) {
    throw new CatalogueError('Для перевода единиц укажите подтверждённую плотность или вес штуки в ингредиенте.','conversionRequired')
  }
  if (draft.purchaseMode === 'packaged') {
    assertQuantity(draft.packageQty, 'Фасовка', 'packageQuantity')
    if (draft.packageUnit === 'pcs' && draft.packageQty % 1000 !== 0) {
      throw new CatalogueError('Фасовка в штуках должна быть целой.','wholePackage')
    }
    if (draft.purchaseStep !== undefined) throw new CatalogueError('Шаг покупки используется только для развесных товаров.','loosePurchaseStep')
  } else if (draft.purchaseMode === 'loose') {
    if (draft.packageQty !== undefined || draft.packageUnit !== ingredient.baseUnit) {
      throw new CatalogueError('Развесный товар без фасовки хранится в базовой единице ингредиента.','looseBaseUnit')
    }
    if (draft.purchaseStep !== undefined) {
      assertQuantity(draft.purchaseStep, 'Шаг покупки', 'purchaseStepQuantity')
      if (draft.packageUnit === 'pcs' && draft.purchaseStep % 1000 !== 0) {
        throw new CatalogueError('Шаг штучной покупки должен быть целым.','wholePurchaseStep')
      }
    }
  } else {
    throw new CatalogueError('Неверный режим покупки.','unknownPurchaseMode')
  }
  if (draft.shelfLifeDays !== undefined && (!Number.isSafeInteger(draft.shelfLifeDays) || draft.shelfLifeDays < 0)) {
    throw new CatalogueError('Срок хранения указывается целым неотрицательным числом дней.','shelfLife')
  }
  assertSource(draft)
  assertNutrition(draft.nutrition)
  assertFieldSourceSemantics(draft, fieldSources)
  return {
    ...rest, name, updatedAt,
    ...(fieldSources === undefined ? {} : { fieldSources }),
    ...(gtin && gtin.trim() ? { gtin14: normalizeGTIN(gtin) } : {}),
  }
}
