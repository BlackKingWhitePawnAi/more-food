import {describe,it,expect,vi} from 'vitest'
import 'fake-indexeddb/auto'
import Dexie from 'dexie'
import {createDiagnosticJournal,DIAGNOSTIC_KEY,DIAGNOSTIC_WINDOW_MS,DIAGNOSTIC_MAX_RECORDS,diagnose,journal,beginDiagnostic} from './journal'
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
 return {options,store,values,advance:(ms:number)=>{time+=ms},setFail:(x:boolean)=>{fail=x},raw:()=>[...values].filter(([k])=>k.startsWith(DIAGNOSTIC_KEY)).map(([,v])=>JSON.parse(v)),log:createDiagnosticJournal(options)}
}
describe('diagnostic journal',()=>{
 it('restores after restart and removes entries at the 24-hour boundary',()=>{
  const f=fixture()
  f.log.record('catalogue','saveProduct','success',4)
  f.advance(1)
  f.log.record('map','search','error',50,'network')
  f.advance(DIAGNOSTIC_WINDOW_MS-1)
  const reloaded=createDiagnosticJournal(f.options)
  reloaded.prune()
  const data=reloaded.export()
  expect(data.windowHours).toBe(24)
  expect(data.records).toEqual([{timestamp:'2026-01-02T12:00:00.001Z',category:'map',action:'search',status:'error',version:expect.stringMatching(/^\d+\.\d+\.\d+$/),errorCode:'network',durationMs:50}])
  expect(f.raw()).toEqual(data.records)
  f.advance(1)
  expect(reloaded.export().records).toEqual([])
 })
 it('bounds records and serialized size',()=>{
  const f=fixture()
  const start=Date.parse('2026-01-02T12:00:00Z')
  for(let i=0;i<DIAGNOSTIC_MAX_RECORDS+5;i++)f.store.setItem(DIAGNOSTIC_KEY+'cap-'+i,JSON.stringify({timestamp:new Date(start+i).toISOString(),category:'operation',action:'resume',status:'success',version:'0.1.0',durationMs:i}))
  f.advance(DIAGNOSTIC_MAX_RECORDS+5)
  f.log.record('operation','resume','success',DIAGNOSTIC_MAX_RECORDS+5)
  const {records}=f.log.export()
  expect(records).toHaveLength(DIAGNOSTIC_MAX_RECORDS)
  expect(records[0]?.durationMs).toBe(6)
  expect(records.at(-1)?.durationMs).toBe(DIAGNOSTIC_MAX_RECORDS+5)
  expect(JSON.stringify(f.raw()).length).toBeLessThan(300_000)
 })
 it('sanitizes persisted records and ignores arbitrary actions, version strings, future times and error payloads',()=>{
  const f=fixture()
  const row={timestamp:'2026-01-02T12:00:00.000Z',category:'scanner',action:'lookupOff',status:'error',version:'0.1.0',durationMs:42,errorCode:'network',recipe:'Secret recipe',url:'https://private.test/token',name:'SECRET',stack:'private stack'}
  ;[row,{...row,action:'private barcode'},{...row,version:'name/address'},{...row,timestamp:'2030-01-01T00:00:00Z'},{...row,errorCode:'secret error'}].forEach((value,i)=>f.store.setItem(DIAGNOSTIC_KEY+i,JSON.stringify(value)))
  const records=f.log.export().records
  expect(records).toHaveLength(2)
  expect(records[0]).toEqual({timestamp:row.timestamp,category:row.category,action:row.action,status:row.status,version:row.version,durationMs:42,errorCode:'network'})
  expect(records[1]?.errorCode).toBeUndefined()
  expect(f.values.has(DIAGNOSTIC_KEY+'3')).toBe(false) // far-future corruption is evicted
  f.store.setItem(DIAGNOSTIC_KEY+'fresh',JSON.stringify({...row,timestamp:'2026-01-02T12:00:00.001Z'}))
  expect(f.log.export().records).toHaveLength(2)
  expect(f.values.has(DIAGNOSTIC_KEY+'fresh')).toBe(true)
  f.advance(1)
  expect(f.log.export().records).toHaveLength(3)
  expect(JSON.stringify(records)).not.toMatch(/secret|private|stack|url|barcode|recipe/i)
 })
 it('retains session diagnostics without writable storage and flushes when it returns without duplication',()=>{
  const f=fixture()
  f.log.record('recipes','save','success')
  f.setFail(true)
  f.log.record('ocr','recognize','cancelled',12,'aborted')
  f.log.record('stock','purchase','error',10,'unknown')
  expect(f.log.export().records.map(r=>r.action)).toEqual(['save','recognize','purchase'])
  f.setFail(false)
  f.log.record('stock','adjust','success')
  expect(f.log.export().records.map(r=>r.action)).toEqual(['save','recognize','purchase','adjust'])
  expect(createDiagnosticJournal(f.options).export().records).toEqual(f.log.export().records)
  const inaccessible=createDiagnosticJournal({storage:()=>{throw Error('secret storage path')}})
  expect(()=>inaccessible.record('map','locate','error',1,'permission_denied')).not.toThrow()
  expect(inaccessible.export().records).toHaveLength(1)
 })
 it('two tabs append independently and prune/export cannot replace a newly appended record or unrelated storage',()=>{
  const f=fixture(),other=createDiagnosticJournal(f.options)
  f.store.setItem('more-food:theme:v1','private preferences')
  f.log.record('catalogue','saveProduct','success')
  f.advance(1)
  other.record('ocr','recognize','cancelled',1,'aborted')
  f.advance(1)
  const get=f.store.getItem
  let raced=false
  f.store.getItem=(key)=>{
   expect(key).not.toBe('more-food:theme:v1')
   if(!raced&&key.startsWith(DIAGNOSTIC_KEY)){
    raced=true;other.record('scanner','camera','error',1,'permission_denied')
   }
   return get(key)
  }
  f.log.prune()
  expect(raced).toBe(true)
  expect(f.log.export().records.map(r=>r.action)).toEqual(['saveProduct','recognize','camera'])
  expect(other.export().records.map(r=>r.action)).toEqual(['saveProduct','recognize','camera'])
  expect(f.values.get('more-food:theme:v1')).toBe('private preferences')
  f.advance(DIAGNOSTIC_WINDOW_MS)
  expect(f.log.export().records).toEqual([])
  expect(f.values.size).toBe(1)
 })
 it('preserves result/rejection identity and records cancellation, bounded errors, one terminal status',async()=>{
  const spy=vi.spyOn(journal,'record')
  const secret=new Error('Private name & URL'),abort=new DOMException('Private OCR','AbortError'),result={private:'barcode'}
  try{
   await expect(diagnose('scanner','lookupCatalogue',()=>result)).resolves.toBe(result)
   await expect(diagnose('recipes','save',()=>{throw secret})).rejects.toBe(secret)
   await expect(diagnose('ocr','recognize',()=>Promise.reject(abort))).rejects.toBe(abort)
   const finish=beginDiagnostic('scanner','camera')
   finish('cancelled','aborted');finish('success')
   expect(spy.mock.calls).toEqual([
     ['scanner','lookupCatalogue','success',expect.any(Number),undefined],['recipes','save','error',expect.any(Number),'unknown'],
     ['ocr','recognize','cancelled',expect.any(Number),'aborted'],['scanner','camera','cancelled',expect.any(Number),'aborted']
   ])
  }finally{spy.mockRestore()}
 })
 it('logs a nested transaction only after outer commit or rollback',async()=>{
  const db=new Dexie('diagnostic-mutation-test')
  db.version(1).stores({rows:'id'})
  const spy=vi.spyOn(journal,'record')
  try{
   await diagnoseMutation('stock','purchaseIngredient',()=>db.transaction('rw',db.table('rows'),async()=>{
    await diagnoseMutation('stock','purchase',()=>db.table('rows').put({id:1}))
   }))
   await expect(diagnoseMutation('stock','purchaseIngredient',()=>db.transaction('rw',db.table('rows'),async()=>{
    await diagnoseMutation('stock','purchase',()=>db.table('rows').put({id:2}))
    throw Error('private')
   }))).rejects.toThrow()
   expect(await db.table('rows').toArray()).toEqual([{id:1}])
   expect(spy.mock.calls.map(call=>call.slice(0,3))).toEqual([['stock','purchaseIngredient','success'],['stock','purchaseIngredient','error']])
  }finally{spy.mockRestore();await db.delete()}
 })
})
