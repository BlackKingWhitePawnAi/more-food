import { describe, expect, it } from 'vitest'
import type { Product } from '../catalogue/types'
import { fiscalReceiptId, parseFiscalQr } from './fiscal'
import { createReceiptAlias, matchReceiptItem, receiptLineSignature } from './matcher'
import { parseMoneyMinor, parseReceiptText, receiptFingerprint } from './parser'

const qr = 't=20261228T1205&s=1249.90&fn=9999078900001234&i=15482&fp=1234567890&n=1'

describe('local fiscal QR parsing', () => {
  it('validates unordered fields and preserves leading zeros and civic time', () => {
    const decoded = parseFiscalQr('i=00002&fp=0000000042&s=1249.90&n=1&fn=0999078900001234&t=20240229T120559')
    expect(decoded).toEqual({
      fn:'0999078900001234', i:'00002', fp:'0000000042', n:1, operation:'sale',
      date:'2024-02-29', timestamp:'2024-02-29T12:05:59', totalMinor:124990,
    })
    expect(fiscalReceiptId(decoded!)).toBe('fiscal:0999078900001234:00002:0000000042')
    expect(parseFiscalQr(qr.replace('n=1','n=2'))?.operation).toBe('sale-return')
    expect(parseFiscalQr(qr.replace('n=1','n=3'))?.operation).toBe('expense')
    expect(parseFiscalQr(qr.replace('n=1','n=4'))?.operation).toBe('expense-return')
  })

  it('rejects bad shapes, amounts, dates and operation types without interpreting URLs', () => {
    for (const raw of [
      qr.replace('t=20261228T1205','t=20260229T1205'), qr.replace('T1205','T2400'), qr.replace('T1205','T1259A'),
      qr.replace('s=1249.90','s=-1249.90'), qr.replace('s=1249.90','s=1249.900'), qr.replace('s=1249.90','s=1e2'),
      qr.replace('i=15482','i=000'), qr.replace('fp=1234567890','fp=12%3'), qr.replace('n=1','n=5'),
      qr.replace('i=15482','fn=9999078900001234'), qr + '&extra=1', 'https://sbp.example/?' + qr, 'https://example.com/',
    ]) expect(parseFiscalQr(raw)).toBeUndefined()
  })

  it('never treats the QR summary as receipt positions', () => {
    const fiscal = parseFiscalQr(qr)
    expect(parseReceiptText('', {fiscal})).toMatchObject({
      id:'fiscal:9999078900001234:15482:1234567890', date:'2026-12-28', totalMinor:124990, items:[],
    })
  })
})

