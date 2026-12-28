import {describe,it,expect} from 'vitest'
import {foodLabels,candidatesFromLogits} from './labels'
describe('Food-101 experimental ranking',()=>{
 it('uses 101 alphabetically ordered unique classes and returns only top three',()=>{
  expect(foodLabels).toHaveLength(101)
  expect(new Set(foodLabels).size).toBe(101)
  expect([...foodLabels].sort()).toEqual(foodLabels)
  const logits=Array(101).fill(0);logits[foodLabels.indexOf('pizza')]=8;logits[foodLabels.indexOf('waffles')]=5
  expect(candidatesFromLogits(logits)).toHaveLength(3)
  expect(candidatesFromLogits(logits)[0]?.id).toBe('pizza')
 })
 it('rejects wrong shape / nonfinite outputs',()=>{
  expect(()=>candidatesFromLogits([1,2])).toThrow()
  expect(()=>candidatesFromLogits(Array(101).fill(NaN))).toThrow()
 })
})
