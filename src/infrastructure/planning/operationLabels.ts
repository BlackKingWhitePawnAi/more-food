import type { StockOperationRecord } from './types'

/** Canonical receipt intent, not a mutable note or a new ledger kind. */
export function isExistingStockReceipt(op:StockOperationRecord):boolean {
  if(op.kind!=='purchase'||op.lines.length!==1||op.id!==`purchase:${op.idempotencyKey}`||op.referenceId!==op.id)return false
  const line=op.lines[0]!
  if(line.lotId!==op.id)return false
  try {
    const intent:unknown=JSON.parse(op.intent)
    return Array.isArray(intent)&&intent.length===6&&intent[0]==='existing-stock'&&intent[1]===line.productId&&intent[2]===line.afterQty&&intent[3]===line.unit
  }catch{return false}
}

export function isDirectStockConsumption(op:StockOperationRecord):boolean {
  if(op.kind!=='consume'||!op.referenceId)return false
  const key=`eat-stock:${op.referenceId}`
  return op.id===key&&op.idempotencyKey===key&&op.intent===key
}

export function operationLabel(op:StockOperationRecord):string {
  if(isExistingStockReceipt(op))return 'Запас дома'
  if(isDirectStockConsumption(op))return 'Употребление'
  if(op.kind==='reversal'&&op.id.startsWith('undo-eat:')&&op.idempotencyKey===op.id&&op.intent===op.id)return 'Отмена употребления'
  return {purchase:'Покупка',consume:'Списание приготовления',adjust:'Коррекция',discard:'Списание партии',reversal:'Отмена',share_in:'Получено через QR',share_out:'Передано через QR'}[op.kind]
}
