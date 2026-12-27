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

export interface DomainError {
  code: DomainErrorCode
  message: string
}

export type Result<T> =
  | { ok: true; value: T }
  | { ok: false; error: DomainError }

export function ok<T>(value: T): Result<T> {
  return { ok: true, value }
}

export function err(code: DomainErrorCode, message: string): Result<never> {
  return { ok: false, error: { code, message } }
}
