import { describe, expect, it } from 'vitest'
import { calendarSpan, daysInMonth, shiftCalendarDate, shiftDay } from './calendar'
describe('calendar month, week and navigation',()=>{
  it('February leap year uses 29 days, nonleap 28, century exceptions correct',()=>{
    expect(daysInMonth(2024,2)).toBe(29);expect(daysInMonth(2023,2)).toBe(28);expect(daysInMonth(1900,2)).toBe(28);expect(daysInMonth(2000,2)).toBe(29)
    const leap=calendarSpan('2024-02-20'),ordinary=calendarSpan('2023-02-20')
    expect(leap.start).toBe('2024-02-01');expect(leap.end).toBe('2024-02-29');expect(leap.cells.filter(Boolean)).toHaveLength(29)
    expect(ordinary.end).toBe('2023-02-28');expect(ordinary.cells.filter(Boolean)).toHaveLength(28)
  })
  it('Monday first, Sunday last, actual month cells padded to whole weeks',()=>{
    const monday=calendarSpan('2026-06-15')
    expect(monday.cells[0]).toBe('2026-06-01');expect(monday.cells[29]).toBe('2026-06-30');expect(monday.cells.length).toBe(35)
    const sunday=calendarSpan('2026-03-10')
    expect(sunday.cells.slice(0,6)).toEqual(Array(6).fill(null));expect(sunday.cells[6]).toBe('2026-03-01')
    expect(sunday.cells.filter(Boolean)).toHaveLength(31);expect(sunday.cells.length).toBe(42)
    expect(calendarSpan('2021-02-15').cells).toHaveLength(28)
  })
  it('month navigation handles short months and year rollover, no 31-day drift',()=>{
    expect(shiftCalendarDate('2026-01-31','month',1)).toBe('2026-02-28')
    expect(shiftCalendarDate('2024-01-31','month',1)).toBe('2024-02-29')
    expect(shiftCalendarDate('2026-12-31','month',1)).toBe('2027-01-31')
    expect(shiftCalendarDate('2027-01-01','month',-1)).toBe('2026-12-01')
  })
  it('week remains Monday through Sunday across year transition',()=>{
    const week=calendarSpan('2027-01-01','week')
    expect(week.cells).toEqual(['2026-12-28','2026-12-29','2026-12-30','2026-12-31','2027-01-01','2027-01-02','2027-01-03'])
    expect(shiftCalendarDate('2026-12-28','week',1)).toBe('2027-01-04')
    expect(shiftDay('2026-12-31',1)).toBe('2027-01-01')
  })
})
