import {describe,expect,it} from 'vitest'
import {foodLabels} from '../../infrastructure/vision/labels'
import {visionCandidateName} from './vision'
describe('vision source label projection',()=>{
 it('retains class identity and original Russian output',()=>{
  const candidate={id:'apple_pie',label:'Яблочный пирог'}
  expect(visionCandidateName(candidate,'en')).toBe('Apple pie')
  expect(visionCandidateName(candidate,'ru')).toBe(candidate.label)
  expect(candidate).toEqual({id:'apple_pie',label:'Яблочный пирог'})
  expect(visionCandidateName({id:'external',label:'Original text'},'en')).toBe('Original text')
  expect(foodLabels.every(id=>visionCandidateName({id,label:'Original'},'en')!=='Original')).toBe(true)
 })
})
