export type LabelUnit = 'g' | 'ml' | 'pcs'
export type LabelNutritionBasis = 'per100g' | 'per100ml' | 'perServing'
export type LabelAmount = { value: number; unit: LabelUnit }
export type LabelNutrients = {
  kcal: number | null
  proteinG: number | null
  fatG: number | null
  carbsG: number | null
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
  issues: string[]
}
export interface ReviewedLabel {
  name: string
  brand?: string
  net: LabelAmount
  composition?: string
  nutrition?: LabelNutrients & { basis: 'per100g' | 'per100ml' }
  warnings: string[]
}

const simpleNumeric = String.raw`\d+(?:[.,]\d+)?`
const numeric = String.raw`(?:\d{1,3}(?: \d{3})+|\d+)(?:[.,]\d+)?`
const unit = String.raw`(?:кг|kg|г|g|мл|ml|л|l|шт\.?|pcs)`

function normalizeText(text: string): string {
  return text.normalize('NFKC').replace(/\r\n?/g, '\n').replace(/[\u00a0\u202f]/g, ' ')
}
function parseNumeric(text: string): number {
  return Number(text.replace(/\s/g, '').replace('−','-').replace(',', '.'))
}
function normalizeAmount(value: string, rawUnit: string): LabelAmount | null {
  const magnitude = parseNumeric(value)
  if (!Number.isFinite(magnitude) || magnitude <= 0) return null
  switch (rawUnit.toLowerCase().replace('.', '')) {
    case 'кг': case 'kg': return { value: magnitude * 1000, unit: 'g' }
    case 'г': case 'g': return { value: magnitude, unit: 'g' }
    case 'л': case 'l': return { value: magnitude * 1000, unit: 'ml' }
    case 'мл': case 'ml': return { value: magnitude, unit: 'ml' }
    case 'шт': case 'pcs': return { value: magnitude, unit: 'pcs' }
    default: return null
  }
}
function amountCandidates(lines: string[], pattern: string): LabelAmount[] {
  const out: LabelAmount[] = []
  for (const line of lines) {
    for (const match of line.matchAll(new RegExp(pattern, 'giu'))) {
      const amount = match[1] && match[2] ? normalizeAmount(match[1], match[2]) : null
      if (amount) out.push(amount)
    }
  }
  return out
}
function uniqueAmount(candidates: LabelAmount[], ambiguousIssue: string, issues: string[]): LabelAmount | null {
  const unique = new Map(candidates.map(candidate => [candidate.value + ':' + candidate.unit, candidate]))
  if (unique.size > 1) { issues.push(ambiguousIssue); return null }
  return [...unique.values()][0] ?? null
}
function labeled(lines: string[], label: string): string | null {
  for (const line of lines) {
    const match = line.match(new RegExp('^\\s*(?:' + label + ')\\s*[:—–]\\s*(.+)$', 'iu'))
    if (match?.[1]?.trim()) return match[1].trim()
  }
  return null
}
function uniqueNumber(values: number[], field: string, issues: string[]): number | null {
  const unique = [...new Set(values)]
  if (unique.length > 1) { issues.push('Противоречивые значения: ' + field + '. Проверьте фото.'); return null }
  return unique[0] ?? null
}
const macroPatterns = {
  proteinG: String.raw`(?:белки?|protein(?:s)?)`,
  fatG: String.raw`(?:жиры?|fat(?:s)?)`,
  carbsG: String.raw`(?:углеводы?|carbohydrates?|carbs?)`,
}
const macroLabels = { proteinG: 'белки', fatG: 'жиры', carbsG: 'углеводы' }
type Macro = keyof typeof macroPatterns

function getComposition(lines: string[]): string | null {
  const start = lines.findIndex(line => /^\s*(?:состав(?: продукта)?|ingredients?)\s*[:—–]/iu.test(line))
  if (start < 0) return null
  const head = lines[start]!.replace(/^\s*(?:состав(?: продукта)?|ingredients?)\s*[:—–]\s*/iu, '')
  const continuation: string[] = [head]
  for (let i = start + 1; i < lines.length; i++) {
    const line = lines[i]!
    if (/^\s*(?:пищевая|энергетическая|питательн|nutrition|energy|calories|белки|жиры|углеводы|масса|вес|объ[её]м|net\s|хранить|условия|срок|изготовител|производител|дата|годен|штрихкод|barcode|партия|размер\s+порции|масса\s+порции|на\s+100|на\s+порци|serving\s+size|per\s+serving|per\s+100|protein|fat|carbs|carbohydrat|storage|store\s)/iu.test(line)) break
    continuation.push(line)
  }
  return continuation.join(' ').trim() || null
}

