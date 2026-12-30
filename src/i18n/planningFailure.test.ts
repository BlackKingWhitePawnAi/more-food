import {describe,expect,it} from 'vitest'
import {PlanningFailure,planningFailureField} from '../infrastructure/planning/failures'
import {DiagnosticRejection,errorCode} from '../infrastructure/diagnostics/journal'
import {planningFailureMessage} from './planningFailure'
import {createTranslator} from './translate'
import {renderMessage} from './message'
describe('structured planning failure presentation',()=>{
 it('preserves diagnostic classification and legacy text while translating by reason',()=>{
  const error=new PlanningFailure('INVALID_DATE','receiptExpiryPurchase','Срок годности раньше даты покупки.')
  expect(error).toBeInstanceOf(DiagnosticRejection)
  expect(error.name).toBe('BusinessRuleError')
  expect(errorCode(error)).toBe('INVALID_DATE')
  expect(error.message).toBe('Срок годности раньше даты покупки.')
  expect(planningFailureField(error)).toBe('expiry')
  const descriptor=planningFailureMessage(error)!
  expect(renderMessage(createTranslator('ru'),descriptor)).toBe(error.message)
  expect(renderMessage(createTranslator('en'),descriptor)).toBe('Expiry date is before the purchase date.')
  expect(planningFailureMessage(new Error('unknown legacy payload'))).toBeUndefined()
 })
})
