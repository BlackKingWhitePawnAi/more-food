import type { LabelAmount } from './parser'

export const simpleNumeric = String.raw`\d+(?:[.,]\d+)?`
export const numeric = String.raw`(?:\d{1,3}(?: \d{3})+|\d+)(?:[.,]\d+)?`
export const amountUnit = String.raw`(?:кг|kg|гр\.?|г|g|мл|ml|л|l|шт\.?|pcs)`
export const wordEnd = String.raw`(?![\p{L}\p{N}])`
export const wordStart = String.raw`(?<![\p{L}\p{N}])`
export const qualifier = String.raw`(?:[<>]=?|[≤≥~≈]|(?:не\s+)?(?:менее|более|меньше|больше)|до|от|около|примерно|приблизительно|следы|less\s+than|at\s+most|up\s+to|about|trace(?:s)?)`

export function parseNumeric(text: string): number {
  return Number(text.replace(/\s/g, '').replace(',', '.'))
}

export function normalizeAmount(value: string, rawUnit: string): LabelAmount | null {
  const magnitude = parseNumeric(value)
  if (!Number.isFinite(magnitude) || magnitude <= 0) return null
  switch (rawUnit.toLowerCase().replace('.', '')) {
    case 'кг': case 'kg': return Number.isFinite(magnitude * 1000) ? { value: magnitude * 1000, unit: 'g' } : null
    case 'г': case 'гр': case 'g': return { value: magnitude, unit: 'g' }
    case 'л': case 'l': return Number.isFinite(magnitude * 1000) ? { value: magnitude * 1000, unit: 'ml' } : null
    case 'мл': case 'ml': return { value: magnitude, unit: 'ml' }
    case 'шт': case 'pcs': return Number.isInteger(magnitude) ? { value: magnitude, unit: 'pcs' } : null
    default: return null
  }
}