describe('local receipt photo/text positions', () => {
  it('extracts explicit quantities and nullable prices, excluding discounts and bags', () => {
    const source = [
      'ООО «Тестовый магазин»', 'ИНН: 0123456789', 'КАССОВЫЙ ЧЕК ПРИХОД', '28.12.2026 12:05',
      '1. Молоко 930 мл', '2 шт × 82,70 = 165,40', '2. Бананы', '0,340 кг × 149,99 = 51,00',
      '3. Сыр; 0,250 кг; ; 93,00', 'Штрихкод: 4006381333931', 'Скидка 10,00', 'ПАКЕТ МАЙКА 5,00',
      'ИТОГО: 304,40', 'Сдача 0,00',
    ].join('\n')
    const parsed = parseReceiptText(source, {provenance:'ocr'})
    expect(parsed).toMatchObject({ merchant:'ООО «Тестовый магазин»', inn:'0123456789', date:'2026-12-28', totalMinor:30440, operation:'sale' })
    expect(parsed.items).toMatchObject([
      {id:'line-1', rawName:'Молоко 930 мл', quantity:2, unit:'pcs', priceMinor:8270, lineTotalMinor:16540, kind:'item', provenance:'ocr'},
      {id:'line-2', rawName:'Бананы', quantity:.34, unit:'kg', priceMinor:14999, lineTotalMinor:5100, kind:'item'},
      {id:'line-3', rawName:'Сыр', quantity:.25, unit:'kg', priceMinor:null, lineTotalMinor:9300, gtin14:'04006381333931'},
      {id:'line-4', rawName:'Скидка', kind:'excluded'},
      {id:'line-5', rawName:'ПАКЕТ МАЙКА', kind:'excluded'},
    ])
    expect(parsed.items[0]?.rawText).toBe('1. Молоко 930 мл\n2 шт × 82,70 = 165,40')
  })

  it('accepts explicit fields, preserves unknown units, and distinguishes unit price from the row sum', () => {
    const receipt = parseReceiptText('Магазин: Тест\nСок\nКоличество: 2\nЦена: 100,10\nСумма: 200,20\nЯблоко 79,90 × 1,000 = 79,90\nХлеб 1 шт × 15,00\nЕд. изм.: шт')
    expect(receipt.items).toMatchObject([
      {rawName:'Сок', quantity:2, unit:null, priceMinor:10010, lineTotalMinor:20020},
      {rawName:'Яблоко', quantity:1, unit:null, priceMinor:7990, lineTotalMinor:7990},
      {rawName:'Хлеб', quantity:1, unit:'pcs', priceMinor:1500, lineTotalMinor:null},
    ])
    expect(receipt.warnings.some(warning => warning.includes('единица'))).toBe(true)
    expect(parseReceiptText('Чай 2 x 79,901').items[0]?.lineTotalMinor).toBeNull()
  })

  it('captures explicit corrections and gives scan facts precedence over conflicting summaries', () => {
    const fiscal = parseFiscalQr(qr)
    const text = 'КАССОВЫЙ ЧЕК КОРРЕКЦИИ\n29.12.2026\nСыр; 1 шт; 120; 120\nИтого: 120'
    const receipt = parseReceiptText(text, {fiscal})
    expect(receipt).toMatchObject({operation:'correction', date:'2026-12-28', totalMinor:124990})
    expect(receipt.warnings).toHaveLength(3)
    expect(parseReceiptText('Кассовый чек № 1: возврат прихода').operation).toBe('sale-return')
  })

  it('handles money as exact safe integers without silently rounding', () => {
    expect(parseMoneyMinor('1 249,90 ₽')).toBe(124990)
    expect(parseMoneyMinor('0,05')).toBe(5)
    expect(parseMoneyMinor('10')).toBe(1000)
    expect(parseMoneyMinor('90071992547409.91')).toBe(Number.MAX_SAFE_INTEGER)
    for (const text of ['NaN','1e4','-1','0,099','90071992547409.92','12 34,50']) expect(parseMoneyMinor(text)).toBeNull()
  })

  it('assigns stable IDs before review without treating approximate fingerprints as fiscal identity', () => {
    expect(receiptFingerprint(' CЫР\r\n 2 шт ')).toBe(receiptFingerprint('cыр 2 шт'))
    expect(receiptFingerprint('Сыр 2 шт')).not.toBe(receiptFingerprint('Сыр 3 шт'))
    const source = 'Молоко; 2 шт; 10; 20\nСыр; 1 шт; 50; 50'
    const first = parseReceiptText(source)
    expect(parseReceiptText(source, {provenance:'ocr'})).toMatchObject({
      id:first.id, items:[{id:first.items[0]?.id},{id:first.items[1]?.id}],
    })
  })
})

const product = (id: string, name: string, packageQty: number, brand?: string): Product => ({
  id, name, packageQty, brand, packageUnit:'g', ingredientId:'ingredient', purchaseMode:'packaged', source:'manual', updatedAt:'',
})
const milk = product('milk', 'Молоко', 500000, 'Утро')
const large = product('large', 'Молоко', 1000000, 'Утро')
const merchant = {merchant:'Магазин', inn:'0123456789'}
const row = (name: string) => parseReceiptText(name).items[0]!

