import type {LabelIssueCollector,LabelIssueCode} from './issues'
import { horizontalCenter, rowEvidence, type LabelRow } from './layout'
import { amountUnit, normalizeAmount, numeric, parseNumeric, qualifier, simpleNumeric, wordEnd, wordStart } from './numbers'
import type { LabelAmount, LabelNutrients, LabelNutritionBasis, LabelNutritionOption } from './parser'

type Macro = Exclude<keyof LabelNutrients, 'kcal'>
type Measure = keyof LabelNutrients | 'kJ'
type Preparation = LabelNutritionOption['preparation']
interface Reading { value: number; measure: Measure; start: number; end: number }
interface BasisMarker { basis: LabelNutritionBasis; preparation?: Preparation; start: number; end: number }
interface Group {
  basis: LabelNutritionBasis | null
  preparation?: Preparation
  serving: LabelAmount | null
  rows: LabelRow[]
  values: Record<Measure, number[]>
}

export const emptyNutrients = (): LabelNutrients => ({kcal: null, proteinG: null, fatG: null, carbsG: null})
export const nutritionHeading = /^(?:пищевая\s+(?:и\s+энергетическая\s+)?ценность|питательная\s+ценность|nutrition(?: facts| information)?)/iu
const macroPatterns = {
  proteinG: String.raw`бел(?:ки?|ок|ков)|protein(?:s)?`,
  fatG: String.raw`жир(?:ы|ов)?|fat(?:s)?`,
  carbsG: String.raw`углевод(?:ы|ов)?|carbohydrates?|carbs?`,
}
const macroLabels: Record<Macro, string> = {proteinG: 'белки', fatG: 'жиры', carbsG: 'углеводы'}
const macroKeys = Object.keys(macroPatterns) as Macro[]
const abbreviated: Record<string, Macro> = {б: 'proteinG', ж: 'fatG', у: 'carbsG'}
const subfield = /(?:из\s+них|в\s+том\s+числе|в\s+т\.?\s*ч\.?|(?:насыщенн|транс|ненасыщенн)\p{L}*|of\s+which|saturated|trans|sugars?)(?:\s*[,:(]\s*|\s+)*$/iu
const startsWithSubfield = /^(?:из\s+них|в\s+том\s+числе|в\s+т\.?\s*ч\.?|(?:насыщенн|транс|ненасыщенн)\p{L}*|сахар\p{L}*|of\s+which|saturated|trans|sugars?)\s/iu
const subordinateSuffix = /(?:из\s+них|в\s+том\s+числе|в\s+т\.?\s*ч\.?|of\s+which)/iu
const uncertainStart = new RegExp('^\\s*' + qualifier + '(?!\\p{L})', 'iu')
const uncertainEnd = new RegExp(qualifier + '\\s*$', 'iu')
const rangeJoin = String.raw`(?:[-−–—…]|\.\.\.|до|to)`
const numericRange = new RegExp(simpleNumeric + '\\s*(?:(?:г|g)' + wordEnd + ')?\\s*' + rangeJoin + '\\s*' + simpleNumeric, 'iu')
const amountExpression = '(' + numeric + ')\\s*(' + amountUnit + ')' + wordEnd
const servingLabel = String.raw`(?:размер\s+порции|масса\s+порции|об[ъь][её]м\s+порции|serving\s+size|порци[яю]|serving)\s*[:(—–]?\s*`
const servingExpression = new RegExp(wordStart + servingLabel + amountExpression, 'giu')
const negativeServing = new RegExp(wordStart + servingLabel + '[-−]\\s*\\d', 'iu')
const qualifiedServing = new RegExp(wordStart + servingLabel + qualifier + '\\s*\\d', 'iu')
const extraServingValue = new RegExp('^\\s*' + rangeJoin + '\\s*' + simpleNumeric, 'iu')
const unsupportedBasis = /(?:на\s+упаковку|в\s+одной\s+упаковке|per\s+(?:pack(?:age)?|container))/iu
const kcalMention = new RegExp('(?<!\\p{L})(?:ккал|kcal)' + wordEnd, 'iu')

function preparation(text: string): Preparation | undefined {
  const dry = /(?:сух\p{L}*\s+(?:вид\p{L}*|продукт\p{L}*)|as sold|dry)/iu.test(text)
  const prepared = /(?:готов\p{L}*\s+вид\p{L}*|приготовлен\p{L}*\s+продукт\p{L}*|as prepared)/iu.test(text)
  return dry === prepared ? undefined : dry ? 'dry' : 'prepared'
}

function markers(row: LabelRow, allowBare: boolean): BasisMarker[] {
  const text = row.text
  const head = String.raw`(?:на|в|per)\s*100\s*(г|g|мл|ml)`
  const serving = String.raw`(?:на\s+(?:одну\s+|1\s*)?порци[юя]|per\s+serving)`
  let matches = [...text.matchAll(new RegExp(wordStart + '(?:' + head + '|' + serving + ')' + wordEnd, 'giu'))]
  if (!matches.length && (nutritionHeading.test(text) || allowBare && /^100\s*(?:г|g|мл|ml)$/iu.test(text))) {
    matches = [...text.matchAll(new RegExp(wordStart + '100\\s*(г|g|мл|ml)' + wordEnd, 'giu'))]
  }
  return matches.map((match, index) => {
    const start = match.index ?? 0
    const end = start + match[0].length
    const unit = match[1]?.toLowerCase()
    return {
      basis: !unit ? 'perServing' : unit === 'г' || unit === 'g' ? 'per100g' : 'per100ml',
      start, end,
      preparation: preparation(matches.length === 1 ? text : text.slice(end, matches[index + 1]?.index)),
    }
  })
}

function macrosIn(text: string, context: boolean) {
  const names = Object.values(macroPatterns).join('|')
  const pattern = wordStart + '(?:(' + names + ')' + wordEnd + (context ? '|([БЖУ])(?=\\s*[:.])' : '') + ')'
  return [...text.matchAll(new RegExp(pattern, 'giu'))].map(match => {
    const key = match[1] ? macroKeys.find(candidate => new RegExp('^(?:' + macroPatterns[candidate] + ')$', 'iu').test(match[1]!)) : abbreviated[match[2]?.toLowerCase() ?? '']
    return {measure: key!, start: match.index ?? 0, end: (match.index ?? 0) + match[0].length}
  })
}

function macroReadings(row: LabelRow, bases: BasisMarker[], columns: number, context: boolean, issues: LabelIssueCollector): Reading[] {
  if (startsWithSubfield.test(row.text)) return []
  const labels = macrosIn(row.text, context)
  return labels.flatMap((label, index) => {
    if (subfield.test(row.text.slice(0, label.start))) return []
    const { measure, end } = label
    const next = labels[index + 1]?.start ?? row.text.length
    const followingBasis = bases.find(basis => basis.start >= end)
    const raw = row.text.slice(end, Math.min(next, followingBasis?.start ?? row.text.length))
    const part = raw.split(/[;\n\r]/u)[0]!.split(subordinateSuffix)[0]!
    const punctuation = row.text.slice(label.start, label.end).length === 1 ? /^(?:\.\s*|:\s*|[–—]\s+)/u : /^(?::\s*|[–—]\s+)/u
    const units = /^\s*(?:[,:(]\s*(?:г|g)\s*\)?)?\s*/iu.exec(part)?.[0].length ?? 0
    const prefix = units + (punctuation.exec(part.slice(units))?.[0].length ?? 0)
    const cells = part.slice(prefix)
    const offset = end + prefix
    const problem = 'Не удалось прочитать значение: ' + macroLabels[measure] + '. Проверьте фото или оставьте поле пустым.'
    if (!cells || uncertainStart.test(cells) || numericRange.test(cells)) {
      if (labels.length === 1 || cells) issues.add(`unreadable.${measure}`,problem)
      return []
    }
    const token = columns > 1 ? simpleNumeric : numeric
    const cellPattern = new RegExp('(?<![\\d.,])(' + token + ')(?![\\d.,?])\\s*(гр\\.?' + wordEnd + '|г' + wordEnd + '|g' + wordEnd + '|%)?', 'giu')
    const readings: Reading[] = []
    let previousEnd = 0
    for (const match of cells.matchAll(cellPattern)) {
      const start = match.index ?? 0
      const end = start + match[0].length
      // Prefix and inter-cell gaps may contain column dividers and spacing only.
      if (!/^[\s|/]*$/u.test(cells.slice(previousEnd, start))) break
      previousEnd = end
      if (!match[2] && /^(?:\p{L}|[?])/u.test(cells.slice(end))) break
      const value = parseNumeric(match[1]!)
      if (match[2] !== '%' && Number.isFinite(value)) readings.push({measure, value, start: offset + start, end: offset + start + match[1]!.length})
    }
    if (columns === 1 && readings.length > 1) {
      issues.add(`ambiguous.${measure}`,'Неоднозначные единицы или несколько значений: ' + macroLabels[measure] + '. Введите вручную.')
      return []
    }
    if (!readings.length) issues.add(`unreadable.${measure}`,problem)
    return readings
  })
}

function energyReadings(row: LabelRow, issues: LabelIssueCollector): Reading[] {
  const text = row.text
  const pattern = new RegExp('(?<![\\p{L}\\d.,])([-−]?\\s*' + numeric + ')\\s*(ккал|kcal|кдж|kj)' + wordEnd, 'giu')
  return [...text.matchAll(pattern)].flatMap(match => {
    const value = parseNumeric(match[1]!.replace('−', '-'))
    const start = match.index ?? 0
    const end = start + match[0].length
    const before = text.slice(0, start)
    const after = text.slice(end)
    const leadingRange = new RegExp(numeric + '(?:\\s*(?:ккал|kcal|кдж|kj))?\\s*' + rangeJoin + '\\s*$', 'iu')
    const trailingRange = new RegExp('^\\s*' + rangeJoin + '\\s*' + simpleNumeric, 'iu')
    if (uncertainEnd.test(before) || leadingRange.test(before) || trailingRange.test(after) ||
      value < 0 && new RegExp(numeric + '\\s*$', 'u').test(before)) {
      issues.add('approxEnergy','Энергетическая ценность указана приблизительно или диапазоном. Проверьте этикетку.')
      return []
    }
    if (!Number.isFinite(value) || value < 0) {
      issues.add('negativeEnergy','Отрицательная энергетическая ценность не использована.')
      return []
    }
    const measure = /^(?:ккал|kcal)$/iu.test(match[2]!) ? 'kcal' : 'kJ'
    const numberStart = start + match[1]!.search(/\d/u)
    return [{measure, value, start: numberStart, end: numberStart + match[1]!.trim().length}]
  })
}

function horizontalMacros(row: LabelRow, next: LabelRow | undefined, context: boolean): Reading[] {
  if (!next || /\d/u.test(row.text)) return []
  const labels = macrosIn(row.text, context)
  if (labels.length !== 3 || new Set(labels.map(label => label.measure)).size !== 3) return []
  const value = simpleNumeric + '\\s*(?:г|g)?'
  if (!new RegExp('^\\s*' + [value, value, value].join('\\s+') + '\\s*$', 'iu').test(next.text)) return []
  const numbers = [...next.text.matchAll(new RegExp(simpleNumeric, 'gu'))]
  return labels.flatMap((label, index) => {
    const number = numbers[index]
    return number ? [{measure: label.measure, value: parseNumeric(number[0]), start: number.index ?? 0, end: (number.index ?? 0) + number[0].length}] : []
  })
}

function abbreviatedMacros(row: LabelRow, context: boolean): Reading[] {
  if (!context) return []
  const prefix = wordStart + '([БЖУ])\\s*[/|]\\s*([БЖУ])\\s*[/|]\\s*([БЖУ])\\s*:\\s*'
  const value = '(' + simpleNumeric + ')\\s*(?:г|g)?'
  const record = new RegExp(prefix + [value, value, value].join('\\s*[/|]\\s*') + '\\s*$', 'iu')
  const match = row.text.match(record)
  if (!match) return []
  const labels = match.slice(1, 4)
  if (new Set(labels.map(label => label.toLowerCase())).size !== 3) return []
  const start = match.index ?? 0
  const end = start + match[0].length
  return labels.map((label, index) => ({
    measure: abbreviated[label.toLowerCase()]!, value: parseNumeric(match[index + 4]!), start, end,
  }))
}

function servings(rows: LabelRow[], issues: LabelIssueCollector): {amount: LabelAmount | null; evidence: LabelRow[]} {
  if (rows.some(row => negativeServing.test(row.text))) {
    issues.add('negativeServing','Отрицательный размер порции не использован.')
    return {amount: null, evidence: []}
  }
  const values = new Map<string, LabelAmount>()
  const evidence: LabelRow[] = []
  for (const row of rows) {
    if (qualifiedServing.test(row.text)) {
      issues.add('approxServing','Размер порции указан приблизительно или диапазоном. Уточните его по этикетке.')
      return {amount: null, evidence: []}
    }
    for (const match of row.text.matchAll(servingExpression)) {
      if (extraServingValue.test(row.text.slice((match.index ?? 0) + match[0].length))) {
        issues.add('approxServing','Размер порции указан приблизительно или диапазоном. Уточните его по этикетке.')
        return {amount: null, evidence: []}
      }
      const amount = normalizeAmount(match[1]!, match[2]!)
      if (amount) {
        values.set(amount.value + ':' + amount.unit, amount)
        evidence.push(row)
      }
    }
  }
  if (values.size > 1) issues.add('multipleServing','Разные размеры порции в тексте.')
  return values.size === 1 ? {amount: [...values.values()][0]!, evidence} : {amount: null, evidence: []}
}

function createGroup(basis: LabelNutritionBasis | null, preparation: Preparation, rows: LabelRow[] = []): Group {
  return {basis, preparation, serving: null, rows, values: {kcal: [], kJ: [], proteinG: [], fatG: [], carbsG: []}}
}

function hasValues(group: Group): boolean {
  return Object.values(group.values).some(values => values.length > 0)
}
function addValues(group: Group, row: LabelRow, readings: Reading[]) {
  if (!readings.length) return
  group.rows.push(row)
  for (const {measure, value} of readings) group.values[measure].push(value)
}

function assignColumns(readings: Reading[], row: LabelRow, anchors: (number | undefined)[]): Reading[][] | null {
  if (!readings.length) return null
  if (anchors.every(anchor => anchor !== undefined)) {
    const positioned = anchors as number[]
    const nearestGap = Math.min(...positioned.slice(1).map((anchor, index) => anchor - positioned[index]!))
    if (nearestGap > 0) {
      const groups: Reading[][] = anchors.map(() => [])
      for (const reading of readings) {
        const x = horizontalCenter(row, reading.start, reading.end)
        if (x === undefined) return null
        const differences = positioned.map(anchor => Math.abs(x - anchor))
        const distance = Math.min(...differences)
        const column = differences.indexOf(distance)
        if (distance > nearestGap * 0.6 || differences.lastIndexOf(distance) !== column ||
          groups[column]!.some(existing => existing.measure === reading.measure)) return null
        groups[column]!.push(reading)
      }
      return groups
    }
  }
  // With text alone, the correct order is known only if every column has the same units/fields.
  const width = readings.length / anchors.length
  if (!Number.isInteger(width)) return null
  const columns = anchors.map((_, index) => readings.slice(index * width, (index + 1) * width))
  const measures = columns[0]!.map(reading => reading.measure)
  if (new Set(measures).size !== measures.length || columns.some(column => column.some((reading, index) => reading.measure !== measures[index]))) return null
  return columns
}

function chooseNumber(values: number[], field: string, code:LabelIssueCode, issues: LabelIssueCollector): number | null {
  const unique = [...new Set(values)]
  if (unique.length > 1) issues.add(code,'Противоречивые значения: ' + field + '. Проверьте фото.')
  return unique.length === 1 ? unique[0]! : null
}

function option(group: Group, photoId: string, position: number, issues: LabelIssueCollector): LabelNutritionOption {
  const values = group.values
  const kJ = chooseNumber(values.kJ, 'энергетическая ценность (кДж)', 'conflict.kJ',issues)
  const printedKcal = chooseNumber(values.kcal, 'энергетическая ценность (ккал)', 'conflict.kcal',issues)
  const kcalDerived = values.kcal.length === 0 && kJ !== null && !group.rows.some(row => kcalMention.test(row.text))
  const kcal = kcalDerived ? Math.round(kJ / 4.184 * 100) / 100 : printedKcal
  if (kcalDerived) issues.add('derivedKcal','Ккал приблизительно пересчитаны из кДж. Проверьте этикетку.')
  if (printedKcal !== null && kJ !== null && Math.abs(printedKcal - kJ / 4.184) > Math.max(2, printedKcal * .05)) {
    issues.add('energyMismatch','Ккал и кДж заметно расходятся. Проверьте этикетку.')
  }
  return {
    id: photoId + ':nutrition:' + position,
    photoId,
    basis: group.basis,
    serving: group.serving,
    preparation: group.preparation,
    kJ,
    kcalDerived,
    nutrients: {
      kcal,
      proteinG: chooseNumber(values.proteinG, macroLabels.proteinG, 'conflict.proteinG',issues),
      fatG: chooseNumber(values.fatG, macroLabels.fatG, 'conflict.fatG',issues),
      carbsG: chooseNumber(values.carbsG, macroLabels.carbsG, 'conflict.carbsG',issues),
    },
    ...rowEvidence(group.rows),
  }
}

export function readNutrition(rows: LabelRow[], photoId: string, front: boolean, issues: LabelIssueCollector) {
  const portion = servings(rows, issues)
  const groups: Group[] = []
  let active: Group | undefined
  let columns: {groups: Group[]; anchors: (number | undefined)[]} | undefined
  let unclear = false
  let established = false
  let blockGap = false

  const addGroup = (basis: LabelNutritionBasis | null, state: Preparation, headers: LabelRow[] = []) => {
    const group = createGroup(basis, state, headers)
    if (basis === 'perServing') {
      const local = servings(headers, issues)
      const selected = local.amount ? local : portion
      group.serving = selected.amount
      group.rows.push(...selected.evidence)
    }
    groups.push(group)
    return group
  }

  for (const [index, row] of rows.entries()) {
    const bases = markers(row, !front)
    const heading = nutritionHeading.test(row.text)
    const state = preparation(row.text)
    if (unsupportedBasis.test(row.text)) {
      issues.add('wholePackage','КБЖУ на упаковку. Проверьте базу и при необходимости введите значения вручную.')
      active = undefined
      columns = undefined
      unclear = true
      blockGap = true
      continue
    }
    if (bases.length > 1) {
      columns = {
        groups: bases.map(base => addGroup(base.basis, base.preparation, [row])),
        anchors: bases.map(base => horizontalCenter(row, base.start, base.end)),
      }
      active = undefined
      unclear = false
      blockGap = false
      established = true
      continue
    }

    const base = bases[0]
    const context = established || Boolean(base)
    const horizontal = !columns && !base ? horizontalMacros(row, rows[index + 1], context) : []
    const compact = columns ? [] : abbreviatedMacros(row, context)
    const readings = [
      ...energyReadings(row, issues),
      ...(horizontal.length || compact.length ? compact : macroReadings(row, bases, columns?.groups.length ?? 1, context, issues)),
    ].sort((a, b) => a.start - b.start)
    if (base) {
      const inline = readings.length > 0
      if (active && !hasValues(active) && active.basis !== null && active.basis !== base.basis && !inline) {
        // Consecutive bare headings can be a flattened multicolumn table. Rows after them
        // cannot be assigned from the reading order alone.
        unclear = true
        blockGap = true
      } else {
        if (inline && !heading && active?.basis === null && hasValues(active) &&
          (base.preparation === undefined || active.preparation === base.preparation)) {
          active.basis = base.basis
          active.serving = base.basis === 'perServing' ? portion.amount : null
          active.rows.push(row, ...(base.basis === 'perServing' ? portion.evidence : []))
        }
        const continued = inline && active?.basis === base.basis && (base.preparation === undefined || active.preparation === base.preparation)
        if (!continued) {
          const previousHeader = active && !hasValues(active) && active.basis === null ? active : undefined
          active = addGroup(base.basis, base.preparation ?? previousHeader?.preparation ?? state,
            [...(previousHeader?.rows ?? []), row])
        }
        unclear = false
        blockGap = false
      }
      columns = undefined
      established = true
    } else if (heading || state && (/^(?:в\s+|as\s+)?(?:сух|готов|приготовлен|sold|dry|prepared)/iu.test(row.text) || established)) {
      if (!columns || state) {
        active = addGroup(null, state, [row])
        columns = undefined
        unclear = false
        blockGap = false
      }
    }

    if (columns) {
      const assigned = assignColumns(readings, row, columns.anchors)
      if (assigned) assigned.forEach((values, column) => addValues(columns!.groups[column]!, row, values))
      else if (readings.length) issues.add('columns','Не удалось сопоставить числа со столбцами КБЖУ. Проверьте таблицу.')
      if (kcalMention.test(row.text)) columns.groups.forEach(group => group.rows.push(row))
      continue
    }
    const energyPrinted = kcalMention.test(row.text)
    if (blockGap || !readings.length && !horizontal.length && !energyPrinted) continue
    active ??= addGroup(null, state)
    addValues(active, row, readings)
    if (energyPrinted) active.rows.push(row)
    if (horizontal.length) addValues(active, rows[index + 1]!, horizontal)
  }
  const options = groups.filter(hasValues).map((group, position) => option(group, photoId, position, issues))
  const namedBases = [...new Set(groups.flatMap(group => group.basis ? [group.basis] : []))]
  if (groups.some(group => group.basis === 'perServing' && hasValues(group) && (!group.serving || group.serving.unit === 'pcs'))) {
    issues.add('servingRequired','Для КБЖУ на порцию укажите массу/объём порции в г или мл.')
  }
  return {options, namedBases, unclear, portion: portion.amount}
}
