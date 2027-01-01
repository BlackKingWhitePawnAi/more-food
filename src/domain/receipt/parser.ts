import {ReceiptInputFailure} from './failure'
import { normalizeGTIN } from '../catalogue/validation'
import { fiscalReceiptId, parseFiscalQr, sameFiscalIdentity, validReceiptDate, type FiscalIdentity, type FiscalOperation } from './fiscal'
import { decimalInteger, parseMoneyMinor } from './numbers'
import type { NormalizedReceipt, ReceiptItem, ReceiptProvenance, ReceiptUnit } from './types'

export { parseMoneyMinor } from './numbers'

const quantityNumber = String.raw`\d{1,13}(?:[.,]\d{1,3})?`
const amount = String.raw`(?:\d+|\d{1,3}(?:[ \u00a0\u202f]\d{3})+)(?:[.,]\d{1,2})?(?:\s*(?:₽|руб\.?|р\.))?`
const units = {
  шт:'pcs', pcs:'pcs', штук:'pcs',
  г:'g', гр:'g', g:'g', кг:'kg', kg:'kg',
  мл:'ml', ml:'ml', л:'l', l:'l',
} as const
const rawUnit = '(?:' + Object.keys(units).join('|') + ')\\.?'
const quantity = '(' + quantityNumber + ')\\s*(' + rawUnit + ')?'
const arithmetic = new RegExp('^\\s*(?:(.+?)\\s+)?' + quantity + '\\s*[*x×х]\\s*(' + amount + ')' +
  '(?:(?:\\s*(?:=|:)\\s*|\\s+)(' + amount + '))?\\s*$', 'iu')
const priceFirst = new RegExp('^(?:(.+?)\\s+)?(' + amount + ')\\s*[*x×х]\\s*' + quantity + '\\s*=\\s*(' + amount + ')$', 'iu')
const plainPrice = new RegExp('^(.+?)(?:\\s{2,}|\\s+)(\\d+[.,]\\d{2}(?:\\s*(?:₽|руб\\.?|р\\.))?)$', 'iu')
const explicitAmount = new RegExp('^(?:кол(?:ичество|[.\\- ]?во)?\\.?|qty)\\s*[:=]?\\s*' + quantity + '$', 'iu')
const explicitUnit = new RegExp('^(?:ед\\.?\\s*(?:изм\\.?)?|единица(?: измерения)?|unit)\\s*[:=]?\\s*(' + rawUnit + ')$', 'iu')
const fiscalHeaders = /^(?:кассовый чек|чек коррекции|кассир|зн\s*ккт|заводской|рег(?:истрационный|\.)\s*(?:№|номер)?\s*ккт|рн\s*ккт|фн(?=\s|:)|фд(?=\s|:)|фп(?:д)?(?=\s|:)|сайт|адрес|место расч[её]тов|смена|чек\s*№|покупатель|электронная почта|e-mail|телефон|наличными|безналичными|безналичный|наличные|оплата|сдача|ндс|сно|сумма без ндс|к оплате|спасибо за|https?:\/\/)/iu
const excludedItem = /^(?:скидк[аи]|купон|бонус(?:ы|ная оплата)?|сервисный сбор|доставк[аи]|услуг[аи]|комисси[яи]|пакет(?:[ -]+(?:майка|пак,|полиэтилен\p{L}*|бумажн\p{L}*|фасовочн\p{L}*|платн\p{L}*))?(?=\s*\d|\s*$|\s+(?:майка|полиэтилен|бумажн|фасовочн|платн))|[−-]\s*скидк[аи])(?=\W|$)/iu

function visibleText(value: string): string {
  return value.normalize('NFKC').replace(/\r\n?/gu, '\n').replace(/[\u00a0\u202f]/gu, ' ')
}

/** A local, non-security fingerprint of the source before review. A fiscal ID is stronger. */
export function receiptFingerprint(text: string): string {
  const normalized = visibleText(text).toLocaleLowerCase('ru-RU').trim().replace(/\s+/gu, ' ')
  let hash = 0xcbf29ce484222325n
  for (const byte of new TextEncoder().encode(normalized)) {
    hash = BigInt.asUintN(64, (hash ^ BigInt(byte)) * 0x100000001b3n)
  }
  return 'text:' + hash.toString(16).padStart(16, '0')
}

export function receiptLineId(index: number): string {
  return 'line-' + (index + 1)
}

function asQuantity(value: string | undefined): number | null {
  const milli = value ? decimalInteger(value, 3) : null
  return milli && milli > 0 ? milli / 1000 : null
}

function asUnit(value: string | undefined): ReceiptUnit | null {
  const unit = value?.toLowerCase().replace(/\.$/u, '')
  return unit && Object.hasOwn(units, unit) ? units[unit as keyof typeof units] : null
}

