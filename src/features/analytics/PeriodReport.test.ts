import {createElement} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {describe,expect,it} from 'vitest'
import {buildPeriodSummary} from '../../domain/analytics/periodSummary'
import {ReportDescription} from './PeriodReport'
describe('period report accessible text',()=>{
 it('describes empty versus future records and complete-day denominators',()=>{
  const report=buildPeriodSummary([],'week','2026-12-28','2027-01-03','2026-12-30')
  const markup=renderToStaticMarkup(createElement(ReportDescription,{report,blocks:{nutrition:true,actions:true}}))
  expect(markup).toContain('0 из 3')
  expect(markup).toContain('Нет данных')
  expect(markup).toContain('Нет записей')
  expect(markup).toContain('Ещё не наступил')
  expect(markup).toContain('записей об употреблении')
  expect(markup).not.toContain('0 ккал')
 })
 it('omits selected blocks from readable representation',()=>{
  const report=buildPeriodSummary([],'week','2026-12-28','2027-01-03','2026-12-30')
  const markup=renderToStaticMarkup(createElement(ReportDescription,{report,blocks:{nutrition:false,actions:false}}))
  expect(markup).not.toContain('Калории')
  expect(markup).not.toContain('записей об употреблении')
  expect(markup).toContain('Дневник питания')
 })
})
