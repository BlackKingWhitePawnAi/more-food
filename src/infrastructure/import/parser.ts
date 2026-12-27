import { normalizeQuantity, type InputUnit } from '../../domain/quantities'
import { recipeItemContext } from '../../domain/recipes/catalogue-adapter'
import { linkIngredient, linkProducts, normalizeWords, splitBrand } from './matching'
import type {
  AmountRange, CatalogIndex, ExtractedItem, ImportedPackageSize, ImportedRecipeDraft,
  ImportedUnit, ImportIssue, ImportIssueCode, SourceSpan,
} from './types'

const VULGAR: Readonly<Record<string, readonly [number, number]>> = {
  '½': [1, 2], '¼': [1, 4], '¾': [3, 4], '⅓': [1, 3], '⅔': [2, 3],
  '⅛': [1, 8], '⅜': [3, 8], '⅝': [5, 8], '⅞': [7, 8],
}
const atom = String.raw`(?:[+-]?\d+\s+\d+\s*\/\s*\d+|[+-]?\d*\s*[½¼¾⅓⅔⅛⅜⅝⅞]|[+-]?\d+\s*\/\s*\d+|[+-]?\d+(?:[.,]\d+)?)`
const amountPattern = `${atom}(?:\\s*[-–—]\\s*${atom})?`
const amountRe = new RegExp(`(?<![\\p{L}\\p{N}.,/])(?<amount>${amountPattern})(?![\\d.,/])`, 'u')

interface ParsedAmount { number: number; text: string }
function parseAtom(raw: string): ParsedAmount | null {
  const cleaned = raw.trim().replace(/,/g, '.')
  if (cleaned.length > 32 || cleaned.startsWith('-')) return null
  const vulgar = /^\+?(\d*)\s*([½¼¾⅓⅔⅛⅜⅝⅞])$/.exec(cleaned)
  const fraction = /^\+?(?:(\d+)\s+)?(\d+)\s*\/\s*(\d+)$/.exec(cleaned)
  let text: string
  let number: number
  if (vulgar) {
    const pair = VULGAR[vulgar[2]!]
    if (!pair) return null
    const [n, d] = pair
    const numerator = Number(vulgar[1] || 0) * d + n
    if (!Number.isSafeInteger(numerator)) return null
    text = `${numerator}/${d}`
    number = numerator / d
  } else if (fraction) {
    const denominator = Number(fraction[3])
    const numerator = Number(fraction[1] ?? 0) * denominator + Number(fraction[2])
    if (!Number.isSafeInteger(numerator) || !Number.isSafeInteger(denominator) || denominator <= 0) return null
    text = `${numerator}/${denominator}`
    number = numerator / denominator
  } else {
    if (!/^\+?\d+(?:\.\d+)?$/.test(cleaned)) return null
    text = cleaned.replace(/^\+/, '')
    number = Number(text)
  }
  return Number.isFinite(number) && number > 0 && number <= Number.MAX_SAFE_INTEGER ? { number, text } : null
}

function parseAmount(raw: string): { parsed: ParsedAmount | null; range?: AmountRange } {
  const range = new RegExp(`^(${atom})\\s*[-–—]\\s*(${atom})$`, 'u').exec(raw.trim())
  if (!range) return { parsed: parseAtom(raw) }
  const low = parseAtom(range[1]!)
  const high = parseAtom(range[2]!)
  if (!low || !high || low.number > high.number) return { parsed: null }
  return {
    parsed: null,
    range: { min: low.number, max: high.number, minText: low.text, maxText: high.text },
  }
}