function dualDate(text: string): string | null {
  const local = /(?<!\d)(\d{2})[./](\d{2})[./](\d{4})(?!\d)/u.exec(text)
  const iso = /(?<!\d)\d{4}-\d{2}-\d{2}(?!\d)/u.exec(text)
  const date = local ? [local[3],local[2],local[1]].join('-') : iso?.[0]
  return date && validReceiptDate(date) ? date : null
}

function operationFromText(line: string): FiscalOperation | null {
  const fiscalHeading = /^(?:кассовый\s+чек|признак\s+расч[её]та)(?=\s|:|$)/iu
  const text = line.replace(/^(?:кассовый\s+чек|признак\s+расч[её]та)\s*[:–-]?\s*/iu, '')
  if (fiscalHeading.test(line)) {
    if (/коррекци[яи](?=\W|$)/iu.test(text)) return /возврат/iu.test(text) ? 'correction-return' : 'correction'
    if (/возврат\s+(?:расхода|прихода)(?=\W|$)/iu.test(text)) return /возврат\s+расхода/iu.test(text) ? 'expense-return' : 'sale-return'
  }
  if (/^чек\s+возврата(?=\s|:|$)/iu.test(text)) return 'sale-return'
  if (/^(?:(?:чек\s+)?коррекции|чек-коррекция|коррекция)(?=\s|:|$)/iu.test(text)) return /возврат/iu.test(text) ? 'correction-return' : 'correction'
  if (/^возврат(?:\s+(?:прихода|покупки))?(?=\s|:|$)/iu.test(text)) return /^возврат\s+расхода(?=\s|:|$)/iu.test(text) ? 'expense-return' : 'sale-return'
  if (/^расход(?=\s|:|$)/iu.test(text)) return 'expense'
  return /^приход(?=\s|:|$)/iu.test(text) ? 'sale' : null
}

const numberedName=/^\s*\d{1,4}[.)]\s+.*\p{L}/u
const electronicHeader=/^(?:покупка\s+от|проверка чека|рнм(?=\s|:)|фпд(?=\s|:)|(?:[01]?\d|2[0-3]):[0-5]\d\b.*%\s*$|(?:ответить|переслать|важное|удалить|ещё)(?:\s+(?:ответить|переслать|важное|удалить|ещё))*\s*$)/iu

/* Prefer numbered electronic-receipt structure only when the source proves
 * it (multiple names followed by explicit quantity/unit arithmetic). Otherwise
 * retain the permissive plain-text parser so ordinary receipts keep working. */
function hasNumberedStructure(lines:readonly string[]):boolean{
 let pairs=0
 for(let i=0;i+1<lines.length;i++){
   if(!numberedName.test(lines[i]!))continue
   const details=itemDetails(lines[i+1]!,true)
   if(details&&!details.rawName&&details.quantity&&details.unit&&++pairs>=2)return true
 }
 return false
}
function isExcludedReceiptItem(name:string):boolean{
  return excludedItem.test(name)||/^пакет[-\s]+майка(?:\s|$)/iu.test(name)
}
function cleanedName(text: string) {
  return text.replace(/^\s*\d{1,4}[.)]\s+/u, '').trim()
}

function itemGTIN(text: string): string | null {
  const value = /(?:штрих\s*код|gtin|ean)\s*[:=]?\s*(\d{8,14})(?!\d)/iu.exec(text)?.[1]
  if (!value) return null
  try { return normalizeGTIN(value) } catch { return null }
}

