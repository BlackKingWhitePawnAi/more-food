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

export interface DomainError {
  code: DomainErrorCode
  message: string
  quantityReason?: QuantityFailureReason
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
