import { err, ok, type Result } from './result'

export type BaseUnit = 'g' | 'ml' | 'pcs'
export type InputUnit = BaseUnit | 'kg' | 'l' | 'package' | 'percent'

/** Every stored quantity is an integer count of thousandths of its unit. */
export interface Quantity {
  milli: number
  unit: BaseUnit
}

export interface QuantityInput {
  amount: number | string
  unit: InputUnit
}

/** A snapshot of the actual selected SKU's package, not its current size. */
export interface PackageBasis {
  productId: string
  quantity: Quantity
}

export interface ConversionFactors {
  densityGPerMl?: number
  pieceWeightG?: number
}

export interface QuantityContext extends ConversionFactors {
  baseUnit: BaseUnit
  packageBasis?: PackageBasis
}

interface Ratio {
  n: bigint
  d: bigint
}

const MAX_MILLI = BigInt(Number.MAX_SAFE_INTEGER)
const THOUSAND: Ratio = { n: 1000n, d: 1n }

function multiply(a: Ratio, b: Ratio): Ratio {
  return { n: a.n * b.n, d: a.d * b.d }
}

function divide(a: Ratio, b: Ratio): Ratio {
  return { n: a.n * b.d, d: a.d * b.n }
}

function parseDecimal(input: string): Ratio | undefined {
  // Bound input size/exponent so malformed imported text cannot allocate enormous integers.
  if (input.length > 100) return undefined
  const match = /^(\d+)(?:[.,](\d+))?(?:[eE]([+-]?\d+))?$/.exec(input)
  if (!match) return undefined
  const whole = match[1]
  if (whole === undefined) return undefined
  const fraction = match[2] ?? ''
  const exponent = Number(match[3] ?? 0)
  if (!Number.isInteger(exponent) || Math.abs(exponent) > 100) return undefined
  const numerator = BigInt(whole + fraction)
  const power = exponent - fraction.length
  return power >= 0
    ? { n: numerator * 10n ** BigInt(power), d: 1n }
    : { n: numerator, d: 10n ** BigInt(-power) }
}

function parseAmount(amount: number | string): Result<Ratio> {
  if (typeof amount !== 'number' && typeof amount !== 'string') {
    return err('INVALID_AMOUNT', 'Количество должно быть числом или дробью', 'numberOrFraction')
  }
  if (typeof amount === 'number' && (!Number.isFinite(amount) || amount < 0)) {
    return err('INVALID_AMOUNT', 'Количество должно быть конечным и неотрицательным', 'nonnegative')
  }
  const input = String(amount).trim()
  const parts = input.split('/')
  if (parts.length > 2 || parts[0] === undefined) {
    return err('INVALID_AMOUNT', 'Некорректное количество', 'amount')
  }
  const numerator = parseDecimal(parts[0].trim())
  if (!numerator) return err('INVALID_AMOUNT', 'Некорректное количество', 'amount')
  if (parts.length === 1) return ok(numerator)
  const denominator = parseDecimal(parts[1]?.trim() ?? '')
  if (!denominator || denominator.n === 0n) {
    return err('INVALID_AMOUNT', 'Знаменатель дроби должен быть больше нуля', 'denominator')
  }
  return ok(divide(numerator, denominator))
}

/** Validate a positive decimal or exact fraction without rounding to a unit. */
export function isPositiveQuantityAmount(amount: number | string): boolean {
  const parsed = parseAmount(amount)
  return parsed.ok && parsed.value.n > 0n
}

function isBaseUnit(unit: unknown): unit is BaseUnit {
  return unit === 'g' || unit === 'ml' || unit === 'pcs'
}

export function isQuantity(quantity: Quantity): boolean {
  return quantity != null && isBaseUnit(quantity.unit)
    && Number.isSafeInteger(quantity.milli)
    && quantity.milli >= 0
}

export function clonePackageBasis(basis: PackageBasis): PackageBasis {
  return { productId: basis.productId, quantity: { ...basis.quantity } }
}

function requireFactor(value: number | undefined, name: string, factor:'density'|'pieceWeight'): Result<Ratio> {
  if (value === undefined) return err('MISSING_CONVERSION', `Не задан коэффициент: ${name}`,factor==='density'?'missingDensity':'missingPieceWeight')
  const parsed = parseAmount(value)
  if (!parsed.ok || parsed.value.n === 0n) {
    return err('INVALID_FACTOR', `Коэффициент должен быть конечным и положительным: ${name}`,factor==='density'?'invalidDensity':'invalidPieceWeight')
  }
  return parsed
}

/**
 * Convert using exact decimal ratios. Intermediate mass/volume/count values are not rounded.
 * A factor is required only when crossing dimensions that actually need it.
 */
