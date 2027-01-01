import {LabelIssueCollector,LabelReviewFailure,type LabelIssueCode} from './issues'
import { labelRows, rowEvidence, type LabelFrame, type LabelRow } from './layout'
import { emptyNutrients, nutritionHeading, readNutrition } from './nutrition'
import { amountUnit, normalizeAmount, numeric, qualifier, wordEnd, wordStart } from './numbers'

export type { LabelBlock, LabelFrame } from './layout'
export type LabelUnit = 'g' | 'ml' | 'pcs'
export type LabelNutritionBasis = 'per100g' | 'per100ml' | 'perServing'
export type LabelAmount = { value: number; unit: LabelUnit }
export type LabelNutrients = {
  kcal: number | null
  proteinG: number | null
  fatG: number | null
  carbsG: number | null
}
export interface LabelCandidate<T> {
  value: T
  photoId: string
  rawText: string
  blockIds: string[]
  derived?: boolean
}
export interface LabelNutritionOption {
  id: string
  photoId: string
  rawText: string
  blockIds: string[]
  basis: LabelNutritionBasis | null
  serving: LabelAmount | null
  nutrients: LabelNutrients
  kJ: number | null
  kcalDerived: boolean
  preparation?: 'dry' | 'prepared'
}
export interface LabelDraft {
  rawFront: string
  rawBack: string
  name: string | null
  brand: string | null
  net: LabelAmount | null
  composition: string | null
  basis: LabelNutritionBasis | null
  serving: LabelAmount | null
  nutrients: LabelNutrients
  candidates?: {
    name: LabelCandidate<string>[]
    brand: LabelCandidate<string>[]
    net: LabelCandidate<LabelAmount>[]
    composition: LabelCandidate<string>[]
  }
  nutritionOptions?: LabelNutritionOption[]
  issues: string[]
  issueCodes?:LabelIssueCode[]
}
export interface ReviewedLabel {
  name: string
  brand?: string
  net?: LabelAmount
  composition?: string
  nutrition?: LabelNutrients & { basis: 'per100g' | 'per100ml' }
  warnings: string[]
  warningCodes?:LabelIssueCode[]
}

const compositionHeading = /^(?:состав(?:\s+продукта)?|ingredients?)(?:\s*[:—–]\s*|\s*$)/iu
const sectionStart = /^(?:состав(?:\s*[:—–]|\s*$)|ingredients?|(?:пищевая(?:\s+и\s+энергетическая)?|питательная|энергетическая)\s+ценность|nutrition|energy|calories|(?:масса|вес)\s+(?:нетто|брутто|порции)|брутто|нетто|об[ъь][её]м|net\s|gross|хранить|условия\s+хранения|storage|store\s|срок|изготовител|производител|дата|годен|штрихкод|barcode|партия|размер\s+порции|на\s+100|на\s+порци|serving\s+size|per\s+serving|per\s+100|может\s+содержать\s+следы|allergen)/iu
const macroSection = /^(?:бел(?:ки?|ок|ков)|жиры?|углеводы?|protein|fat|carbs|carbohydrat)\p{L}*(?:\s*[:,—–]?\s*(?:\d|менее|более|следы|[<>≤≥]))/iu
const frontExclusion = /^(?:бел(?:ки?|ок|ков)|жиры?|углеводы?|protein|fat|carbs|carbohydrat|бренд|торговая марка|brand|без\s+сахара|без\s+глютена|без\s+гмо|натуральный\s+продукт|гост|ту|еас|eac)[^\p{L}]/iu
const netLabel = String.raw`(?:(?:(?:масса|вес|об[ъь][её]м)\s+)?нетто|net\s*(?:weight|content|quantity)|об[ъь][её]м(?!\s+(?:порции|брутто|упаковки)))`
const netSeparator = String.raw`\s*[:—–=]?\s*`
const qtyExpression = '(' + numeric + ')\\s*(' + amountUnit + ')' + wordEnd
const prefixedQty = new RegExp(wordStart + netLabel + wordEnd + netSeparator + '(?:(\\d+)\\s*[×xх*]\\s*)?' + qtyExpression, 'giu')
const suffixedQty = new RegExp(wordStart + qtyExpression + '\\s+(?:нетто|net)(?=\\s*(?:[;.,/)]|$))', 'giu')
const netMention = new RegExp(wordStart + netLabel + wordEnd, 'iu')
const netOnly = new RegExp('^' + netLabel + netSeparator + '$', 'iu')
const negativeNet = new RegExp(wordStart + netLabel + wordEnd + netSeparator + '[-−]\\s*\\d', 'iu')
const uncertainNet = new RegExp(wordStart + netLabel + wordEnd + netSeparator + qualifier + '\\s*|^\\s*' + qualifier + '\\s*' + qtyExpression + '\\s+нетто', 'iu')
const moreNetValues = new RegExp('^\\s*(?:[-−–—…]|\\.\\.\\.|до|to)\\s*' + numeric, 'iu')
const standaloneQty = new RegExp('^' + qtyExpression + '$', 'iu')
const unmarkedMultipack = new RegExp('^\\d+\\s*[×xх*]\\s*' + qtyExpression + '$', 'iu')
const nonNetHeading = /^(?:(?:масса|вес|об[ъь][её]м)\s+)?(?:брутто|порци[яию]|gross(?: weight)?|serving size)\s*[:–—]?\s*$/iu
const suffixQualifier = new RegExp('(?:[-−–—]|' + wordStart + qualifier + ')\\s*$', 'iu')
const leadingPackageHeading = /^(?:масса|вес|об[ъь][её]м|net\s|нетто|брутто|gross)/iu
const portionHeading = /^(?:масса|об[ъь][её]м)\s+порции/iu

