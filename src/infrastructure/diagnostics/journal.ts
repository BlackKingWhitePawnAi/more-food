import visionManifest from '../vision/manifest.json'
import {APP_VERSION} from '../../app/appVersion'

/** Logging accepts only these static action names. Never pass a payload or a user string. */
export const diagnosticActions = {
  catalogue: ['saveIngredient','saveProduct','setPreferredProduct','deleteIngredient','deleteProduct','deletePhoto'],
  recipes: ['save','copy','delete','saveStarter','scheduleStarter','recordStarterCookingNow','seriesStarter','import','loadStarter'],
  planning: ['saveSettings','applyNutritionProfile','saveManualNutritionTargets','clearNutritionTargets','createCookingSeries','disableCookingSeries','scheduleCooking','scheduleRestaurantEating','scheduleRestaurantRepeat','voidRestaurantConsumption','voidConsumption','recordProductEating','recordStockEating','recordScannedEating','applyNutritionCorrection','applyProductNutritionCorrections','scheduleDirectEating','scheduleEating','copyMeal','setBatchExpiry','skipMeal','moveMeal','assignProduct','markCooked','markEaten','eatCookedBatchNow','eatCookedGroupNow','discardExpiredBatch','discardCookedBatch','recordCookingNow'],
  stock: ['addExistingStock','purchase','purchaseIngredientNeed','purchaseIngredient','recordIngredientEating','adjust','reverseOperation','importReceipt'],
  sharing: ['prepare','commitOutgoing','import','shareApp'],
  map: ['saveVenue','archiveVenue','saveRestaurantRecipe','archiveRestaurantRecipe','commitMenuImport','search','searchFinal','locate','clearCache','resetLocation','loadCities'],
  scanner: ['session','camera','cameraInitialized','photo','foodPhoto','lookupOff','lookupCatalogue','qr','barcodeDetected','foodRecognition','modelLoad','modelInferenceFailed','inference','foodPrediction','offImage','actionSelected','actionCompleted'],
  ocr: ['recognize','readPhoto'],
  settings: ['saveTheme','exportBackup','inspectBackup','restoreBackup','requestNotifications','saveNotifications','readNotification','readAllNotifications','exportJournal'],
  operation: ['suspend','resume','cancelRequest'],
  app: ['uncaughtError','unhandledRejection','boundaryError','resourceError'],
  ui: ['validation','question'],
  pwa: ['check','install','update','state'],
  database: ['open','seed','transaction'],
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
  method:['GET','POST'],endpoint:['off-product','off-image','poi-search','cities','recipe-json','starter-recipes','starter-normalized','vision-model','vision-worker'],provider:['privateCoffee','dresel'],backend:['wasm','webgpu','unknown'],
  facingMode:['user','environment','left','right'],permission:['granted','denied','unknown'],
  model:['union','products','dishes','tesseract','paddle','unknown'],cache:['hit','miss','unknown'],
  state:['checking','ready','waiting','unsupported','unavailable'],transaction:['committed','rolledBack','notStarted','notCommitted'],
  mode:['barcode','food','receipt','share','smart'],network:['online','offline','timeout','error','unknown'],
} as const
const numericFields=['width','height','fps','httpStatus','requiredIngredientsCount','missingIngredientsCount','processedFrames','skippedFrames','failedFrames','detectedFrames','confidenceSamples','inferenceMs','confidence','modelsReady','modelsFailed','longTaskCount','longTaskMs','retryAfterSeconds','schemaVersion'] as const
type ContextEnum = {[K in keyof typeof enumFields]?: (typeof enumFields)[K][number]}
export type DiagnosticContext=ContextEnum & Partial<Record<typeof numericFields[number],number>>
/** Context is closed by event, not merely by field name. No strings apart from
 * known enum members and no user IDs, text, raw URLs, codes or arbitrary errors. */
