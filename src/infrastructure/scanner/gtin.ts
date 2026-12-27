import { normalizeGTIN } from '../../domain/catalogue/validation'

const GS = '\u001d'
export class ScannerError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ScannerError'
  }
}

function normalized(value: string): string {
  try { return normalizeGTIN(value) }
  catch { throw new ScannerError('Штрихкод не прошёл проверку GTIN. Проверьте цифры и контрольный знак.') }
}

/** Expand UPC-E's 8-digit number-system / six compressed digits / check digit
 * representation to UPC-A, then validate the expanded check digit.
 */
export function expandUpce(code: string): string {
  if (!/^[01]\d{7}$/.test(code)) throw new ScannerError('UPC-E должен содержать 8 цифр и начинаться с 0 или 1.')
  const [ns, a, b, c, d, e, f, check] = code
  let body: string
  if (f === '0' || f === '1' || f === '2') body = `${a}${b}${f}0000${c}${d}${e}`
  else if (f === '3') body = `${a}${b}${c}00000${d}${e}`
  else if (f === '4') body = `${a}${b}${c}${d}00000${e}`
  else body = `${a}${b}${c}${d}${e}0000${f}`
  return `${ns}${body}${check}`
}

const fixed: Record<string, number> = {
  '00': 18, '01': 14, '02': 14, '11': 6, '12': 6, '13': 6, '15': 6, '16': 6,
  '17': 6, '20': 2, '402': 17, '410': 13, '411': 13, '412': 13, '413': 13,
  '414': 13, '415': 13, '416': 13, '417': 13, '422': 3, '424': 3, '425': 3, '426': 3,
}
const variable: Record<string, number> = {
  '10': 20, '21': 20, '22': 29, '30': 8, '37': 8, '240': 30, '241': 30, '242': 6,
  '250': 30, '251': 30, '253': 30, '254': 20, '400': 30, '401': 30, '403': 30,
  '90': 30, '91': 90, '92': 90, '93': 90, '94': 90, '95': 90, '96': 90, '97': 90, '98': 90, '99': 90,
}

function humanReadableGTIN(value: string): string {
  // Parse explicit parenthesized AIs, never a substring of arbitrary text.
  let cursor = 0
  while (cursor < value.length) {
    const field = /^\((\d{2,4})\)([^()]*)/.exec(value.slice(cursor))
    if (!field?.[1] || field[2] === undefined || !field[2]) break
    const ai = field[1]
    const fixedLength = fixed[ai] ?? (/^3[1-6]\d{2}$/.test(ai) ? 6 : undefined)
    if (fixedLength !== undefined) {
      if (field[2].length !== fixedLength || !/^\d+$/.test(field[2])) break
      if (ai === '01') return normalized(field[2])
    } else {
      const max = variable[ai]
      if (max === undefined || field[2].length > max) break
    }
    cursor += field[0].length
  }
  throw new ScannerError('Не найден корректный GTIN в поле GS1 (01).')
}

/** Input must already be identified as GS1 by decoder symbology metadata or
 * an explicit manual marking prefix. Variable-length fields before AI 01
 * must end in GS; we never search an arbitrary substring for fourteen digits.
 */
export function parseGS1GTIN(input: string): string {
  if (input.length > 4096) throw new ScannerError('Код маркировки слишком длинный.')
  let payload = input.startsWith(']d2') ? input.slice(3) : input
  while (payload.startsWith(GS)) payload = payload.slice(1)
  if (payload.startsWith('(')) return humanReadableGTIN(payload)
  let cursor = 0
  while (cursor < payload.length) {
    if (payload[cursor] === GS) { cursor++; continue }
    const ai = [4, 3, 2].map(length => payload.slice(cursor, cursor + length))
      .find(candidate => candidate in fixed || candidate in variable || /^3[1-6]\d{2}$/.test(candidate))
    if (!ai) break
    cursor += ai.length
    const fixedLength = fixed[ai] ?? (/^3[1-6]\d{2}$/.test(ai) ? 6 : undefined)
    if (fixedLength !== undefined) {
      const field = payload.slice(cursor, cursor + fixedLength)
      if (field.length !== fixedLength || !/^\d+$/.test(field)) break
      if (ai === '01') return normalized(field)
      cursor += fixedLength
    } else {
      const separator = payload.indexOf(GS, cursor)
      const max = variable[ai]
      if (separator <= cursor || max === undefined || separator - cursor > max) break
      cursor = separator + 1
    }
  }
  throw new ScannerError('Не найден корректный GTIN в поле GS1 (01).')
}

export interface DetectedBarcode {
  format: string
  text: string
  symbologyIdentifier?: string
  isValid?: boolean
}

export function detectedGTIN(value: DetectedBarcode): string {
  if (value.isValid === false) throw new ScannerError('Штрихкод не распознан корректно.')
  switch (value.format) {
    case 'EAN8':
      if (/^\d{8}$/.test(value.text)) return normalized(value.text)
      break
    case 'EAN13':
      if (/^\d{13}$/.test(value.text)) return normalized(value.text)
      break
    case 'UPCA':
      // ZXing may represent UPC-A as EAN-13 with its leading zero.
      if (/^\d{12}$/.test(value.text) || /^0\d{12}$/.test(value.text)) return normalized(value.text)
      break
    case 'UPCE':
      // zxing-wasm 3.1.9 returns expanded EAN-13 for UPC-E in Plain mode.
      if (/^\d{8}$/.test(value.text)) return normalized(expandUpce(value.text))
      if (/^\d{12}$/.test(value.text) || /^0\d{12}$/.test(value.text)) return normalized(value.text)
      break
    case 'DataMatrix': {
      // A reported non-GS1 symbology must never be overridden by literal
      // payload text that imitates an AIM symbology identifier.
      const gs1 = value.symbologyIdentifier
        ? value.symbologyIdentifier === ']d2'
        : value.text.startsWith(']d2') || value.text.startsWith(GS)
      if (gs1) return parseGS1GTIN(value.text)
      break
    }
  }
  throw new ScannerError('Это не поддерживаемый товарный EAN/UPC или GS1 Data Matrix.')
}

export function manualGTIN(raw: string, mode: 'gtin' | 'upce' = 'gtin'): string {
  const value = raw.trim()
  if (mode === 'upce') return normalized(expandUpce(value))
  if (value.startsWith(']d2') || value.startsWith(GS) || value.startsWith('(01)')) return parseGS1GTIN(value)
  return normalized(value)
}

/** A frame may contain the same code repeatedly; distinct valid products
 * are ambiguous and require a new frame/photo, never arbitrary first choice.
 */
export function uniqueDetectedGTIN(values: readonly DetectedBarcode[]): string | undefined {
  const codes = new Set<string>()
  for (const value of values) {
    try { codes.add(detectedGTIN(value)) } catch { /* Invalid and unrelated codes are ignored. */ }
  }
  if (codes.size > 1) throw new ScannerError('На изображении несколько товаров. Наведите камеру на один штрихкод.')
  return codes.values().next().value
}