function withEvidence<T>(value: T, photoId: string, rows: LabelRow[]): LabelCandidate<T> {
  return {value, photoId, ...rowEvidence(rows)}
}

function labeled(rows: LabelRow[], label: string, photoId: string): LabelCandidate<string>[] {
  const pattern = new RegExp('(?:^|;\\s*)(?:' + label + ')\\s*[:—–]\\s*([^;]+)', 'giu')
  return rows.flatMap(row => [...row.text.matchAll(pattern)].flatMap(match => {
    const value = match[1]?.trim()
    return value ? [withEvidence(value, photoId, [row])] : []
  }))
}

function unique<T>(values: LabelCandidate<T>[], key: (value: T) => string, issue: string, code:LabelIssueCode, issues:LabelIssueCollector): T | null {
  const alternatives = new Map(values.map(candidate => [key(candidate.value), candidate.value]))
  if (alternatives.size > 1) issues.add(code,issue)
  return alternatives.size === 1 ? [...alternatives.values()][0]! : null
}

function isSection(text: string): boolean {
  return compositionHeading.test(text) || sectionStart.test(text) || macroSection.test(text)
}

function sliceRow(row: LabelRow, offset: number): LabelRow {
  return {
    ...row,
    text: row.text.slice(offset),
    spans: row.spans.map(span => ({...span, start: span.start - offset, end: span.end - offset})),
  }
}

function nextSection(text: string, depth: number): { start: number; depth: number } {
  for (let index = 0; index < text.length; index++) {
    const char = text[index]
    if (char === '(' || char === '[') depth++
    else if (char === ')' || char === ']') depth = Math.max(0, depth - 1)
    else if (depth === 0 && (char === ';' || char === '.')) {
      const after = text.slice(index + 1)
      if (isSection(after.trimStart())) return {start: index + 1 + after.length - after.trimStart().length, depth}
    }
  }
  return {start: -1, depth}
}

