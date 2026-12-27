import type { Ingredient, Product } from '../../domain/catalogue/types'
import type { InputUnit } from '../../domain/quantities'

export interface CatalogIndex {
  ingredients: readonly Ingredient[]
  products: readonly Product[]
}

export type ImportedUnit = InputUnit | 'tbsp' | 'tsp' | 'glass' | 'unknown'
export type MatchStatus = 'exact' | 'suggested' | 'ambiguous' | 'unmatched'
export type ImportIssueCode =
  | 'missing-title' | 'missing-servings' | 'invalid-servings' | 'missing-items'
  | 'missing-name' | 'missing-amount' | 'invalid-amount' | 'quantity-range'
  | 'missing-unit' | 'unknown-unit' | 'measure-volume-required' | 'inferred-unit'
  | 'unmatched-ingredient' | 'suggested-ingredient' | 'ambiguous-ingredient'
  | 'unmatched-brand' | 'ambiguous-product' | 'package-selection-required'
  | 'package-size-conflict' | 'conversion-required' | 'optional-quantity'
  | 'ambiguous-amount'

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
  servings: number | null
  items: ExtractedItem[]
  instructions: string
  notes: string
  issues: ImportIssue[]
  rawText: string
  requiresReview: true
}

/** Every row must be confirmed or explicitly excluded in the review UI. */
export type ImportedRowDecision =
  | { rowId: string; confirmed: true; excluded: true; reason: string }
  | {
    rowId: string
    confirmed: true
    excluded?: false
    ingredientId: string
    productId?: string
    amount: number | string
    unit: InputUnit
    /** Explicitly accept a package size that differs from one stated in the source. */
    confirmPackageSizeCorrection?: true
  }

export interface ImportedRecipeReview {
  recipeId: string
  title: string
  servings: number
  instructions?: string
  rows: readonly ImportedRowDecision[]
}
