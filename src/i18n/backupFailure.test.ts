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
  expect(backupFailureMessage(new Error('raw original'),'raw')).toBe('raw original')
 })
})
