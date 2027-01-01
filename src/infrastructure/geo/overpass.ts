import {createTranslator} from '../../i18n/translate'
import {diagnose,beginDiagnostic,DiagnosticFailure,type ErrorCode} from '../diagnostics/journal'
import Dexie,{type Table} from 'dexie'
import {dreselEndpoint,dreselRegion} from './dresel-region'
import {normalizeMenuText,safeVenueLink,type VenueKind} from '../../domain/venues'
export interface GeoPoint{lat:number;lng:number}
export interface GeoBounds{south:number;west:number;north:number;east:number}
export interface VenueMetadata{brand?:string;nameRu?:string;altNames?:string[];openingHours?:string;website?:string;phone?:string;cuisine?:string}
export type VenueCandidate=GeoPoint&{name:string;kind:VenueKind;source:'osm';sourceId:string;sourceUrl:string;fetchedAt:string;approximate:boolean;address?:string;metadata?:VenueMetadata}
export interface VenueSearchOptions{category?:'all'|'grocery'|'food';query?:string;nearby?:boolean}
export type PoiProviderName='privateCoffee'|'dresel'
export interface VenueSearchResult{rows:VenueCandidate[];fetchedAt:string;truncated:boolean;stale:boolean;fromCache:boolean;provider?:PoiProviderName;nearby?:boolean}
export interface VenueCacheEntry{key:string;at:number;result:Omit<VenueSearchResult,'stale'|'fromCache'|'provider'|'nearby'>}
export interface VenueCache{get(key:string,now?:number):Promise<VenueCacheEntry|undefined>;put(entry:VenueCacheEntry):Promise<void>;clear():Promise<void>;list?(now:number):Promise<VenueCacheEntry[]>}
const primaryEndpoint='https://overpass.private.coffee/api/interpreter',maxRows=80,maxAge=24*3600000,maxStale=7*maxAge,maxEntries=8
export function validPoint(p:GeoPoint){return Number.isFinite(p.lat)&&Number.isFinite(p.lng)&&Math.abs(p.lat)<=90&&Math.abs(p.lng)<=180}
export function canSearch(b:GeoBounds){return validPoint({lat:b.south,lng:b.west})&&validPoint({lat:b.north,lng:b.east})&&b.north>b.south&&b.east>b.west&&b.north-b.south<=.08&&b.east-b.west<=.08}
export function distanceKm(a:GeoPoint,b:GeoPoint){const r=(n:number)=>n*Math.PI/180,h=Math.sin(r(b.lat-a.lat)/2)**2+Math.cos(r(a.lat))*Math.cos(r(b.lat))*Math.sin(r(b.lng-a.lng)/2)**2;return 12742*Math.asin(Math.sqrt(Math.min(1,Math.max(0,h))))}
const object=(v:unknown)=>v&&typeof v==='object'&&!Array.isArray(v)?v as Record<string,unknown>:undefined
const str=(v:unknown,max=200)=>typeof v==='string'&&v.trim()?v.trim().slice(0,max):undefined
const shop='supermarket|convenience|grocery|bakery|butcher|confectionery'
function kind(t:Record<string,unknown>):VenueKind|undefined{
 if(t.amenity==='cafe')return 'cafe';if(t.amenity==='restaurant')return 'restaurant';if(t.amenity==='fast_food')return 'fastFood';if(['food_court','canteen'].includes(String(t.amenity)))return 'other'
 if(t.amenity==='marketplace'||shop.split('|').includes(String(t.shop)))return 'grocery'
}
export function matchesVenueCandidate(v:Pick<VenueCandidate,'name'|'address'|'metadata'>,query:string){
 const q=normalizeMenuText(query)
 return !q||[v.name,v.address,v.metadata?.brand,v.metadata?.nameRu,...(v.metadata?.altNames??[])].some(x=>x&&normalizeMenuText(x).includes(q))
}
function normalizedOptions(options:VenueSearchOptions){
 const category=options.category??'all',query=normalizeMenuText(options.query??'')
 if(!['all','grocery','food'].includes(category)||query.length>80||query.length===1||Array.from(options.query??'').some(c=>c.charCodeAt(0)<32||c.charCodeAt(0)===127))throw new VenueSearchInputError('searchNameLength')
 return {category,query}
}
// POSIX regex literal with explicit case/ё equivalence; no user syntax reaches QL.
function nameRegex(query:string){
 return Array.from(query).map(c=>{
  if(c===' ')return '[[:space:]]+'
  if(c==='е')return '[еЕёЁ]'
  const upper=c.toUpperCase()
  if(upper!==c&&Array.from(upper).length===1&&/[\p{L}]/u.test(c))return '['+c+upper+']'
  return '.\\+*?[]^$(){}|'.includes(c)?'\\'+c:c
 }).join('')
}
export function buildOverpassQuery(bounds:GeoBounds,options:VenueSearchOptions={}){
 if(!canSearch(bounds))throw new VenueSearchInputError('searchAreaSmall')
 const {category,query}=normalizedOptions(options),box=[bounds.south,bounds.west,bounds.north,bounds.east].map(n=>n.toFixed(6)).join(',')
 const selectors:string[]=[]
 if(category!=='food')selectors.push('["shop"~"^('+shop+')$"]','["amenity"="marketplace"]')
 if(category!=='grocery')selectors.push('["amenity"~"^(cafe|restaurant|fast_food|food_court|canteen)$"]')
 const filters=query?['name','name:ru','brand','alt_name'].map(key=>'["'+key+'"~'+JSON.stringify(nameRegex(query))+']'):['']
 return '[out:json][timeout:8][maxsize:10000000];('+selectors.flatMap(s=>filters.map(f=>'nwr'+s+f+'('+box+');')).join('')+');out center '+(maxRows+1)+';'
}
export function parseOverpass(raw:unknown,bounds:GeoBounds,time:string):VenueCandidate[]{
 const data=object(raw);if(!data||!Array.isArray(data.elements)||data.remark)throw new VenueSearchInputError('searchIncomplete')
 const result=new Map<string,VenueCandidate>()
 for(const value of data.elements.slice(0,maxRows)){
  const r=object(value),tags=object(r?.tags)
  if(!r||!tags||(r.type!=='node'&&r.type!=='way'&&r.type!=='relation')||typeof r.id!=='number'||!Number.isSafeInteger(r.id)||r.id<=0)continue
  const pos=r.type==='node'?r:object(r.center),lat=pos?.lat,lng=pos?.lon,name=str(tags['name:ru'])??str(tags.name)??str(tags.brand),k=kind(tags)
  if(typeof lat!=='number'||typeof lng!=='number'||!validPoint({lat,lng})||lat<bounds.south||lat>bounds.north||lng<bounds.west||lng>bounds.east||!name||!k)continue
  const sourceId=r.type+'/'+r.id,address=[str(tags['addr:city']),[str(tags['addr:street']),str(tags['addr:housenumber'])].filter(Boolean).join(' ')].filter(Boolean).join(', ')
  const metadata:VenueMetadata={}
  const props=[['brand',tags.brand],['nameRu',tags['name:ru']],['openingHours',tags.opening_hours],['phone',tags.phone??tags['contact:phone']],['cuisine',tags.cuisine]] as const
  for(const [key,value] of props){const v=str(value,200);if(v)metadata[key]=v}
  const aliases=[str(tags.name),...(str(tags.alt_name,2400)?.split(';')??[])].flatMap(v=>{const t=str(v);return t&&t!==name?[t]:[]});if(aliases.length)metadata.altNames=[...new Set(aliases)].slice(0,12)
  const website=safeVenueLink(str(tags.website??tags['contact:website'],1000));if(website&&website.length<=1000)metadata.website=website
  result.set(sourceId,{name,kind:k,lat,lng,source:'osm',sourceId,sourceUrl:'https://www.openstreetmap.org/'+sourceId,fetchedAt:time,approximate:r.type!=='node',...(address?{address}:{}),...(Object.keys(metadata).length?{metadata}:{})})
 }
 return [...result.values()]
}
const exactKeys=(v:unknown,keys:readonly string[])=>Boolean(object(v)&&Object.keys(v as object).every(k=>keys.includes(k)))
const canonicalTime=(v:unknown):v is string=>typeof v==='string'&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString()===v
const validText=(v:unknown,max:number):v is string=>typeof v==='string'&&Boolean(v.trim())&&v.length<=max
function validCachedRow(v:VenueCandidate,bounds:GeoBounds,time:string){
 if(!exactKeys(v,['name','kind','lat','lng','source','sourceId','sourceUrl','fetchedAt','approximate','address','metadata'])||!validPoint(v)||v.lat<bounds.south||v.lat>bounds.north||v.lng<bounds.west||v.lng>bounds.east||!validText(v.name,200)||!['grocery','cafe','restaurant','fastFood','other'].includes(v.kind)||v.source!=='osm'||typeof v.sourceId!=='string'||!(/^(node|way|relation)\/[1-9]\d{0,15}$/.test(v.sourceId))||!Number.isSafeInteger(Number(v.sourceId.split('/')[1]))||v.sourceUrl!=='https://www.openstreetmap.org/'+v.sourceId||v.fetchedAt!==time||typeof v.approximate!=='boolean'||v.approximate!==(v.sourceId.split('/')[0]!=='node')||v.address!==undefined&&!validText(v.address,4000))return false
 const m=v.metadata;if(m===undefined)return true
 if(!exactKeys(m,['brand','nameRu','altNames','openingHours','website','phone','cuisine']))return false
 for(const key of ['brand','nameRu','openingHours','phone','cuisine'] as const){if(m[key]!==undefined&&!validText(m[key],200))return false}
 if(m.altNames!==undefined&&(!Array.isArray(m.altNames)||m.altNames.length>12||m.altNames.some(x=>!validText(x,200))))return false
 return m.website===undefined||Boolean(validText(m.website,1000)&&safeVenueLink(m.website)===m.website)
}
function validCacheEntry(entry:VenueCacheEntry,key:string,now:number,bounds:GeoBounds){
 return exactKeys(entry,['key','at','result'])&&entry.key===key&&Number.isFinite(entry.at)&&now>=entry.at&&now-entry.at<=maxStale&&exactKeys(entry.result,['rows','fetchedAt','truncated'])&&Array.isArray(entry.result.rows)&&entry.result.rows.length<=maxRows&&typeof entry.result.truncated==='boolean'&&canonicalTime(entry.result.fetchedAt)&&Date.parse(entry.result.fetchedAt)<=entry.at&&entry.result.rows.every(v=>validCachedRow(v,bounds,entry.result.fetchedAt))&&new Set(entry.result.rows.map(v=>v.sourceId)).size===entry.result.rows.length
}
class MemoryCache implements VenueCache{
 private entries=new Map<string,VenueCacheEntry>()
 async clear(){this.entries.clear()}
 async get(key:string,now=Date.now()){for(const [k,v] of this.entries)if(v.at<now-maxStale)this.entries.delete(k);return this.entries.get(key)}
 async list(now=Date.now()){for(const [k,v] of this.entries)if(v.at<now-maxStale)this.entries.delete(k);return [...this.entries.values()]}
 async put(entry:VenueCacheEntry){this.entries.delete(entry.key);this.entries.set(entry.key,structuredClone(entry));while(this.entries.size>maxEntries){const first=this.entries.keys().next().value;if(first!==undefined)this.entries.delete(first)}}
}
// Isolated disposable cache database is not included in the personal catalogue backup.
export class DexieVenueCache implements VenueCache{
 private readonly db:Dexie
 private readonly table:Table<VenueCacheEntry,string>
 constructor(name='more-food-poi-cache'){this.db=new Dexie(name);this.db.version(1).stores({results:'key,at'});this.table=this.db.table('results')}
 async get(key:string,now=Date.now()){return this.db.transaction('rw',this.table,async()=>{await this.table.where('at').below(now-maxStale).delete();return this.table.get(key)})}
 async clear(){await this.table.clear()}
 async list(now=Date.now()){return this.db.transaction('rw',this.table,async()=>{await this.table.where('at').below(now-maxStale).delete();return this.table.orderBy('at').reverse().limit(maxEntries).toArray()})}
 async put(entry:VenueCacheEntry){await this.db.transaction('rw',this.table,async()=>{await this.table.where('at').below(entry.at-maxStale).delete();await this.table.put(entry);const keys=await this.table.orderBy('at').primaryKeys();if(keys.length>maxEntries)await this.table.bulkDelete(keys.slice(0,-maxEntries))})}
 close(){this.db.close()}
}
const canonical=createTranslator('ru')
export type VenueSearchReason='searchNameLength'|'searchAreaSmall'|'searchIncomplete'|'searchWait'|'searchThrottled'|'searchTemporary'|'searchPlacesUnavailable'|'searchTimeout'|'searchInvalid'|'searchOffline'|'searchOtherWindow'|'searchResponseTooLarge'
export class VenueSearchInputError extends Error{
 constructor(readonly reason:VenueSearchReason){super(canonical(`map.${reason}`))}
}
export class VenueSearchError extends DiagnosticFailure{
 constructor(readonly reason:VenueSearchReason,readonly retryAt?:number,code:ErrorCode='unavailable',readonly fallbackEligible=false,readonly throttled=false){super(code,canonical(`map.${reason}`));this.name='VenueSearchError'}
}
function retryDelay(value:string|null,now:number){
 if(!value)return 15000
 const seconds=/^\d+$/.test(value)?Number(value)*1000:Date.parse(value)-now
 return Number.isFinite(seconds)?Math.max(15000,seconds):15000
}
export class OverpassProvider{
 private last=-Infinity
 private retryAt=-Infinity
 private active=false
 private cacheGeneration=0
 constructor(private readonly request:typeof fetch=(...args)=>fetch(...args),private readonly now=()=>Date.now(),private readonly cache:VenueCache=new MemoryCache(),private readonly endpoint=primaryEndpoint,private readonly provider:PoiProviderName='privateCoffee',private readonly sharedCooldown=false,private readonly fallback=new MemoryCache()){}
 private get cooldownKey(){return 'more-food:poi-cooldown:v1:'+this.provider}
 private readSharedCooldown(){if(!this.sharedCooldown)return -Infinity;try{const raw=localStorage.getItem(this.cooldownKey),at=raw===null?NaN:Number(raw);return Number.isFinite(at)&&at>=0?at:-Infinity}catch{return -Infinity}}
 private writeSharedCooldown(at:number){if(!this.sharedCooldown)return;try{localStorage.setItem(this.cooldownKey,String(Math.max(at,this.readSharedCooldown())))}catch{/* private mode: instance cooldown remains */}}
 private async freshNearby(bounds:GeoBounds,now:number,allowStale=false):Promise<VenueSearchResult|undefined>{
  let entries:VenueCacheEntry[]=[]
  try{entries=await this.cache.list?.(now)??[]}catch{/* memory fallback */}
  entries.push(...await this.fallback.list(now))
  const prefix='osm-v1|'+this.endpoint+'|'
  const overlap=(b:GeoBounds)=>Math.max(0,Math.min(bounds.east,b.east)-Math.max(bounds.west,b.west))*Math.max(0,Math.min(bounds.north,b.north)-Math.max(bounds.south,b.south))/((bounds.east-bounds.west)*(bounds.north-bounds.south))
  for(const entry of entries.filter(e=>object(e)&&Number.isFinite(e.at)).sort((a,b)=>b.at-a.at)){
   if(typeof entry?.key!=='string'||!entry.key.startsWith(prefix)||!allowStale&&now-entry.at>=maxAge)continue
   const numbers=/\((-?\d+\.\d+),(-?\d+\.\d+),(-?\d+\.\d+),(-?\d+\.\d+)\)/.exec(entry.key.slice(prefix.length))
   if(!numbers)continue
   const b={south:Number(numbers[1]),west:Number(numbers[2]),north:Number(numbers[3]),east:Number(numbers[4])}
   if(!canSearch(b)||entry.key!==prefix+buildOverpassQuery(b)||overlap(b)<.8||!validCacheEntry(entry,entry.key,now,b))continue
   const rows=entry.result.rows.filter(v=>v.lat>=bounds.south&&v.lat<=bounds.north&&v.lng>=bounds.west&&v.lng<=bounds.east)
   return {...structuredClone(entry.result),rows,truncated:entry.result.truncated||overlap(b)<.999999,provider:this.provider,nearby:true,fromCache:true,stale:now-entry.at>=maxAge}
  }
 }
 async freshCache(bounds:GeoBounds,options:VenueSearchOptions={},allowStale=false):Promise<VenueSearchResult|undefined>{
  const q=buildOverpassQuery(bounds,options),key='osm-v1|'+this.endpoint+'|'+q,now=this.now()
  let entry:VenueCacheEntry|undefined
  try{entry=await this.cache.get(key,now)}catch{/* memory fallback */}
  const memory=await this.fallback.get(key,now);if(memory&&(!entry||memory.at>entry.at))entry=memory
  if(entry&&(allowStale||now-entry.at<maxAge)&&validCacheEntry(entry,key,now,bounds))return {...structuredClone(entry.result),provider:this.provider,fromCache:true,stale:now-entry.at>=maxAge}
  if(options.nearby&&!options.query&&(options.category??'all')==='all')return this.freshNearby(bounds,now,allowStale)
 }
 async clearCache(){const finish=beginDiagnostic('map','clearCache');this.cacheGeneration++;await this.fallback.clear();try{await this.cache.clear();finish('success');return true}catch{finish('error','storage_unavailable');return false}}
 async search(bounds:GeoBounds,signal?:AbortSignal):Promise<VenueCandidate[]>{return (await this.searchDetailed(bounds,{},signal)).rows}
 async searchDetailed(bounds:GeoBounds,options:VenueSearchOptions={},signal?:AbortSignal):Promise<VenueSearchResult>{return diagnose('map','search',async(setContext,trace)=>{
  const q=buildOverpassQuery(bounds,options),{category,query}=normalizedOptions(options)
  const check=()=>{if(signal?.aborted)throw new DOMException(canonical('map.searchCancelled'),'AbortError')}
  check()
  const key='osm-v1|'+this.endpoint+'|'+q,now=this.now(),generation=this.cacheGeneration
  let cached:VenueCacheEntry|undefined
  try{cached=await this.cache.get(key,now)}catch{/* private/blocked storage */}
  const memory=await this.fallback.get(key,now);if(memory&&(!cached||memory.at>cached.at))cached=memory
  check()
  // Cache can fail or be corrupted. Only exact key/shape/time and bounded rows are usable.
  if(cached&&!validCacheEntry(cached,key,now,bounds))cached=undefined
  const cachedResult=(stale:boolean):VenueSearchResult=>({...structuredClone(cached!.result),provider:this.provider,fromCache:true,stale})
  if(cached&&now-cached.at<maxAge){setContext({provider:this.provider,cache:'hit',outcome:'complete'});return cachedResult(false)}
  if(options.nearby&&!query&&category==='all'){const nearby=await this.freshNearby(bounds,now);check();if(nearby){setContext({provider:this.provider,cache:'hit',outcome:'partial'});return nearby}}
  const stale=()=>cached&&now-cached.at<=maxStale?cachedResult(true):undefined
  if(this.active)throw new VenueSearchError('searchWait',undefined,'invalid')
  const waiting=Math.max(this.last+15000,this.retryAt,this.readSharedCooldown())
  if(now<waiting){const prior=stale();setContext({provider:this.provider,cache:prior?'hit':'miss',outcome:prior?'partial':'blocked',retryAfterSeconds:Math.ceil((waiting-now)/1000)});if(prior)return prior;throw new VenueSearchError('searchThrottled',waiting,'invalid')}
  this.last=now;this.writeSharedCooldown(now+15000);this.active=true
  const controller=new AbortController(),abort=()=>controller.abort(),timer=setTimeout(abort,12000)
  signal?.addEventListener('abort',abort,{once:true})
  let httpStatus:number|undefined
  try{
   check()
   setContext({provider:this.provider,method:'POST',endpoint:'poi-search',cache:'miss'})
   const response=await this.request(this.endpoint,{method:'POST',body:new URLSearchParams({data:q}),signal:controller.signal,credentials:'omit',mode:'cors',redirect:'error',referrerPolicy:'strict-origin-when-cross-origin'})
   httpStatus=response.status;setContext({provider:this.provider,method:'POST',endpoint:'poi-search',httpStatus,network:'online',cache:'miss'})
   const throttled=response.status===429||!response.ok&&['RateLimit-Remaining','X-RateLimit-Remaining'].some(header=>response.headers.get(header)?.trim()==='0')
   const retryAfter=response.headers.get('Retry-After'),outage=[502,503,504].includes(response.status)
   if(throttled||outage||!response.ok&&retryAfter){
    this.retryAt=Math.max(this.retryAt,this.now()+retryDelay(retryAfter,this.now()));this.writeSharedCooldown(this.retryAt)
    setContext({provider:this.provider,method:'POST',endpoint:'poi-search',httpStatus,cache:'miss',network:'online',retryAfterSeconds:Math.ceil((this.retryAt-this.now())/1000)})
    throw new VenueSearchError(throttled?'searchThrottled':'searchTemporary',this.retryAt,'unavailable',outage&&!throttled,throttled)
   }
   if(!response.ok||!response.body)throw new VenueSearchError('searchPlacesUnavailable',undefined,'unavailable')
   const reader=response.body.getReader(),decoder=new TextDecoder();let raw='',bytes=0
   try{for(;;){const part=await reader.read();if(part.done)break;bytes+=part.value.byteLength;if(bytes>2*1024*1024)throw new VenueSearchInputError('searchResponseTooLarge');raw+=decoder.decode(part.value,{stream:true})}raw+=decoder.decode()}catch(e){void reader.cancel();throw e}finally{reader.releaseLock()}
   if(controller.signal.aborted)throw new DOMException(canonical('map.searchCancelled'),'AbortError')
   const obj:unknown=JSON.parse(raw),fetchedAt=new Date(this.now()).toISOString(),elements=object(obj)?.elements
   const rows=parseOverpass(obj,bounds,fetchedAt).filter(v=>(category==='all'||(category==='grocery')===(v.kind==='grocery'))&&matchesVenueCandidate(v,query))
   const entry:VenueCacheEntry={key,at:this.now(),result:{rows,fetchedAt,truncated:Array.isArray(elements)&&elements.length>maxRows}}
   if(generation===this.cacheGeneration){await this.fallback.put(entry);if(generation===this.cacheGeneration)try{await this.cache.put(entry)}catch{/* memory cache is available */}}
   check()
   return {...entry.result,provider:this.provider,stale:false,fromCache:false}
  }catch(e){
   check();const prior=stale(),context={provider:this.provider,method:'POST' as const,endpoint:'poi-search' as const,httpStatus,cache:prior?'hit' as const:'miss' as const,outcome:prior?'partial' as const:'failed' as const,network:controller.signal.aborted?'timeout' as const:httpStatus===undefined?'error' as const:'online' as const,retryAfterSeconds:this.retryAt>this.now()?Math.ceil((this.retryAt-this.now())/1000):undefined}
   setContext(context)
   if(prior){const finish=beginDiagnostic('map','search',trace);finish('error',controller.signal.aborted?'timeout':httpStatus===undefined?'network':'unavailable',context);return prior}
   if(controller.signal.aborted)throw new VenueSearchError('searchTimeout',undefined,'timeout',true)
   if(e instanceof VenueSearchError)throw e
   if(e instanceof SyntaxError)throw new VenueSearchError('searchInvalid',undefined,'invalid')
   if(e instanceof VenueSearchInputError&&e.reason==='searchIncomplete')throw new VenueSearchError(e.reason)
   throw new VenueSearchError('searchPlacesUnavailable',undefined,httpStatus===undefined?'network':'unavailable',httpStatus===undefined)
  }finally{clearTimeout(timer);signal?.removeEventListener('abort',abort);this.active=false}
 })}
}
/** One bounded query flow per tab (and one across tabs where Web Locks
 * are supported). An independent endpoint is attempted once only after a
 * genuine primary outage, never a throttle, abort, invalid input or empty result. */