function compositions(rows: LabelRow[], photoId: string) {
  const available: LabelRow[] = []
  const candidates: LabelCandidate<string>[] = []
  let current: {rows: LabelRow[]; parts: string[]; depth: number} | undefined
  function finish() {
    const value = current?.parts.join(' ').trim()
    if (value && current) candidates.push(withEvidence(value, photoId, current.rows))
    current = undefined
  }
  for (const row of rows) {
    const heading = compositionHeading.exec(row.text)
    if (heading) {
      finish()
      current = {rows: [], parts: [], depth: 0}
    } else if (current?.depth === 0 && isSection(row.text)) {
      finish()
    }
    if (!current) {
      available.push(row)
      continue
    }
    const contents = row.text.slice(heading?.[0].length ?? 0)
    const {start, depth} = nextSection(contents, current.depth)
    current.rows.push(row)
    current.depth = depth
    if (start < 0) {
      current.parts.push(contents)
    } else {
      const composition = contents.slice(0, start).trimEnd()
      current.parts.push(composition.endsWith(';') ? composition.slice(0, -1) : composition)
      finish()
      // The remainder belongs to the next label section, but shares the same OCR evidence.
      const offset = (heading?.[0].length ?? 0) + start
      available.push(sliceRow(row, offset))
    }
  }
  finish()
  return {candidates, available}
}

function parseNet(rows: LabelRow[], photoId: string, front: boolean, issues: LabelIssueCollector) {
  const explicit: LabelCandidate<LabelAmount>[] = []
  const standalone: LabelCandidate<LabelAmount>[] = []
  let declared = false
  let invalid = false

  for (const [index, row] of rows.entries()) {
    const {text} = row
    if (negativeNet.test(text) || uncertainNet.test(text)) {
      issues.add(negativeNet.test(text)?'negativeNet':'approxNet',negativeNet.test(text)
        ? 'Отрицательное нетто в распознанном тексте. Проверьте фото.'
        : 'Нетто указано приблизительно или диапазоном. Проверьте фото.')
      invalid = true
      continue
    }
    declared ||= netMention.test(text)
    for (const match of text.matchAll(prefixedQty)) {
      const {index} = match
      const [, count, value, unit] = match
      const end = (index ?? 0) + match[0].length
      if (moreNetValues.test(text.slice(end))) {
        issues.add('rangeNet','Нетто указано диапазоном. Проверьте фото.')
        invalid = true
        continue
      }
      const amount = normalizeAmount(value!, unit!)
      const multiplier = count ? Number(count) : 1
      if (!amount || !Number.isSafeInteger(multiplier) || multiplier <= 0 ||
        !Number.isFinite(amount.value * multiplier)) continue
      const candidate = withEvidence({...amount, value: amount.value * multiplier}, photoId, [row])
      explicit.push(count ? {...candidate, derived: true} : candidate)
    }
    for (const match of text.matchAll(suffixedQty)) {
      const previous = text.slice(0, match.index)
      if (moreNetValues.test(text.slice((match.index ?? 0) + match[0].length)) || suffixQualifier.test(previous)) continue
      const amount = normalizeAmount(match[1]!, match[2]!)
      if (amount) explicit.push(withEvidence(amount, photoId, [row]))
    }
    const match = standaloneQty.exec(text)
    const amount = match && normalizeAmount(match[1]!, match[2]!)
    const previous = rows[index - 1]
    if (amount && previous && netOnly.test(previous.text)) {
      explicit.push(withEvidence(amount, photoId, [previous, row]))
    } else if (front) {
      if (amount && (!previous || !nonNetHeading.test(previous.text) && !nutritionHeading.test(previous.text))) {
        standalone.push(withEvidence(amount, photoId, [row]))
      } else if (unmarkedMultipack.test(text)) {
        issues.add('multipack','Найдена мультиупаковка. Уточните общее количество нетто.')
      }
    }
  }
  return {explicit, standalone, declared, invalid}
}

const normalizedString = (value: string) => value.normalize('NFKC').toLowerCase().trim().replace(/\s+/gu, ' ')

