import {amountInput,displayDate,fmt,quantityText,unitLabel} from '../features/planning/common'
import {describe,expect,it} from 'vitest'
import {PlanningFailure,PlanningDetailFailure,planningFailureField} from '../infrastructure/planning/failures'
import {DiagnosticRejection,errorCode} from '../infrastructure/diagnostics/journal'
import {planningFailureMessage} from './planningFailure'
import {createTranslator} from './translate'
import {renderMessage,message} from './message'
import {parseReceiptJson} from '../domain/receipt/json'
import {ReceiptRepositoryFailure} from '../infrastructure/planning/receiptFailure'
import {receiptFailureMessage} from './receiptFailure'
import {timeMinute} from '../domain/notifications'
import {notificationFailureMessage} from './notificationFailure'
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

describe('new planning, receipt, and notification refusal descriptors',()=>{
 it('preserves shortage detail and code across locale changes',()=>{
  const err=new PlanningDetailFailure('INSUFFICIENT_STOCK','Не хватает продуктов дома: Чай: 2 g. Сначала отметьте покупку.',message('planning.detail.stockShortage',{items:'Чай: 2 g'}))
  expect(errorCode(err)).toBe('INSUFFICIENT_STOCK')
  const descriptor=planningFailureMessage(err)!
  expect(renderMessage(createTranslator('ru'),descriptor)).toBe(err.message)
  expect(renderMessage(createTranslator('en'),descriptor)).toBe('Not enough stock at home: Чай: 2 g. Record the purchase first.')
 })
 it('retains exact receipt validation path and does not carry JSON contents',()=>{
  let source:unknown
  try{parseReceiptJson('{"secret":"private payload"}')}catch(e){source=e}
  expect(source).toBeInstanceOf(Error)
  const descriptor=receiptFailureMessage(source)!
  expect(descriptor.key).toBe('receipt.jsonInvalidStructure')
  expect(JSON.stringify(descriptor)).not.toContain('private')
  expect((source as Error).message).toBe('Проверьте JSON чека: структура.')
  expect(renderMessage(createTranslator('ru'),descriptor)).toBe('Не получилось прочитать структуру JSON чека. Проверьте формат.')
  expect(renderMessage(createTranslator('en'),descriptor)).toBe("We couldn't read the receipt JSON structure. Check the format.")
  const err=new ReceiptRepositoryFailure('repositoryOnlySale','Добавить в покупки можно только чек продажи.')
  expect(errorCode(err)).toBe('invalid')
  expect(renderMessage(createTranslator('ru'),receiptFailureMessage(err)!)).toBe(err.message)
  expect(renderMessage(createTranslator('en'),receiptFailureMessage(err)!)).not.toBe(err.message)
 })
 it('retains the validation error class and stable notification reason',()=>{
  let source:unknown
  try{timeMinute('99:99')}catch(e){source=e}
  expect(errorCode(source)).toBe('invalid')
  const descriptor=notificationFailureMessage(source)!
  expect(descriptor.key).toBe('notifications.validation.timeFormat')
  expect(renderMessage(createTranslator('ru'),descriptor)).toBe((source as Error).message)
  expect(renderMessage(createTranslator('en'),descriptor)).toBe('Enter a time in HH:MM format.')
 })
})

describe('planning formatters',()=>{
 it('formats the same saved numbers and civil dates using explicit locale without altering quantities',()=>{
  expect(quantityText(1255,'g','ru')).toBe('1,255 г')
  expect(quantityText(1255,'g','en')).toBe('1.255 g')
  expect(unitLabel('pcs')).toBe('шт.')
  expect(unitLabel('pcs','en')).toBe('pcs')
  expect(fmt(125.25)).toBe('125,25')
  expect(displayDate('2026-12-29','en')).toBe(new Intl.DateTimeFormat('en',{weekday:'short',day:'numeric',month:'short',timeZone:'UTC'}).format(new Date('2026-12-29T00:00:00Z')))
  expect(amountInput('1,255')).toBe(1255)
  let failure:unknown
  try{amountInput('1,2555')}catch(e){failure=e}
  expect(planningFailureMessage(failure)?.key).toBe('directMeal.amountFormat')
 })
})
