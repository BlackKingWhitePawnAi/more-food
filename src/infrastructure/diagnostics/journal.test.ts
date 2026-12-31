import {APP_VERSION} from '../../app/appVersion'
import sample from '../../../docs/diagnostics-v2.sample.json'
import {diagnosticExportSchema} from './export-schema'
import {describe,it,expect,vi} from 'vitest'
import 'fake-indexeddb/auto'
import Dexie from 'dexie'
import {createDiagnosticJournal,createDiagnosticTrace,DIAGNOSTIC_KEY,LEGACY_DIAGNOSTIC_KEY,DIAGNOSTIC_WINDOW_MS,DIAGNOSTIC_MAX_RECORDS,DIAGNOSTIC_MAX_BYTES,diagnose,journal,beginDiagnostic,DiagnosticRejection,captureDiagnosticError,setDiagnosticWorker} from './journal'
import {diagnoseMutation} from './mutation'
function fixture(){
 let time=Date.parse('2026-01-02T12:00:00Z'),fail=false
 const values=new Map<string,string>()
 const store={
  get length(){return values.size},
  key:(index:number)=>[...values.keys()][index]??null,
  getItem:(key:string)=>values.get(key)??null,
  removeItem:(key:string)=>{values.delete(key)},
  setItem:(key:string,text:string)=>{if(fail)throw new DOMException('sensitive PATH','QuotaExceededError');values.set(key,text)}
 }
 const options={storage:()=>store,now:()=>time}
 return {options,store,values,advance:(ms:number)=>{time+=ms},setFail:(x:boolean)=>{fail=x},log:createDiagnosticJournal(options)}
}
describe('diagnostic journal v2',()=>{
 it('separates current release SemVer, worker fingerprint, pending release and old worker replies',()=>{
  const f=fixture(),fingerprint='a'.repeat(24),sha='b'.repeat(40)
  try{
   setDiagnosticWorker('active',{version:fingerprint,gitCommitSha:sha,appVersion:APP_VERSION})
   setDiagnosticWorker('available',{version:'c'.repeat(24),appVersion:'0.3.0'})
   f.log.record('operation','resume','success')
   const result=f.log.export()
   expect(result.app.appVersion).toBe(APP_VERSION)
   expect(result.records[0]?.version).toBe(APP_VERSION)
   expect(result.runtime.serviceWorker).toMatchObject({activeVersion:fingerprint,activeBuildSha:sha,activeAppVersion:APP_VERSION,availableVersion:'c'.repeat(24),availableAppVersion:'0.3.0'})
   expect(diagnosticExportSchema.safeParse(result).success).toBe(true)
   setDiagnosticWorker('active',{version:fingerprint,gitCommitSha:sha})
   setDiagnosticWorker('available',{version:'c'.repeat(24),appVersion:'private content'})
   expect(f.log.export().runtime.serviceWorker).toMatchObject({activeVersion:fingerprint,activeAppVersion:null,availableAppVersion:null})
  }finally{setDiagnosticWorker('active',null);setDiagnosticWorker('available',null)}
 })
 it('validates the documented synthetic complete export',()=>{expect(diagnosticExportSchema.safeParse(sample).success).toBe(true)})
 it('batches hot-path appends without reading the whole store in basic and performance mode',()=>{
  for(const mode of ['basic','performance'] as const){
   const f=fixture();f.log.setMode(mode);const read=vi.spyOn(f.store,'key'),start=performance.now()
   for(let i=0;i<500;i++)f.log.record('scanner','inference','success',7,undefined,{context:{processedFrames:1,inferenceMs:7}})
   const enqueueMs=performance.now()-start
   expect(read).not.toHaveBeenCalled()
   const result=f.log.export()
   expect(result.records).toHaveLength(mode==='basic'?0:500)
   console.log('synthetic logger enqueue',mode,Math.round(enqueueMs*100)/100,'ms / 500 calls; no storage snapshot in hot path')
  }
 })

 it('defaults to 24 hours, supports 1 h / 7 days, restores after restart, and prunes at retention boundary',()=>{
  const f=fixture()
  f.log.record('catalogue','saveProduct','success',4)
  f.advance(1);f.log.record('map','search','error',50,'network')
  expect(f.log.export().records).toHaveLength(2)
  f.advance(25*3600_000);const reloaded=createDiagnosticJournal(f.options)
  expect(reloaded.export().records).toEqual([])
  expect(reloaded.export(1).records).toEqual([])
  expect(reloaded.export(168).records).toHaveLength(2)
  f.advance(DIAGNOSTIC_WINDOW_MS-25*3600_000-1)
  expect(reloaded.export(168).records).toEqual([expect.objectContaining({category:'map',action:'search',errorCode:'network',durationMs:50})])
  f.advance(1);expect(reloaded.export(168).records).toEqual([])
 })
 it('bounds records and serialized bytes while reporting eviction, both storage and fallback',()=>{
  const f=fixture()
  const start=Date.parse('2026-01-02T12:00:00Z')
  for(let i=0;i<DIAGNOSTIC_MAX_RECORDS+5;i++)f.store.setItem(LEGACY_DIAGNOSTIC_KEY+'cap-'+i,JSON.stringify({timestamp:new Date(start+i).toISOString(),category:'operation',action:'resume',status:'success',version:'0.1.0',durationMs:i}))
  f.advance(DIAGNOSTIC_MAX_RECORDS+5)
  f.log.record('operation','resume','success',DIAGNOSTIC_MAX_RECORDS+5)
  const {records,bounds}=f.log.export()
  expect(records.length).toBeLessThanOrEqual(DIAGNOSTIC_MAX_RECORDS)
  expect(records[0]!.durationMs).toBeGreaterThanOrEqual(6)
  expect(records.at(-1)?.durationMs).toBe(DIAGNOSTIC_MAX_RECORDS+5)
  expect(JSON.stringify(records).length*2).toBeLessThanOrEqual(DIAGNOSTIC_MAX_BYTES+records.length*2)
  expect(bounds.droppedCount).toBeGreaterThanOrEqual(6)
  expect(bounds.dropReasons.limit).toBeGreaterThanOrEqual(6)
  expect(createDiagnosticJournal(f.options).export().bounds.droppedCount).toBe(bounds.droppedCount)
  expect(diagnosticExportSchema.safeParse(f.log.export()).success).toBe(true)
 })
 it('safely reconstructs v1, never invents v1 trace or SHA, and rejects arbitrary action, context and error payloads',()=>{
  const f=fixture()
  const row={timestamp:'2026-01-02T12:00:00.000Z',category:'scanner',action:'lookupOff',status:'error',version:'0.1.0',durationMs:42,errorCode:'network',recipe:'Secret recipe',url:'https://private.test/token',name:'SECRET',stack:'private stack'}
  ;[row,{...row,action:'private barcode'},{...row,version:'name/address'},{...row,timestamp:'2030-01-01T00:00:00Z'},{...row,errorCode:'secret error'}].forEach((value,i)=>f.store.setItem(LEGACY_DIAGNOSTIC_KEY+i,JSON.stringify(value)))
  f.store.setItem(DIAGNOSTIC_KEY+'injected',JSON.stringify({...row,eventId:crypto.randomUUID(),sessionId:crypto.randomUUID(),traceId:crypto.randomUUID(),spanId:crypto.randomUUID(),context:{httpStatus:404,network:'offline',endpoint:'https://private.test/secret',requiredIngredientsCount:123,rawCode:'SECRET'},error:{type:'TypeError',message:'secret',stack:'SECRET',cause:{name:'secret'}},route:'/products?token=secret',gitCommitSha:'secret'}))
  const records=f.log.export().records
  expect(records).toHaveLength(3)
  const legacy=records.find(r=>r.sourceSchemaVersion===1)!
  expect(legacy).toMatchObject({category:'scanner',action:'lookupOff',durationMs:42,status:'error'})
  expect(legacy.traceId).toBeUndefined();expect(legacy.gitCommitSha).toBeUndefined()
  expect(records.find(r=>r.sourceSchemaVersion===2)).toMatchObject({context:{httpStatus:404,network:'offline'},error:{code:'network',type:'TypeError',message:'Network failure'}})
  expect(JSON.stringify(records)).not.toMatch(/secret|private|stack|url|rawCode|recipe|requiredIngredientsCount/i)
  expect(f.values.has(LEGACY_DIAGNOSTIC_KEY+'3')).toBe(false)
  f.store.setItem(LEGACY_DIAGNOSTIC_KEY+'fresh',JSON.stringify({...row,timestamp:'2026-01-02T12:00:00.001Z'}))
  expect(f.log.export().records).toHaveLength(3)
  expect(f.values.has(LEGACY_DIAGNOSTIC_KEY+'fresh')).toBe(true)
  f.advance(1);expect(f.log.export().records).toHaveLength(4)
 })
 it('retains pending diagnostics without writable storage and flushes when it returns without duplication',()=>{
  const f=fixture()
  f.log.record('recipes','save','success');f.setFail(true)
  f.log.record('ocr','recognize','cancelled',12,'aborted')
  f.log.record('stock','purchase','error',10,'unknown')
  expect(f.log.export().records.map(r=>r.action)).toEqual(['save','recognize','purchase'])
  f.setFail(false);f.log.record('stock','adjust','success')
  expect(f.log.export().bounds.pendingPersistenceCount).toBe(0)
  expect(createDiagnosticJournal(f.options).export().records).toEqual(f.log.export().records)
  const inaccessible=createDiagnosticJournal({storage:()=>{throw Error('secret storage path')}})
  expect(()=>inaccessible.record('map','locate','error',1,'permission_denied')).not.toThrow()
  expect(inaccessible.export().records).toHaveLength(1)
 })
 it('independent tabs retain all pending rows without overwrite and clear never touches unrelated data',()=>{
  const f=fixture(),other=createDiagnosticJournal(f.options)
  f.store.setItem('more-food:theme:v1','private preferences')
  f.log.record('catalogue','saveProduct','success');f.log.prune();f.advance(1)
  other.record('ocr','recognize','cancelled',1,'aborted');other.prune();f.advance(1)
  const get=f.store.getItem;let raced=false
  f.store.getItem=(key)=>{
   expect(key).not.toBe('more-food:theme:v1')
   if(!raced&&key.startsWith(DIAGNOSTIC_KEY)){raced=true;other.record('scanner','camera','error',1,'permission_denied')}
   return get(key)
  }
  f.log.prune();expect(raced).toBe(true);other.prune()
  expect(f.log.export().records.map(r=>r.action)).toEqual(['saveProduct','recognize','camera'])
  expect(other.export().records.map(r=>r.action)).toEqual(['saveProduct','recognize','camera'])
  expect(f.log.clear()).toBe(true);expect(f.log.export().records).toEqual([])
  expect(f.values.get('more-food:theme:v1')).toBe('private preferences')
 })
 it('confirmed clear invalidates pending writes in another tab even at the same timestamp',()=>{
  const f=fixture(),other=createDiagnosticJournal(f.options)
  f.log.record('catalogue','saveIngredient','success')
  other.record('catalogue','saveProduct','success')
  expect(f.log.clear()).toBe(true)
  other.prune()
  expect(f.log.export().records).toEqual([])
  other.record('stock','purchase','success');other.prune()
  expect(f.log.export().records).toEqual([expect.objectContaining({action:'purchase'})])
 })
 it('rejects malformed UUID v2 rows rather than exporting an invalid record',()=>{
  const f=fixture()
  f.store.setItem(DIAGNOSTIC_KEY+'forged',JSON.stringify({timestamp:'2026-01-02T12:00:00.000Z',category:'scanner',action:'camera',status:'success',version:'0.1.0',traceId:'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',spanId:crypto.randomUUID(),eventId:crypto.randomUUID(),sessionId:crypto.randomUUID()}))
  expect(f.log.export().records).toHaveLength(0)
  expect(diagnosticExportSchema.safeParse(f.log.export()).success).toBe(true)
 })
 it('missing long task capability or throwing browser getters do not prevent diagnostic export',()=>{
  vi.stubGlobal('PerformanceObserver',class { })
  vi.stubGlobal('navigator',{get serviceWorker(){throw new DOMException('blocked','SecurityError')},get mediaDevices(){throw new DOMException('blocked','SecurityError')},userAgent:'test'})
  try{const result=fixture().log.export();expect(result.runtime).toMatchObject({cameraApi:false,longTasksSupported:false,serviceWorker:{controlled:false}});expect(diagnosticExportSchema.safeParse(result).success).toBe(true)}
  finally{vi.unstubAllGlobals()}
 })
 it('records related start + exactly one terminal event per span, distinct traces of concurrent runs, and preserves thrown identity',async()=>{
  const spy=vi.spyOn(journal,'record')
  const secret=new Error('Private name & URL'),abort=new DOMException('Private OCR','AbortError'),result={private:'barcode'},trace=createDiagnosticTrace()
  try{
   await expect(diagnose('scanner','lookupCatalogue',()=>result,trace)).resolves.toBe(result)
   await expect(diagnose('recipes','save',()=>{throw secret})).rejects.toBe(secret)
   await expect(diagnose('ocr','recognize',()=>Promise.reject(abort))).rejects.toBe(abort)
   const finish=beginDiagnostic('scanner','camera',trace)
   const elapsedAtInit=finish.elapsed()
   expect(elapsedAtInit).toBeGreaterThanOrEqual(0)
   expect(spy.mock.calls.filter(c=>c[5]?.trace?.spanId===finish.trace.spanId).map(c=>c[2])).toEqual(['started'])
   const child=beginDiagnostic('scanner','modelLoad',finish.trace)
   child('error','unavailable',{model:'union'});finish('cancelled','aborted',{reason:'userClosed'});finish('success')
   const terminal=spy.mock.calls.filter(c=>c[2]!=='started')
   expect(terminal.map(c=>c.slice(0,3))).toEqual([['scanner','lookupCatalogue','success'],['recipes','save','error'],['ocr','recognize','cancelled'],['scanner','modelLoad','error'],['scanner','camera','cancelled']])
   for(const c of terminal){
    const started=spy.mock.calls.find(s=>s[2]==='started'&&s[5]?.trace?.spanId===c[5]?.trace?.spanId)
    expect(started).toBeDefined()
    expect(c[3]).toBeGreaterThanOrEqual(0)
   }
   expect(terminal.find(c=>c[5]?.trace?.spanId===finish.trace.spanId)?.[3]).toBeGreaterThanOrEqual(elapsedAtInit)
   expect(terminal[0]![5]?.trace?.traceId).toBe(trace.traceId)
   expect(terminal[1]![5]?.trace?.traceId).not.toBe(trace.traceId)
   expect(journal.export().records.find(r=>r.spanId===child.trace.spanId)?.parentSpanId).toBe(finish.trace.spanId)
  }finally{spy.mockRestore()}
 })
 it('captures only static safe errors, deduplicates the same exception across handlers; performance mode ends with session',()=>{
  const spy=vi.spyOn(journal,'record'),cause=new TypeError('https://private/api?token=SECRET')
  cause.stack='TypeError: SECRET\n at foo (https://private.test/src/infrastructure/planning/repository.ts:12:34)\n at bad (https://private.test/token=SECRET:1:2)'
  cause.cause=new DOMException('secret','AbortError')
  try{captureDiagnosticError('uncaughtError',cause);captureDiagnosticError('boundaryError',cause);expect(spy).toHaveBeenCalledTimes(1);const last=journal.export().records.filter(r=>r.action==='uncaughtError').at(-1);expect(last?.error).toMatchObject({type:'TypeError',stack:[{module:'planning',line:12,column:34}],cause:{code:'aborted',type:'AbortError'}});expect(JSON.stringify(last)).not.toMatch(/secret|private/i)}finally{spy.mockRestore()}
  const f=fixture()
  f.log.record('navigation','route','success');expect(f.log.export().records).toEqual([])
  f.log.setMode('debug');f.log.record('navigation','route','success');expect(f.log.export().records).toHaveLength(1)
  f.log.setMode('performance');f.log.record('performance','longTasks','success',undefined,undefined,{context:{longTaskCount:2,longTaskMs:102}})
  expect(f.log.export().mode).toBe('performance')
  expect(createDiagnosticJournal(f.options).mode()).toBe('debug')
 })
 it('does not mask a rejection with a throwing prototype and recognizes typed repository errors',async()=>{
  const exotic=new Proxy({}, {getPrototypeOf(){throw new Error('private')}})
  const typed=new Error('private recipe name');typed.name='RecipeError'
  const spy=vi.spyOn(journal,'record')
  try{
    await expect(diagnose('recipes','save',()=>Promise.reject(exotic))).rejects.toBe(exotic)
    await expect(diagnose('recipes','save',()=>Promise.reject(typed))).rejects.toBe(typed)
    const terminals=spy.mock.calls.filter(c=>c[2]!=='started')
    expect(terminals[0]!.slice(0,5)).toEqual(['recipes','save','error',expect.any(Number),'unknown'])
    expect(terminals[1]!.slice(0,5)).toEqual(['recipes','save','rejected',expect.any(Number),'invalid'])
  }finally{spy.mockRestore()}
 })
 it('logs only the outer transaction, confirms typed rejection, and preserves rollback',async()=>{
  const db=new Dexie('diagnostic-mutation-test');db.version(1).stores({rows:'id'})
  const spy=vi.spyOn(journal,'record')
  try{
   await diagnoseMutation('stock','purchaseIngredient',()=>db.transaction('rw',db.table('rows'),async()=>{
    await diagnoseMutation('stock','purchase',()=>db.table('rows').put({id:1}))
   }))
   await expect(diagnoseMutation('stock','purchaseIngredient',()=>db.transaction('rw',db.table('rows'),async()=>{
    await diagnoseMutation('stock','purchase',()=>db.table('rows').put({id:2}))
    throw new DiagnosticRejection('INSUFFICIENT_STOCK','private')
   }))).rejects.toThrow('private')
   expect(await db.table('rows').toArray()).toEqual([{id:1}])
   expect(spy.mock.calls.filter(c=>c[2]!=='started').map(call=>call.slice(0,3))).toEqual([['stock','purchaseIngredient','success'],['stock','purchaseIngredient','rejected']])
  }finally{spy.mockRestore();await db.delete()}
 })
})
