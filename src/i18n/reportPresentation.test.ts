import {expect,it} from 'vitest'
import {reportPresentation} from './reportPresentation'
it('uses one localized report presentation without changing civil dates or plural counts',()=>{
 const range={start:'2026-12-28',end:'2027-01-03'}
 const en=reportPresentation('en'),ru=reportPresentation('ru')
 expect(en.title('week')).toBe('Week summary')
 expect(ru.title('week')).toBe('Итоги недели')
 expect(en.period(range)).toContain('December')
 expect(en.period(range)).toContain('January')
 expect(en.title('90')).toBe('90-day summary')
 expect(ru.title('custom')).toBe('Итоги периода')
 expect(ru.period(range)).toContain('декабря')
 expect(ru.period(range)).toContain('января')
 expect(en.days(2)).toBe('2 days')
 expect(ru.days(2)).toBe('2 дня')
 expect(ru.pluralWord('consumption',5)).toBe('записей об употреблении')
 expect(range).toEqual({start:'2026-12-28',end:'2027-01-03'})
})
