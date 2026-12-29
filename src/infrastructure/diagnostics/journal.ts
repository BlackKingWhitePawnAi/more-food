import packageInfo from '../../../package.json'

/** Logging accepts only these static action names. Never pass a payload or a user string. */
export const diagnosticActions = {
  catalogue: ['saveIngredient','saveProduct','setPreferredProduct','deleteIngredient','deleteProduct','deletePhoto'],
  recipes: ['save','copy','delete','saveStarter','scheduleStarter','seriesStarter','import'],
  planning: ['saveSettings','applyNutritionProfile','saveManualNutritionTargets','clearNutritionTargets','createCookingSeries','disableCookingSeries','scheduleCooking','scheduleRestaurantEating','scheduleRestaurantRepeat','voidRestaurantConsumption','recordProductEating','recordScannedEating','applyNutritionCorrection','applyProductNutritionCorrections','scheduleDirectEating','scheduleEating','copyMeal','setBatchExpiry','skipMeal','moveMeal','assignProduct','markCooked','markEaten','eatCookedBatchNow','discardExpiredBatch'],
  stock: ['addExistingStock','purchase','purchaseIngredientNeed','purchaseIngredient','recordIngredientEating','adjust','reverseOperation','importReceipt'],
  sharing: ['prepare','commitOutgoing','import','shareApp'],
  map: ['saveVenue','archiveVenue','saveRestaurantRecipe','archiveRestaurantRecipe','commitMenuImport','search','locate','clearCache','resetLocation','loadCities'],
  scanner: ['camera','photo','foodPhoto','lookupOff','lookupCatalogue','qr','foodRecognition','foodPrediction','offImage'],
  ocr: ['recognize','readPhoto'],
  settings: ['saveTheme','exportBackup','inspectBackup','restoreBackup','requestNotifications','saveNotifications','readNotification','readAllNotifications','exportJournal'],
  operation: ['suspend','resume','cancelRequest'],
  app: ['uncaughtError','unhandledRejection','boundaryError'],
  ui: ['validation','question'],
  pwa: ['check','install','update'],
} as const
export type DiagnosticCategory = keyof typeof diagnosticActions
export type DiagnosticAction<C extends DiagnosticCategory> = (typeof diagnosticActions)[C][number]
type Status = 'success'|'error'|'cancelled'
type ErrorCode = 'aborted'|'permission_denied'|'storage_unavailable'|'timeout'|'network'|'invalid'|'unavailable'|'unknown'
const errors: readonly ErrorCode[] = ['aborted','permission_denied','storage_unavailable','timeout','network','invalid','unavailable','unknown']
interface DiagnosticRecord {
  timestamp:string
  category:DiagnosticCategory
  action:DiagnosticAction<DiagnosticCategory>
  status:Status
  durationMs?:number
  version:string
  errorCode?:ErrorCode
}
export const DIAGNOSTIC_KEY = 'more-food:diagnostics:v1:'
export const DIAGNOSTIC_WINDOW_MS = 24*60*60*1000
export const DIAGNOSTIC_MAX_RECORDS = 1000
// Closed schema keeps each valid record under 300 chars; reject overlong stored rows.
const MAX_RECORD_CHARS = 1024
const FUTURE_GRACE_MS = 5*60*1000
const version=packageInfo.version
const validAction=(category:unknown,action:unknown):category is DiagnosticCategory =>
  typeof category==='string'&&Object.hasOwn(diagnosticActions,category)&&
  (diagnosticActions[category as DiagnosticCategory] as readonly unknown[]).includes(action)