const unitPatterns: readonly [ImportedUnit, RegExp][] = [
  ['percent', /^(?:%|процент(?:а|ов)?)(?:\s*(?:от\s+)?(?:упаковки|пачки|пакета))?(?![\p{L}\p{N}])/iu],
  ['package', /^(?:упаков(?:ка|ки|ок|ку)|упак\.?|уп\.?|пачк(?:а|и|у)|пачек|пакет(?:а|ов)?)(?![\p{L}\p{N}])/iu],
  ['tbsp', /^(?:ст\.?\s*л\.?|столов(?:ая|ой|ые|ых|ую)\s+лож(?:ка|ки|ек|ку))(?![\p{L}\p{N}])/iu],
  ['tsp', /^(?:ч\.?\s*л\.?|чайн(?:ая|ой|ые|ых|ую)\s+лож(?:ка|ки|ек|ку))(?![\p{L}\p{N}])/iu],
  ['glass', /^(?:стакан(?:а|ов)?|чашк(?:а|и|у)|чашек)(?![\p{L}\p{N}])/iu],
  ['kg', /^(?:кг\.?|килограмм(?:а|ов)?|kg)(?![\p{L}\p{N}])/iu],
  ['ml', /^(?:мл\.?|миллилитр(?:а|ов)?|ml)(?![\p{L}\p{N}])/iu],
  ['l', /^(?:л\.?|литр(?:а|ов)?|l)(?![\p{L}\p{N}])/iu],
  ['g', /^(?:гр?\.?|грамм(?:а|ов)?|g)(?![\p{L}\p{N}])/iu],
  ['pcs', /^(?:шт\.?|штук(?:а|и|у)?|pcs)(?![\p{L}\p{N}])/iu],
  ['unknown', /^(?:щепот(?:ка|ки|ок)|горст(?:ь|и|ей)|зубчик(?:а|ов)?|пуч(?:ок|ка|ков)|ломтик(?:а|ов)?|кап(?:ля|ли|ель)|кубик(?:а|ов)?)(?![\p{L}\p{N}])/iu],
]
type UnitMatch = { unit: ImportedUnit; raw: string; rest: string }
function readUnit(text: string): UnitMatch | null {
  const trimmed = text.trimStart()
  for (const [unit, expression] of unitPatterns) {
    const match = expression.exec(trimmed)
    if (match) return { unit, raw: match[0], rest: trimmed.slice(match[0].length).trim() }
  }
  return null
}

function isPhysicalUnit(unit: ImportedUnit): unit is ImportedPackageSize['unit'] {
  return unit === 'g' || unit === 'kg' || unit === 'ml' || unit === 'l' || unit === 'pcs'
}

