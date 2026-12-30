import {describe,expect,it} from 'vitest'
import {protectMessage,restoreMessage} from './protection'
describe('strict local machine dictionary transport',()=>{
 it('preserves original technical tokens and permits sentence reordering',()=>{
  const message=protectMessage('Recipe {name}: 120 g, USDA, https://example.test/info <strong>help</strong>')
  expect(message.tokens).toEqual(['{name}','120 g','USDA','https://example.test/info','<strong>','</strong>'])
  expect(restoreMessage(message,'⟦MF_1⟧ — ⟦MF_0⟧, ⟦MF_2⟧, ⟦MF_3⟧ ⟦MF_4⟧help⟦MF_5⟧')).toBe('120 g — {name}, USDA, https://example.test/info <strong>help</strong>')
 })
 it('rejects omitted, duplicated, malformed, invented and unsafe tokens',()=>{
  const message=protectMessage('Recipe {name}: 120 g')
  for(const invalid of ['','⟦MF_0⟧','⟦MF_0⟧ ⟦MF_0⟧ ⟦MF_1⟧','⟦MF_0⟧ ⟦MF_1⟧ ⟦MF_2⟧','⟦MF_00⟧ ⟦MF_1⟧','⟦MF_0⟧ ⟦MF_1⟧ <img>','⟦MF_0⟧ ⟦MF_1⟧ {private}','⟦MF_0⟧ ⟦MF_1⟧ 999','⟦MF_0⟧ ⟦MF_1⟧ https://bad.test/','⟦MF_0⟧ ⟦MF_1⟧ ⟦MF_broken⟧'])expect(restoreMessage(message,invalid)).toBeUndefined()
  expect(()=>protectMessage('Original ⟦MF_0⟧')).toThrow()
  const markup=protectMessage('<strong>safe</strong>')
  expect(restoreMessage(markup,'⟦MF_1⟧ safe ⟦MF_0⟧')).toBeUndefined()
 })
})