const validStatus=(s:unknown):s is Status=>s==='success'||s==='error'||s==='cancelled'
const validCode=(s:unknown):s is ErrorCode=>errors.includes(s as ErrorCode)
function validate(value:unknown,now:number):DiagnosticRecord|undefined{
  if(!value||typeof value!=='object')return
  const row=value as Record<string,unknown>
  if(!validAction(row.category,row.action)||!validStatus(row.status)||
      typeof row.timestamp!=='string'||typeof row.version!=='string'||!/^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(row.version))return
  const at=Date.parse(row.timestamp)
  if(!Number.isFinite(at)||at<=now-DIAGNOSTIC_WINDOW_MS||at>now)return
  // Reconstruct from an allowlist, also on reads. Old or forged extra fields
  // cannot reach the exported journal.
  return {timestamp:new Date(at).toISOString(),category:row.category,action:row.action as DiagnosticAction<DiagnosticCategory>,
    status:row.status,version:row.version,...(typeof row.durationMs==='number'&&Number.isFinite(row.durationMs)&&row.durationMs>=0&&row.durationMs<=DIAGNOSTIC_WINDOW_MS?{durationMs:Math.round(row.durationMs)}:{}),
    ...(row.status!=='success'&&validCode(row.errorCode)?{errorCode:row.errorCode}:{})}
}
type Store=Pick<Storage,'getItem'|'setItem'|'removeItem'|'key'|'length'>
type RowEntry=readonly [string,DiagnosticRecord]
export function createDiagnosticJournal({storage=()=>typeof window!=='undefined'?window.localStorage:undefined,now=Date.now}:{
  storage?:()=>Store|undefined;now?:()=>number
}={}){
  // Each append owns a fresh, immutable key. A browser tab and an installed
  // PWA cannot overwrite each other's array snapshot. IDs never leave storage.
  const instance=globalThis.crypto?.randomUUID?.()??Math.random().toString(36).slice(2)+Math.random().toString(36).slice(2)
  let sequence=0
  const fallback=new Map<string,DiagnosticRecord>()
  function validateSnapshot(value:unknown,at:number){
    const stamp=(value as {timestamp?:unknown}|null)?.timestamp
    const time=typeof stamp==='string'?Date.parse(stamp):NaN
    // A fresh append from another tab may be newer than the snapshot start.
    // Retain it within a short grace, but never keep far-future forged rows.
    return validate(value,time>at&&time<=now()+FUTURE_GRACE_MS?time:at)
  }
  function snapshot(at:number):DiagnosticRecord[]{
    const rows=new Map<string,DiagnosticRecord>()
    let store:Store|undefined
    try{store=storage()}catch{/* unavailable in this context */}
    const remove=(key:string)=>{try{store?.removeItem(key)}catch{/* best effort eviction */}}
    if(store){
      // Snapshot names only, then read exclusively keys in the diagnostic
      // namespace. Evict only keys found in this snapshot, never a new append.
      const keys=new Set<string>()
      try{
        const length=store.length
        for(let i=0;i<length;i++){const key=store.key(i);if(key?.startsWith(DIAGNOSTIC_KEY))keys.add(key)}
      }catch{/* use the entries already discovered */}
      for(const key of keys){
        try{
          const raw=store.getItem(key)
          if(raw===null)continue
          let row:DiagnosticRecord|undefined
          try{if(raw.length<=MAX_RECORD_CHARS)row=validateSnapshot(JSON.parse(raw),at)}catch{/* malformed */}
          if(row)rows.set(key,row)
          else remove(key)
        }catch{/* A read error is not permission to delete that key. */}
      }
    }
    for(const [key,value] of fallback){
      const row=validateSnapshot(value,at)
      if(row)rows.set(key,row)
      else fallback.delete(key)
    }
    const ordered:RowEntry[]=[...rows].sort((a,b)=>a[1].timestamp.localeCompare(b[1].timestamp)||a[0].localeCompare(b[0]))
    // A concurrent append may transiently exceed the cap; next record,
    // export or periodic prune corrects it without replacing any other keys.
    for(const [key] of ordered.slice(0,Math.max(0,ordered.length-DIAGNOSTIC_MAX_RECORDS))){
      fallback.delete(key);remove(key)
    }
    const kept=ordered.slice(-DIAGNOSTIC_MAX_RECORDS)
    // Retry only our own pending writes under their original keys. No whole
    // snapshot rewrites, no duplicates if a write succeeds after an exception.
    if(store)for(const [key,row] of kept)if(fallback.has(key)){
      try{store.setItem(key,JSON.stringify(row));fallback.delete(key)}catch{/* retain bounded memory */}
    }
    return kept.map(([,row])=>row).filter(row=>Date.parse(row.timestamp)<=at)
  }
  return {
    prune(){try{snapshot(now())}catch{/* Never impede work. */}},
    record<C extends DiagnosticCategory>(category:C,action:DiagnosticAction<C>,status:Status,durationMs?:number,errorCode?:ErrorCode){
      try{
        if(!validAction(category,action)||!validStatus(status))return
        const at=now()
        const record=validate({timestamp:new Date(at).toISOString(),category,action,status,durationMs,errorCode,version},at)
        if(!record)return
        const key=DIAGNOSTIC_KEY+instance+':'+String(++sequence).padStart(10,'0')
        fallback.set(key,record)
        snapshot(at)
      }catch{/* Never impede work. */}
    },
    export(){
      const at=now()
      return {schemaVersion:1,windowHours:24,exportedAt:new Date(at).toISOString(),records:snapshot(at)}
    },
  }
}
export const journal=createDiagnosticJournal()
/** Only classify established exception types. Never inspect, copy or log message, stack, response or cause. */
export function errorCode(error:unknown):ErrorCode{
  try{if(!(error instanceof Error))return 'unknown'
  switch(error.name){
    case 'AbortError':return 'aborted'
    case 'NotAllowedError':case 'SecurityError':return 'permission_denied'
    case 'QuotaExceededError':case 'DatabaseClosedError':case 'InvalidStateError':return 'storage_unavailable'
    case 'TimeoutError':return 'timeout'
    case 'NetworkError':return 'network'
    case 'DataError':case 'ValidationError':case 'ZodError':return 'invalid'
    default:return 'unknown'
  }}catch{return 'unknown'}
}
export function beginDiagnostic<C extends DiagnosticCategory>(category:C,action:DiagnosticAction<C>){
  const start=Date.now()
  let closed=false
  return (status:Status,code?:ErrorCode)=>{
    if(closed)return
    closed=true
    try{journal.record(category,action,status,Math.max(0,Date.now()-start),code)}catch{/* Never impede work. */}
  }
}
export async function diagnose<C extends DiagnosticCategory,T>(category:C,action:DiagnosticAction<C>,run:()=>PromiseLike<T>|T):Promise<T>{
  const finish=beginDiagnostic(category,action)
  try{const value=await run();finish('success');return value}
  catch(error){const code=errorCode(error);finish(code==='aborted'?'cancelled':'error',code);throw error}
}
export function initializeDiagnostics(target:Window){
  journal.prune()
  target.addEventListener('error',()=>journal.record('app','uncaughtError','error',undefined,'unknown'))
  target.addEventListener('unhandledrejection',()=>journal.record('app','unhandledRejection','error',undefined,'unknown'))
  // Evict old rows even if the app stays open without further actions.
  target.setInterval(()=>journal.prune(),60_000)
}
