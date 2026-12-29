import {describe,it,expect} from 'vitest'
import {latestHistoryDay,operationLocalDate,operationsForDay} from './stockHistoryDate'

describe('local civil date of stock history',()=>{
 it('keeps midnight operations on separate civil days and preserves ledger order/read-only data',()=>{
  const before=new Date(2026,11,28,23,59,59).toISOString(),after=new Date(2026,11,29,0,0,0).toISOString(),later=new Date(2026,11,29,12,0,0).toISOString()
  const ops=[{id:'later',occurredAt:later},{id:'after',occurredAt:after},{id:'before',occurredAt:before}]
  const snapshot=structuredClone(ops)
  expect(operationLocalDate(before)).toBe('2026-12-28');expect(operationLocalDate(after)).toBe('2026-12-29')
  expect(operationsForDay(ops,'2026-12-29').map(x=>x.id)).toEqual(['later','after'])
  expect(operationsForDay(ops,'2026-12-28').map(x=>x.id)).toEqual(['before']);expect(operationsForDay(ops,'2026-12-27')).toEqual([])
  expect(latestHistoryDay(ops,'2026-12-28')).toBe('2026-12-29');expect(latestHistoryDay(ops,'2026-12-30')).toBe('2026-12-30')
  expect(operationLocalDate('invalid')).toBeUndefined();expect(ops).toEqual(snapshot)
 })
})
