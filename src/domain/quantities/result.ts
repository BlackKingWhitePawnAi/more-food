export type DomainErrorCode =
  | 'INVALID_AMOUNT'
  | 'INVALID_UNIT'
  | 'INVALID_QUANTITY'
  | 'INVALID_FACTOR'
  | 'MISSING_CONVERSION'
  | 'MISSING_PACKAGE'
  | 'INVALID_PACKAGE'
  | 'OVERFLOW'
  | 'INVALID_SERVINGS'
  | 'INVALID_RECIPE'
  | 'INVALID_NUTRITION'

export type QuantityFailureReason =
 | 'numberOrFraction'|'nonnegative'|'amount'|'denominator'
 | 'missingDensity'|'missingPieceWeight'|'invalidDensity'|'invalidPieceWeight'
 | 'unknownUnit'|'unknownBaseUnit'|'unknownQuantityUnit'
 | 'safeRange'|'precision'|'choosePackage'|'packageSize'|'storedQuantity'|'calculationRange'|'servings'

export type RecipeValidationReason = 'chooseIngredient'|'missingProduct'|'productMismatch'|'missingLinkedIngredient'|'incompatibleLinkedProduct'

export interface DomainError {
  code: DomainErrorCode
  message: string
  quantityReason?: QuantityFailureReason
  recipeReason?: RecipeValidationReason
}

export type Result<T> =
  | { ok: true; value: T }
  | { ok: false; error: DomainError }

export function ok<T>(value: T): Result<T> {
  return { ok: true, value }
}

export function err(code: DomainErrorCode, message: string, quantityReason?:QuantityFailureReason): Result<never> {
  return { ok: false, error: { code, message, ...(quantityReason?{quantityReason}:{}) } }
}

/** Specific recipe refusal identity; the existing diagnostic string remains unchanged. */
export function recipeErr(message:string,recipeReason:RecipeValidationReason):Result<never>{
  return {ok:false,error:{code:'INVALID_RECIPE',message,recipeReason}}
}
