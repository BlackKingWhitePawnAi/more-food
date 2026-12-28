import type { FiscalIdentity, FiscalOperation } from './fiscal'

export type ReceiptUnit = 'g' | 'kg' | 'ml' | 'l' | 'pcs'
export type ReceiptProvenance = 'text' | 'ocr' | 'manual' | 'json'

export interface ReceiptItem {
  id: string
  rawName: string
  rawText: string
  gtin14: string | null
  quantity: number | null
  unit: ReceiptUnit | null
  priceMinor: number | null
  lineTotalMinor: number | null
  kind: 'item' | 'excluded'
  provenance: ReceiptProvenance
}

export interface NormalizedReceipt {
  id: string
  fiscal: FiscalIdentity | null
  operation: FiscalOperation | 'unknown'
  merchant: string | null
  inn: string | null
  date: string | null
  totalMinor: number | null
  items: ReceiptItem[]
  warnings: string[]
  provenance: ReceiptProvenance
}

export interface ReceiptAlias {
  merchantKey: string
  nameKey: string
  packageKey: string
  productId: string
}
