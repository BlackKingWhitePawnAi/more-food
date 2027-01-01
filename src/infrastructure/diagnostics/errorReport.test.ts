import {createTranslator} from '../../i18n/translate'
import {describe,expect,it,vi} from 'vitest'
import {createDiagnosticJournal,createDiagnosticTrace,DIAGNOSTIC_KEY,INCIDENT_KEY,INCIDENT_MAX_CHARS,INCIDENT_MAX_COUNT,INCIDENT_TTL_MS,DiagnosticRejection,DiagnosticFailure,captureDiagnosticError,journal,diagnose} from './journal'
import {buildErrorReport,errorReportMessage,localizeErrorReport,prepareErrorReport,SUPPORT_EMAIL,SUPPORT_AGREEMENT,SUPPORT_AGREEMENT_EMAIL_END} from './errorReport'
import {verifiedResourceResponse} from './resourceFetch'
import {diagnosticExportSchema} from './export-schema'
const hour=3600_000
function fixture(){
 let time=Date.parse('2026-01-02T12:00:00Z'),fail=false
 const values=new Map<string,string>()
 const store={get length(){return values.size},key:(index:number)=>[...values.keys()][index]??null,getItem:(key:string)=>values.get(key)??null,
  removeItem:(key:string)=>{values.delete(key)},setItem:(key:string,text:string)=>{if(fail)throw new DOMException('PRIVATE_SECRET','QuotaExceededError');values.set(key,text)}}
 const options={storage:()=>store,now:()=>time}
 return {values,store,options,now:()=>time,advance:(n:number)=>{time+=n},fail:(v:boolean)=>{fail=v},log:createDiagnosticJournal(options)}
}
describe('private incident snapshots',()=>{
 it('includes exact boundary, pending primary error and chronological unique rows; preserves original hour after reload/delay',()=>{
  const f=fixture()
  f.log.record('operation','resume','success');f.advance(1);f.log.record('operation','suspend','success')
  f.advance(hour-1);f.log.record('recipes','save','success');f.advance(1)
  const ref=f.log.record('scanner','lookupOff','error',1,'network',{context:{endpoint:'off-product',method:'GET',network:'error'}})!
  const raw=f.log.incident(ref.id) as {journal:{records:{action:string}[]}}
  expect(raw.journal.records.map(row=>row.action)).toEqual(['suspend','save','lookupOff'])
  const first=prepareErrorReport(ref,f.log,f.now)
  expect(first.available).toBe(true);expect(first.count).toBe(3)
  expect(first.text).toContain('lookupOff')
  expect(first.windowEnd).toBe(ref.at)
  f.advance(2*hour);f.log.record('operation','cancelRequest','success');f.log.export()
  const restored=createDiagnosticJournal(f.options),late=prepareErrorReport(ref,restored,f.now)
  expect(late.available).toBe(true);expect(late.windowEnd).toBe(first.windowEnd);expect(late.count).toBe(3)
  expect(late.text).not.toContain('cancelRequest')
  expect(prepareErrorReport(undefined,restored,f.now).count).toBe(1)
  expect(restored.latestIncident()).toEqual(ref)
 })
 it('deduplicates repeated exceptions and trace failures without suppressing terminal rows; filters business/abort',()=>{
  const f=fixture(),trace=createDiagnosticTrace(),error=new Error('PRIVATE_TOKEN'),listener=vi.fn()
  f.log.subscribeIncidents(listener)
  const ref=f.log.record('database','transaction','error',1,'storage_unavailable',{causeRef:error,trace})
  expect(f.log.record('stock','purchase','error',2,'storage_unavailable',{causeRef:error,trace})).toEqual(ref)
  expect(f.log.record('stock','purchase','error',3,'storage_unavailable',{trace})).toEqual(ref)
  f.log.record('stock','purchase','rejected',4,'INSUFFICIENT_STOCK')
  f.log.record('scanner','lookupOff','cancelled',1,'aborted')
  expect(listener).toHaveBeenCalledTimes(1)
  expect(f.log.export().records).toHaveLength(5)
  expect(f.log.incidentForError(error)).toEqual(ref)
 })
 it('retains provider attempt diagnostics but reports only unresolved map queries',()=>{
  const f=fixture(),listener=vi.fn()
  f.log.subscribeIncidents(listener)
  f.advance(1);f.log.record('map','search','error',1,'unavailable',{context:{provider:'privateCoffee',endpoint:'poi-search',httpStatus:504,cache:'miss',outcome:'failed',retryAfterSeconds:15}})
  f.advance(1);f.log.record('map','search','success',1,undefined,{context:{provider:'dresel',endpoint:'poi-search',httpStatus:200,cache:'miss'}})
  f.advance(1);f.log.record('map','search','error',1,'unavailable',{context:{provider:'privateCoffee',endpoint:'poi-search',httpStatus:503,cache:'hit',outcome:'partial'}})
  f.advance(1);f.log.record('map','search','error',1,'unavailable',{context:{provider:'privateCoffee',endpoint:'poi-search',httpStatus:429,cache:'miss',outcome:'failed'}})
  f.advance(1);f.log.record('map','search','error',1,'network',{context:{cache:'miss',outcome:'blocked',network:'offline'}})
  expect(listener).not.toHaveBeenCalled()
  f.advance(1);const incident=f.log.record('map','searchFinal','error',1,'unavailable',{context:{endpoint:'poi-search',cache:'miss',outcome:'failed'}})
  expect(incident).toBeDefined()
  expect(listener).toHaveBeenCalledTimes(1)
  const exported=f.log.export()
  expect(exported.records).toHaveLength(6)
  expect(exported.records.filter(row=>row.action==='search').map(row=>row.context?.httpStatus)).toEqual([504,200,503,429,undefined])
  expect(diagnosticExportSchema.safeParse(exported).success).toBe(true)
 })
 it('uses bounded memory on quota failure, reports limits, expires and clears across tabs without resurrecting pending data',()=>{
  const f=fixture();f.fail(true)
  f.log.record('operation','resume','success')
  const ref=f.log.record('database','open','error',1,'storage_unavailable')!
  const available=prepareErrorReport(ref,f.log,f.now)
  expect(available.available).toBe(true);expect(available.storageAvailable).toBe(false);expect(available.count).toBe(2)
  expect(available.text).not.toContain('PRIVATE_SECRET')
  f.fail(false)
  const second=createDiagnosticJournal(f.options)
  expect(second.clear()).toBe(true)
  expect(f.log.incident(ref.id)).toBeUndefined()
  expect(f.log.export().records).toEqual([])
  expect(prepareErrorReport(ref,f.log,f.now).available).toBe(false)
  const later=f.log.record('app','uncaughtError','error',1,'unknown')!
  f.advance(INCIDENT_TTL_MS)
  expect(f.log.incident(later.id)).toBeUndefined()
  expect([...f.values.keys()].some(key=>key.startsWith(INCIDENT_KEY))).toBe(false)
 })
 it('bounds snapshot size/count and retains primary after truncating older context',()=>{
  const f=fixture()
  for(let i=0;i<1100;i++){f.log.record('operation','resume','success',i);f.advance(1)}
  let latest
  for(let i=0;i<INCIDENT_MAX_COUNT+2;i++){f.advance(1);latest=f.log.record('app','uncaughtError','error',undefined,'unknown')!}
  const report=prepareErrorReport(latest,f.log,f.now)
  expect(report.available).toBe(true);expect(report.truncatedCount).toBeGreaterThan(0)
  expect(report.text).toContain(latest!.id)
  const persisted=[...f.values].filter(([key])=>key.startsWith(INCIDENT_KEY))
  expect(persisted.length).toBe(INCIDENT_MAX_COUNT)
  expect(persisted.every(([,text])=>text.length<=INCIDENT_MAX_CHARS)).toBe(true)
 })
 it('sanitizes injected rows, rejects spoofed persisted snapshots, and never places raw errors in TXT or mailto',()=>{
  const f=fixture()
  const ref=f.log.record('scanner','lookupOff','error',1,'network',{context:{endpoint:'off-product',method:'GET',network:'error'} as never})!
  const key=INCIDENT_KEY+ref.id,stored=JSON.parse(f.values.get(key)!)
  stored.journal.records[0].error.message='SECRET_RAW_MESSAGE'
  stored.journal.records[0].context.url='https://PRIVATE_URL/token'
  f.values.set(key,JSON.stringify(stored))
  const restored=createDiagnosticJournal(f.options),report=prepareErrorReport(ref,restored,f.now)
  expect(report.available).toBe(false);expect(report.text).toBeNull()
  const message=errorReportMessage(report,'Действие & тема?\r\nПривет')
  const url=new URL(message.mailto)
  expect(url.pathname).toBe(SUPPORT_EMAIL)
  expect([...url.searchParams.keys()]).toEqual(['subject','body'])
  expect(url.searchParams.get('body')).toContain('Действие & тема?')
  expect(url.searchParams.get('body')).not.toMatch(/SECRET|PRIVATE_URL/)
  expect(url.searchParams.get('body')).toContain('Диагностический отчёт недоступен')
  expect(message.subject).toBe('[More Food] Сообщение об ошибке — network')
  f.store.setItem(DIAGNOSTIC_KEY+'fake',JSON.stringify({timestamp:new Date(f.now()).toISOString(),category:'scanner',action:'lookupOff',version:'0.1.0',status:'error',eventId:crypto.randomUUID(),sessionId:crypto.randomUUID(),traceId:crypto.randomUUID(),spanId:crypto.randomUUID(),errorCode:'network',error:{message:'SECRET_RAW',type:'TypeError',stack:'SECRET_STACK'},context:{method:'GET',endpoint:'https://PRIVATE_URL',httpStatus:503,headers:'SECRET_HEADERS'}}))
  const manual=prepareErrorReport(undefined,restored,f.now)
  expect(manual.available).toBe(true)
  expect(manual.text).not.toMatch(/SECRET|PRIVATE_URL/)
  expect(manual.text).toContain('503')
 })
 it('empty manual report is honest, UTF-8 text and filename, no journal content in mailto',()=>{
  const f=fixture(),report=prepareErrorReport(undefined,f.log,f.now)
  expect(report.available).toBe(true);expect(report.count).toBe(0)
  expect(report.filename).toBe('more-food-error-2026-01-02T12-00-00Z.txt')
  expect(new TextDecoder().decode(new TextEncoder().encode(report.text!))).toContain('нет доступных событий')
  const message=errorReportMessage(report)
  expect(message.body).toContain('Пожалуйста, прикрепите скачанный файл')
  expect(message.body).not.toContain('schemaVersion')
  const original=report.text
  const english=errorReportMessage(report,'Private original & text','en'),url=new URL(english.mailto)
  expect(english.subject).toBe('[More Food] Error report — manual inquiry')
  expect(url.pathname).toBe(SUPPORT_EMAIL)
  expect([...url.searchParams.keys()]).toEqual(['subject','body'])
  expect(url.searchParams.get('body')).toContain('Private original & text')
  expect(english.body).toContain('Please attach the downloaded file')
  expect(english.body).not.toContain('schemaVersion')
  expect(report.text).toBe(original)
  expect(diagnosticExportSchema.safeParse(f.log.export()).success).toBe(true)
  expect(buildErrorReport({arbitrary:'SECRET'},new Date(f.now()).toISOString()).available).toBe(false)
 })
})
describe('logger incident entry points',()=>{
 it('classifies fetch rejection, HTTP 503, timeout and cancellation with no raw URL/payload',async()=>{
  journal.clear()
  await expect(verifiedResourceResponse('recipes','loadStarter','starter-recipes',async()=>{throw new TypeError('SECRET_URL https://private.test/token')},'Не удалось загрузить')).rejects.toBeInstanceOf(DiagnosticFailure)
  const first=journal.latestIncident()!
  expect(first.code).toBe('network')
  await expect(verifiedResourceResponse('recipes','loadStarter','starter-recipes',async()=>new Response('SECRET_RESPONSE',{status:503}),'Ошибка')).rejects.toThrow()
  expect(journal.export().records.some(row=>row.context?.httpStatus===503)).toBe(true)
  await expect(verifiedResourceResponse('recipes','loadStarter','starter-recipes',async()=>{throw new DOMException('SECRET_TIMEOUT','TimeoutError')},'Ошибка')).rejects.toThrow()
  const count=journal.export().records.filter(row=>row.status==='error').length
  await expect(verifiedResourceResponse('recipes','loadStarter','starter-recipes',async()=>{throw new DOMException('PRIVATE_ABORT','AbortError')},'Ошибка')).rejects.toThrow()
  expect(journal.export().records.filter(row=>row.status==='error')).toHaveLength(count)
  expect(prepareErrorReport(first).text).not.toMatch(/SECRET|PRIVATE_ABORT|private.test/)
 })
 it('global and handled same error dedupe, expected validation/abort not incidents',async()=>{
  journal.clear()
  const secret=new TypeError('SECRET_MESSAGE')
  await expect(diagnose('database','open',()=>{throw secret})).rejects.toBe(secret)
  const primary=journal.incidentForError(secret)
  expect(primary).toBeDefined()
  expect(captureDiagnosticError('uncaughtError',secret)).toEqual(primary)
  expect(captureDiagnosticError('boundaryError',secret)).toEqual(primary)
  expect(captureDiagnosticError('unhandledRejection',new DOMException('PRIVATE_ABORT','AbortError'))).toBeUndefined()
  expect(captureDiagnosticError('uncaughtError',new DiagnosticRejection('invalid','SECRET_VALIDATION'))).toBeUndefined()
  expect(journal.export().records.filter(row=>row.status==='error')).toHaveLength(1)
  expect(prepareErrorReport(primary).text).not.toMatch(/SECRET|PRIVATE/)
 })
})

it('localizes only the frozen safe report presentation and preserves Russian agreement and structured data',()=>{
 const f=fixture(),ref=f.log.record('scanner','lookupOff','error',1,'network')!
 const report=prepareErrorReport(ref,f.log,f.now),english=localizeErrorReport(report,'en')
 expect(report.available).toBe(true)
 expect(report.text).toContain('More Food — диагностический отчёт (формат 1)\nСформирован (UTC): ')
 expect(english.text).toContain('More Food — diagnostic report (format 1)\nGenerated (UTC): ')
 expect(report.description).toBe('Сетевой сбой')
 expect(english.description).toBe('Network error')
 expect(english.filename).toBe(report.filename)
 const structured=(value:string)=>JSON.parse(value.slice(value.indexOf('{\n')))
 expect(structured(english.text!)).toEqual(structured(report.text!))
 expect(localizeErrorReport(english,'ru')).toEqual(report)
 expect(createTranslator('ru')('diagnostics.supportAgreement')).toBe(SUPPORT_AGREEMENT)
 expect(createTranslator('ru')('diagnostics.supportAgreementEnd')).toBe(SUPPORT_AGREEMENT_EMAIL_END)
})