export const diagnosticContextFields:Readonly<Record<string,readonly (keyof DiagnosticContext)[]>>={
  'scanner.session':['mode','reason'],'scanner.camera':['reason','permission','mode'],
  'scanner.cameraInitialized':['width','height','fps','facingMode','permission'],
  'scanner.barcodeDetected':['format'],'scanner.lookupCatalogue':['outcome'],
  'scanner.lookupOff':['outcome','method','endpoint','httpStatus','reason','network','retryAfterSeconds'],
  'scanner.offImage':['method','endpoint','httpStatus','network','outcome'],
  'map.search':['method','endpoint','provider','httpStatus','network','outcome','cache','retryAfterSeconds'],
  'map.searchFinal':['endpoint','outcome','cache'],
  'map.loadCities':['method','endpoint','httpStatus','network'],'recipes.import':['method','endpoint','httpStatus','network'],'recipes.loadStarter':['method','endpoint','httpStatus','network'],
  'scanner.qr':['outcome','format','reason'],'scanner.foodRecognition':['reason','processedFrames','skippedFrames','outcome'],
  'scanner.modelLoad':['model','backend','cache','modelsReady','modelsFailed','reason','method','endpoint','httpStatus','network'],
  'scanner.modelInferenceFailed':['model','inferenceMs','outcome'],'scanner.inference':['model','processedFrames','failedFrames','detectedFrames','confidenceSamples','inferenceMs','confidence','outcome','reason'],
  'scanner.foodPrediction':['outcome'],'scanner.actionSelected':['intent'],'scanner.actionCompleted':['intent','outcome','reason'],
  'planning.markCooked':['requiredIngredientsCount','missingIngredientsCount','transaction','outcome'],
  'ocr.recognize':['model','backend','outcome','reason'],'pwa.state':['state'],'database.open':['schemaVersion'],'database.transaction':['transaction'],
  'performance.longTasks':['longTaskCount','longTaskMs'],
}
const errorTypes=['AbortError','NotAllowedError','SecurityError','QuotaExceededError','DatabaseClosedError','InvalidStateError','TransactionInactiveError','ConstraintError','BulkError','TimeoutError','NetworkError','DataError','ValidationError','ZodError','CatalogueError','RecipeError','ShareError','BackupError','VenueSearchError','TypeError','RangeError','ReferenceError','BusinessRuleError','DiagnosticFailure','Error'] as const
type ErrorType=typeof errorTypes[number]
const frameModules=['planning','catalogue','recipes','diagnostics','scanner','vision','ocr','pwa','app','bundle'] as const
type FrameModule=typeof frameModules[number]
type SafeFrame={module:FrameModule;line:number;column:number}
type ErrorEvidence={type?:ErrorType;stack?:SafeFrame[];cause?:{code:ErrorCode;type?:ErrorType}}
function safeFrames(value:unknown):SafeFrame[]|undefined{
 if(!Array.isArray(value))return
 const result:SafeFrame[]=[]
 for(const row of value.slice(0,6)){
  if(!row||typeof row!=='object'||!frameModules.includes(row.module)||!Number.isSafeInteger(row.line)||!Number.isSafeInteger(row.column)||row.line<1||row.line>1000000||row.column<1||row.column>1000000)continue
  result.push({module:row.module,line:row.line,column:row.column})
 }
 return result.length?result:undefined
}
function safeEvidence(value:unknown):ErrorEvidence{
 if(!value||typeof value!=='object')return {}
 const raw=value as {type?:unknown;stack?:unknown;cause?:{code?:unknown;type?:unknown}},stack=safeFrames(raw.stack)
 return {...(validType(raw.type)?{type:raw.type}:{}),...(stack?{stack}:{}),...(validCode(raw.cause?.code)?{cause:{code:raw.cause.code,...(validType(raw.cause?.type)?{type:raw.cause.type}:{})}}:{})}
}
export const diagnosticErrorMessages:Record<ErrorCode,string>={aborted:'Operation interrupted',permission_denied:'Permission denied',storage_unavailable:'Storage unavailable',timeout:'Operation timed out',network:'Network failure',invalid:'Validation failed',unavailable:'Resource unavailable',unknown:'Unclassified error',INSUFFICIENT_STOCK:'Insufficient stock',NOT_FOUND:'Record not found',INVALID_STATE:'Invalid operation state',INVALID_DATE:'Invalid date',INVALID_RECIPE:'Invalid recipe',CONFLICT:'Conflicting operation'}
export class DiagnosticRejection extends Error {
  constructor(public readonly code:ErrorCode,message:string,public readonly diagnosticContext:DiagnosticContext={}){super(message);this.name='BusinessRuleError'}
}
export class DiagnosticFailure extends Error{
 constructor(public readonly code:ErrorCode,message:string){super(message);this.name='DiagnosticFailure'}
}
export type DiagnosticTrace={traceId:string;spanId?:string}
interface DiagnosticDetails {causeRef?:unknown;trace?:DiagnosticTrace;spanEvent?:boolean;context?:DiagnosticContext;errorType?:ErrorType;errorEvidence?:ErrorEvidence;route?:Route}
export interface DiagnosticRecord {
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
  error?:{code:ErrorCode;message:string}&ErrorEvidence
}
export const LEGACY_DIAGNOSTIC_KEY = 'more-food:diagnostics:v1:'
export const DIAGNOSTIC_KEY = 'more-food:diagnostics:v2:'
export const DIAGNOSTIC_WINDOW_MS = 168*60*60*1000
export const DIAGNOSTIC_MAX_RECORDS = 10000
export const DIAGNOSTIC_MAX_BYTES = 5*1024*1024
const MODE_KEY='more-food:diagnostics:mode:v2'
const STATS_KEY='more-food:diagnostics:stats:v2:'
const CLEAR_KEY='more-food:diagnostics:clear-generation:v2'
export const INCIDENT_KEY='more-food:diagnostics:incident:v1:'
export const INCIDENT_TTL_MS=24*3600_000
export const INCIDENT_MAX_COUNT=5
export const INCIDENT_MAX_CHARS=192*1024
const INCIDENCE_DEDUPE_MS=5000
export interface IncidentRef {id:string;at:string;code:ErrorCode}
export interface IncidentEnvelope {formatVersion:1;incident:IncidentRef;windowStart:string;windowEnd:string;truncatedCount:number;storageAvailable:boolean;journal:unknown}
type StoredIncident=IncidentEnvelope&{_generation:string}
function technical(row:DiagnosticRecord){
 const code=row.errorCode
 if(row.status!=='error'||!code||!['network','timeout','storage_unavailable','unavailable','unknown'].includes(code))return false
 // Validation, denied permission, unsupported optional APIs, known blocked
 // requests and high-frequency intermediate observations are not incidents.
 const action=row.category+'.'+row.action
 if(['scanner.inference','scanner.modelInferenceFailed','settings.exportJournal','settings.requestNotifications','sharing.shareApp','pwa.install','map.locate','map.search'].includes(action))return false
 if(action==='map.searchFinal'&&(row.context?.outcome!=='failed'||row.context.cache!=='miss'))return false
 if(row.context?.outcome==='blocked'||row.context?.retryAfterSeconds!==undefined&&row.context.httpStatus===undefined)return false
 if((action==='scanner.lookupOff'||action==='scanner.offImage')&&code==='unavailable'&&!row.context?.network&&!row.context?.httpStatus)return false
 return true
}
const MAX_RECORD_CHARS = 2000
const FUTURE_GRACE_MS = 5*60*1000
const version=APP_VERSION
const shaPattern=/^[0-9a-f]{40}$/
const buildSha=typeof __MF_BUILD_SHA__!=='undefined'&&shaPattern.test(__MF_BUILD_SHA__)?__MF_BUILD_SHA__:undefined
declare const __MF_BUILD_SHA__:string
const validAction=(category:unknown,action:unknown):category is DiagnosticCategory =>
  typeof category==='string'&&Object.hasOwn(diagnosticActions,category)&&
  (diagnosticActions[category as DiagnosticCategory] as readonly unknown[]).includes(action)