export function parseLabelFrames(frames: LabelFrame[]): LabelDraft {
  const issues=new LabelIssueCollector()
  const names: LabelCandidate<string>[] = []
  const faceNames: LabelCandidate<string>[] = []
  const brands: LabelCandidate<string>[] = []
  const compositionsFound: LabelCandidate<string>[] = []
  const explicitNet: LabelCandidate<LabelAmount>[] = []
  const standaloneNet: LabelCandidate<LabelAmount>[] = []
  const nutritionOptions: LabelNutritionOption[] = []
  const bases = new Set<LabelNutritionBasis>()
  let declaredNet = false
  let invalidNet = false
  let unclearNutrition = false
  let serving: LabelAmount | null = null

  for (const frame of frames) {
    const {id, kind} = frame
    const {available, candidates} = compositions(labelRows(frame), id)
    compositionsFound.push(...candidates)
    names.push(...labeled(available, 'название|наименование(?: продукта| товара)?|product name|product', id))
    brands.push(...labeled(available, 'бренд|торговая марка|brand', id))
    if (kind === 'front') {
      const first = available.find(row => /^\p{L}/u.test(row.text) && row.text.length <= 140 && !isSection(row.text) && !frontExclusion.test(row.text + ' '))
      if (first) faceNames.push(withEvidence(first.text, id, [first]))
    }
    const net = parseNet(available, id, kind === 'front', issues)
    explicitNet.push(...net.explicit)
    standaloneNet.push(...net.standalone)
    declaredNet ||= net.declared
    invalidNet ||= net.invalid

    const nutritionRows = available.flatMap(row => {
      if (!leadingPackageHeading.test(row.text) || portionHeading.test(row.text)) return [row]
      const remainder = /;\s*(?=\S)/u.exec(row.text)
      return remainder ? [sliceRow(row, (remainder.index ?? 0) + remainder[0].length)] : []
    })
    const nutrition = readNutrition(nutritionRows, id, kind === 'front', issues)
    nutritionOptions.push(...nutrition.options)
    nutrition.namedBases.forEach(basis => bases.add(basis))
    unclearNutrition ||= nutrition.unclear
    serving ??= nutrition.portion
  }

  const nameCandidates = names.length > 0 ? names : faceNames
  const name = unique(nameCandidates, normalizedString, 'Найдено несколько названий. Выберите правильное.','multipleNames',issues)
  if (name && !names.length) issues.add('guessedName','Название предположено по лицевой стороне. Подтвердите его.')
  if (!name && !nameCandidates.length) issues.add('missingName','Название не найдено. Введите его вручную.')
  const brand = unique(brands, normalizedString, 'Найдено несколько брендов. Выберите правильный.','multipleBrands',issues)
  const composition = unique(compositionsFound, normalizedString, 'Найдено несколько вариантов состава. Сверьте этикетки.','multipleComposition',issues)

  const netCandidates = explicitNet.length || declaredNet ? explicitNet : standaloneNet
  const net = invalidNet ? null : unique(netCandidates, amount => amount.value + ':' + amount.unit,
    'Найдено несколько разных значений нетто. Выберите правильное.','multipleNet',issues)
  if (net && netCandidates === standaloneNet) issues.add('frontNet','Количество взято с лицевой стороны; проверьте, что это масса/объём нетто.')
  if (net && netCandidates.some(candidate => candidate.derived)) issues.add('derivedNet','Нетто мультиупаковки рассчитано по числу упаковок. Подтвердите общее количество.')
  if (!net && !netCandidates.length) issues.add('missingNet','Масса/объём нетто не определены. Брутто не используется.')

  const records = new Map(nutritionOptions.map(option => [JSON.stringify([option.basis,
    option.serving, option.preparation, option.nutrients]), option]))
  const conflictingNutrition = unclearNutrition || bases.size > 1 || records.size > 1
  const selected = !conflictingNutrition && records.size === 1 ? [...records.values()][0] : undefined
  if (conflictingNutrition) issues.add('multipleNutrition','Найдено несколько таблиц или баз КБЖУ. Выберите одну целиком.')
  const basis = selected ? selected.basis : !conflictingNutrition && bases.size === 1 ? [...bases][0]! : null
  const nutrients = selected?.nutrients ?? emptyNutrients()
  if (Object.values(nutrients).some(value => value !== null) && !basis) issues.add('missingBasis','Не определена база КБЖУ. Выберите 100 г, 100 мл или порцию.')

  return {
    rawFront: frames.filter(frame => frame.kind === 'front').map(frame => frame.text).join('\n'),
    rawBack: frames.filter(frame => frame.kind !== 'front').map(frame => frame.text).join('\n'),
    name, brand, net, composition, basis,
    serving: selected ? selected.serving : !conflictingNutrition ? serving : null,
    nutrients,
    candidates: {name: nameCandidates, brand: brands, net: netCandidates, composition: compositionsFound},
    nutritionOptions,
    issues: issues.texts,issueCodes:issues.codes,
  }
}

