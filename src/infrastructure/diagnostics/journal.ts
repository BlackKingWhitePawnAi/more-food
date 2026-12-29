import visionManifest from '../vision/manifest.json'
import packageInfo from '../../../package.json'

/** Logging accepts only these static action names. Never pass a payload or a user string. */
export const diagnosticActions = {
  catalogue: ['saveIngredient','saveProduct','setPreferredProduct','deleteIngredient','deleteProduct','deletePhoto'],
  recipes: ['save','copy','delete','saveStarter','scheduleStarter','seriesStarter','import'],
  planning: ['saveSettings','applyNutritionProfile','saveManualNutritionTargets','clearNutritionTargets','createCookingSeries','disableCookingSeries','scheduleCooking','scheduleRestaurantEating','scheduleRestaurantRepeat','voidRestaurantConsumption','recordProductEating','recordScannedEating','applyNutritionCorrection','applyProductNutritionCorrections','scheduleDirectEating','scheduleEating','copyMeal','setBatchExpiry','skipMeal','moveMeal','assignProduct','markCooked','markEaten','eatCookedBatchNow','discardExpiredBatch'],
  stock: ['addExistingStock','purchase','purchaseIngredientNeed','purchaseIngredient','recordIngredientEating','adjust','reverseOperation','importReceipt'],
  sharing: ['prepare','commitOutgoing','import','shareApp'],
  map: ['saveVenue','archiveVenue','saveRestaurantRecipe','archiveRestaurantRecipe','commitMenuImport','search','locate','clearCache','resetLocation','loadCities'],
  scanner: ['session','camera','cameraInitialized','photo','foodPhoto','lookupOff','lookupCatalogue','qr','barcodeDetected','foodRecognition','modelLoad','inference','foodPrediction','offImage','actionSelected','actionCompleted'],
  ocr: ['recognize','readPhoto'],
  settings: ['saveTheme','exportBackup','inspectBackup','restoreBackup','requestNotifications','saveNotifications','readNotification','readAllNotifications','exportJournal'],
  operation: ['suspend','resume','cancelRequest'],
  app: ['uncaughtError','unhandledRejection','boundaryError'],
  ui: ['validation','question'],
  pwa: ['check','install','update','state'],
  database: ['open','transaction'],
  navigation: ['route'],
  performance: ['longTasks'],
} as const
export type DiagnosticCategory = keyof typeof diagnosticActions
export type DiagnosticAction<C extends DiagnosticCategory> = (typeof diagnosticActions)[C][number]
export type Status = 'started'|'success'|'rejected'|'error'|'cancelled'
export type ErrorCode = 'aborted'|'permission_denied'|'storage_unavailable'|'timeout'|'network'|'invalid'|'unavailable'|'unknown'|'INSUFFICIENT_STOCK'|'NOT_FOUND'|'INVALID_STATE'|'INVALID_DATE'|'INVALID_RECIPE'|'CONFLICT'
const errors: readonly ErrorCode[] = ['aborted','permission_denied','storage_unavailable','timeout','network','invalid','unavailable','unknown','INSUFFICIENT_STOCK','NOT_FOUND','INVALID_STATE','INVALID_DATE','INVALID_RECIPE','CONFLICT']
export type DiagnosticMode = 'basic'|'debug'|'performance'
export type WindowHours = 1|24|168
type Route = 'meal-plan'|'shopping'|'recipes'|'products'|'analytics'|'map'
const routes:readonly Route[]=['meal-plan','shopping','recipes','products','analytics','map']
const enumFields = {
  outcome:['found','notFound','notAttempted','detected','noResult','partial','complete','failed','committed','rolledBack','alreadyDone','blocked'],
  reason:['userClosed','modeChanged','barcodeDetected','superseded','timeout','componentUnmount','hidden','actionSelected','permissionDenied','modelError','popupOpened','userCancelled','unknown'],
  format:['gtin','receipt','share','unknown'],intent:['buy','eat','create','addToStock','receipt','edit'],
  method:['GET','POST'],endpoint:['off-product','off-image','poi-search','cities','recipe-json'],backend:['wasm','webgpu','unknown'],
  facingMode:['user','environment','left','right'],permission:['granted','denied','unknown'],
  model:['union','products','dishes','tesseract','paddle','unknown'],cache:['hit','miss','unknown'],
  state:['checking','ready','waiting','unsupported','unavailable'],transaction:['committed','rolledBack','notStarted'],
  mode:['barcode','food','receipt','share','smart'],network:['online','offline','timeout','error','unknown'],
} as const
const numericFields=['width','height','fps','httpStatus','requiredIngredientsCount','missingIngredientsCount','processedFrames','skippedFrames','inferenceMs','confidence','modelsReady','modelsFailed','longTaskCount','longTaskMs','retryAfterSeconds','schemaVersion'] as const
type ContextEnum = {[K in keyof typeof enumFields]?: (typeof enumFields)[K][number]}
export type DiagnosticContext=ContextEnum & Partial<Record<typeof numericFields[number],number>>
/** Context is closed by event, not merely by field name. No strings apart from
 * known enum members and no user IDs, text, raw URLs, codes or arbitrary errors. */
