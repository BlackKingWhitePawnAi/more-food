import {readReceiptBackup} from '../infrastructure/backup/receiptBackup'
import {readShareTransfers} from '../infrastructure/backup/shareBackup'
import {readNotificationBackup} from '../infrastructure/backup/notificationBackup'
import {NOTIFICATION_TYPES} from '../domain/notifications'
import {describe,expect,it} from 'vitest'
import {BackupError,exactKeys,readBackupEnvelope} from '../infrastructure/backup/format'
import {backupFailureMessage} from './backupFailure'
import {createTranslator} from './translate'
import {renderMessage} from './message'
describe('backup failure identity',()=>{
 it('preserves raw field paths and legacy validation errors while translating the context',()=>{
  let error:unknown
  try{exactKeys({original_field:1},[],'tables.rows[0]')}catch(cause){error=cause}
  expect(error).toBeInstanceOf(BackupError)
  expect((error as Error).message).toBe('tables.rows[0]: неизвестное поле original_field.')
  const descriptor=backupFailureMessage(error,'file')
  expect(renderMessage(createTranslator('en'),descriptor)).toBe('File not accepted: tables.rows[0]: unknown field original_field. App data has not changed.')
  expect(renderMessage(createTranslator('ru'),descriptor)).toContain('Данные приложения не изменены.')
  expect(()=>readBackupEnvelope('{not JSON')).toThrow(BackupError)
  const unexpected=new Error('raw original')
  expect(unexpected.message).toBe('raw original')
  expect(renderMessage(createTranslator('en'),backupFailureMessage(unexpected,'raw'))).not.toContain('raw original')
 })
 it('retains typed details through wrapped notification validation and QR backup validation',()=>{
  const perType=Object.fromEntries(NOTIFICATION_TYPES.map(type=>[type,{enabled:true,time:'09:00'}]))
  let reason:unknown
  try{readNotificationBackup({notifications:[],notificationSettings:[{id:'notifications',enabled:'invalid',systemEnabled:true,perType}]})}catch(e){reason=e}
  expect((reason as BackupError).details).toEqual({kind:'bool',path:'enabled'})
  expect(renderMessage(createTranslator('en'),backupFailureMessage(reason))).toBe('enabled: expected a boolean.')
  try{readShareTransfers([{id:'test',envelope:{},direction:'incoming'}])}catch(e){reason=e}
  expect((reason as BackupError).details).toEqual({kind:'shareSnapshot'})
  expect(renderMessage(createTranslator('ru'),backupFailureMessage(reason))).toBe('Передача QR: некорректный снимок.')
 })
 it('localizes real receipt backup validation without exposing imported data',()=>{
  let error:unknown
  try{readReceiptBackup([{id:'private',receiptId:'bad',itemId:'bad',lotId:'bad'}],[],[],new Map(),[])}catch(cause){error=cause}
  expect(error).toBeInstanceOf(BackupError)
  expect((error as BackupError).details).toEqual({kind:'receiptImportInvalid',path:'receiptImports[0]'})
  const descriptor=backupFailureMessage(error,'file')
  expect(renderMessage(createTranslator('en'),descriptor)).toBe('File not accepted: receiptImports[0]: Invalid receipt import record. App data has not changed.')
  expect(renderMessage(createTranslator('ru'),descriptor)).toBe('Файл не принят: receiptImports[0]: некорректная запись импорта чека. Данные приложения не изменены.')
  expect(renderMessage(createTranslator('en'),descriptor)).not.toContain('private')
 })

})