export function parseLabel(frontText: string, backText = ''): LabelDraft {
  return parseLabelFrames([
    {id: 'front', kind: 'front', text: frontText},
    {id: 'back', kind: 'other', text: backText},
  ])
}

export function validateReviewedLabel(input: LabelDraft, requireNet = true): ReviewedLabel {
  if (!input.name?.trim()) throw new LabelReviewFailure('nameRequired','Введите название товара.')
  const { net } = input
  if (requireNet && !net) throw new LabelReviewFailure('netRequired','Подтвердите положительную массу/объём нетто или целое число штук.')
  if (net) {
    if (!Number.isFinite(net.value) || net.value <= 0 || !['g','ml','pcs'].includes(net.unit) ||
      (net.unit === 'pcs' && !Number.isInteger(net.value))) {
      throw new LabelReviewFailure('netRequired','Подтвердите положительную массу/объём нетто или целое число штук.')
    }
    const netMilli = Math.round(net.value * 1000)
    if (!Number.isSafeInteger(netMilli) || Math.abs(netMilli - net.value * 1000) > 1e-7) throw new LabelReviewFailure('precision','Нетто: до трёх десятичных знаков.')
  }
  const values = input.nutrients
  if (Object.values(values).some(n => n !== null && (!Number.isFinite(n) || n < 0))) throw new LabelReviewFailure('nutritionPositive','КБЖУ: только неотрицательные числа или пустые поля.')
  const warnings=new LabelIssueCollector()
  let nutrition: ReviewedLabel['nutrition']
  if (Object.values(values).some(n => n !== null)) {
    if (!input.basis || !['per100g','per100ml','perServing'].includes(input.basis)) throw new LabelReviewFailure('basisRequired','Выберите базу КБЖУ.')
    let multiplier = 1
    let basis: 'per100g' | 'per100ml'
    if (input.basis === 'perServing') {
      if (!input.serving || !Number.isFinite(input.serving.value) || input.serving.value <= 0 || !['g','ml'].includes(input.serving.unit)) throw new LabelReviewFailure('servingRequired','Укажите массу или объём порции для пересчёта.')
      multiplier = 100 / input.serving.value
      basis = input.serving.unit === 'g' ? 'per100g' : 'per100ml'
    } else {
      basis = input.basis
    }
    const scale = (n: number | null) => n === null ? null : n * multiplier
    nutrition = { basis, kcal: scale(values.kcal), proteinG: scale(values.proteinG), fatG: scale(values.fatG), carbsG: scale(values.carbsG) }
    if (Object.values(nutrition).some(n => typeof n === 'number' && !Number.isFinite(n))) throw new LabelReviewFailure('nutritionRange','КБЖУ после пересчёта выходят за допустимый диапазон.')
    if ((nutrition.kcal ?? 0) > 1000) warnings.add('highEnergy','Более 1000 ккал на 100 г/мл. Это необычно, проверьте.')
    if (basis === 'per100g' && (nutrition.proteinG ?? 0) + (nutrition.fatG ?? 0) + (nutrition.carbsG ?? 0) > 100.5) warnings.add('highMacros','Суммарные БЖУ больше 100 г на 100 г; проверьте цифры и базу.')
    const {kcal, proteinG, fatG, carbsG} = nutrition
    if (kcal !== null && proteinG !== null && fatG !== null && carbsG !== null) {
      const estimate = 4 * proteinG + 9 * fatG + 4 * carbsG
      if (Math.abs(kcal - estimate) > Math.max(20, 0.25 * estimate)) {
        warnings.add('energyEstimate','Калорийность заметно отличается от приблизительного расчёта по БЖУ. Проверьте цифры и базу.')
      }
    }
  }
  return {
    name: input.name.trim(), warnings:warnings.texts,warningCodes:warnings.codes,
    ...(net ? { net } : {}),
    ...(input.brand?.trim() ? { brand: input.brand.trim() } : {}),
    ...(input.composition?.trim() ? { composition: input.composition.trim() } : {}),
    ...(nutrition ? { nutrition } : {}),
  }
}
