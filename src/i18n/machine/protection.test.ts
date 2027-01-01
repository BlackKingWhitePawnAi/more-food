import {describe,expect,it} from 'vitest'
import {protectMessage,restoreMessage} from './protection'
import {en} from '../en'
describe('strict local machine dictionary transport',()=>{
 it('preserves original technical tokens and permits sentence reordering',()=>{
  const message=protectMessage('Recipe {name}: 120 g, USDA, https://example.test/info <strong>help</strong>')
  expect(message.tokens).toEqual(['{name}','120 g','USDA','https://example.test/info','<strong>','</strong>'])
  expect(restoreMessage(message,'⟦MF_1⟧ — ⟦MF_0⟧, ⟦MF_2⟧, ⟦MF_3⟧ ⟦MF_4⟧help⟦MF_5⟧')).toBe('120 g — {name}, USDA, https://example.test/info <strong>help</strong>')
 })
 it('preserves lowercase technical codes and versions; rejects invented versions or digits',()=>{
  const original='Backup v16 requires base64 data and journal v2.'
  const protectedValue=protectMessage(original)
  expect(protectedValue.tokens).toEqual(['v16','base64','v2'])
  expect(restoreMessage(protectedValue,protectedValue.input)).toBe(original)
  expect(restoreMessage(protectedValue,protectedValue.input+' v17')).toBeUndefined()
 })
 it('rejects raw duplicate technical tokens, Unicode digits or case-obscured URLs',()=>{
  const original='USDA 120 g'
  const protectedValue=protectMessage(original)
  for(const injected of [' USDA',' ١٢',' HTTPS://bad.example/'])expect(restoreMessage(protectedValue,protectedValue.input+injected)).toBeUndefined()
  const explicit='Original ١٢ and HTTPS://EXAMPLE.TEST/help'
  const originalProtected=protectMessage(explicit)
  expect(restoreMessage(originalProtected,originalProtected.input)).toBe(explicit)
 })
 it('preserves signs, ranges, fractions and comparisons as source tokens; rejects invented sign',()=>{
  const original='Change: -5 g, −2 ml, +1/2 g, 10–20 g, ≤ 100 g and -{count}'
  const protectedValue=protectMessage(original)
  expect(protectedValue.tokens).toEqual(['-5 g','−2 ml','+1/2 g','10–20 g','≤ 100 g','-{count}'])
  expect(restoreMessage(protectedValue,protectedValue.input)).toBe(original)
  for(const invented of ['-','−','+','≤'])expect(restoreMessage(protectedValue,protectedValue.input.replace('⟦MF_0⟧',invented+'⟦MF_0⟧'))).toBeUndefined()
 })
 it('roundtrips every canonical string through a synthetic identity transport',()=>{
  const failures=Object.entries(en).flatMap(([key,value])=>{
   if(typeof value!=='string')return []
   const protectedValue=protectMessage(value)
   return restoreMessage(protectedValue,protectedValue.input)===value?[]:[{key,value,input:protectedValue.input}]
  })
  expect(failures).toEqual([])
 })
 it('rejects omitted, duplicated, malformed, invented and unsafe tokens',()=>{
  const message=protectMessage('Recipe {name}: 120 g')
  for(const invalid of ['','⟦MF_0⟧','⟦MF_0⟧ ⟦MF_0⟧ ⟦MF_1⟧','⟦MF_0⟧ ⟦MF_1⟧ ⟦MF_2⟧','⟦MF_00⟧ ⟦MF_1⟧','⟦MF_0⟧ ⟦MF_1⟧ <img>','⟦MF_0⟧ ⟦MF_1⟧ {private}','⟦MF_0⟧ ⟦MF_1⟧ 999','⟦MF_0⟧ ⟦MF_1⟧ https://bad.test/','⟦MF_0⟧ ⟦MF_1⟧ ⟦MF_broken⟧'])expect(restoreMessage(message,invalid)).toBeUndefined()
  expect(()=>protectMessage('Original ⟦MF_0⟧')).toThrow()
  const markup=protectMessage('<strong>safe</strong>')
  expect(restoreMessage(markup,'⟦MF_1⟧ safe ⟦MF_0⟧')).toBeUndefined()
 })
})
