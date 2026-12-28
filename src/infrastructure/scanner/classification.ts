import { fiscalReceiptId, parseFiscalQr, type FiscalIdentity } from '../../domain/receipt/fiscal'
import { detectedGTIN, type DetectedBarcode } from './gtin'

export type ScannerResult = { kind:'product'; gtin:string } | { kind:'receipt'; fiscal:FiscalIdentity }

export interface ScannerDetection {
  results: ScannerResult[]
  unsupported: boolean
  /** A linear-only second pass; live capture confirms it on another frame. */
  enhanced?: true
}

export function scannerResultKey(result: ScannerResult): string {
  return result.kind === 'product' ? 'product:'+result.gtin : 'receipt:'+fiscalReceiptId(result.fiscal)
}

export function classifyBarcodes(values: readonly DetectedBarcode[], smart: boolean, evidence=false): ScannerDetection {
  const valid = new Map<string, ScannerResult>()
  let unsupported = false
  const conflicts=new Set<string>()
  for (const value of values) {
    if (value.isValid === false) { if(evidence)unsupported=true;continue }
    let result: ScannerResult | undefined
    if (value.format === 'QRCode') {
      const fiscal = smart ? parseFiscalQr(value.text) : undefined
      if (fiscal) result = { kind:'receipt', fiscal }
    } else {
      try { result = { kind:'product', gtin:detectedGTIN(value) } } catch { /* Only validated codes proceed. */ }
    }
    if (result){
      const key=scannerResultKey(result),prior=valid.get(key)
      if(conflicts.has(key))continue
      if(result.kind==='receipt'&&prior?.kind==='receipt'&&(result.fiscal.timestamp!==prior.fiscal.timestamp||result.fiscal.totalMinor!==prior.fiscal.totalMinor||result.fiscal.operation!==prior.fiscal.operation)){
        valid.delete(key);conflicts.add(key);unsupported=true;continue
      }
      valid.set(key,result)
    }else unsupported = true
  }
  return { results:[...valid.values()], unsupported }
}
