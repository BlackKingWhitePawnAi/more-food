import type {VenueKind} from '../../domain/venues'
export interface GeoPoint{lat:number;lng:number}
export interface GeoBounds{south:number;west:number;north:number;east:number}
export type VenueCandidate=GeoPoint&{name:string;kind:VenueKind;source:'osm';sourceId:string;sourceUrl:string;fetchedAt:string;approximate:boolean;address?:string}
export function validPoint(p:GeoPoint){return Number.isFinite(p.lat)&&Number.isFinite(p.lng)&&Math.abs(p.lat)<=90&&Math.abs(p.lng)<=180}
export function canSearch(b:GeoBounds){return validPoint({lat:b.south,lng:b.west})&&validPoint({lat:b.north,lng:b.east})&&b.north>b.south&&b.east>b.west&&b.north-b.south<=.08&&b.east-b.west<=.08}
export function distanceKm(a:GeoPoint,b:GeoPoint){const r=(n:number)=>n*Math.PI/180,h=Math.sin(r(b.lat-a.lat)/2)**2+Math.cos(r(a.lat))*Math.cos(r(b.lat))*Math.sin(r(b.lng-a.lng)/2)**2;return 12742*Math.asin(Math.sqrt(Math.min(1,Math.max(0,h))))}
const object=(v:unknown)=>v&&typeof v==='object'&&!Array.isArray(v)?v as Record<string,unknown>:undefined
const str=(v:unknown)=>typeof v==='string'&&v.trim()?v.trim().slice(0,200):undefined
function kind(t:Record<string,unknown>):VenueKind|undefined{
 if(t.amenity==='cafe')return 'cafe';if(t.amenity==='restaurant')return 'restaurant';if(t.amenity==='fast_food')return 'fastFood';if(t.amenity==='food_court')return 'other'
 if(['supermarket','convenience','grocery'].some(k=>t.shop===k))return 'grocery'
}
export function parseOverpass(raw:unknown,bounds:GeoBounds,time:string):VenueCandidate[]{
 const data=object(raw);if(!data||!Array.isArray(data.elements)||data.remark)throw new Error('Сервис карты не завершил поиск.')
 const result=new Map<string,VenueCandidate>()
 for(const value of data.elements.slice(0,80)){
  const r=object(value),tags=object(r?.tags)
  if(!r||!tags||(r.type!=='node'&&r.type!=='way'&&r.type!=='relation')||typeof r.id!=='number'||!Number.isSafeInteger(r.id)||r.id<=0)continue
  const pos=r.type==='node'?r:object(r.center),lat=pos?.lat,lng=pos?.lon,name=str(tags.name),k=kind(tags)
  if(typeof lat!=='number'||typeof lng!=='number'||!validPoint({lat,lng})||lat<bounds.south||lat>bounds.north||lng<bounds.west||lng>bounds.east||!name||!k)continue
  const sourceId=r.type+'/'+r.id,address=[str(tags['addr:street']),str(tags['addr:housenumber'])].filter(Boolean).join(' ')
  result.set(sourceId,{name,kind:k,lat,lng,source:'osm',sourceId,sourceUrl:'https://www.openstreetmap.org/'+sourceId,fetchedAt:time,approximate:r.type!=='node',...(address?{address}:{})})
 }
 return [...result.values()]
}
export class OverpassProvider{
 private last=-Infinity
 private cache=new Map<string,{at:number;rows:VenueCandidate[]}>()
 constructor(private readonly request:typeof fetch=(...args)=>fetch(...args),private readonly now=()=>Date.now()){}
 async search(bounds:GeoBounds,signal?:AbortSignal):Promise<VenueCandidate[]>{
  if(!canSearch(bounds))throw new Error('Приблизьте небольшой район.')
  if(signal?.aborted)throw new DOMException('Отменено','AbortError')
  const box=[bounds.south,bounds.west,bounds.north,bounds.east].map(n=>n.toFixed(6)).join(','),now=this.now(),cached=this.cache.get(box)
  if(cached&&now>=cached.at&&now-cached.at<300000)return structuredClone(cached.rows)
  if(now-this.last<15000)throw new Error('Подождите 15 секунд перед новым поиском.')
  this.last=now
  // The community fallback was verified with a generic public test area.
  // Only a single user-triggered search can reach either instance, with
  // bounded bbox, one fallback on availability failure, never evade 429.
  const providers=['https://overpass.private.coffee/api/interpreter','https://overpass-api.de/api/interpreter']
  for(const endpoint of providers){
   if(signal?.aborted)throw new DOMException('Отменено','AbortError')
   const controller=new AbortController(),abort=()=>controller.abort(),timer=setTimeout(abort,12000)
   signal?.addEventListener('abort',abort,{once:true})
   try{
    const url=new URL(endpoint)
    url.searchParams.set('data','[out:json][timeout:8][maxsize:10000000];(nwr["amenity"~"^(cafe|restaurant|fast_food|food_court)$"]('+box+');nwr["shop"~"^(supermarket|convenience|grocery)$"]('+box+'););out center 80;')
    const response=await this.request(url.toString(),{signal:controller.signal,credentials:'omit',mode:'cors',redirect:'error',referrerPolicy:'strict-origin-when-cross-origin'})
    if(response.status===429){throw new Error('Сервис карты ограничил число запросов. Повторите позже.')}
    if(!response.ok||!response.body)throw new Error('Сервис карты недоступен.')
    const reader=response.body.getReader(),decoder=new TextDecoder();let raw='',bytes=0
    try{for(;;){const part=await reader.read();if(part.done)break;bytes+=part.value.byteLength;if(bytes>2*1024*1024)throw new Error('Слишком большой ответ.');raw+=decoder.decode(part.value,{stream:true})}raw+=decoder.decode()}catch(e){void reader.cancel();throw e}finally{reader.releaseLock()}
    if(controller.signal.aborted)throw new DOMException('Отменено','AbortError')
    const rows=parseOverpass(JSON.parse(raw),bounds,new Date(now).toISOString())
    this.cache.set(box,{at:now,rows:structuredClone(rows)});while(this.cache.size>8){const first=this.cache.keys().next().value;if(first!==undefined)this.cache.delete(first)}
    return rows
   }catch(e){
    if(signal?.aborted)throw new DOMException('Отменено','AbortError')
    if(e instanceof Error&&e.message.includes('ограничил число запросов'))throw e
    if(endpoint===providers.at(-1))throw new Error('Поиск заведений недоступен. Повторите позже или добавьте место вручную.',{cause:e})
   }finally{clearTimeout(timer);signal?.removeEventListener('abort',abort)}
  }
  throw new Error('Поиск заведений недоступен.')

 }
}
export const venueProvider=new OverpassProvider()
