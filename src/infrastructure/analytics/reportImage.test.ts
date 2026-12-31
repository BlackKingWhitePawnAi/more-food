import {describe,expect,it,vi} from 'vitest'
import {buildPeriodSummary} from '../../domain/analytics/periodSummary'
import {createReportSvg,reportSvgUrl,shareReport} from './reportImage'
const report=buildPeriodSummary([],'week','2026-12-28','2027-01-03','2026-12-30')
describe('report rendering and native share contract',()=>{
 it('renders local artboard with the original logo, explicit empty category and date cutoff',()=>{
  const svg=createReportSvg(report,{nutrition:true,actions:true})
  expect(svg).toContain('width="1080" height="1920"')
  expect(svg).toContain('More Food')
  expect(svg).toContain('fill="#f3e7d0"')
  expect(svg).toContain('url(#glass-shadow)')
  expect(svg).toContain('stop-opacity=".72"')
  expect(svg).toContain('M17 29c0 12 7 19 15 19') // exact asset path
  expect(svg).toContain('Период ещё продолжается')
  expect(svg).toContain('Нет данных')
  expect(svg).not.toContain('0 ккал</text>')
  expect(svg).not.toContain('<image')
  expect(decodeURIComponent(reportSvgUrl(svg).split(',')[1]!)).toBe(svg)
 })
 it('excludes nutrition and actions without leaking values into SVG',()=>{
  const svg=createReportSvg(report,{nutrition:false,actions:false})
  expect(svg).not.toContain('В среднем за день')
  expect(svg).not.toContain('Калории по дням')
  expect(svg).not.toContain('Действия за период')
  expect(svg).toContain('Дневник питания')
 })
 it('calls file sharing only with a supported file; distinguishes cancellation from failure',async()=>{
  const file=new File(['test'],'test.png',{type:'image/png'}),share=vi.fn().mockResolvedValue(undefined),canShare=vi.fn().mockReturnValue(false)
  vi.stubGlobal('navigator',{share,canShare})
  try{
   expect(await shareReport(file)).toBe('unsupported')
   expect(share).not.toHaveBeenCalled()
   canShare.mockReturnValue(true)
   expect(await shareReport(file)).toBe('shared')
   expect(share).toHaveBeenCalledWith({files:[file]})
   share.mockRejectedValueOnce(new DOMException('Cancel','AbortError'))
   expect(await shareReport(file)).toBe('cancelled')
   share.mockRejectedValueOnce(new DOMException('Denied','NotAllowedError'))
   await expect(shareReport(file)).rejects.toThrow('Denied')
  }finally{vi.unstubAllGlobals()}
 })
})