const contextFields:Readonly<Record<string,readonly (keyof DiagnosticContext)[]>>={
  'scanner.session':['mode','reason'],'scanner.camera':['reason','permission','mode'],
  'scanner.cameraInitialized':['width','height','fps','facingMode','permission'],
  'scanner.barcodeDetected':['format'],'scanner.lookupCatalogue':['outcome'],
  'scanner.lookupOff':['outcome','method','endpoint','httpStatus','reason','network','retryAfterSeconds'],
  'scanner.offImage':['method','endpoint','httpStatus','network','outcome'],
  'map.search':['method','endpoint','httpStatus','network','outcome','cache','retryAfterSeconds'],
  'map.loadCities':['method','endpoint','httpStatus','network'],'recipes.import':['method','endpoint','httpStatus','network'],
  'scanner.qr':['outcome','format','reason'],'scanner.foodRecognition':['reason','processedFrames','skippedFrames','outcome'],
  'scanner.modelLoad':['model','backend','cache','modelsReady','modelsFailed','reason'],
  'scanner.inference':['model','processedFrames','inferenceMs','confidence','outcome','reason'],
  'scanner.foodPrediction':['outcome'],'scanner.actionSelected':['intent'],'scanner.actionCompleted':['intent','outcome','reason'],
  'planning.markCooked':['requiredIngredientsCount','missingIngredientsCount','transaction','outcome'],
  'pwa.state':['state'],'database.open':['schemaVersion'],'database.transaction':['transaction'],
  'performance.longTasks':['longTaskCount','longTaskMs'],
}
const errorTypes=['AbortError','NotAllowedError','SecurityError','QuotaExceededError','DatabaseClosedError','InvalidStateError','TimeoutError','NetworkError','DataError','ValidationError','ZodError','CatalogueError','TypeError','RangeError','ReferenceError','BusinessRuleError','Error'] as const
type ErrorType=typeof errorTypes[number]
const errorMessages:Record<ErrorCode,string>={aborted:'Operation interrupted',permission_denied:'Permission denied',storage_unavailable:'Storage unavailable',timeout:'Operation timed out',network:'Network failure',invalid:'Validation failed',unavailable:'Resource unavailable',unknown:'Unclassified error',INSUFFICIENT_STOCK:'Insufficient stock',NOT_FOUND:'Record not found',INVALID_STATE:'Invalid operation state',INVALID_DATE:'Invalid date',INVALID_RECIPE:'Invalid recipe',CONFLICT:'Conflicting operation'}
export class DiagnosticRejection extends Error {
  constructor(public readonly code:ErrorCode,message:string,public readonly diagnosticContext:DiagnosticContext={}){super(message);this.name='BusinessRuleError'}
}
export type DiagnosticTrace={traceId:string;spanId?:string}
interface DiagnosticDetails {trace?:DiagnosticTrace;context?:DiagnosticContext;errorType?:ErrorType;route?:Route}
interface DiagnosticRecord {
  sourceSchemaVersion:1|2
  timestamp:string
  category:DiagnosticCategory
  action:DiagnosticAction<DiagnosticCategory>
  status:Status
  level:'debug'|'info'|'warn'|'error'
  durationMs?:number
  version:string
  gitCommitSha?:string
  eventId?:string
  sessionId?:string
  traceId?:string
  spanId?:string
  parentSpanId?:string
  route?:Route
  context?:DiagnosticContext
  errorCode?:ErrorCode
  error?:{code:ErrorCode;type?:ErrorType;message:string}
}
export const LEGACY_DIAGNOSTIC_KEY = 'more-food:diagnostics:v1:'
export const DIAGNOSTIC_KEY = 'more-food:diagnostics:v2:'
export const DIAGNOSTIC_WINDOW_MS = 168*60*60*1000
export const DIAGNOSTIC_MAX_RECORDS = 10000
export const DIAGNOSTIC_MAX_BYTES = 5*1024*1024
const MODE_KEY='more-food:diagnostics:mode:v2'
const MAX_RECORD_CHARS = 2000
const FUTURE_GRACE_MS = 5*60*1000
const version=packageInfo.version
const shaPattern=/^[0-9a-f]{40}$/
const buildSha=typeof __MF_BUILD_SHA__!=='undefined'&&shaPattern.test(__MF_BUILD_SHA__)?__MF_BUILD_SHA__:undefined
declare const __MF_BUILD_SHA__:string
const validAction=(category:unknown,action:unknown):category is DiagnosticCategory =>
  typeof category==='string'&&Object.hasOwn(diagnosticActions,category)&&
  (diagnosticActions[category as DiagnosticCategory] as readonly unknown[]).includes(action)
