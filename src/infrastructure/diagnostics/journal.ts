import packageInfo from '../../../package.json'

/** Logging accepts only these static action names. Never pass a payload or a user string. */
export const diagnosticActions = {
  catalogue: ['saveIngredient','saveProduct','setPreferredProduct','deleteIngredient','deleteProduct','deletePhoto'],
  recipes: ['save','copy','delete','saveStarter','scheduleStarter','seriesStarter','import'],
  planning: ['saveSettings','applyNutritionProfile','saveManualNutritionTargets','clearNutritionTargets','createCookingSeries','disableCookingSeries','scheduleCooking','scheduleRestaurantEating','scheduleRestaurantRepeat','voidRestaurantConsumption','recordProductEating','applyNutritionCorrection','applyProductNutritionCorrections','scheduleDirectEating','scheduleEating','copyMeal','setBatchExpiry','skipMeal','moveMeal','assignProduct','markCooked','markEaten','eatCookedBatchNow'],
  stock: ['addExistingStock','purchase','purchaseIngredientNeed','purchaseIngredient','recordIngredientEating','adjust','reverseOperation','importReceipt'],
  sharing: ['prepare','commitOutgoing','import','shareApp'],
  map: ['saveVenue','archiveVenue','saveRestaurantRecipe','archiveRestaurantRecipe','commitMenuImport','search','locate','clearCache'],
  scanner: ['camera','photo','foodPhoto','lookupOff','lookupCatalogue','qr','foodRecognition','offImage'],
  ocr: ['recognize'],
  settings: ['saveTheme','exportBackup','inspectBackup','restoreBackup','requestNotifications','saveNotifications','readNotification','readAllNotifications','exportJournal'],
  operation: ['suspend','resume','cancelRequest'],
  app: ['uncaughtError','unhandledRejection','boundaryError'],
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
export const DIAGNOSTIC_KEY = 'more-food:diagnostics:v1'
export const DIAGNOSTIC_WINDOW_MS = 24*60*60*1000
export const DIAGNOSTIC_MAX_RECORDS = 1000
// With the closed schema and bounded strings, even the maximum record count
// remains comfortably below this defensive cap.
const MAX_STORAGE_CHARS = 300_000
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
type Store=Pick<Storage,'getItem'|'setItem'>
export function createDiagnosticJournal({storage=()=>typeof window!=='undefined'?window.localStorage:undefined,now=Date.now}:{
  storage?:()=>Store|undefined;now?:()=>number
}={}){
  let fallback:DiagnosticRecord[]=[]
  function trim(input:unknown[],at:number){
    return input.map(row=>validate(row,at)).filter((row):row is DiagnosticRecord=>row!==undefined)
      .sort((a,b)=>a.timestamp.localeCompare(b.timestamp)).slice(-DIAGNOSTIC_MAX_RECORDS)
  }
  function read():DiagnosticRecord[]{
    const at=now()
    try{
      const store=storage()
      if(!store)return trim(fallback,at)
      const raw=store.getItem(DIAGNOSTIC_KEY)
      let parsed:unknown
      try{parsed=raw&&raw.length<=MAX_STORAGE_CHARS?JSON.parse(raw):[]}catch{parsed=[]}
      return trim([...(Array.isArray(parsed)?parsed:[]),...fallback],at)
    }catch{return trim(fallback,at)}
  }
  function persist(rows:DiagnosticRecord[],newFallback:DiagnosticRecord[]){
    try {
      const store=storage()
      if(store){store.setItem(DIAGNOSTIC_KEY,JSON.stringify(rows));fallback=[];return}
    }catch{/* Diagnostic failures never reach feature callers. */}
    fallback=trim(newFallback,now())
  }
  return {
    prune(){const rows=read();persist(rows,fallback)},
    record<C extends DiagnosticCategory>(category:C,action:DiagnosticAction<C>,status:Status,durationMs?:number,errorCode?:ErrorCode){
      if(!validAction(category,action)||!validStatus(status))return
      const at=now()
      const record=validate({timestamp:new Date(at).toISOString(),category,action,status,durationMs,errorCode,version},at)
      if(!record)return
      persist(trim([...read(),record],at),[...fallback,record])
    },
    export(){
      const at=now()
      const records=read()
      persist(records,fallback)
      return {schemaVersion:1,windowHours:24,exportedAt:new Date(at).toISOString(),records}
    },
  }
}
export const journal=createDiagnosticJournal()
/** Only classify established exception types. Never inspect, copy or log message, stack, response or cause. */
export function errorCode(error:unknown):ErrorCode{
  if(!(error instanceof Error))return 'unknown'
  switch(error.name){
    case 'AbortError':return 'aborted'
    case 'NotAllowedError':case 'SecurityError':return 'permission_denied'
    case 'QuotaExceededError':case 'DatabaseClosedError':case 'InvalidStateError':return 'storage_unavailable'
    case 'TimeoutError':return 'timeout'
    case 'NetworkError':return 'network'
    case 'DataError':case 'ValidationError':case 'ZodError':return 'invalid'
    default:return 'unknown'
  }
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
