import { fiscalReceiptId, parseFiscalQr, type FiscalIdentity } from '../../domain/receipt/fiscal'
import { detectedGTIN, type DetectedBarcode } from './gtin'

export type ScannerResult = { kind:'product'; gtin:string } | { kind:'receipt'; fiscal:FiscalIdentity }

export interface ScannerDetection {
  results: ScannerResult[]
  unsupported: boolean
}

export function scannerResultKey(result: ScannerResult): string {
  return result.kind === 'product' ? 'product:'+result.gtin : 'receipt:'+fiscalReceiptId(result.fiscal)
}

export function classifyBarcodes(values: readonly DetectedBarcode[], smart: boolean): ScannerDetection {
  const valid = new Map<string, ScannerResult>()
  let unsupported = false
  for (const value of values) {
    if (value.isValid === false) continue
    let result: ScannerResult | undefined
    if (value.format === 'QRCode') {
      const fiscal = smart ? parseFiscalQr(value.text) : undefined
      if (fiscal) result = { kind:'receipt', fiscal }
    } else {
      try { result = { kind:'product', gtin:detectedGTIN(value) } } catch { /* Only validated codes proceed. */ }
    }
    if (result) valid.set(scannerResultKey(result), result)
    else unsupported = true
  }
  return { results:[...valid.values()], unsupported }
}
