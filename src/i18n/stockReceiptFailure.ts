import type {DomainError,QuantityFailureReason} from '../domain/quantities/result'
import {PlanningFailure,type PlanningFailureCode} from '../infrastructure/planning/failures'
import {message,type MessageDescriptor} from './message'
import type {MessageKey} from './types'

// A receipt has its own reviewed display wording. The producer's existing
// reason, original Error.message and diagnostic code remain untouched.
const planningKeys={
 date:'stockReceipt.errorDate',
 receiptFutureHome:'stockReceipt.errorFutureHome',
 receiptFuturePurchase:'stockReceipt.errorFuturePurchase',
 receiptExpiryHome:'stockReceipt.errorExpiryHome',
 receiptExpiryPurchase:'stockReceipt.errorExpiryPurchase',
} as const satisfies Partial<Record<PlanningFailureCode,MessageKey>>
const quantityKeys={
 numberOrFraction:'stockReceipt.errorAmountType',
 nonnegative:'stockReceipt.errorAmountFinite',
 amount:'stockReceipt.errorAmountInvalid',
 denominator:'stockReceipt.errorDenominator',
 missingDensity:'stockReceipt.errorMissingDensity',
 missingPieceWeight:'stockReceipt.errorMissingPieceWeight',
 invalidDensity:'stockReceipt.errorInvalidDensity',
 invalidPieceWeight:'stockReceipt.errorInvalidPieceWeight',
 safeRange:'stockReceipt.errorOverflow',
 precision:'stockReceipt.errorTooSmall',
} as const satisfies Partial<Record<QuantityFailureReason,MessageKey>>
type StockReceiptPlanningKey=(typeof planningKeys)[keyof typeof planningKeys]
type StockReceiptQuantityKey=(typeof quantityKeys)[keyof typeof quantityKeys]
export function stockReceiptPlanningFailureMessage(error:unknown):MessageDescriptor|undefined{
 if(!(error instanceof PlanningFailure))return undefined
 const key=(planningKeys as Partial<Record<PlanningFailureCode,StockReceiptPlanningKey>>)[error.reason]
 return key?message(key):undefined
}
export function stockReceiptQuantityFailureMessage(error:DomainError):MessageDescriptor|undefined{
 const key=error.quantityReason?(quantityKeys as Partial<Record<QuantityFailureReason,StockReceiptQuantityKey>>)[error.quantityReason]:undefined
 return key?message(key):undefined
}
// Exact raw producer protocol aliases are deliberately independent from
// editable UI text. They are only matched to typed message keys.
const legacy=new Map<string,StockReceiptPlanningKey|StockReceiptQuantityKey>([
 ["Количество должно быть конечным и неотрицательным","stockReceipt.errorAmountFinite"],
 ["Некорректное количество","stockReceipt.errorAmountInvalid"],
 ["Количество должно быть числом или дробью","stockReceipt.errorAmountType"],
 ["Укажите корректную дату.","stockReceipt.errorDate"],
 ["Знаменатель дроби должен быть больше нуля","stockReceipt.errorDenominator"],
 ["Срок годности раньше даты добавления запаса.","stockReceipt.errorExpiryHome"],
 ["Срок годности раньше даты покупки.","stockReceipt.errorExpiryPurchase"],
 ["Запас нельзя внести будущей датой.","stockReceipt.errorFutureHome"],
 ["Дата покупки не может быть в будущем.","stockReceipt.errorFuturePurchase"],
 ["Коэффициент должен быть конечным и положительным: плотность (г/мл)","stockReceipt.errorInvalidDensity"],
 ["Коэффициент должен быть конечным и положительным: масса съедобной части (г/шт.)","stockReceipt.errorInvalidPieceWeight"],
 ["Не задан коэффициент: плотность (г/мл)","stockReceipt.errorMissingDensity"],
 ["Не задан коэффициент: масса съедобной части (г/шт.)","stockReceipt.errorMissingPieceWeight"],
 ["Количество выходит за безопасный диапазон","stockReceipt.errorOverflow"],
 ["Количество меньше допустимой точности (0,001 единицы)","stockReceipt.errorTooSmall"],
])
export function stockReceiptLegacyFailureMessage(text:string):MessageDescriptor|undefined{
 const key=legacy.get(text)
 return key?message(key):undefined
}
