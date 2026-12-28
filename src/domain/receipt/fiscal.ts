import { decimalInteger } from './numbers'

export type FiscalOperation = 'sale' | 'sale-return' | 'expense' | 'expense-return' | 'correction' | 'correction-return'
const operations = { 1:'sale', 2:'sale-return', 3:'expense', 4:'expense-return' } as const

export interface FiscalIdentity {
  fn: string
  i: string
  fp: string
  n: keyof typeof operations
  operation: FiscalOperation
  /** Local civic date without a timezone. */
  date: string
  timestamp: string
  totalMinor: number
}

export function validReceiptDate(date: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(date)
  if (!match) return false
  const [year, month, day] = match.slice(1).map(Number) as [number, number, number]
  if (year === 0 || month < 1 || month > 12 || day < 1) return false
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)
  return day <= (month === 2 ? leap ? 29 : 28 : [4, 6, 9, 11].includes(month) ? 30 : 31)
}

/** The printed fiscal QR contains receipt identifiers and summary, never positions. */
export function parseFiscalQr(input: string): FiscalIdentity | undefined {
  const payload = input.trim()
  if (payload.length > 180) return undefined
  const fields = payload.split('&')
  const values = new Map<string, string>()
  if (fields.length !== 6) return undefined
  for (const field of fields) {
    const match = /^(t|s|fn|i|fp|n)=([\dT.]+)$/u.exec(field)
    if (!match || values.has(match[1]!)) return undefined
    values.set(match[1]!, match[2]!)
  }
  const t = values.get('t')!
  const s = values.get('s')!
  const fn = values.get('fn')!
  const i = values.get('i')!
  const fp = values.get('fp')!
  const kind = values.get('n')!
  const time = /^(\d{4})(\d{2})(\d{2})T([01]\d|2[0-3])([0-5]\d)([0-5]\d)?$/u.exec(t)
  if (!time || !/^\d{1,14}(?:\.\d{1,2})?$/u.test(s) || !/^\d{16}$/u.test(fn) ||
    !/^\d{1,10}$/u.test(i) || !/[1-9]/u.test(i) || !/^\d{1,10}$/u.test(fp) || !/^[1-4]$/u.test(kind)) return undefined
  const date = time.slice(1, 4).join('-')
  const totalMinor = decimalInteger(s, 2)
  if (!validReceiptDate(date) || totalMinor === null) return undefined
  const n = Number(kind) as FiscalIdentity['n']
  const timestamp = date + 'T' + time.slice(4).filter(Boolean).join(':')
  return {fn, i, fp, n, operation:operations[n], date, timestamp, totalMinor}
}

export function fiscalReceiptId({fn, i, fp}: FiscalIdentity): string {
  return 'fiscal:' + fn + ':' + i + ':' + fp
}

/** Validate the full normalized identity; receipt IDs alone omit amount,
 * date and operation. No coerced numbers or leading-zero loss. */
export function sameFiscalIdentity(a:FiscalIdentity,b:FiscalIdentity):boolean {
  return a.fn===b.fn&&a.i===b.i&&a.fp===b.fp&&a.n===b.n&&a.operation===b.operation&&
    a.date===b.date&&a.timestamp===b.timestamp&&a.totalMinor===b.totalMinor
}
export function validFiscalIdentity(value:FiscalIdentity):boolean {
  if(!value||typeof value.timestamp!=='string'||!Number.isSafeInteger(value.totalMinor)||value.totalMinor<0)return false
  const money=BigInt(value.totalMinor)
  const parsed=parseFiscalQr('t='+value.timestamp.replace(/[:-]/g,'')+'&s='+String(money/100n)+'.'+String(money%100n).padStart(2,'0')+'&fn='+value.fn+'&i='+value.i+'&fp='+value.fp+'&n='+value.n)
  return Boolean(parsed&&sameFiscalIdentity(value,parsed)&&typeof value.fn==='string'&&typeof value.i==='string'&&typeof value.fp==='string')
}
