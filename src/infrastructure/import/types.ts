import type { Ingredient, Product } from '../../domain/catalogue/types'
import type { InputUnit } from '../../domain/quantities'
import type { RecipeCategory, RecipeIntentProvenance } from '../../domain/recipes'

export interface CatalogIndex {
  ingredients: readonly Ingredient[]
  products: readonly Product[]
}

export type ImportedUnit = InputUnit | 'tbsp' | 'tsp' | 'glass' | 'pinch' | 'clove' | 'slice' | 'sprig' | 'other' | 'unknown'
export type MatchStatus = 'exact' | 'suggested' | 'ambiguous' | 'unmatched'
export type ImportIssueCode =
  | 'missing-title' | 'missing-servings' | 'invalid-servings' | 'missing-items'
  | 'missing-name' | 'missing-amount' | 'invalid-amount' | 'quantity-range'
  | 'missing-unit' | 'unknown-unit' | 'measure-volume-required' | 'inferred-unit'
  | 'unmatched-ingredient' | 'suggested-ingredient' | 'ambiguous-ingredient'
  | 'unmatched-brand' | 'ambiguous-product' | 'package-selection-required'
  | 'package-size-conflict' | 'conversion-required' | 'optional-quantity'
  | 'ambiguous-amount' | 'duplicate-source-fragment' | 'quantity-conflict' | 'quantity-recovered'

export interface ImportIssue {
  code: ImportIssueCode
  message: string
  blocking: boolean
}

export interface SourceSpan {
  /** 1-based line number; UTF-16 offsets into the original input, end exclusive. */
  line: number
  start: number
  end: number
}

export interface AmountRange {
  min: number
  max: number
  minText: string
  maxText: string
}

export interface ImportedPackageSize {
  amount: number
  amountText: string
  unit: 'g' | 'kg' | 'ml' | 'l' | 'pcs'
}

/** Canonical quantity metadata; selected/normalized amounts belong to review. */
export interface ExtractedQuantity {
  kind: 'exact' | 'range' | 'to_taste' | 'unspecified'
  value: number | null
  min: number | null
  max: number | null
  approximate: boolean
}
export interface QuantityCrossCheck {
  status: 'recovered' | 'conflict'
  structured: ExtractedQuantity
  extracted: ExtractedQuantity
  structuredUnit: ImportedUnit | null
  extractedUnit: ImportedUnit | null
  extractedAmountText?: string | null
  extractedRange?: AmountRange
}

export interface ExtractedItem {
  id: string
  rawText: string
  span: SourceSpan
  /** Extracted label, not a catalog substitution. */
  name: string | null
  brand: string | null
  amount: number | null
  /** Canonical number/fraction text for the exact quantity domain parser. */
  amountText: string | null
  rawAmountText: string | null
  range?: AmountRange
  quantity?: ExtractedQuantity
  quantityCrossCheck?: QuantityCrossCheck
  section?: string | null
  note?: string | null
  sourceLine?: number
  componentIndex?: number
  unit: ImportedUnit | null
  rawUnitText: string | null
  packageSize?: ImportedPackageSize
  qualifier?: string
  /** Exact or suggested source IDs; never automatic approval. */
  candidateIds: string[]
  ingredientId?: string
  productCandidateIds: string[]
  productId?: string
  matchStatus: MatchStatus
  issues: ImportIssue[]
}

export interface ImportedRecipeDraft {
  title: string | null
  category?: RecipeCategory | null
  servings: number | null
  items: ExtractedItem[]
  instructions: string
  notes: string
  issues: ImportIssue[]
  rawText: string
  requiresReview: true
}

/** Every row must have an explicit resolved, kept-unresolved or removal decision. */
export type ImportedRowDecision =
  | { rowId: string; confirmed: true; excluded: true; keptUnresolved?:false; reason: string }
  | {rowId:string;confirmed:true;excluded?:false;keptUnresolved:true;ingredientId?:string;productId?:string;amount?:number|string;unit?:ImportedUnit;provenance?:RecipeIntentProvenance}
  | {
    rowId: string
    confirmed: true
    excluded?: false
    keptUnresolved?:false
    ingredientId: string
    productId?: string
    amount: number | string
    unit: InputUnit
    provenance?:RecipeIntentProvenance
    /** Explicitly accept a package size that differs from one stated in the source. */
    confirmPackageSizeCorrection?: true
  }

export interface ImportedRecipeReview {
  recipeId: string
  title: string
  servings: number|null
  category?:RecipeCategory|null
  instructions?: string
  rows: readonly ImportedRowDecision[]
}
