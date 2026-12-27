import { expect, it } from 'vitest'
import { formatSourceDate, groupFieldSources } from './provenanceDisplay'

it('groups every explicitly attributed field once in stable order, not legacy guesses',()=>{
  expect(groupFieldSources({carbsG:'manual',proteinG:'off',name:'manual',basis:'off',brand:'label',package:'off',composition:'label',kcal:'off',fatG:'label'})).toEqual({
    off:['package','basis','kcal','proteinG'],label:['brand','composition','fatG'],manual:['name','carbsG']
  })
  expect(groupFieldSources()).toEqual({off:[],label:[],manual:[]})
  expect(groupFieldSources({name:'manual'})).toEqual({off:[],label:[],manual:['name']})
})
it('formats a valid source date for Russian display without mutating its ISO value',()=>{
  const iso='2026-12-27T15:05:13.000Z'
  expect(formatSourceDate(iso)).toBe(new Date(iso).toLocaleDateString('ru-RU',{dateStyle:'medium'}))
  expect(formatSourceDate(iso)).not.toContain('T15:')
  expect(formatSourceDate('invalid')).toBeUndefined()
  expect(formatSourceDate()).toBeUndefined()
})
