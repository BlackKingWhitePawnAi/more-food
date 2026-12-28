import {describe,it,expect} from 'vitest'
import {foodLabels,candidatesFromLogits,candidatesFromDetections} from './labels'
describe('Food-101 experimental ranking',()=>{
 it('uses 101 alphabetically ordered unique classes, rejects flat logits, translates all accepted labels',()=>{
  expect(foodLabels).toHaveLength(101)
  expect(new Set(foodLabels).size).toBe(101)
  expect([...foodLabels].sort()).toEqual(foodLabels)
  expect(candidatesFromLogits(Array(101).fill(1e-9))).toEqual([])
  for(const id of foodLabels){
   const logits=Array(101).fill(0);logits[foodLabels.indexOf(id)]=10
   const result=candidatesFromLogits(logits)
   expect(result[0]?.id).toBe(id)
   expect(result[0]?.label).toMatch(/[А-Яа-яЁё]/)
  }
  const logits=Array(101).fill(0);logits[foodLabels.indexOf('pizza')]=8;logits[foodLabels.indexOf('waffles')]=5
  expect(candidatesFromLogits(logits)[0]?.id).toBe('pizza')
 })
 it('rejects wrong shape / nonfinite outputs and ambiguous rankings',()=>{
  expect(()=>candidatesFromLogits([1,2])).toThrow()
  expect(()=>candidatesFromLogits(Array(101).fill(NaN))).toThrow()
  const logits=Array(101).fill(0);logits[0]=10;logits[1]=10
  expect(candidatesFromLogits(logits)).toEqual([])
 })
})
describe('COCO product detection',()=>{
 it('recognizes an apple category, ignores containers and low-scored alternatives (synthetic scores)',()=>{
   expect(candidatesFromDetections([
    {classId:53,score:.82,box:[.3,.2,.6,.75]},
    {classId:47,score:.79,box:[0,.3,.25,.7]},
    {classId:55,score:.52,box:[.3,.2,.6,.75]},
   ])).toEqual([{id:'apple',label:'Яблоко',score:.82}])
 })
 it('returns unknown for unsupported classes, low score and invalid empty/tiny boxes',()=>{
   expect(candidatesFromDetections([])).toEqual([])
   expect(candidatesFromDetections([{classId:1,score:.99,box:[.1,.1,.9,.9]},{classId:52,score:.4,box:[.1,.1,.9,.9]},{classId:53,score:.99,box:[.5,.5,.5,.5]},{classId:53,score:.99,box:[0,0,.05,.05]}])).toEqual([])
 })
 it('suppresses overlapping alternative classes, deduplicates repeated food class and retains separate boxes',()=>{
   expect(candidatesFromDetections([
    {classId:53,score:.85,box:[.1,.1,.4,.4]},
    {classId:55,score:.8,box:[.11,.11,.39,.39]},
    {classId:53,score:.77,box:[.5,.5,.8,.8]},
    {classId:52,score:.73,box:[.1,.6,.4,.9]},
   ]).map(c=>c.id)).toEqual(['apple','banana'])
 })
 it('rejects wrong structure, out of range score and nonfinite data',()=>{
  expect(()=>candidatesFromDetections({})).toThrow()
  expect(()=>candidatesFromDetections([{classId:53,score:1.1,box:[0,0,1,1]}])).toThrow()
  expect(()=>candidatesFromDetections([{classId:53,score:.9,box:[0,NaN,1,1]}])).toThrow()
 })
})