describe('receipt matcher', () => {
  it('prefers valid explicit GTIN over merchant alias or normalized name', () => {
    const item = {...row('Молоко'), gtin14:'04006381333931'}
    const byCode = {...product('code', 'Сыр', 500000), gtin14:item.gtin14}
    const alias = createReceiptAlias(item, merchant, milk)!
    expect(matchReceiptItem(item, merchant, [milk, byCode], [alias])).toMatchObject({productId:'code', method:'gtin'})
    expect(matchReceiptItem(item, merchant, [milk], [alias]).productId).toBeNull()
  })

  it('uses normalized merchant/INN/name and package for exact remembered aliases', () => {
    const alias = createReceiptAlias(row('Пастер. Мол. 0,5 кг'), merchant, milk)!
    const item = row('ПАСТЕР МОЛ 500 г')
    expect(matchReceiptItem(item, {...merchant, merchant:'Другое название'}, [milk, large], [alias]))
      .toMatchObject({productId:'milk', method:'alias'})
    expect(matchReceiptItem(item, {merchant:'Магазин', inn:'9876543210'}, [milk, large], [alias]).productId).toBeNull()
    expect(receiptLineSignature(item)).toBe(receiptLineSignature(row('Пастер. Мол. 0,5 кг')))
  })

  it('does not reuse a remembered package alias after the selected SKU size changes',()=>{
    const source=row('Пастер. Мол. 0,5 кг'),alias=createReceiptAlias(source,merchant,milk)!
    expect(matchReceiptItem(source,merchant,[{...milk,packageQty:1000000}],[alias]).productId).toBeNull()
  })
  it('does not automatically accept ambiguous exact names or approximate matches', () => {
    expect(matchReceiptItem(row('молоко'), merchant, [milk, large], []))
      .toEqual({productId:null, candidates:['milk','large'], method:'name'})
    expect(matchReceiptItem(row('молоко 500 г'), merchant, [milk, large], []).productId).toBe('milk')
    expect(matchReceiptItem(row('Молоко пастеризованное'), merchant, [milk], []))
      .toMatchObject({productId:null, method:'suggestions', candidates:['milk']})
  })

  it('distinguishes duplicate positions by their original quantities and prices', () => {
    const first = row('Чай; 1 шт; 95; 95')
    const second = row('Чай; 2 шт; 90; 180')
    expect(receiptLineSignature(first)).not.toBe(receiptLineSignature(second))
    expect(receiptLineSignature({...first, rawName:'Чай'.repeat(1000)}).length).toBeLessThan(1200)
  })
})


describe('numbered dark electronic receipt structure',()=>{
 it('ignores phone UI, headers and verification footer, retains duplicates and explicit amounts',()=>{
  const source=['15:50 mock 47 %','Покупка от 29 декабря 2026 15:32','1 234,00 ₽ из них НДС 100,00 ₽','АО Тестовый магазин','1. Пакет-майка малый','1 шт. × 8,00 ₽   8,00 ₽','2. Печенье медовое','2 шт. × 111,00 ₽ 222,00 ₽','3. Бананы весовые','0.975 кг × 172,00 ₽ 167,70 ₽','4. Сметана 20%, 200 г','1 шт. × 107,00 ₽ 107,00 ₽','5. Сметана 20%, 200 г','1 шт. × 107,00 ₽ 107,00 ₽','Проверка чека','РНМ 0000000000000000','QR и служебные сведения','Ответить Переслать Важное Удалить Ещё'].join('\n')
  const parsed=parseReceiptText(source,{provenance:'ocr'})
  expect(parsed.items.map(({rawName,quantity,unit,kind})=>({rawName,quantity,unit,kind}))).toEqual([
    {rawName:'Пакет-майка малый',quantity:1,unit:'pcs',kind:'excluded'},
    {rawName:'Печенье медовое',quantity:2,unit:'pcs',kind:'item'},
    {rawName:'Бананы весовые',quantity:.975,unit:'kg',kind:'item'},
    {rawName:'Сметана 20%, 200 г',quantity:1,unit:'pcs',kind:'item'},
    {rawName:'Сметана 20%, 200 г',quantity:1,unit:'pcs',kind:'item'},
  ])
  expect(new Set(parsed.items.map(i=>i.id)).size).toBe(5)
 })
})

describe('structured receipt adjacency',()=>{
 it('does not attach an unnumbered product amount to the preceding numbered row',()=>{
  const parsed=parseReceiptText(['1. Молоко','1 шт. × 10,00 ₽','2. Хлеб','1 шт. × 20,00 ₽','Яблоки','3 кг × 30,00 ₽'].join('\n'))
  expect(parsed.items).toMatchObject([
   {rawName:'Молоко',quantity:1,unit:'pcs',priceMinor:1000},
   {rawName:'Хлеб',quantity:1,unit:'pcs',priceMinor:2000},
   {rawName:'Яблоки',quantity:3,unit:'kg',priceMinor:3000},
  ])
  expect(parsed.warnings.some(warning=>warning.includes('без номера'))).toBe(true)
 })
 it('breaks amount adjacency at a known service header and preserves an orphan for review',()=>{
  const parsed=parseReceiptText(['1. Молоко','1 шт. × 10,00 ₽','2. Хлеб','1 шт. × 20,00 ₽','Кассир: Тест','3 кг × 30,00 ₽'].join('\n'))
  expect(parsed.items).toMatchObject([
   {rawName:'Молоко',quantity:1,unit:'pcs',priceMinor:1000},
   {rawName:'Хлеб',quantity:1,unit:'pcs',priceMinor:2000},
   {rawName:'',quantity:3,unit:'kg',priceMinor:3000},
  ])
 })
})