const validStatus=(s:unknown):s is Status=>s==='success'||s==='error'||s==='cancelled'||s==='rejected'||s==='started'
const validCode=(s:unknown):s is ErrorCode=>errors.includes(s as ErrorCode)
const validType=(s:unknown):s is ErrorType=>errorTypes.includes(s as ErrorType)
const isId=(value:unknown):value is string=>typeof value==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value)
function id(){try{return globalThis.crypto.randomUUID()}catch{return '00000000-0000-4000-8000-'+Array.from({length:12},()=>Math.floor(Math.random()*16).toString(16)).join('')}}
export function createDiagnosticTrace():DiagnosticTrace{return {traceId:id()}}
function contextOf(category:string,action:string,input:unknown):DiagnosticContext|undefined{
 if(!input||typeof input!=='object')return
 const source=input as Record<string,unknown>,result:Record<string,string|number>={}
 for(const field of contextFields[category+'.'+action]??[]){
  const value=source[field]
  if(typeof value==='string'&&Object.hasOwn(enumFields,field)&&(enumFields[field as keyof typeof enumFields] as readonly string[]).includes(value)) result[field]=value
  else if(typeof value==='number'&&Number.isFinite(value)&&value>=0&&value<=DIAGNOSTIC_WINDOW_MS&&(numericFields as readonly string[]).includes(field)){
   if(field==='httpStatus'&&(!Number.isInteger(value)||value<100||value>599)||field==='confidence'&&value>1)continue
   result[field]=Math.round(value*1000)/1000
  }
 }
 return Object.keys(result).length?result as DiagnosticContext:undefined
}
function validate(value:unknown,now:number,legacy=false):DiagnosticRecord|undefined{
  if(!value||typeof value!=='object')return
  const row=value as Record<string,unknown>
  if(!validAction(row.category,row.action)||!validStatus(row.status)||
      typeof row.timestamp!=='string'||typeof row.version!=='string'||!/^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(row.version))return
  const at=Date.parse(row.timestamp)
  if(!Number.isFinite(at)||at<=now-DIAGNOSTIC_WINDOW_MS||at>now)return
  const status=row.status
  const code=status!=='success'&&status!=='started'&&validCode(row.errorCode)?row.errorCode:undefined
  const type=validType((row.error as {type?:unknown}|undefined)?.type)?(row.error as {type:ErrorType}).type:undefined
  const result:DiagnosticRecord={sourceSchemaVersion:legacy?1:2,timestamp:new Date(at).toISOString(),category:row.category,action:row.action as DiagnosticAction<DiagnosticCategory>,
    status,level:status==='started'?'debug':status==='error'?'error':status==='rejected'?'warn':'info',version:row.version,
    ...(typeof row.durationMs==='number'&&Number.isFinite(row.durationMs)&&row.durationMs>=0&&row.durationMs<=DIAGNOSTIC_WINDOW_MS?{durationMs:Math.round(row.durationMs)}:{}),
    ...(code?{errorCode:code,error:{code,...(type&&!legacy?{type}:{}),message:errorMessages[code]}}:{})}
  if(!legacy){
    for(const key of ['eventId','sessionId','traceId','spanId','parentSpanId'] as const)if(isId(row[key]))result[key]=row[key]
    if(typeof row.gitCommitSha==='string'&&shaPattern.test(row.gitCommitSha))result.gitCommitSha=row.gitCommitSha
    if(routes.includes(row.route as Route))result.route=row.route as Route
    const context=contextOf(row.category,row.action as string,row.context);if(context)result.context=context
  }
  return result
}
type Store=Pick<Storage,'getItem'|'setItem'|'removeItem'|'key'|'length'>
type RowEntry=readonly [string,DiagnosticRecord]
type Timer=ReturnType<typeof setTimeout>
let appRoute:Route|undefined
let pwaState:DiagnosticContext['state']='checking'
type WorkerBuild={version:string;gitCommitSha:string|null}
let activeWorker:WorkerBuild|null=null,availableWorker:WorkerBuild|null=null
export function setDiagnosticWorker(which:'active'|'available',raw:unknown){
 const value=raw as Partial<WorkerBuild>|null
 const checked=value&&typeof value.version==='string'&&/^[0-9a-f]{24}$/.test(value.version)?{version:value.version,gitCommitSha:typeof value.gitCommitSha==='string'&&shaPattern.test(value.gitCommitSha)?value.gitCommitSha:null}:null
 if(which==='active')activeWorker=checked;else availableWorker=checked
}
export function setDiagnosticRoute(route:Route){if(routes.includes(route)&&route!==appRoute){appRoute=route;journal.record('navigation','route','success')}}
export function setDiagnosticPwaState(state:DiagnosticContext['state']){if(state!==pwaState){pwaState=state;journal.record('pwa','state','success',undefined,undefined,{context:{state}})}}
function runtimeMetadata(){
 const n=typeof navigator!=='undefined'?navigator:undefined,ua=n?.userAgent??''
 const browser=/Edg\/(\d+)/.exec(ua)??/Chrome\/(\d+)/.exec(ua)??/Firefox\/(\d+)/.exec(ua)??/Version\/(\d+).*Safari/.exec(ua)
 const os=/Android/.test(ua)?'Android':/iPhone|iPad|iPod/.test(ua)?'iOS':/Windows/.test(ua)?'Windows':/Mac OS/.test(ua)?'macOS':/Linux/.test(ua)?'Linux':'unknown'
 return {os,browser:browser?.[0].split('/')[0]??'unknown',browserMajor:browser?.[1]?Number(browser[1]):null,
   mobile:/Android|iPhone|iPad|Mobile/.test(ua),standalone:typeof window!=='undefined'&&(window.matchMedia?.('(display-mode: standalone)').matches||Boolean((n as Navigator&{standalone?:boolean}|undefined)?.standalone)),
   online:n?.onLine??null,cameraApi:typeof n?.mediaDevices?.getUserMedia==='function',wasm:typeof WebAssembly==='object',
   webgpu:Boolean(n&&'gpu' in n),longTasksSupported:typeof PerformanceObserver==='function'&&PerformanceObserver.supportedEntryTypes.includes('longtask'),serviceWorker:{state:pwaState,controlled:Boolean(n?.serviceWorker?.controller),activeBuildSha:activeWorker?.gitCommitSha??null,activeVersion:activeWorker?.version??null,availableBuildSha:availableWorker?.gitCommitSha??null,availableVersion:availableWorker?.version??null}}
}
export function createDiagnosticJournal({storage=()=>typeof window!=='undefined'?window.localStorage:undefined,now=Date.now}:{
  storage?:()=>Store|undefined;now?:()=>number
}={}){
  const session=id()
  let sequence=0,timer:Timer|undefined,droppedCount=0
  const dropped={expired:0,limit:0,invalid:0,storage:0}
  const fallback=new Map<string,DiagnosticRecord>()
  let fallbackBytes=0,mutationsSincePrune=0
  function mode():DiagnosticMode{try{const m=storage()?.getItem(MODE_KEY);if(m==='debug')return m}catch{/* unavailable */}return 'basic'}
  let modeOverride:DiagnosticMode|undefined
  const getMode=()=>modeOverride??mode()
  function drop(reason:keyof typeof dropped){dropped[reason]++;droppedCount++}
  function validateSnapshot(value:unknown,at:number,legacy:boolean){
    const stamp=(value as {timestamp?:unknown}|null)?.timestamp
    const time=typeof stamp==='string'?Date.parse(stamp):NaN
    return validate(value,time>at&&time<=now()+FUTURE_GRACE_MS?time:at,legacy)
  }
  const recordSize=(row:DiagnosticRecord)=>JSON.stringify(row).length*2
  function removePending(key:string){const row=fallback.get(key);if(row){fallbackBytes-=recordSize(row);fallback.delete(key)}}
  function snapshot(at:number):DiagnosticRecord[]{
    mutationsSincePrune=0
    if(timer!==undefined){clearTimeout(timer);timer=undefined}
    const rows=new Map<string,DiagnosticRecord>()
    let store:Store|undefined
    try{store=storage()}catch{/* unavailable in this context */}
    const remove=(key:string)=>{try{store?.removeItem(key)}catch{/* best effort eviction */}}
    if(store){
      const keys=new Set<string>()
      try{
        const length=store.length
        for(let i=0;i<length;i++){const key=store.key(i);if(key?.startsWith(DIAGNOSTIC_KEY)||key?.startsWith(LEGACY_DIAGNOSTIC_KEY))keys.add(key)}
      }catch{/* use entries already discovered */}
      for(const key of keys){
        try{
          const raw=store.getItem(key)
          if(raw===null)continue
          let row:DiagnosticRecord|undefined,parsed:unknown
          try{if(raw.length<=MAX_RECORD_CHARS){parsed=JSON.parse(raw);row=validateSnapshot(parsed,at,key.startsWith(LEGACY_DIAGNOSTIC_KEY))}}catch{/* malformed */}
          if(row)rows.set(key,row)
          else {const stamp=(parsed as {timestamp?:string}|undefined)?.timestamp;drop(stamp&&Date.parse(stamp)<=at-DIAGNOSTIC_WINDOW_MS?'expired':'invalid');remove(key)}
        }catch{/* read error is not permission to delete */}
      }
    }
    for(const [key,value] of fallback){
      const row=validateSnapshot(value,at,false)
      if(row)rows.set(key,row)
      else {removePending(key);drop('expired')}
    }
    const ordered:RowEntry[]=[...rows].sort((a,b)=>a[1].timestamp.localeCompare(b[1].timestamp)||a[0].localeCompare(b[0]))
    let bytes=0,first=ordered.length
    while(first>0&&ordered.length-first<DIAGNOSTIC_MAX_RECORDS){
      const size=JSON.stringify(ordered[first-1]![1]).length*2
      if(bytes+size>DIAGNOSTIC_MAX_BYTES)break
      bytes+=size;first--
    }
    for(const [key] of ordered.slice(0,first)){removePending(key);remove(key);drop('limit')}
    const kept=ordered.slice(first)
    if(store)for(const [key,row] of kept)if(fallback.has(key)){
      try{store.setItem(key,JSON.stringify(row));removePending(key)}catch{/* retain bounded memory */}
    }
    return kept.map(([,row])=>row).filter(row=>Date.parse(row.timestamp)<=at)
  }
  function flushPending(){
    timer=undefined
    let store:Store|undefined
    try{store=storage()}catch{/* unavailable */}
    if(store)for(const [key,row] of fallback){
      try{store.setItem(key,JSON.stringify(row));removePending(key);mutationsSincePrune++}catch{/* retain pending memory */}
    }
    // Append batches write only new rows; prune/update totals periodically
    // rather than scanning all stored records on each camera event.
    if(mutationsSincePrune>=128)try{snapshot(now())}catch{/* never impede work */}
  }
  function schedule(){if(timer===undefined)timer=setTimeout(()=>{try{flushPending()}catch{/* never impede work */}},250)}
  return {
    mode:getMode,
    setMode(value:DiagnosticMode){if(!['basic','debug','performance'].includes(value))return;modeOverride=value;try{if(value!=='performance')storage()?.setItem(MODE_KEY,value)}catch{/* current session still works */}},
    prune(){try{snapshot(now())}catch{/* Never impede work. */}},
    clear(){let cleared=true;if(timer!==undefined){clearTimeout(timer);timer=undefined}fallback.clear();fallbackBytes=0;try{const store=storage();if(store){const keys=[];for(let i=0;i<store.length;i++){const k=store.key(i);if(k?.startsWith(DIAGNOSTIC_KEY)||k?.startsWith(LEGACY_DIAGNOSTIC_KEY))keys.push(k)}for(const k of keys)store.removeItem(k)}}catch{cleared=false}droppedCount=0;for(const k of Object.keys(dropped) as (keyof typeof dropped)[])dropped[k]=0;return cleared},
    record<C extends DiagnosticCategory>(category:C,action:DiagnosticAction<C>,status:Status,durationMs?:number,errorCode?:ErrorCode,details:DiagnosticDetails={}){
      try{
        if(!validAction(category,action)||!validStatus(status))return
        if(category==='navigation'&&getMode()==='basic'||category==='performance'&&getMode()!=='performance'||category==='scanner'&&action==='inference'&&getMode()!=='performance')return
        const at=now()
        const record=validate({timestamp:new Date(at).toISOString(),category,action,status,durationMs,errorCode,version,gitCommitSha:buildSha,
          eventId:id(),sessionId:session,traceId:details.trace?.traceId??id(),spanId:details.trace?.spanId??id(),parentSpanId:(details.trace as SpanTrace|undefined)?.parentSpanId,
          route:details.route??appRoute,context:details.context,error:{type:details.errorType}},at)
        if(!record)return
        const key=DIAGNOSTIC_KEY+session+':'+String(++sequence).padStart(10,'0')
        fallback.set(key,record);fallbackBytes+=recordSize(record)
        while(fallback.size>DIAGNOSTIC_MAX_RECORDS||fallbackBytes>DIAGNOSTIC_MAX_BYTES){removePending(fallback.keys().next().value!);drop('limit')}
        schedule()
      }catch{/* Never impede work. */}
    },
    export(windowHours:WindowHours=24){
      const at=now(),rows=snapshot(at),records=rows.filter(r=>Date.parse(r.timestamp)>at-windowHours*3600000)
      return {schemaVersion:2,windowHours,exportedAt:new Date(at).toISOString(),mode:getMode(),app:{appVersion:version,gitCommitSha:buildSha??null,buildId:buildSha??null,storageSchemaVersion:8,visionModels:{dishes:visionManifest.model.sha256,products:visionManifest.products.sha256}},
        runtime:runtimeMetadata(),bounds:{retentionHours:168,maxRecords:DIAGNOSTIC_MAX_RECORDS,maxBytes:DIAGNOSTIC_MAX_BYTES,count:records.length,firstTimestamp:records[0]?.timestamp??null,lastTimestamp:records.at(-1)?.timestamp??null,droppedCount,dropCountScope:'currentSession',dropReasons:{...dropped},outsideWindowCount:rows.length-records.length,pendingPersistenceCount:fallback.size},records}
    },
  }
}
export const journal=createDiagnosticJournal()
/** Do not inspect error messages, URL, stack or cause. Only established type
 * and a static message from the code catalogue are safe for export. */