function readPackageSize(text: string): { size: ImportedPackageSize; rest: string } | null {
  const marker = /^(?:по\s+|[([]\s*)/iu.exec(text)
  if (!marker) return null
  const after = text.slice(marker[0].length)
  const amount = new RegExp(`^(${atom})`, 'u').exec(after)
  if (!amount) return null
  const value = parseAtom(amount[1]!)
  const unit = readUnit(after.slice(amount[0].length))
  if (!value || !unit || !isPhysicalUnit(unit.unit)) return null
  const bracket = marker[0].trim().startsWith('(') ? ')' : marker[0].trim().startsWith('[') ? ']' : null
  let rest = unit.rest
  if (bracket) {
    if (!rest.startsWith(bracket)) return null
    rest = rest.slice(1).trim()
  }
  return { size: { amount: value.number, amountText: value.text, unit: unit.unit }, rest }
}

const MESSAGES: Record<ImportIssueCode, string> = {
  'missing-title': 'Укажите название рецепта.',
  'missing-servings': 'Укажите количество порций.',
  'invalid-servings': 'Количество порций должно быть положительным числом.',
  'missing-items': 'Добавьте хотя бы один ингредиент.',
  'missing-name': 'Укажите название ингредиента.',
  'missing-amount': 'Укажите количество для расчёта закупок.',
  'invalid-amount': 'Количество должно быть положительным и однозначным.',
  'quantity-range': 'Уточните одно значение из диапазона.',
  'missing-unit': 'Укажите единицу количества.',
  'unknown-unit': 'Уточните неизвестную единицу или приведите её к базовой.',
  'measure-volume-required': 'Подтвердите объём меры в мл и при необходимости плотность.',
  'inferred-unit': 'Единица «штуки» предложена, подтвердите её.',
  'unmatched-ingredient': 'Выберите ингредиент каталога или добавьте его.',
  'suggested-ingredient': 'Подтвердите предложенное соответствие.',
  'ambiguous-ingredient': 'Выберите подходящий ингредиент среди кандидатов.',
  'unmatched-brand': 'Не найден товар указанной марки; выберите или создайте карточку.',
  'ambiguous-product': 'Уточните товар или размер упаковки.',
  'package-selection-required': 'Выберите конкретную фасовку для доли упаковки.',
  'package-size-conflict': 'Указанный размер упаковки не совпадает с найденным товаром.',
  'conversion-required': 'Нужен подтверждённый коэффициент или корректировка количества.',
  'optional-quantity': 'Уточните количество или явно исключите необязательную строку.',
  'ambiguous-amount': 'В строке найден дополнительный числовой фрагмент; проверьте количество.',
}

export function importIssue(code: ImportIssueCode, blocking = true): ImportIssue {
  return { code, message: MESSAGES[code], blocking }
}

const qualifierRe = /(?:по\s+вкусу|для\s+подачи|для\s+украшения|по\s+желанию|щепотка(?![\p{L}]))/iu
function cleanName(value: string): string {
  return value.trim().replace(/^[\s:;,.–—-]+|[\s:;,.–—-]+$/g, '').trim()
}

function stripQualifier(value: string): { label: string; qualifier?: string } {
  const qualifiers = [...value.matchAll(new RegExp(qualifierRe.source, 'giu'))].map(match => match[0].toLowerCase())
  if (qualifiers.length === 0) return { label: cleanName(value) }
  const label = cleanName(value.replace(new RegExp(qualifierRe.source, 'giu'), ' '))
  return { label, qualifier: qualifiers.join('; ') }
}

function addOnce(issues: ImportIssue[], code: ImportIssueCode, blocking = true): void {
  if (!issues.some(issue => issue.code === code)) issues.push(importIssue(code, blocking))
}

function supportedInputUnit(unit: ImportedUnit | null): unit is InputUnit {
  return unit !== null && (isPhysicalUnit(unit) || unit === 'package' || unit === 'percent')
}

function extractItem(
  content: string, rawText: string, span: SourceSpan, catalog: CatalogIndex, servingSection: boolean,
): ExtractedItem {
  const issues: ImportIssue[] = []
  let rawUnitText: string | null = null
  let rawAmountText: string | null = null
  let unit: ImportedUnit | null = null
  let amount: ParsedAmount | null = null
  let range: AmountRange | undefined
  let packageSize: ImportedPackageSize | undefined
  let qualifier: string | undefined
  let label = content
  const occurrence = amountRe.exec(content)
  if (occurrence?.groups?.amount) {
    rawAmountText = occurrence.groups.amount.trim()
    const parsed = parseAmount(rawAmountText)
    amount = parsed.parsed
    range = parsed.range
    if (range) addOnce(issues, 'quantity-range')
    else if (!amount) addOnce(issues, 'invalid-amount')
    const before = cleanName(content.slice(0, occurrence.index))
    const after = content.slice(occurrence.index + occurrence[0].length).trim()
    const matchedUnit = readUnit(after)
    unit = matchedUnit?.unit ?? null
    rawUnitText = matchedUnit?.raw ?? null
    let remainder = matchedUnit?.rest ?? after
    if (unit === 'package' || unit === 'percent') {
      const explicitSize = readPackageSize(remainder)
      if (explicitSize) {
        packageSize = explicitSize.size
        remainder = explicitSize.rest
      }
    }
    if (before) {
      label = before
      if (!matchedUnit && remainder && !qualifierRe.test(remainder)) {
        unit = 'unknown'
        rawUnitText = remainder.split(/\s+/)[0] ?? null
      }
      if (remainder) {
        const cleaned = cleanName(remainder)
        if (cleaned) qualifier = cleaned
        if (amountRe.test(cleaned) || /^[,;]/.test(remainder)) addOnce(issues, 'ambiguous-amount')
      }
    } else {
      label = remainder
      if (amountRe.test(remainder)) addOnce(issues, 'ambiguous-amount')
    }
  } else {
    addOnce(issues, 'missing-amount')
  }
  const stripped = stripQualifier(label)
  label = stripped.label
  qualifier = stripped.qualifier ?? qualifier
  if (servingSection) qualifier = qualifier ? `для подачи; ${qualifier}` : 'для подачи'
  if (qualifier && qualifierRe.test(qualifier)) addOnce(issues, 'optional-quantity', amount === null)
  const brandSplit = splitBrand(label, catalog.products)
  const name = brandSplit.label || null
  if (!name) addOnce(issues, 'missing-name')
  const match = linkIngredient(brandSplit.label, catalog.ingredients)
  if (match.status === 'unmatched') addOnce(issues, 'unmatched-ingredient')
  if (match.status === 'suggested') addOnce(issues, 'suggested-ingredient')
  if (match.status === 'ambiguous') addOnce(issues, 'ambiguous-ingredient')
  const ingredient = match.ingredientId
    ? catalog.ingredients.find(candidate => candidate.id === match.ingredientId)
    : undefined
  if (!unit && (amount !== null || range !== undefined)) {
    if (match.status === 'exact' && (ingredient?.baseUnit === 'pcs' || ingredient?.pieceWeightG !== undefined)) {
      unit = 'pcs'
      addOnce(issues, 'inferred-unit')
    } else addOnce(issues, 'missing-unit')
  }
  if (unit === 'unknown') addOnce(issues, 'unknown-unit')
  if (unit === 'tbsp' || unit === 'tsp' || unit === 'glass') addOnce(issues, 'measure-volume-required')
  const packageMode = unit === 'package' || unit === 'percent'
  const products = linkProducts(match.candidateIds, brandSplit.brand, packageSize, packageMode, catalog)
  if (products.unmatchedBrand || brandSplit.ambiguousBrand) addOnce(issues, 'unmatched-brand')
  if (products.ambiguousProduct && (brandSplit.brand || packageMode || packageSize)) addOnce(issues, 'ambiguous-product')
  if (products.sizeConflict) addOnce(issues, 'package-size-conflict')
  if (packageMode && !products.productId) addOnce(issues, 'package-selection-required')
  if (ingredient && amount && supportedInputUnit(unit) && (!packageMode || products.productId)) {
    const selected = products.productId ? catalog.products.find(product => product.id === products.productId) : undefined
    const context = recipeItemContext(ingredient, selected)
    if (!context.ok) addOnce(issues, 'conversion-required')
    else {
      const converted = normalizeQuantity({ amount: amount.text, unit }, context.value)
      if (!converted.ok) addOnce(issues, 'conversion-required')
    }
  }

  return {
    id: `line-${span.line}-${span.start}`,
    rawText, span, name, brand: brandSplit.brand,
    amount: amount?.number ?? null, amountText: amount?.text ?? null, rawAmountText,
    ...(range === undefined ? {} : { range }), unit, rawUnitText,
    ...(packageSize === undefined ? {} : { packageSize }),
    ...(qualifier === undefined ? {} : { qualifier }),
    candidateIds: match.candidateIds,
    ...(match.ingredientId === undefined ? {} : { ingredientId: match.ingredientId }),
    productCandidateIds: products.productCandidateIds,
    ...(products.productId === undefined ? {} : { productId: products.productId }),
    matchStatus: match.status, issues,
  }
}

function trimListMarker(value: string): string {
  return value.trim().replace(/^(?:[•●▪*–—-]\s+|\d+[.)]\s+)/u, '').trim()
}

const ingredientsHeader = /^(?:ингредиенты|продукты|состав)\s*:?\s*$/iu
const preparationHeader = /^(?:приготовление|инструкция|инструкции|способ приготовления|шаги|как готовить)\s*:?\s*$/iu
const notesHeader = /^(?:примечание|примечания|совет|советы)\s*:?\s*$/iu
const servingHeader = /^(?:для подачи|для украшения)\s*:?\s*$/iu
const startsInstruction = /^(?:шаг\s+\d+\b|(?:обжар|свар|отвар|смеша|перемеша|нареж|измельч|добав|разогре|постав|влей|вылей|взбей|всып|запека|подава|подай|обжечь|промой|промы|помы|растоп|размягч|полож|соедин|пореж|приготов|перелож|очист|разреж|натр|высып|залей|довед|варить|тушить|жарить|запечь|выпекать)\p{L}*)(?=\s|[,.:!]|$)/iu

function takeServings(value: string): { remaining: string; amount: number | null } | null {
  const pattern = /(?:(?:количество\s+)?порци(?:й|и|я)\s*[:=–—-]?\s*(\d+(?:[.,]\d+)?)|(?:\(\s*)?(?:на\s+)?(\d+(?:[.,]\d+)?)\s+порци(?:й|и|я|ю)(?:\s*\))?)(?!\p{L})/iu
  const match = pattern.exec(value)
  if (!match) return null
  const number = Number((match[1] ?? match[2] ?? '').replace(',', '.'))
  return {
    amount: Number.isFinite(number) && number > 0 ? number : null,
    remaining: cleanName(value.slice(0, match.index) + ' ' + value.slice(match.index + match[0].length))
      .replace(/\(\s*\)/g, '').trim(),
  }
}

/** Deterministic local parser: all outputs are drafts, no catalog or database writes. */
export function parseRecipeText(text: string, catalog: CatalogIndex): ImportedRecipeDraft {
  let title: string | null = null
  let servings: number | null = null
  let seenServings = false
  let mode: 'initial' | 'ingredients' | 'instructions' | 'notes' | 'serving' = 'initial'
  const items: ExtractedItem[] = []
  const instructions: string[] = []
  const notes: string[] = []
  const issues: ImportIssue[] = []
  let lineNo = 0

  for (const line of text.matchAll(/([^\r\n]*)(\r\n|\n|\r|$)/g)) {
    const raw = line[1] ?? ''
    if (!raw && !line[2]) break
    lineNo += 1
    let value = trimListMarker(raw)
    if (!value) continue
    const span = { line: lineNo, start: line.index, end: line.index + raw.length }
    if (ingredientsHeader.test(value)) { mode = 'ingredients'; continue }
    if (preparationHeader.test(value)) { mode = 'instructions'; continue }
    if (notesHeader.test(value)) { mode = 'notes'; continue }
    if (servingHeader.test(value)) { mode = 'serving'; continue }
    const inlineIngredients = /^(?:ингредиенты|продукты|состав)\s*:\s*(.+)$/iu.exec(value)
    if (inlineIngredients?.[1]) { mode = 'ingredients'; value = inlineIngredients[1].trim() }
    const inlinePreparation = /^(?:приготовление|инструкция|способ приготовления|шаги)\s*:\s*(.+)$/iu.exec(value)
    if (inlinePreparation?.[1]) { mode = 'instructions'; instructions.push(inlinePreparation[1].trim()); continue }
    const inlineNotes = /^(?:примечание|совет)\s*:\s*(.+)$/iu.exec(value)
    if (inlineNotes?.[1]) { mode = 'notes'; notes.push(inlineNotes[1].trim()); continue }
    if (mode === 'notes') { notes.push(value); continue }
    if (mode === 'instructions') { instructions.push(value); continue }
    if (startsInstruction.test(value)) { mode = 'instructions'; instructions.push(value); continue }

    let servingTitle = false
    if (mode === 'initial' || (!seenServings && items.length === 0)) {
      const servingResult = takeServings(value)
      if (servingResult) {
        if (seenServings && servings !== servingResult.amount) addOnce(issues, 'invalid-servings')
        seenServings = true
        servings = servingResult.amount
        if (servings === null) addOnce(issues, 'invalid-servings')
        value = servingResult.remaining
        if (!value) continue
        servingTitle = !amountRe.test(value) && !qualifierRe.test(value)
      }
    }
    if (mode === 'initial' && title === null) {
      const initialIngredient = linkIngredient(normalizeWords(value), catalog.ingredients)
      const explicitTitle = /^(?:рецепт|название)\s*:\s*(.+)$/iu.exec(value)
      const plausibleIngredient = amountRe.test(value) || qualifierRe.test(value) || initialIngredient.status === 'exact'
      if (explicitTitle?.[1] || servingTitle || !plausibleIngredient) {
        title = explicitTitle?.[1]?.trim() ?? value.replace(/^#+\s*/, '').trim()
        continue
      }
    }
    // Semicolon-separated ingredient lists can appear on one line. Keep each
    // original fragment and its distinct offset; do not guess comma-separated
    // boundaries (commas also belong to decimal values and notes).
    const lineOffset = raw.indexOf(value)
    const segments = [...value.matchAll(/[^;]+/g)]
    const canSplit = lineOffset >= 0 && segments.length > 1 && segments.every(segment => {
      const item = segment[0].trim()
      return amountRe.test(item) || qualifierRe.test(item)
        || linkIngredient(normalizeWords(item), catalog.ingredients).status === 'exact'
    })
    if (canSplit) {
      for (const segment of segments) {
        const fragment = segment[0]
        const start = span.start + lineOffset + segment.index
        items.push(extractItem(fragment.trim(), fragment, {
          line: lineNo, start, end: start + fragment.length,
        }, catalog, mode === 'serving'))
      }
    } else {
      items.push(extractItem(value, raw, span, catalog, mode === 'serving'))
    }
    if (mode === 'initial') mode = 'ingredients'
  }

  if (!title) addOnce(issues, 'missing-title')
  if (servings === null && !seenServings) addOnce(issues, 'missing-servings')
  if (items.length === 0) addOnce(issues, 'missing-items')
  return {
    title, servings, items, instructions: instructions.join('\n'), notes: notes.join('\n'),
    issues, rawText: text, requiresReview: true,
  }
}
