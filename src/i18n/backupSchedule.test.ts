import {expect,it} from 'vitest'
import {formatBackupScheduleDateTime} from './backupSchedule'

it('preserves Russian backup schedule dates with the established separator and civil time',()=>{
 expect(formatBackupScheduleDateTime('ru','2026-12-29','09:30')).toBe('29.12.2026 · 09:30')
 expect(formatBackupScheduleDateTime('ru','2026-12-30','09:30')).toBe('30.12.2026 · 09:30')
 expect(formatBackupScheduleDateTime('ru','2026-12-31','00:05')).toBe('31.12.2026 · 00:05')
})
it('uses the English locale combined date-time layout without shifting civil time',()=>{
 const options={timeZone:'UTC',day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit'} as const
 expect(formatBackupScheduleDateTime('en','2026-12-29','09:30')).toBe(new Date('2026-12-29T09:30:00Z').toLocaleString('en',options))
})