function itemDetails(text: string, separate = false): Partial<ReceiptItem> | undefined {
  const cells = text.split(/\s*[;|\t]\s*/u).map(value => value.trim())
  if (cells.length === 4 && cells[0] && /\p{L}/u.test(cells[0])) {
    const count = new RegExp('^' + quantity + '$', 'iu').exec(cells[1]!)
    return {
      rawName:cleanedName(cells[0]), quantity:asQuantity(count?.[1]), unit:asUnit(count?.[2]),
      priceMinor:parseMoneyMinor(cells[2]!), lineTotalMinor:parseMoneyMinor(cells[3]!),
    }
  }
  const explicit = explicitAmount.exec(text)
  if (separate && explicit) return {quantity:asQuantity(explicit[1]), unit:asUnit(explicit[2])}
  const explicitMeasurement = explicitUnit.exec(text)
  if (separate && explicitMeasurement) return {unit:asUnit(explicitMeasurement[1])}
  const price = /^(?:цена(?: за единицу)?|price)\s*[:=]\s*(.+)$/iu.exec(text)
  if (separate && price) return {priceMinor:parseMoneyMinor(price[1]!)}
  const sum = /^(?:сумма(?: позиции)?|стоимость|line total)\s*[:=]\s*(.+)$/iu.exec(text)
  if (separate && sum) return {lineTotalMinor:parseMoneyMinor(sum[1]!)}

  const before = priceFirst.exec(text)
  if (before && (before[4] || parseMoneyMinor(before[3]!) === null)) return {
    ...(before[1] ? {rawName:cleanedName(before[1])} : {}), quantity:asQuantity(before[3]), unit:asUnit(before[4]),
    priceMinor:parseMoneyMinor(before[2]!), lineTotalMinor:parseMoneyMinor(before[5]!),
  }
  const row = arithmetic.exec(text)
  if (row && (!row[1] || /\p{L}/u.test(row[1]))) {
    const priceMinor = parseMoneyMinor(row[4]!)
    const lineTotalMinor = row[5] ? parseMoneyMinor(row[5]) : null
    if (!row[3] && row[4]!.includes(' ') && !row[5]) {
      // A regex match spanning two amounts as a grouped price is ambiguous.
      return undefined
    }
    return {
      ...(row[1] ? {rawName:cleanedName(row[1])} : {}),
      quantity:asQuantity(row[2]), unit:asUnit(row[3]), priceMinor, lineTotalMinor,
    }
  }
  if (separate) {
    const money = parseMoneyMinor(text)
    if (money !== null && /[.,]\d{2}(?:\D*)$/u.test(text)) return {lineTotalMinor:money}
  }
  const trailing = plainPrice.exec(text)
  if (trailing && /\p{L}/u.test(trailing[1]!)) return {rawName:cleanedName(trailing[1]!), lineTotalMinor:parseMoneyMinor(trailing[2]!)}
}

