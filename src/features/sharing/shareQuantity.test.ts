import {describe,expect,it} from 'vitest'
import {formatShareAmount,initialShareAmount,parseShareAmount} from './shareQuantity'
describe('QR stock slider integer ticks',()=>{
 it.each([0,1,999,1000,15500,230001,Number.MAX_SAFE_INTEGER])('roundtrips %i exactly in thousandths',value=>{
  expect(parseShareAmount(formatShareAmount(value,true),true)).toBe(value)
 })
 it('accepts three decimal places and comma without floating-point rounding',()=>{
  expect(parseShareAmount('15,501',true)).toBe(15501)
  expect(parseShareAmount('.5',true)).toBe(500)
  expect(parseShareAmount('0.0001',true)).toBeNaN()
  expect(parseShareAmount('9007199254740.992',true)).toBeNaN()
  expect(parseShareAmount('-1',true)).toBeNaN()
  expect(parseShareAmount('',true)).toBeNaN()
  expect(parseShareAmount('1.5',false)).toBeNaN()
  expect(parseShareAmount('2',false)).toBe(2)
 })
 it('starts conservatively with one unit or the exact available fraction',()=>{
  expect(initialShareAmount(230000,true)).toBe('1')
  expect(initialShareAmount(125,true)).toBe('0.125')
  expect(initialShareAmount(0,true)).toBe('0')
  expect(initialShareAmount(12,false)).toBe('1')
  expect(initialShareAmount(0,false)).toBe('0')
 })
})
