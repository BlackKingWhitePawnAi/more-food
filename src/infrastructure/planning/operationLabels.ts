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

const operationLabels={
 home:"Запас дома",
 eating:"Употребление",
 undo_eating:"Отмена употребления",
 purchase:"Покупка",
 consume:"Списание приготовления",
 adjust:"Коррекция",
 discard:"Списание партии",
 reversal:"Отмена",
 share_in:"Получено через QR",
 share_out:"Передано через QR",
} as const
export type OperationLabelCode=keyof typeof operationLabels

/** Stable presentation identity derived from canonical receipt and operation
 * intent; labels are not used to establish ledger identity. */
export function operationLabelCode(op:StockOperationRecord):OperationLabelCode {
  if(isExistingStockReceipt(op))return 'home'
  if(isDirectStockConsumption(op))return 'eating'
  if(op.kind==='reversal'&&op.id.startsWith('undo-eat:')&&op.idempotencyKey===op.id&&op.intent===op.id)return 'undo_eating'
  return op.kind
}
export function operationLabel(op:StockOperationRecord):string {
  return operationLabels[operationLabelCode(op)]
}
