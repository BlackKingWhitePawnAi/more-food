import {describe,expect,it} from 'vitest'
import {ShareError} from '../domain/sharing/codec'
import {shareFailureMessage} from './shareFailure'
import {createTranslator} from './translate'
import {renderMessage} from './message'
describe('QR failure presentation',()=>{
 it('retains technical field and legacy Error while translating the scan context',()=>{
  const error=new ShareError('Некорректные данные QR: payload.id',{reason:'invalidField',field:'payload.id'})
  expect(error.name).toBe('ShareError')
  expect(error.message).toBe('Некорректные данные QR: payload.id')
  const descriptor=shareFailureMessage(error,'scan')!
  expect(renderMessage(createTranslator('en'),descriptor)).toBe('MoreFood transfer error: Invalid QR data: payload.id')
  expect(renderMessage(createTranslator('ru'),descriptor)).toBe('Ошибка передачи MoreFood: Некорректные данные QR: payload.id')
  expect(shareFailureMessage(new Error('unknown original'))).toBeUndefined()
 })
})