export class VenueSearchCoordinator{
 private active=false
 private readonly primary:OverpassProvider
 private readonly europe:OverpassProvider
 private readonly asia:OverpassProvider
 constructor(request:typeof fetch=(...args)=>fetch(...args),now=()=>Date.now(),cache:VenueCache=new MemoryCache(),private readonly crossTab=false){
  const fallback=new MemoryCache()
  this.primary=new OverpassProvider(request,now,cache,primaryEndpoint,'privateCoffee',crossTab,fallback)
  this.europe=new OverpassProvider(request,now,cache,dreselEndpoint('europe'),'dresel',crossTab,fallback)
  this.asia=new OverpassProvider(request,now,cache,dreselEndpoint('asia'),'dresel',crossTab,fallback)
 }
 async clearCache(){const results=await Promise.all([this.primary.clearCache(),this.europe.clearCache(),this.asia.clearCache()]);return results.every(Boolean)}
 async searchDetailed(bounds:GeoBounds,options:VenueSearchOptions={},signal?:AbortSignal):Promise<VenueSearchResult>{
  const check=()=>{if(signal?.aborted)throw new DOMException(canonical('map.searchCancelled'),'AbortError')}
  check()
  const region=dreselRegion(bounds),secondary=region==='asia'?this.asia:region==='europe'?this.europe:undefined
  const cached=async(allowStale=false)=>{
   const first=await this.primary.freshCache(bounds,options,allowStale);check();if(first&&!first.stale&&!first.nearby)return first
   const second=await secondary?.freshCache(bounds,options,allowStale);check()
   if(!first)return second
   if(!second)return first
   // Prefer fresh over stale, exact area over overlapping area, then newest.
   const rank=(result:VenueSearchResult)=>Number(result.stale)*2+Number(Boolean(result.nearby))
   return rank(second)<rank(first)||rank(second)===rank(first)&&Date.parse(second.fetchedAt)>Date.parse(first.fetchedAt)?second:first
  }
  const cacheHit=(result:VenueSearchResult)=>{const finish=beginDiagnostic('map','search');finish('success',undefined,{provider:result.provider,cache:'hit',outcome:result.stale||result.nearby?'partial':'complete'});return result}
  const blocked=(reason:VenueSearchReason,offline=false):never=>{const finish=beginDiagnostic('map','search');finish('error',offline?'network':'unavailable',{cache:'miss',outcome:'blocked',...(offline?{network:'offline'}:{})});throw new VenueSearchError(reason,undefined,offline?'network':'unavailable')}
  // Provider rows retain endpoint/status/cooldown diagnostics, but only the
  // final unresolved query is eligible for one technical report. A recovered
  // failure must be invisible to the notification stack.
  const unresolved=(error:unknown):never=>{
   check()
   if(error instanceof VenueSearchError&&!error.throttled&&['network','timeout','unavailable'].includes(error.code)&&!(typeof navigator!=='undefined'&&navigator.onLine===false)){
    const finish=beginDiagnostic('map','searchFinal')
    finish('error',error.code,{endpoint:'poi-search',cache:'miss',outcome:'failed'},undefined,undefined,error)
   }
   throw error
  }
  const prior=await cached();if(prior)return cacheHit(prior)
  if(this.crossTab&&typeof navigator!=='undefined'&&navigator.onLine===false){const stale=await cached(true);if(stale)return cacheHit(stale);return blocked('searchOffline',true)}
  if(this.active)return blocked('searchWait')
  this.active=true
  const execute=async()=>{
   check()
   const hit=await cached();if(hit)return cacheHit(hit)
   try{return await this.primary.searchDetailed(bounds,options,signal)}
   catch(error){
    check()
    if(!secondary||!(error instanceof VenueSearchError)||!error.fallbackEligible){const stale=await cached(true);if(stale)return cacheHit(stale);return unresolved(error)}
    // No third network attempt; the primary cooldown is already recorded.
    try{return await secondary.searchDetailed(bounds,options,signal)}catch(fallbackError){check();const stale=await cached(true);if(stale)return cacheHit(stale);return unresolved(fallbackError)}
   }
  }
  try{
   if(this.crossTab&&typeof navigator!=='undefined'&&navigator.locks){
    return await navigator.locks.request('more-food-poi-search',{ifAvailable:true},async lock=>{
     check()
     if(!lock){const hit=await cached();if(hit)return cacheHit(hit);return blocked('searchOtherWindow')}
     return execute()
    })
   }
   return await execute()
  }finally{this.active=false}
 }
}
export const venueProvider=new VenueSearchCoordinator(undefined,undefined,new DexieVenueCache(),true)
