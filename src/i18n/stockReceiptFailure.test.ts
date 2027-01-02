import {describe,expect,it} from 'vitest'
import {PlanningFailure} from '../infrastructure/planning/failures'
import {createTranslator} from './translate'
import {renderMessage} from './message'
import {planningFailureMessage} from './planningFailure'
import {quantityFailureMessage} from './quantityFailure'
import {stockReceiptLegacyFailureMessage,stockReceiptPlanningFailureMessage,stockReceiptQuantityFailureMessage} from './stockReceiptFailure'
import type {DomainError} from '../domain/quantities/result'

describe('receipt-specific copy from stable error reasons',()=>{
 const ru=createTranslator('ru'),en=createTranslator('en')
 it('uses reviewed receipt date label without mutating original producer error or generic context',()=>{
  const source=new PlanningFailure('INVALID_DATE','receiptExpiryPurchase','Срок годности раньше даты покупки.')
  const display=stockReceiptPlanningFailureMessage(source)!
  expect(display.key).toBe('stockReceipt.errorExpiryPurchase')
  expect(renderMessage(ru,display)).toBe('Срок годности не может быть раньше даты покупки.')
  expect(renderMessage(en,display)).toBe(en('stockReceipt.errorExpiryPurchase'))
  expect(renderMessage(ru,planningFailureMessage(source)!)).toBe(source.message)
  expect(source).toMatchObject({code:'INVALID_DATE',reason:'receiptExpiryPurchase',message:'Срок годности раньше даты покупки.'})
  expect(stockReceiptLegacyFailureMessage(source.message)).toEqual(display)
  expect(stockReceiptPlanningFailureMessage(new PlanningFailure('INVALID_DATE','futureEating','legacy'))).toBeUndefined()
 })
 it('uses reviewed conversion wording and keeps the generic quantity failure unchanged',()=>{
  const source:DomainError={code:'MISSING_CONVERSION',quantityReason:'missingDensity',message:'Не задан коэффициент: плотность (г/мл)'}
  const display=stockReceiptQuantityFailureMessage(source)!
  expect(display.key).toBe('stockReceipt.errorMissingDensity')
  expect(renderMessage(ru,display)).toBe('Не указано, сколько граммов в 1 мл')
  expect(renderMessage(en,display)).toBe(en('stockReceipt.errorMissingDensity'))
  expect(renderMessage(ru,quantityFailureMessage(source)!)).toBe(source.message)
  expect(stockReceiptLegacyFailureMessage(source.message)).toEqual(display)
  expect(stockReceiptQuantityFailureMessage({code:'INVALID_AMOUNT',message:'legacy'})).toBeUndefined()
 })
})