export function parseReceiptText(
  text: string, {fiscal: explicitFiscal, provenance = 'text'}: {fiscal?: FiscalIdentity | null; provenance?: ReceiptProvenance} = {},
): NormalizedReceipt {
  const limit = 120000
  if(text.length>limit)throw new ReceiptInputFailure('textTooLong','Текст чека слишком длинный. Разделите исходник, не теряя строки чека.')
  const lines = visibleText(text).split('\n').map(line => line.trim()).filter(Boolean)
  const warnings = new Set<string>()
  const items: ReceiptItem[] = []
  const structured=hasNumberedStructure(lines)
  let pending: ReceiptItem | undefined
  let fiscal = explicitFiscal ?? null
  let merchant: string | null = null
  let inn: string | null = null
  let date: string | null = null
  let totalMinor: number | null = null
  let operation: NormalizedReceipt['operation'] = 'unknown'
  let itemSectionEnded = false

  for (const [index,line] of lines.entries()) {
    const fiscalLine = parseFiscalQr(line)
    if (fiscalLine) {
      if (fiscal && !sameFiscalIdentity(fiscal,fiscalLine)) throw new ReceiptInputFailure('textWrongFiscal','Реквизиты в тексте не совпадают с выбранным QR. Используйте именно этот чек.')
      fiscal ??= fiscalLine
      if(structured)pending=undefined
      continue
    }
    if(/^(?:t|s|fn|i|fp|n)=/.test(line)&&line.includes('&fn='))throw new ReceiptInputFailure('textInvalidFiscal','Фискальные реквизиты в тексте повреждены.')
    const sign = operationFromText(line)
    if (sign) {
      if (operation === 'unknown' || operation === 'sale' && sign !== 'sale') operation = sign
      if(structured)pending=undefined
      continue
    }
    const merchantLabel = /^(?:магазин|продавец|организация|merchant)\s*[:=]\s*(.+)$/iu.exec(line)
    const merchantTitle = /^(?:ООО|АО|ПАО|ИП)\s+\S/u.test(line)
    if (merchantLabel || merchantTitle && !items.length) {
      merchant ??= merchantLabel?.[1]?.trim() ?? line
      const innMatch = /инн\s*[:=]?\s*(\d{12}|\d{10})(?!\d)/iu.exec(line)
      if (innMatch) inn ??= innMatch[1]!
      if(structured)pending=undefined
      continue
    }
    const innLabel = /^инн\s*[:=]?\s*(\d{12}|\d{10})(?!\d)/iu.exec(line)
    if (innLabel) { inn ??= innLabel[1]!; if(structured)pending=undefined; continue }
    const day = dualDate(line)
    if (day && (/^дата(?:\/время|\s+и\s+время)?\s*[:=]?\s*\d/iu.test(line) ||
      !items.length && /^\d/u.test(line))) {
      date ??= day
      if(structured)pending=undefined
      continue
    }
    const total = new RegExp('^(?:(?:итог(?:о)?|всего)(?: к оплате)?|к оплате|total)\\s*[:=]?\\s*(' + amount + ')\\s*$', 'iu').exec(line)
    if (total) {
      totalMinor = parseMoneyMinor(total[1]!)
      itemSectionEnded = true
      pending = undefined
      continue
    }
    if(/^проверка чека(?:\s|:|$)/iu.test(line)){itemSectionEnded=true;pending=undefined;continue}
    if(electronicHeader.test(line)){if(structured)pending=undefined;continue}
    if (fiscalHeaders.test(line) || /^(?:наименование|товар)\s*[|;\t]?\s*(?:количество|кол[.-]?во|цена)/iu.test(line)){if(structured)pending=undefined;continue}
    if (itemSectionEnded) continue

    const barcode = itemGTIN(line)
    if (/^(?:штрих\s*код|gtin|ean)(?=\s|:|=)/iu.test(line)) {
      if (pending && barcode) { pending.gtin14 = barcode; pending.rawText += '\n' + line }
      continue
    }
    const details = itemDetails(line, Boolean(pending)||structured)
    if (details && !details.rawName) {
      // In a numbered receipt, never carry amounts across an intervening
      // skipped line or overwrite a known conflicting amount. Preserve an
      // orphan arithmetic row for explicit review instead.
      const previous=pending
      const conflict=previous&&structured&&(['quantity','unit','priceMinor','lineTotalMinor'] as const).some(key=>
        details[key]!=null&&previous[key]!=null&&details[key]!==previous[key])
      if(pending&&!conflict&&!(structured&&details.quantity!=null&&pending.quantity!=null)){
        Object.assign(pending, structured?Object.fromEntries(Object.entries(details).filter(([,value])=>value!=null)):details)
        pending.rawText += '\n' + line
        continue
      }
      if(structured){
        if(!items.length)continue
        warnings.add('Обнаружена отдельная строка количества или цены. Сверьте позиции с чеком.')
        pending={id:receiptLineId(items.length),rawName:'',rawText:line,gtin14:null,
          quantity:details.quantity??null,unit:details.unit??null,priceMinor:details.priceMinor??null,
          lineTotalMinor:details.lineTotalMinor??null,kind:'item',provenance}
        items.push(pending)
        continue
      }
    }
    const name = details?.rawName ?? cleanedName(line)
    if (!/\p{L}/u.test(name)){if(structured)pending=undefined;continue}
    if(structured&&!numberedName.test(line)&&!(details?.rawName&&details.quantity&&details.unit)&&!isExcludedReceiptItem(name)){
      // A lost item number is common in OCR. An adjacent explicit amount
      // is evidence for a new candidate, never for the preceding item.
      pending=undefined
      const following=lines[index+1]===undefined?undefined:itemDetails(lines[index+1]!,true)
      if(!following||following.rawName||!following.quantity||!following.unit){
        warnings.add('Неподтверждённые служебные строки пропущены. Сверьте позиции с чеком.')
        continue
      }
      warnings.add('Есть позиция без номера. Сверьте её с чеком.')
    }
    const gtinText = /\s*(?:штрих\s*код|gtin|ean)\s*[:=]?\s*\d{8,14}\s*$/iu
    const rawName = barcode ? name.replace(gtinText, '').trim() || name : name
    pending = {
      id:receiptLineId(items.length), rawName, rawText:line, gtin14:barcode,
      quantity:details?.quantity ?? null, unit:details?.unit ?? null,
      priceMinor:details?.priceMinor ?? null, lineTotalMinor:details?.lineTotalMinor ?? null,
      kind:isExcludedReceiptItem(rawName) ? 'excluded' : 'item', provenance,
    }
    items.push(pending)
  }

  if (fiscal) {
    if (operation === 'unknown' || operation === 'sale' && fiscal.operation !== 'sale') operation = fiscal.operation
    if (date !== null && date !== fiscal.date) warnings.add('Дата в тексте отличается от даты в QR.')
    if (totalMinor !== null && totalMinor !== fiscal.totalMinor) warnings.add('Итог в тексте отличается от суммы в QR.')
    date = fiscal.date
    totalMinor = fiscal.totalMinor
  } else if (lines.length > 0) {
    warnings.add('Без фискального QR поиск повторного чека приблизительный. Сверьте с предыдущими покупками.')
  }
  if (operation !== 'sale' && operation !== 'unknown') warnings.add('Этот вид чека не добавляет покупку или приход.')
  if (items.some(item => item.kind === 'item' && (item.quantity === null || item.unit === null))) {
    warnings.add('Количество или единица некоторых позиций не определены. Сверьте строки с чеком.')
  }

  return {
    id:fiscal ? fiscalReceiptId(fiscal) : receiptFingerprint(text), fiscal, operation, merchant, inn,
    date, totalMinor, items, warnings:[...warnings], provenance,
  }
}
