import {describe,expect,it} from 'vitest'
import {isDebitPending} from './readyFoodPending'

describe('ready food debit acknowledgement',()=>{
 it('does not acknowledge a different consumption, even when the displayed balance could match',()=>{
  expect(isDebitPending('eat-1',[{id:'eat-external'}])).toBe(true)
 })
 it('acknowledges the exact durable meal even if undo already committed before the first projection',()=>{
  const alreadyUndone={id:'eat-1',consumptionVoidedAt:'2026-12-29T10:00:00Z'}
  expect(isDebitPending('eat-1',[alreadyUndone])).toBe(false)
 })
 it('later external changes cannot re-arm an acknowledged operation once its latch is cleared',()=>{
  expect(isDebitPending('eat-1',[{id:'eat-1'}])).toBe(false)
  expect(isDebitPending(undefined,[{id:'eat-1'},{id:'other-credit'}])).toBe(false)
 })
})