function convertRatio(
  amount: Ratio,
  from: BaseUnit,
  to: BaseUnit,
  factors: ConversionFactors,
): Result<Ratio> {
  if (!isBaseUnit(from) || !isBaseUnit(to)) return err('INVALID_UNIT', 'Неизвестная единица', 'unknownUnit')
  if (from === to) return ok(amount)
  let grams = amount
  if (from === 'ml') {
    const density = requireFactor(factors.densityGPerMl, 'плотность (г/мл)','density')
    if (!density.ok) return density
    grams = multiply(grams, density.value)
  } else if (from === 'pcs') {
    const pieceWeight = requireFactor(factors.pieceWeightG, 'масса съедобной части (г/шт.)','pieceWeight')
    if (!pieceWeight.ok) return pieceWeight
    grams = multiply(grams, pieceWeight.value)
  }
  if (to === 'g') return ok(grams)
  const factor = to === 'ml'
    ? requireFactor(factors.densityGPerMl, 'плотность (г/мл)','density')
    : requireFactor(factors.pieceWeightG, 'масса съедобной части (г/шт.)','pieceWeight')
  if (!factor.ok) return factor
  return ok(divide(grams, factor.value))
}

/** Round nonnegative ratios to nearest integer milli, ties away from zero. */
function roundMilli(value: Ratio, unit: BaseUnit): Result<Quantity> {
  const rounded = (2n * value.n + value.d) / (2n * value.d)
  if (rounded > MAX_MILLI) return err('OVERFLOW', 'Количество выходит за безопасный диапазон', 'safeRange')
  if (rounded === 0n && value.n !== 0n) {
    return err('INVALID_QUANTITY', 'Количество меньше допустимой точности (0,001 единицы)', 'precision')
  }
  return ok({ milli: Number(rounded), unit })
}

export function normalizeQuantity(input: QuantityInput, context: QuantityContext): Result<Quantity> {
  if (!isBaseUnit(context.baseUnit)) return err('INVALID_UNIT', 'Неизвестная базовая единица', 'unknownBaseUnit')
  const parsed = parseAmount(input.amount)
  if (!parsed.ok) return parsed

  let unit: BaseUnit
  let milli: Ratio
  switch (input.unit) {
    case 'g':
    case 'ml':
    case 'pcs':
      unit = input.unit
      milli = multiply(parsed.value, THOUSAND)
      break
    case 'kg':
    case 'l':
      unit = input.unit === 'kg' ? 'g' : 'ml'
      milli = multiply(multiply(parsed.value, THOUSAND), THOUSAND)
      break
    case 'package':
    case 'percent': {
      const basis = context.packageBasis
      if (!basis) return err('MISSING_PACKAGE', 'Выберите товар и его упаковку', 'choosePackage')
      if (!basis.productId || !isQuantity(basis.quantity) || basis.quantity.milli === 0) {
        return err('INVALID_PACKAGE', 'Размер упаковки должен быть положительным и безопасным', 'packageSize')
      }
      unit = basis.quantity.unit
      milli = multiply(parsed.value, { n: BigInt(basis.quantity.milli), d: 1n })
      if (input.unit === 'percent') milli = divide(milli, { n: 100n, d: 1n })
      break
    }
    default:
      return err('INVALID_UNIT', 'Неизвестная единица количества', 'unknownQuantityUnit')
  }
  const converted = convertRatio(milli, unit, context.baseUnit, context)
  return converted.ok ? roundMilli(converted.value, context.baseUnit) : converted
}

export function convertQuantity(
  quantity: Quantity,
  to: BaseUnit,
  factors: ConversionFactors = {},
): Result<Quantity> {
  if (!isQuantity(quantity)) return err('INVALID_QUANTITY', 'Недопустимое хранимое количество', 'storedQuantity')
  const converted = convertRatio({ n: BigInt(quantity.milli), d: 1n }, quantity.unit, to, factors)
  return converted.ok ? roundMilli(converted.value, to) : converted
}

/** Convert for a derived calculation without rounding to a new stored milli quantity. */
export function quantityInUnit(
  quantity: Quantity,
  to: BaseUnit,
  factors: ConversionFactors = {},
): Result<number> {
  if (!isQuantity(quantity)) return err('INVALID_QUANTITY', 'Недопустимое хранимое количество', 'storedQuantity')
  const converted = convertRatio({ n: BigInt(quantity.milli), d: 1n }, quantity.unit, to, factors)
  if (!converted.ok) return converted
  const value = Number(converted.value.n) / Number(converted.value.d) / 1000
  if (!Number.isFinite(value) || (value === 0 && converted.value.n !== 0n)) {
    return err('OVERFLOW', 'Количество выходит за диапазон вычисления', 'calculationRange')
  }
  return ok(value)
}

/** Scale a stored quantity directly from the recipe's original serving count. */
export function scaleQuantity(
  quantity: Quantity,
  fromServings: number,
  toServings: number,
): Result<Quantity> {
  if (!isQuantity(quantity)) return err('INVALID_QUANTITY', 'Недопустимое хранимое количество', 'storedQuantity')
  const from = parseAmount(fromServings)
  const to = parseAmount(toServings)
  if (!from.ok || !to.ok || from.value.n === 0n || to.value.n === 0n) {
    return err('INVALID_SERVINGS', 'Количество порций должно быть конечным и положительным', 'servings')
  }
  const scaled = multiply({ n: BigInt(quantity.milli), d: 1n }, divide(to.value, from.value))
  return roundMilli(scaled, quantity.unit)
}
