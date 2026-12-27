export type BaseUnit = 'g' | 'ml' | 'pcs'

export interface Nutrition {
  basis: 'per100g' | 'per100ml'
  kcal: number | null
  proteinG: number | null
  fatG: number | null
  carbsG: number | null
}

export type SourceKind = 'seed' | 'manual' | 'label' | 'off'
/** Optional origin of each confirmed catalogue field; record-level provenance
 * retains the OFF attribution independently of later label/manual corrections. */
export type FieldSource = 'off' | 'label' | 'manual'
export type ProductField = 'name' | 'brand' | 'package' | 'composition' | 'basis' | 'kcal' | 'proteinG' | 'fatG' | 'carbsG'
export type ProductFieldSources = Partial<Record<ProductField, FieldSource>>
export interface Provenance {
  source: SourceKind
  sourceId?: string
  sourceUrl?: string
  retrievedAt?: string
  license?: string
}

export interface Ingredient extends Provenance {
  id: string
  name: string
  nameNormalized: string
  aliases: string[]
  category?: string
  baseUnit: BaseUnit
  densityGPerMl?: number
  pieceWeightG?: number
  defaultNutrition?: Nutrition
  preferredProductId?: string
}

export interface Product extends Provenance {
  fieldSources?: ProductFieldSources
  id: string
  ingredientId: string
  name: string
  brand?: string
  gtin14?: string
  /** Quantity in integer thousandths of packageUnit; absent for loose purchases. */
  packageQty?: number
  packageUnit: BaseUnit
  purchaseMode: 'packaged' | 'loose'
  /** Optional minimum loose purchase step in integer thousandths. */
  purchaseStep?: number
  nutrition?: Nutrition
  composition?: string
  photoId?: string
  shelfLifeDays?: number
  updatedAt: string
}

export interface Photo extends Provenance {
  id: string
  blob: Blob
  mimeType: string
  attribution?: string
  /** Inert attribution link to the original OFF product page, separate
   * from sourceUrl (the actual downloaded image URL). No remote rendering. */
  productSourceUrl?: string
}

export type IngredientDraft = Omit<Ingredient, 'nameNormalized' | 'preferredProductId'>
export type ProductDraft = Omit<Product, 'gtin14' | 'updatedAt'> & { gtin?: string }