export function parseLabel(frontText: string, backText = ''): LabelDraft {
  const front = normalizeText(frontText)
  const back = normalizeText(backText)
  const frontLines = front.split('\n').map(line => line.trim()).filter(Boolean)
  const backLines = back.split('\n').map(line => line.trim()).filter(Boolean)
  const lines = [...frontLines, ...backLines]
  const issues: string[] = []
  const brand = labeled(lines, 'бренд|торговая марка|brand')
  let name = labeled(lines, 'название|наименование(?: продукта| товара)?|product name|product')
  if (!name) {
    name = frontLines.find(line => /^[\p{L}]/u.test(line) && line.length <= 140 && !/^(?:бренд|торговая марка|brand|масса|вес|об[ъь][её]м|net|gross|состав|пищевая|энергетическая|питательн|nutrition|energy|срок|годен|изготовител|производител|дата|хранить|партия)/iu.test(line)) ?? null
    if (name) issues.push('Название предположено по лицевой стороне. Подтвердите его.')
  }
  if (!name) issues.push('Название не найдено. Введите его вручную.')

  // Only net/content or unambiguous volume labels; never use gross weight.
  const explicitNet = amountCandidates(lines, String.raw`(?:масса\s+нетто|вес\s+нетто|об[ъь][её]м\s+нетто|net\s*(?:weight|content|quantity)|об[ъь][её]м(?!\s+(?:порции|брутто)))\s*[:—–]?\s*(`+numeric+String.raw`)\s*(`+unit+String.raw`)(?![\p{L}\p{N}])`)
  const negativeNet = lines.some(line => /(?:нетто|net\s*(?:weight|content|quantity))\s*[:—–]?\s*[-−]\s*\d/iu.test(line))
  if (negativeNet) issues.push('Отрицательное нетто в распознанном тексте. Проверьте фото.')
  let net = uniqueAmount(explicitNet, 'Найдено несколько разных значений нетто. Выберите правильное.', issues)
  if (negativeNet) net = null
  if (explicitNet.length === 0 && !negativeNet) {
    const standalone = amountCandidates(frontLines, String.raw`^\s*(`+numeric+String.raw`)\s*(`+unit+String.raw`)\s*$`)
    // A front-face standalone quantity is a candidate, not established net weight.
    net = uniqueAmount(standalone, 'Несколько количества на лицевой стороне. Проверьте массу нетто.', issues)
    if (net) issues.push('Количество взято с лицевой стороны; проверьте, что это масса/объём нетто.')
  }
  if (!net) issues.push('Масса/объём нетто не определены. Брутто не используется.')

  const nutritionLines = lines.filter(line => !/^(?:масса|вес|об[ъь][её]м|net|gross|состав|ingredients?)\b/iu.test(line) && !/^(?:масса|вес|об[ъь][её]м|состав)/iu.test(line))
  const basisCandidates = new Set<LabelNutritionBasis>()
  for (const line of nutritionLines) {
    if (/(?:на\s*100|per\s*100|(?:пищевая|энергетическая|питательная)\s+ценность\s*(?:в\s*)?100|nutrition(?: facts)?\s*100)\s*(?:г|g)(?![\p{L}\p{N}])/iu.test(line) || (backLines.includes(line) && /^\s*100\s*(?:г|g)\s*$/iu.test(line))) basisCandidates.add('per100g')
    if (/(?:на\s*100|per\s*100|(?:пищевая|энергетическая|питательная)\s+ценность\s*(?:в\s*)?100|nutrition(?: facts)?\s*100)\s*(?:мл|ml)(?![\p{L}\p{N}])/iu.test(line) || (backLines.includes(line) && /^\s*100\s*(?:мл|ml)\s*$/iu.test(line))) basisCandidates.add('per100ml')
    if (/(?:на\s+(?:одну\s+|1\s*)?порци[юя]|per\s+serving)[\s:,(]|(?:на\s+порцию|per\s+serving)$/iu.test(line)) basisCandidates.add('perServing')
  }
  const basis = basisCandidates.size === 1 ? [...basisCandidates][0] ?? null : null
  if (basisCandidates.size > 1) issues.push('Найдено несколько баз КБЖУ. Оставьте данные только одной выбранной базы.')
  const servingCandidates = amountCandidates(lines, String.raw`(?:размер\s+порции|масса\s+порции|об[ъь][её]м\s+порции|serving\s+size|порция|порцию|serving)\s*[:(—–]?\s*(`+numeric+String.raw`)\s*(`+unit+String.raw`)(?![\p{L}\p{N}])`)
  const negativeServing = lines.some(line => /(?:размер\s+порции|масса\s+порции|об[ъь][её]м\s+порции|serving\s+size|порция|порцию|serving)\s*[:(—–]?\s*[-−]\s*\d/iu.test(line))
  if (negativeServing) issues.push('Отрицательный размер порции не использован.')
  const serving = negativeServing ? null : uniqueAmount(servingCandidates, 'Разные размеры порции в тексте.', issues)
  if (basis === 'perServing' && (!serving || serving.unit === 'pcs')) issues.push('Для КБЖУ на порцию укажите массу/объём порции в г или мл.')

  const kcal: number[] = [], kj: number[] = []
  const macros: Record<Macro, number[]> = { proteinG: [], fatG: [], carbsG: [] }
  for (const line of nutritionLines) {
    // Don't read "100" in the header as a nutrient: energy number must touch a unit.
    if (new RegExp('[-−]\\s*' + numeric + '\\s*(?:ккал|kcal|кдж|kj|г|g)', 'iu').test(line)) issues.push('Отрицательное значение в распознанном тексте. Проверьте числа.')
    for (const match of line.matchAll(new RegExp('(?<![\\d.,])([-−]?\\s*' + numeric + ')\\s*(ккал|kcal|кдж|kj)(?![\\p{L}\\p{N}])', 'giu'))) {
      const n = parseNumeric(match[1] ?? '')
      if (n < 0 || !Number.isFinite(n)) { issues.push('Отрицательная энергетическая ценность не использована.'); continue }
      if (/^(?:ккал|kcal)$/iu.test(match[2] ?? '')) kcal.push(n)
      else kj.push(n)
    }
    if (/^(?:из них|в том числе|в т\.?\s*ч\.?|насыщенн|транс|сахар|of which|saturated|trans|sugars?)/iu.test(line)) continue
    for (const key of Object.keys(macroPatterns) as Macro[]) {
      for (const match of line.matchAll(new RegExp('(?:^|[^\\p{L}])' + macroPatterns[key] + '\\s*(?:[,:(]\\s*(?:г|g)\\s*\\)?)?\\s*[:—–]?\\s*(' + numeric + ')(?![\\d.,])', 'giu'))) {
        const after = line.slice((match.index ?? 0) + match[0].length)
        // Percentages are not gram values; multiple unlabelled gram cells are ambiguous.
        if (/^\s*%/u.test(after) || new RegExp('^\\s*(?:(?:г|g)\\s*)?' + simpleNumeric + '\\s*(?:(?:г|g)(?![\\p{L}])|$)', 'iu').test(after)) {
          issues.push('Неоднозначные единицы или несколько значений: ' + macroLabels[key] + '. Введите вручную.')
          continue
        }
        macros[key].push(parseNumeric(match[1] ?? ''))
      }
    }
  }

  // Simple OCR table: a line of three macro headers followed by three numeric cells.
  for (let i = 0; i + 1 < nutritionLines.length; i++) {
    const header = nutritionLines[i]!
    const valuesLine = nutritionLines[i + 1]!
    if (/\d/u.test(header)) continue
    const ordered = (Object.keys(macroPatterns) as Macro[]).map(key => ({
      key, index: header.search(new RegExp(macroPatterns[key], 'iu')),
    })).filter(entry => entry.index >= 0).sort((a,b) => a.index - b.index)
    if (ordered.length !== 3 || !new RegExp('^\\s*' + simpleNumeric + '\\s*(?:г|g)?\\s+' + simpleNumeric + '\\s*(?:г|g)?\\s+' + simpleNumeric + '\\s*(?:г|g)?\\s*$', 'iu').test(valuesLine)) continue
    const numbers = [...valuesLine.matchAll(new RegExp(simpleNumeric, 'g'))].map(match => parseNumeric(match[0]))
    ordered.forEach((entry, index) => { const n = numbers[index]; if (n !== undefined) macros[entry.key].push(n) })
  }

  let kcalValue = uniqueNumber(kcal, 'энергетическая ценность (ккал)', issues)
  const kjValue = uniqueNumber(kj, 'энергетическая ценность (кДж)', issues)
  if (kcal.length === 0 && kjValue !== null) {
    kcalValue = Math.round(kjValue / 4.184 * 100) / 100
    issues.push('Ккал приблизительно пересчитаны из кДж; проверьте.')
  }
  if (kcalValue !== null && kjValue !== null && Math.abs(kcalValue - kjValue / 4.184) > Math.max(2, kcalValue * .05)) issues.push('Ккал и кДж заметно расходятся. Проверьте этикетку.')
  const extractedNutrients: LabelNutrients = {
    kcal: kcalValue,
    proteinG: uniqueNumber(macros.proteinG, macroLabels.proteinG, issues),
    fatG: uniqueNumber(macros.fatG, macroLabels.fatG, issues),
    carbsG: uniqueNumber(macros.carbsG, macroLabels.carbsG, issues),
  }
  const nutrients:LabelNutrients = basisCandidates.size > 1 ? {kcal:null,proteinG:null,fatG:null,carbsG:null} : extractedNutrients
  for (const key of Object.keys(macroPatterns) as Macro[]) {
    if (macros[key].length === 0 && nutritionLines.some(line => new RegExp('^\\s*' + macroPatterns[key] + '(?![\\p{L}])', 'iu').test(line))) {
      issues.push('Не удалось прочитать значение: ' + macroLabels[key] + '. Проверьте фото или оставьте поле пустым.')
    }
  }
  if (Object.values(nutrients).some(n => n !== null) && !basis) issues.push('Не определена база КБЖУ. Выберите 100 г, 100 мл или порцию.')
  return { rawFront: frontText, rawBack: backText, name, brand, net, composition: getComposition(lines), basis, serving, nutrients, issues }
}

export function validateReviewedLabel(input: LabelDraft): ReviewedLabel {
  if (!input.name?.trim()) throw new Error('Введите название товара.')
  if (!input.net || !Number.isFinite(input.net.value) || input.net.value <= 0 ||
    !['g','ml','pcs'].includes(input.net.unit) || (input.net.unit === 'pcs' && !Number.isInteger(input.net.value))) {
    throw new Error('Подтвердите положительную массу/объём нетто или целое число штук.')
  }
  const netMilli = Math.round(input.net.value * 1000)
  if (!Number.isSafeInteger(netMilli) || Math.abs(netMilli - input.net.value * 1000) > 1e-7) throw new Error('Нетто: до трёх десятичных знаков.')
  const values = input.nutrients
  if (Object.values(values).some(n => n !== null && (!Number.isFinite(n) || n < 0))) throw new Error('КБЖУ: только неотрицательные числа или пустые поля.')
  const warnings: string[] = []
  let nutrition: ReviewedLabel['nutrition']
  if (Object.values(values).some(n => n !== null)) {
    if (!input.basis || !['per100g','per100ml','perServing'].includes(input.basis)) throw new Error('Выберите базу КБЖУ.')
    let multiplier = 1
    let basis: 'per100g' | 'per100ml'
    if (input.basis === 'perServing') {
      if (!input.serving || !Number.isFinite(input.serving.value) || input.serving.value <= 0 || !['g','ml'].includes(input.serving.unit)) throw new Error('Укажите массу или объём порции для пересчёта.')
      multiplier = 100 / input.serving.value
      basis = input.serving.unit === 'g' ? 'per100g' : 'per100ml'
    } else {
      basis = input.basis
    }
    const scale = (n: number | null) => n === null ? null : n * multiplier
    nutrition = { basis, kcal: scale(values.kcal), proteinG: scale(values.proteinG), fatG: scale(values.fatG), carbsG: scale(values.carbsG) }
    if (Object.values(nutrition).some(n => typeof n === 'number' && !Number.isFinite(n))) throw new Error('КБЖУ после пересчёта выходят за допустимый диапазон.')
    if ((nutrition.kcal ?? 0) > 1000) warnings.push('Более 1000 ккал на 100 г/мл. Это необычно, проверьте.')
    if (basis === 'per100g' && (nutrition.proteinG ?? 0) + (nutrition.fatG ?? 0) + (nutrition.carbsG ?? 0) > 100.5) warnings.push('Суммарные БЖУ больше 100 г на 100 г; проверьте цифры и базу.')
  }
  return {
    name: input.name.trim(), net: input.net, warnings,
    ...(input.brand?.trim() ? { brand: input.brand.trim() } : {}),
    ...(input.composition?.trim() ? { composition: input.composition.trim() } : {}),
    ...(nutrition ? { nutrition } : {}),
  }
}