const validStatus=(s:unknown):s is Status=>s==='success'||s==='error'||s==='cancelled'||s==='rejected'||s==='started'
const validCode=(s:unknown):s is ErrorCode=>errors.includes(s as ErrorCode)
const validType=(s:unknown):s is ErrorType=>errorTypes.includes(s as ErrorType)
const isId=(value:unknown):value is string=>typeof value==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value)
function id(){try{return globalThis.crypto.randomUUID()}catch{return '00000000-0000-4000-8000-'+Array.from({length:12},()=>Math.floor(Math.random()*16).toString(16)).join('')}}
export function createDiagnosticTrace():DiagnosticTrace{return {traceId:id()}}
function contextOf(category:string,action:string,input:unknown):DiagnosticContext|undefined{
 if(!input||typeof input!=='object')return
 const source=input as Record<string,unknown>,result:Record<string,string|number>={}
 for(const field of diagnosticContextFields[category+'.'+action]??[]){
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
  if(legacy&&(status==='started'||status==='rejected'))return
  if(!legacy&&(!isId(row.eventId)||!isId(row.sessionId)||!isId(row.traceId)||!isId(row.spanId)))return
  const code=status!=='success'&&status!=='started'&&validCode(row.errorCode)?row.errorCode:undefined
  const evidence=legacy?{}:safeEvidence(row.error)
  const result:DiagnosticRecord={sourceSchemaVersion:legacy?1:2,timestamp:new Date(at).toISOString(),category:row.category,action:row.action as DiagnosticAction<DiagnosticCategory>,
    status,level:status==='started'?'debug':status==='error'?'error':status==='rejected'?'warn':'info',version:row.version,
    ...(typeof row.durationMs==='number'&&Number.isFinite(row.durationMs)&&row.durationMs>=0&&row.durationMs<=DIAGNOSTIC_WINDOW_MS?{durationMs:Math.round(row.durationMs)}:{}),
    ...(code?{errorCode:code,error:{code,...evidence,message:diagnosticErrorMessages[code]}}:{})}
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
let databaseSchemaVersion:number|null=null
export function setDiagnosticDatabaseVersion(value:number){if(Number.isFinite(value)&&value>0&&value<10000)databaseSchemaVersion=value}
let pwaState:DiagnosticContext['state']='checking'
type WorkerBuild={version:string;gitCommitSha:string|null;appVersion:string|null}
let activeWorker:WorkerBuild|null=null,availableWorker:WorkerBuild|null=null
export function setDiagnosticWorker(which:'active'|'available',raw:unknown){
 const value=raw as Partial<WorkerBuild>|null
 const checked=value&&typeof value.version==='string'&&/^[0-9a-f]{24}$/.test(value.version)?{version:value.version,appVersion:typeof value.appVersion==='string'&&/^(0|[1-9]\d{0,3})\.(0|[1-9]\d{0,3})\.(0|[1-9]\d{0,3})$/.test(value.appVersion)?value.appVersion:null,gitCommitSha:typeof value.gitCommitSha==='string'&&shaPattern.test(value.gitCommitSha)?value.gitCommitSha:null}:null
 if(which==='active')activeWorker=checked;else availableWorker=checked
}
export function setDiagnosticRoute(route:Route){if(routes.includes(route)&&route!==appRoute){appRoute=route;journal.record('navigation','route','success')}}
export function setDiagnosticPwaState(state:DiagnosticContext['state']){if(state!==pwaState){pwaState=state;journal.record('pwa','state','success',undefined,undefined,{context:{state}})}}
function safely<T>(read:()=>T,fallback:T):T{try{return read()}catch{return fallback}}
function longTasksSupported(){return safely(()=>typeof PerformanceObserver==='function'&&Array.isArray(PerformanceObserver.supportedEntryTypes)&&PerformanceObserver.supportedEntryTypes.includes('longtask'),false)}
function runtimeMetadata(){
 const n=typeof navigator!=='undefined'?navigator:undefined,ua=safely(()=>n?.userAgent??'','')
 const browserPatterns=[['Edge',/Edg(?:A|iOS)?\/(\d{1,4})/],['Samsung Internet',/SamsungBrowser\/(\d{1,4})/],['Chrome',/(?:Chrome|CriOS)\/(\d{1,4})/],['Firefox',/(?:Firefox|FxiOS)\/(\d{1,4})/],['Safari',/Version\/(\d{1,4}).*Safari/]] as const
 const browser=browserPatterns.map(([name,pattern])=>({name,major:pattern.exec(ua)?.[1]})).find(b=>b.major!==undefined)
 const os=/Android/.test(ua)?'Android':/iPhone|iPad|iPod/.test(ua)?'iOS':/Windows/.test(ua)?'Windows':/Mac OS/.test(ua)?'macOS':/Linux/.test(ua)?'Linux':'unknown'
 return {os,browser:browser?.name??'unknown',browserMajor:browser?.major?Number(browser.major):null,
   mobile:/Android|iPhone|iPad|Mobile/.test(ua),standalone:safely(()=>typeof window!=='undefined'&&Boolean(window.matchMedia?.('(display-mode: standalone)')?.matches||(n as Navigator&{standalone?:boolean}|undefined)?.standalone),false),
   online:safely(()=>n?.onLine??null,null),cameraApi:safely(()=>typeof n?.mediaDevices?.getUserMedia==='function',false),wasm:typeof WebAssembly==='object',
   webgpu:safely(()=>Boolean(n&&'gpu' in n),false),longTasksSupported:longTasksSupported(),serviceWorker:{state:pwaState,controlled:safely(()=>Boolean(n?.serviceWorker?.controller),false),activeBuildSha:activeWorker?.gitCommitSha??null,activeVersion:activeWorker?.version??null,activeAppVersion:activeWorker?.appVersion??null,availableBuildSha:availableWorker?.gitCommitSha??null,availableVersion:availableWorker?.version??null,availableAppVersion:availableWorker?.appVersion??null}}
}
export function createDiagnosticJournal({storage=()=>typeof window!=='undefined'?window.localStorage:undefined,now=Date.now}:{
  storage?:()=>Store|undefined;now?:()=>number
}={}){
  const session=id()
  let sequence=0,timer:Timer|undefined,storageErrorCount=0
  const dropped={expired:0,limit:0,invalid:0,storage:0}
  const fallback=new Map<string,DiagnosticRecord>(),pendingGenerations=new Map<string,string>()
  let fallbackBytes=0,mutationsSincePrune=0,generation='initial'
  const modeListeners=new Set<(mode:DiagnosticMode)=>void>()
  const incidents=new Map<string,StoredIncident>(),incidentListeners=new Set<(incident:IncidentRef)=>void>()
  let errorIncidents=new WeakMap<object,IncidentRef>()
  const traceIncidents=new Map<string,{ref:IncidentRef;time:number}>()
  const errorObject=(value:unknown):object|undefined=>value&&typeof value==='object'?value:undefined
  function readGeneration(store:Store|undefined){try{const value=store?.getItem(CLEAR_KEY);return isId(value)?value:store?'initial':generation}catch{return generation}}
  function syncGeneration(store:Store|undefined){
    const next=readGeneration(store)
    if(next!==generation){
      generation=next
      incidents.clear();traceIncidents.clear();errorIncidents=new WeakMap()
      for(const [key,epoch] of pendingGenerations)if(epoch!==next)removePending(key)
      storageErrorCount=0;mutationsSincePrune=0;for(const key of Object.keys(dropped) as (keyof typeof dropped)[])dropped[key]=0
    }
    return next
  }
  function storedGeneration(row:unknown){const value=(row as {_generation?:unknown}|null)?._generation;return isId(value)?value:'initial'}
  function encodeRow(row:DiagnosticRecord,epoch:string){return JSON.stringify({...row,_generation:epoch})}

  function mode():DiagnosticMode{try{const m=storage()?.getItem(MODE_KEY);if(m==='debug')return m}catch{/* unavailable */}return 'basic'}
  let modeOverride:DiagnosticMode|undefined
  const getMode=()=>modeOverride??mode()
  function drop(reason:keyof typeof dropped){dropped[reason]++}
  const statsKey=STATS_KEY+session
  function persistedDrops(store:Store|undefined,at:number){
    const total={...dropped}
    if(!store)return total
    // Session-scoped eviction counters survive restart without a persistent
    // identifier or cross-tab read/modify/write race. Old rows age out.
    try{
      const keys:string[]=[]
      for(let i=0;i<store.length;i++){const key=store.key(i);if(key?.startsWith(STATS_KEY)&&key!==statsKey)keys.push(key)}
      for(const key of keys){
        let row:{at?:unknown;reasons?:Record<string,unknown>;_generation?:unknown}|undefined
        try{const raw=store.getItem(key);if(raw&&raw.length<=512)row=JSON.parse(raw)}catch{/* invalid */}
        if(storedGeneration(row)!==generation||typeof row?.at!=='number'||!Number.isFinite(row.at)||row.at<=at-DIAGNOSTIC_WINDOW_MS||row.at>at+FUTURE_GRACE_MS){try{if(readGeneration(store)===generation)store.removeItem(key)}catch{/* no permission */}continue}
        for(const reason of Object.keys(total) as (keyof typeof dropped)[]){const value=row.reasons?.[reason];if(typeof value==='number'&&Number.isSafeInteger(value)&&value>=0&&value<=10000000)total[reason]+=value}
      }
    }catch{/* retain current memory counters */}
    return total
  }
  function saveDrops(store:Store|undefined,at:number){if(store&&Object.values(dropped).some(Boolean))try{store.setItem(statsKey,JSON.stringify({at,reasons:dropped,_generation:generation}))}catch{/* memory counters still exported */}}

  function validateSnapshot(value:unknown,at:number,legacy:boolean){
    const stamp=(value as {timestamp?:unknown}|null)?.timestamp
    const time=typeof stamp==='string'?Date.parse(stamp):NaN
    return validate(value,time>at&&time<=now()+FUTURE_GRACE_MS?time:at,legacy)
  }
  const recordSize=(row:DiagnosticRecord)=>JSON.stringify(row).length*2
  function removePending(key:string){const row=fallback.get(key);if(row){fallbackBytes-=recordSize(row);fallback.delete(key);pendingGenerations.delete(key)}}
  function snapshot(at:number,retries=1):DiagnosticRecord[]{
    mutationsSincePrune=0
    if(timer!==undefined){clearTimeout(timer);timer=undefined}
    const rows=new Map<string,DiagnosticRecord>()
    let store:Store|undefined
    try{store=storage()}catch{/* unavailable in this context */}
    if(!store)storageErrorCount++
    const epoch=syncGeneration(store)
    const remove=(key:string)=>{try{if(readGeneration(store)===epoch)store?.removeItem(key)}catch{/* best effort eviction */}}
    if(store){
      const keys=new Set<string>()
      try{
        const length=store.length
        for(let i=0;i<length;i++){const key=store.key(i);if(key?.startsWith(DIAGNOSTIC_KEY)||key?.startsWith(LEGACY_DIAGNOSTIC_KEY))keys.add(key)}
      }catch{storageErrorCount++/* use entries already discovered */}
      for(const key of keys){
        try{
          const raw=store.getItem(key)
          if(raw===null)continue
          let row:DiagnosticRecord|undefined,parsed:unknown
          try{if(raw.length<=MAX_RECORD_CHARS){parsed=JSON.parse(raw);if(storedGeneration(parsed)===epoch)row=validateSnapshot(parsed,at,key.startsWith(LEGACY_DIAGNOSTIC_KEY))}}catch{/* malformed */}
          if(row)rows.set(key,row)
          else {if(storedGeneration(parsed)===epoch){const stamp=(parsed as {timestamp?:string}|undefined)?.timestamp;drop(stamp&&Date.parse(stamp)<=at-DIAGNOSTIC_WINDOW_MS?'expired':'invalid')}remove(key)}
        }catch{storageErrorCount++/* read error is not permission to delete */}
      }
    }
    for(const [key,value] of fallback){
      const row=pendingGenerations.get(key)===epoch?validateSnapshot(value,at,false):undefined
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
      try{if(readGeneration(store)!==epoch)break;store.setItem(key,encodeRow(row,epoch));removePending(key)}catch{storageErrorCount++;break}
    }
    if(readGeneration(store)!==epoch){syncGeneration(store);return retries?snapshot(at,retries-1):[]}
    saveDrops(store,at);persistedDrops(store,at)
    return kept.map(([,row])=>row).filter(row=>Date.parse(row.timestamp)<=at)
  }
  function flushPending(){
    timer=undefined
    if(mutationsSincePrune+fallback.size>=128){try{snapshot(now())}catch{/* never impede work */};return}
    let store:Store|undefined
    try{store=storage()}catch{/* unavailable */}
    const epoch=syncGeneration(store)
    if(store)for(const [key,row] of fallback){
      try{if(readGeneration(store)!==epoch)break;store.setItem(key,encodeRow(row,epoch));removePending(key);mutationsSincePrune++}catch{storageErrorCount++;break}
    }
    // Append batches write only new rows; prune/update totals periodically
    // rather than scanning all stored records on each camera event.
    if(readGeneration(store)!==epoch){syncGeneration(store);return}
    saveDrops(store,now())
    if(mutationsSincePrune>=128)try{snapshot(now())}catch{/* never impede work */}
  }
  function schedule(){if(timer===undefined)timer=setTimeout(()=>{try{flushPending()}catch{/* never impede work */}},250)}

  function exportData(windowHours:WindowHours=24,windowEnd=now(),inclusive=false){
    if(![1,24,168].includes(windowHours))windowHours=24
    const at=now(),end=Number.isFinite(windowEnd)?Math.min(at,windowEnd):at,start=end-windowHours*3600000
    const rows=snapshot(at),records=rows.filter(r=>{const time=Date.parse(r.timestamp);return time<=end&&(inclusive?time>=start:time>start)})
    let store:Store|undefined;try{store=storage()}catch{/* memory only */}
    const reasons=persistedDrops(store,at),droppedCount=Object.values(reasons).reduce((sum,n)=>sum+n,0)
    return {schemaVersion:2,windowHours,exportedAt:new Date(at).toISOString(),mode:getMode(),app:{appVersion:version,gitCommitSha:buildSha??null,buildId:buildSha??null,storageSchemaVersion:databaseSchemaVersion,visionModels:{dishes:visionManifest.model.sha256,products:visionManifest.products.sha256}},
      runtime:runtimeMetadata(),bounds:{retentionHours:168,maxRecords:DIAGNOSTIC_MAX_RECORDS,maxBytes:DIAGNOSTIC_MAX_BYTES,count:records.length,firstTimestamp:records[0]?.timestamp??null,lastTimestamp:records.at(-1)?.timestamp??null,droppedCount,dropCountScope:'retainedSessions',dropReasons:reasons,storageErrorCount,outsideWindowCount:rows.length-records.length,pendingPersistenceCount:fallback.size},records}
  }
  function incidentStorage(){try{return storage()}catch{return undefined}}
  // Stored incidents are untrusted. This index only reads bounded static
  // metadata; the full strict v2 export contract is checked before TXT/UI.
  function incidentIndex(prefer?:string):StoredIncident[]{
    const store=incidentStorage(),epoch=syncGeneration(store),at=now()
    const all=new Map(incidents)
    const remove=(key:string)=>{incidents.delete(key);try{if(readGeneration(store)===epoch)store?.removeItem(INCIDENT_KEY+key)}catch{/* memory remains usable */}}
    if(store)try{
      const keys:string[]=[]
      for(let i=0;i<store.length;i++){const key=store.key(i);if(key?.startsWith(INCIDENT_KEY))keys.push(key)}
      for(const key of keys){
        try{const raw=store.getItem(key)
          if(raw&&raw.length<=INCIDENT_MAX_CHARS){const value=JSON.parse(raw) as StoredIncident;if(!all.has(key.slice(INCIDENT_KEY.length)))all.set(key.slice(INCIDENT_KEY.length),value)}
          else if(raw)remove(key.slice(INCIDENT_KEY.length))
        }catch{/* malformed or inaccessible */}
      }
    }catch{/* bounded memory remains usable */}
    const valid:StoredIncident[]=[]
    for(const [key,value] of all){
      const ref=value?.incident,date=Date.parse(ref?.at??'')
      if(value?.formatVersion!==1||value._generation!==epoch||!ref||key!==ref.id||!isId(ref.id)||!validCode(ref.code)||!Number.isFinite(date)||new Date(date).toISOString()!==ref.at||date>at||date<=at-INCIDENT_TTL_MS){remove(key);continue}
      valid.push(value)
    }
    valid.sort((a,b)=>Number(b.incident.id===prefer)-Number(a.incident.id===prefer)||b.incident.at.localeCompare(a.incident.at)||b.incident.id.localeCompare(a.incident.id))
    for(const extra of valid.slice(INCIDENT_MAX_COUNT))remove(extra.incident.id)
    if(readGeneration(store)!==epoch){syncGeneration(store);return []}
    return valid.slice(0,INCIDENT_MAX_COUNT)
  }
  function rememberIncident(row:DiagnosticRecord,cause:unknown,hasTrace:boolean):IncidentRef|undefined{
    if(!technical(row)||!row.eventId||!row.errorCode)return
    const obj=errorObject(cause),known=obj?errorIncidents.get(obj):undefined,time=Date.parse(row.timestamp)
    if(known&&incidents.has(known.id)&&time-Date.parse(known.at)<INCIDENT_TTL_MS)return known
    const traceKey=hasTrace?row.traceId+':'+row.errorCode:undefined
    const existing=traceKey?traceIncidents.get(traceKey):undefined
    if(existing&&incidents.has(existing.ref.id)&&time-existing.time<INCIDENCE_DEDUPE_MS){
      if(obj)errorIncidents.set(obj,existing.ref)
      return existing.ref
    }
    const ref:IncidentRef={id:row.eventId,at:row.timestamp,code:row.errorCode}
    const store=incidentStorage(),epoch=syncGeneration(store),data=exportData(1,time,true)
    // A duplicate stored event key or pending flush is not a second event.
    const byId=new Set<string>()
    const records=data.records.filter(r=>{if(!r.eventId)return true;if(byId.has(r.eventId))return false;byId.add(r.eventId);return true})
    if(!byId.has(ref.id))records.push(row)
    records.sort((a,b)=>a.timestamp.localeCompare(b.timestamp))
    const initial=records.length
    const envelope:StoredIncident={formatVersion:1,incident:ref,windowStart:new Date(time-3600_000).toISOString(),windowEnd:row.timestamp,
      truncatedCount:0,storageAvailable:Boolean(store)&&data.bounds.storageErrorCount===0,journal:data,_generation:epoch}
    // Always retain the primary event. Other recent events are preferred;
    // memory and persisted snapshots each have a conservative bounded size.
    let bytes=0
    const keep:DiagnosticRecord[]=[]
    for(let i=records.length-1;i>=0;i--){const current=records[i]!
      if(current.eventId===ref.id)continue
      const size=JSON.stringify(current).length+1
      if(bytes+size>INCIDENT_MAX_CHARS-8192)break
      bytes+=size;keep.push(current)
    }
    keep.push(row);keep.sort((a,b)=>a.timestamp.localeCompare(b.timestamp));data.records=keep
    data.bounds={...data.bounds,count:keep.length,firstTimestamp:keep[0]?.timestamp??null,lastTimestamp:keep.at(-1)?.timestamp??null}
    envelope.truncatedCount=initial-keep.length
    if(readGeneration(store)!==epoch)return
    incidents.set(ref.id,envelope)
    if(obj)errorIncidents.set(obj,ref)
    if(traceKey){traceIncidents.set(traceKey,{ref,time});while(traceIncidents.size>64)traceIncidents.delete(traceIncidents.keys().next().value!)}
    incidentIndex(ref.id)
    try{if(store&&readGeneration(store)===epoch){const serialized=JSON.stringify(envelope);if(serialized.length<=INCIDENT_MAX_CHARS)store.setItem(INCIDENT_KEY+ref.id,serialized)}}catch{envelope.storageAvailable=false;storageErrorCount++;data.bounds.storageErrorCount=storageErrorCount}
    if(readGeneration(store)!==epoch){syncGeneration(store);return}
    for(const listener of incidentListeners)try{listener({...ref})}catch{/* never impede the failed operation */}
    return ref
  }
  return {
    mode:getMode,
    subscribeIncidents(listener:(ref:IncidentRef)=>void){incidentListeners.add(listener);return ()=>{incidentListeners.delete(listener)}},
    currentIncidents(){try{syncGeneration(incidentStorage());return [...incidents.values()].filter(entry=>Date.parse(entry.incident.at)>now()-INCIDENT_TTL_MS).map(entry=>({...entry.incident}))}catch{return []}},
    incidentForError(error:unknown){try{syncGeneration(incidentStorage());const object=errorObject(error),ref=object?errorIncidents.get(object):undefined;return ref&&incidents.has(ref.id)&&Date.parse(ref.at)>now()-INCIDENT_TTL_MS?ref:undefined}catch{return undefined}},
    recentIncidents(){try{return incidentIndex().map(row=>({...row.incident}))}catch{return []}},
    latestIncident(){try{const entry=incidentIndex()[0];return entry?{...entry.incident}:undefined}catch{return undefined}},
    incident(id:string):unknown{try{if(!isId(id))return;const entry=incidentIndex().find(row=>row.incident.id===id);if(entry){const {_generation,...snapshot}=entry;void _generation;return JSON.parse(JSON.stringify(snapshot)) as unknown}}catch{/* report unavailable */}},
    slice(windowEnd=now()){return exportData(1,windowEnd,true)},
    subscribeMode(listener:(mode:DiagnosticMode)=>void){modeListeners.add(listener);return ()=>modeListeners.delete(listener)},
    setMode(value:DiagnosticMode){if(!['basic','debug','performance'].includes(value))return;modeOverride=value;try{if(value!=='performance')storage()?.setItem(MODE_KEY,value)}catch{/* current session still works */}for(const listener of modeListeners)try{listener(value)}catch{/* no effect on log */}},
    prune(){try{snapshot(now());incidentIndex()}catch{/* Never impede work. */}},
    clear(){
      let cleared=true
      if(timer!==undefined){clearTimeout(timer);timer=undefined}
      fallback.clear();pendingGenerations.clear();fallbackBytes=0;incidents.clear();traceIncidents.clear();errorIncidents=new WeakMap()
      try{
        const store=storage()
        if(store){
          const next=id()
          store.setItem(CLEAR_KEY,next)
          syncGeneration(store)
          if(readGeneration(store)!==next)cleared=false
          const keys:string[]=[]
          for(let i=0;i<store.length;i++){const k=store.key(i);if(k?.startsWith(DIAGNOSTIC_KEY)||k?.startsWith(LEGACY_DIAGNOSTIC_KEY)||k?.startsWith(STATS_KEY)||k?.startsWith(INCIDENT_KEY))keys.push(k)}
          for(const key of keys){
            if(readGeneration(store)!==next)break // newer explicit clear owns the next generation
            let parsed:unknown;try{const raw=store.getItem(key);if(raw&&raw.length<=(key.startsWith(INCIDENT_KEY)?INCIDENT_MAX_CHARS:MAX_RECORD_CHARS))parsed=JSON.parse(raw)}catch{/* malformed */}
            if(storedGeneration(parsed)!==next)store.removeItem(key)
          }
        }
      }catch{cleared=false}
      storageErrorCount=0;for(const k of Object.keys(dropped) as (keyof typeof dropped)[])dropped[k]=0
      return cleared
    },
    record<C extends DiagnosticCategory>(category:C,action:DiagnosticAction<C>,status:Status,durationMs?:number,errorCode?:ErrorCode,details:DiagnosticDetails={}){
      try{
        if(!validAction(category,action)||!validStatus(status))return
        if(category==='navigation'&&getMode()==='basic'||category==='performance'&&getMode()!=='performance'||category==='scanner'&&action==='inference'&&getMode()!=='performance')return
        let store:Store|undefined;try{store=storage()}catch{/* bounded memory */}
        const epoch=syncGeneration(store),at=now()
        if((status==='error'||status==='rejected')&&!validCode(errorCode))errorCode='unknown'
        const record=validate({timestamp:new Date(at).toISOString(),category,action,status,durationMs,errorCode,version,gitCommitSha:buildSha,
          eventId:id(),sessionId:session,traceId:details.trace?.traceId??id(),spanId:details.spanEvent?details.trace?.spanId??id():id(),parentSpanId:details.spanEvent?(details.trace as SpanTrace|undefined)?.parentSpanId:details.trace?.spanId,
          route:details.route??appRoute,context:details.context,error:{type:details.errorType,...details.errorEvidence}},at)
        if(!record)return
        const key=DIAGNOSTIC_KEY+session+':'+String(++sequence).padStart(10,'0')
        fallback.set(key,record);pendingGenerations.set(key,epoch);fallbackBytes+=recordSize(record)
        while(fallback.size>DIAGNOSTIC_MAX_RECORDS||fallbackBytes>DIAGNOSTIC_MAX_BYTES){removePending(fallback.keys().next().value!);drop('limit')}
        schedule()
        return rememberIncident(record,details.causeRef,Boolean(details.trace))
      }catch{/* Never impede work. */}
    },
    export(windowHours:WindowHours=24){return exportData(windowHours)}
  }
}
export const journal=createDiagnosticJournal()
/** Do not read messages or export arbitrary URL, stack or cause strings.
 * Established types and fixed source-position categories are safe evidence. */
export function errorCode(error:unknown):ErrorCode{
  try{if(error instanceof DiagnosticRejection||error instanceof DiagnosticFailure)return error.code;if(!(error instanceof Error))return 'unknown'
  switch(error.name){
    case 'AbortError':return 'aborted'
    case 'NotAllowedError':case 'SecurityError':return 'permission_denied'
    case 'QuotaExceededError':case 'DatabaseClosedError':case 'InvalidStateError':case 'TransactionInactiveError':return 'storage_unavailable'
    case 'ConstraintError':case 'BulkError':return 'CONFLICT'
    case 'TimeoutError':return 'timeout'
    case 'NetworkError':return 'network'
    case 'DataError':case 'ValidationError':case 'ZodError':case 'CatalogueError':case 'RecipeError':case 'ShareError':case 'BackupError':return 'invalid'
    default:return 'unknown'
  }}catch{return 'unknown'}
}
function errorType(error:unknown):ErrorType|undefined{try{return error instanceof Error&&validType(error.name)?error.name:undefined}catch{return undefined}}
function errorEvidence(error:unknown):ErrorEvidence{
 try{
  if(!(error instanceof Error))return {}
  const stack:SafeFrame[]=[]
  for(const row of (typeof error.stack==='string'?error.stack.slice(0,12000):'').split('\n').slice(0,30)){
   const source=/\/src\/(?:infrastructure|features)\/(planning|catalogue|recipes|diagnostics|scanner|vision|ocr|pwa)\/[A-Za-z0-9_./-]+\.(?:tsx?|js):([0-9]{1,7}):([0-9]{1,7})\)?$/.exec(row)
   const bundle=/\/assets\/(?:index|ScannerDialog|App|MapScreen)-[A-Za-z0-9_-]{6,12}\.js:([0-9]{1,7}):([0-9]{1,7})\)?$/.exec(row)
   if(source)stack.push({module:source[1] as FrameModule,line:Number(source[2]),column:Number(source[3])})
   else if(bundle)stack.push({module:'bundle',line:Number(bundle[1]),column:Number(bundle[2])})
   if(stack.length>=6)break
  }
  const cause=error.cause instanceof Error?{code:errorCode(error.cause),type:errorType(error.cause)}:undefined
  return {type:errorType(error),stack:safeFrames(stack),cause}
 }catch{return {type:errorType(error)}}
}
type SpanTrace=DiagnosticTrace&{parentSpanId?:string}
export function beginDiagnostic<C extends DiagnosticCategory>(category:C,action:DiagnosticAction<C>,parent?:DiagnosticTrace,initial?:DiagnosticContext){
  const start=globalThis.performance?.now()??Date.now(), trace:SpanTrace={traceId:parent?.traceId??id(),spanId:id(),parentSpanId:parent?.spanId}
  const elapsed=()=>Math.max(0,(globalThis.performance?.now()??Date.now())-start)
  let closed=false
  journal.record(category,action,'started',undefined,undefined,{trace,spanEvent:true,context:initial})
  function finish(status:Exclude<Status,'started'>,code?:ErrorCode,context?:DiagnosticContext,type?:ErrorType,evidence?:ErrorEvidence,causeRef?:unknown){
    if(closed)return
    closed=true
    try{journal.record(category,action,status,elapsed(),code,{trace,spanEvent:true,context,errorType:type,errorEvidence:evidence,causeRef})}catch{/* Never impede work. */}
  }
  return Object.assign(finish,{trace,elapsed})
}
export async function diagnose<C extends DiagnosticCategory,T>(category:C,action:DiagnosticAction<C>,run:(setContext:(context:DiagnosticContext)=>void,trace:DiagnosticTrace)=>PromiseLike<T>|T,parent?:DiagnosticTrace,abortIsError=false):Promise<T>{
  const finish=beginDiagnostic(category,action,parent)
  let context:DiagnosticContext|undefined
  try{const value=await run(next=>{context=next},finish.trace);finish('success',undefined,context);return value}
  catch(error){try{const raw=errorCode(error),code=raw==='unknown'&&context?.endpoint&&context.httpStatus===undefined&&error instanceof TypeError?'network':raw==='unknown'&&context?.httpStatus!==undefined&&context.httpStatus>=400?'unavailable':raw,rejection=error instanceof DiagnosticRejection;finish(rejection||code==='invalid'||['CatalogueError','RecipeError','ShareError','BackupError','ValidationError','ZodError'].includes(errorType(error)??'')?'rejected':code==='aborted'&&!abortIsError?'cancelled':'error',code,rejection?{...context,...error.diagnosticContext}:code==='network'&&context?.endpoint&&!context.network?{...context,network:'error'}:context,errorType(error),errorEvidence(error),error)}catch{finish('error','unknown',context)}throw error}
}
const initializedTargets=new WeakSet<Window>()
const seenErrors=new WeakMap<object,IncidentRef|undefined>()
export function captureDiagnosticError(action:'uncaughtError'|'unhandledRejection'|'boundaryError',error:unknown){
 try{
  const code=errorCode(error)
  if(error instanceof DiagnosticRejection||['aborted','invalid','permission_denied','CONFLICT','NOT_FOUND','INVALID_STATE','INVALID_DATE','INVALID_RECIPE','INSUFFICIENT_STOCK'].includes(code))return
  const known=journal.incidentForError(error);if(known)return known
  const object=error&&typeof error==='object'?error:undefined
  if(object&&seenErrors.has(object)){const old=seenErrors.get(object);if(old&&journal.incident(old.id))return old;if(!old)return}
  const ref=journal.record('app',action,'error',undefined,code,{errorType:errorType(error),errorEvidence:errorEvidence(error),causeRef:error})
  if(object)seenErrors.set(object,ref)
  return ref
 }catch{/* no recursion */}
}
export function initializeDiagnostics(target:Window){
  if(initializedTargets.has(target))return
  initializedTargets.add(target)
  journal.prune()
  target.addEventListener('error',(event:Event)=>{
    if(event instanceof ErrorEvent){captureDiagnosticError('uncaughtError',event.error);return}
    // Capture necessary application script/stylesheet resource failures only.
    // No resource URLs or image/photo failures are copied into the journal.
    const el=event.target
    if(el instanceof HTMLScriptElement||el instanceof HTMLLinkElement&&el.rel==='stylesheet')journal.record('app','resourceError','error',undefined,'unavailable')
  },true)
  target.addEventListener('unhandledrejection',event=>captureDiagnosticError('unhandledRejection',event.reason))
  target.document.addEventListener('visibilitychange',()=>{if(target.document.hidden)journal.prune()})
  let longTaskCount=0,longTaskMs=0,observer:PerformanceObserver|undefined
  function observeMode(mode:DiagnosticMode){
    observer?.disconnect();observer=undefined;longTaskCount=longTaskMs=0
    if(mode!=='performance'||!longTasksSupported())return
    try{observer=new PerformanceObserver(list=>{if(journal.mode()!=='performance')return;for(const entry of list.getEntries()){longTaskCount++;longTaskMs+=entry.duration}});observer.observe({entryTypes:['longtask']})}catch{/* unsupported */}
  }
  journal.subscribeMode(observeMode);observeMode(journal.mode())
  function flush(){if(journal.mode()==='performance'&&longTaskCount)journal.record('performance','longTasks','success',undefined,undefined,{context:{longTaskCount,longTaskMs}});longTaskCount=longTaskMs=0;journal.prune()}
  target.setInterval(flush,60_000);target.addEventListener('pagehide',flush)
}