export function errorCode(error:unknown):ErrorCode{
  try{if(error instanceof DiagnosticRejection)return error.code;if(!(error instanceof Error))return 'unknown'
  switch(error.name){
    case 'AbortError':return 'aborted'
    case 'NotAllowedError':case 'SecurityError':return 'permission_denied'
    case 'QuotaExceededError':case 'DatabaseClosedError':case 'InvalidStateError':return 'storage_unavailable'
    case 'TimeoutError':return 'timeout'
    case 'NetworkError':return 'network'
    case 'DataError':case 'ValidationError':case 'ZodError':case 'CatalogueError':return 'invalid'
    default:return 'unknown'
  }}catch{return 'unknown'}
}
function errorType(error:unknown):ErrorType|undefined{try{return error instanceof Error&&validType(error.name)?error.name:undefined}catch{return undefined}}
type SpanTrace=DiagnosticTrace&{parentSpanId?:string}
export function beginDiagnostic<C extends DiagnosticCategory>(category:C,action:DiagnosticAction<C>,parent?:DiagnosticTrace,initial?:DiagnosticContext){
  const start=globalThis.performance?.now()??Date.now(), trace:SpanTrace={traceId:parent?.traceId??id(),spanId:id(),parentSpanId:parent?.spanId}
  let closed=false
  journal.record(category,action,'started',undefined,undefined,{trace,context:initial})
  function finish(status:Status,code?:ErrorCode,context?:DiagnosticContext,type?:ErrorType){
    if(closed)return
    closed=true
    try{journal.record(category,action,status,Math.max(0,(globalThis.performance?.now()??Date.now())-start),code,{trace,context,errorType:type})}catch{/* Never impede work. */}
  }
  return Object.assign(finish,{trace})
}
export async function diagnose<C extends DiagnosticCategory,T>(category:C,action:DiagnosticAction<C>,run:(setContext:(context:DiagnosticContext)=>void)=>PromiseLike<T>|T,parent?:DiagnosticTrace):Promise<T>{
  const finish=beginDiagnostic(category,action,parent)
  let context:DiagnosticContext|undefined
  try{const value=await run(next=>{context=next});finish('success',undefined,context);return value}
  catch(error){const code=errorCode(error);finish(error instanceof DiagnosticRejection?'rejected':code==='aborted'?'cancelled':'error',code,error instanceof DiagnosticRejection?{...context,...error.diagnosticContext}:context,errorType(error));throw error}
}
const seenErrors=new WeakSet<object>()
export function captureDiagnosticError(action:'uncaughtError'|'unhandledRejection'|'boundaryError',error:unknown){
 try{if(error&&typeof error==='object'){if(seenErrors.has(error))return;seenErrors.add(error)}journal.record('app',action,'error',undefined,errorCode(error),{errorType:errorType(error)})}catch{/* no recursion */}
}
export function initializeDiagnostics(target:Window){
  journal.prune()
  function capture(action:'uncaughtError'|'unhandledRejection',error:unknown){
    captureDiagnosticError(action,error)
  }
  target.addEventListener('error',event=>capture('uncaughtError',event.error))
  target.addEventListener('unhandledrejection',event=>capture('unhandledRejection',event.reason))
  target.addEventListener('pagehide',()=>journal.prune())
  target.addEventListener('visibilitychange',()=>{if(target.document.hidden)journal.prune()})
  let longTaskCount=0,longTaskMs=0,observer:PerformanceObserver|undefined
  try{if(typeof PerformanceObserver==='function'&&PerformanceObserver.supportedEntryTypes.includes('longtask')){observer=new PerformanceObserver(list=>{if(journal.mode()!=='performance')return;for(const entry of list.getEntries()){longTaskCount++;longTaskMs+=entry.duration}});observer.observe({entryTypes:['longtask']})}}catch{/* unsupported */}
  function flush(){if(journal.mode()==='performance'&&longTaskCount)journal.record('performance','longTasks','success',undefined,undefined,{context:{longTaskCount,longTaskMs}});longTaskCount=longTaskMs=0;journal.prune()}
  target.setInterval(flush,60_000);target.addEventListener('pagehide',flush)
}
