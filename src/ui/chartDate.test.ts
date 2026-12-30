import {describe,expect,it} from 'vitest'
import {chartSpansYears,formatChartDate,formatChartDateRange,formatTableDate} from './chartDate'
describe('civil chart date presentation',()=>{
 it('keeps month inflection and an unambiguous year across New Year',()=>{
  expect(formatChartDate('2026-12-29')).toBe('29 декабря')
  expect(formatChartDate('2027-01-03')).toBe('3 января')
  expect(formatChartDate('2027-01-03',true)).toBe('3 января 2027')
  expect(formatTableDate('2026-12-29')).toBe('29.12.26')
  expect(formatTableDate('2027-01-03')).toBe('03.01.27')
  expect(chartSpansYears(['2026-12-29','2027-01-03'])).toBe(true)
  expect(formatChartDateRange('2026-12-29','2027-01-03')).toBe('29 декабря 2026 — 3 января 2027')
 })
 it('localizes English chart labels without changing canonical dates or compact tables',()=>{
  expect(formatChartDate('2027-01-03',false,'en')).toBe('January 3')
  expect(formatChartDate('2027-01-03',true,'en')).toBe('January 3, 2027')
  expect(formatChartDateRange('2026-12-29','2027-01-03','en')).toBe('December 29, 2026 — January 3, 2027')
  expect(formatTableDate('2027-01-03')).toBe('03.01.27')
 })
 it('does not reparse invalid, partial or non-daily category labels',()=>{
  for(const label of ['2026-02-30','2026-12','Неделя 1','01.01']){
   expect(formatChartDate(label)).toBe(label)
   expect(formatTableDate(label)).toBe(label)
  }
  expect(formatTableDate('2024-02-29')).toBe('29.02.24')
 })
})
