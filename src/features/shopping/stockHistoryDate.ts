/** Use the device's civil date of the actual inventory operation, not UTC
 * date or a mutable plan/lot date. The complete ledger remains available
 * for undo checks; this helper only filters the displayed day. */
export function operationLocalDate(timestamp:string):string|undefined{
 const date=new Date(timestamp)
 if(!Number.isFinite(date.getTime()))return undefined
 return String(date.getFullYear()).padStart(4,'0')+'-'+String(date.getMonth()+1).padStart(2,'0')+'-'+String(date.getDate()).padStart(2,'0')
}
export function operationsForDay<T extends {occurredAt:string}>(operations:readonly T[],selected:string):T[]{
 return operations.filter(op=>operationLocalDate(op.occurredAt)===selected)
}
export function latestHistoryDay<T extends {occurredAt:string}>(operations:readonly T[],today:string):string{
 return operations.reduce((latest,op)=>{const date=operationLocalDate(op.occurredAt);return date&&date>latest?date:latest},today)
}
