import {describe,expect,it} from 'vitest'
import {ShareError} from '../domain/sharing/codec'
import {validateShareEnvelope} from '../domain/sharing/schema'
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
 it('localizes a real schema field while retaining its legacy error text and reason',()=>{
  let error:unknown
  try{validateShareEnvelope({schemaVersion:999})}catch(cause){error=cause}
  expect(error).toBeInstanceOf(ShareError)
  expect((error as ShareError).message).toBe('Некорректные данные QR: версия или ID')
  expect((error as ShareError).details).toEqual({reason:'invalidField',field:'версия или ID',fieldCode:'versionOrId'})
  const descriptor=shareFailureMessage(error,'scan')!
  expect(renderMessage(createTranslator('en'),descriptor)).toBe('MoreFood transfer error: Invalid QR data: version or ID')
  expect(renderMessage(createTranslator('ru'),descriptor)).toBe('Ошибка передачи MoreFood: Некорректные данные QR: версия или ID')
 })

 it('does not expose arbitrary QR encoder detail even from a legacy typed error',()=>{
  const error=new ShareError('Не удалось сформировать QR: private content',{reason:'qrGeneration',field:'private content'})
  expect(error.message).toContain('private content')
  const raw=shareFailureMessage(error)!
  const scan=shareFailureMessage(error,'scan')!
  expect(raw).toEqual({key:'share.failure.raw.qrGenerationSafe'})
  expect(scan).toEqual({key:'share.failure.scan.qrGenerationSafe'})
  expect(renderMessage(createTranslator('en'),raw)).toBe('Could not generate QR.')
  expect(renderMessage(createTranslator('ru'),scan)).toBe('Ошибка передачи MoreFood: Не удалось сформировать QR.')
 })

})
