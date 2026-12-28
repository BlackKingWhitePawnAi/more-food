import type {FiscalIdentity} from '../../domain/receipt/fiscal'
import type { ReceiptAlias,ReceiptProvenance } from '../../domain/receipt/types'

export const RECEIPT_SCHEMA = {
  receiptImports:'id,receiptId,&lotId',
  receiptAliases:'id',
} as const

export interface ReceiptImportRecord {
  id: string
  receiptId: string
  itemId: string
  signature: string
  lotId: string
  rawText: string
  priceMinor: number | null
  lineTotalMinor: number | null
  provenance?:ReceiptProvenance
  /** Local normalized QR evidence; optional for older draft-v4 records. */
  fiscal?:FiscalIdentity
}

export interface ReceiptAliasRecord extends ReceiptAlias { id: string }

export const receiptImportId = (receiptId:string,itemId:string) => JSON.stringify([receiptId,itemId])
export const receiptAliasId = (alias:Pick<ReceiptAliasRecord,'merchantKey'|'nameKey'|'packageKey'>) =>
  JSON.stringify([alias.merchantKey,alias.nameKey,alias.packageKey])

export const importedPurchasePrefix = 'receipt-import:'
export const importedLotPrefix = 'purchase:' + importedPurchasePrefix

export function isReceiptKey(value: string): boolean {
  const fiscal = /^fiscal:\d{16}:(\d{1,10}):\d{1,10}$/u.exec(value)
  return Boolean(fiscal && /[1-9]/u.test(fiscal[1]!)) || /^text:[\da-f]{16}$/u.test(value)
}

export const isReceiptItemId = (value: string) => /^[a-z0-9_-]{1,120}$/u.test(value)
export const isReceiptMoney = (value: unknown): value is number | null =>
  value === null || typeof value === 'number' && Number.isSafeInteger(value) && value >= 0

export function isReceiptText(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= max
}
export function isReceiptAliasKey({merchantKey,nameKey,packageKey}: ReceiptAlias): boolean {
  const packageAmount = /^package:(?:g|ml|pcs):(\d+)$/u.exec(packageKey)?.[1]
  return isReceiptText(merchantKey,400) && isReceiptText(nameKey,600) && isReceiptText(packageKey,120) &&
    /^(?:inn:(?:\d{10}|\d{12})|merchant:[\p{L}\p{N}]+(?: [\p{L}\p{N}]+)*)$/u.test(merchantKey) &&
    /^[\p{L}\p{N}]+(?: [\p{L}\p{N}]+)*$/u.test(nameKey) &&
    (/^loose:(?:g|ml|pcs)$/u.test(packageKey) || Boolean(packageAmount && Number.isSafeInteger(Number(packageAmount)) && Number(packageAmount) > 0))
}
