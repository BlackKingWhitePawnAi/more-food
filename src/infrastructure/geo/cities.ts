import {createTranslator} from '../../i18n/translate'
const canonical=createTranslator('ru')
export type CityLoadReason='cityDataInvalid'|'cityRecordInvalid'|'cityDataUnavailable'|'cityDataFallback'
export class CityLoadError extends Error{
 constructor(readonly reason:CityLoadReason){super(canonical(`map.${reason}`))}
}
import {diagnose} from '../diagnostics/journal'
import {normalizeSearch} from '../../domain/catalogue/validation'
import {validPoint,type GeoPoint} from './overpass'
const FILE='data/map-cities-v1.json',BYTES=2780167,SHA='c380d7cc0caa2e9d0c8311c771881579d2dd764bb651d29fcc7d3657a9b2bedf'
const SOURCE_SHA='6c43e3d549b3a91ade2b244a915c6c5d8bd86dff05a5479811ec40e480b7544e'
export interface MapCity extends GeoPoint{ id:number;name:string;country:string;population:number;aliases:string[] }
export function parseCities(raw:unknown):MapCity[]{
 if(!raw||typeof raw!=='object'||Array.isArray(raw))throw new CityLoadError('cityDataInvalid')
 const r=raw as Record<string,unknown>
 if(Object.keys(r).length!==4||r.source!=='GeoNames cities15000'||r.license!=='CC BY 4.0'||r.sourceSha256!==SOURCE_SHA||!Array.isArray(r.cities)||r.cities.length!==34318)throw new CityLoadError('cityDataInvalid')
 const seen=new Set<number>()
 return r.cities.map(value=>{
   if(!Array.isArray(value)||value.length!==7)throw new CityLoadError('cityRecordInvalid')
   const [id,name,country,lat,lng,population,aliases]=value
   if(!Number.isSafeInteger(id)||id<=0||seen.has(id)||typeof name!=='string'||!name.trim()||typeof country!=='string'||!/^[A-Z]{2}$/.test(country)||typeof lat!=='number'||typeof lng!=='number'||!validPoint({lat,lng})||!Number.isSafeInteger(population)||population<0||!Array.isArray(aliases)||aliases.length>17||aliases.some(a=>typeof a!=='string'||!a||a.length>100))throw new CityLoadError('cityRecordInvalid')
   seen.add(id)
   return {id,name,country,lat,lng,population,aliases} as MapCity
 })
}
export function searchCities(cities:readonly MapCity[],query:string):MapCity[]{
 const key=normalizeSearch(query)
 if(key.length<2)return []
 const found=cities.flatMap(city=>{
   const names=[city.name,...city.aliases].map(normalizeSearch),rank=names.some(n=>n===key)?0:names.some(n=>n.startsWith(key))?1:-1
   return rank<0?[]:[{city,rank}]
 })
 return found.sort((a,b)=>a.rank-b.rank||b.city.population-a.city.population).slice(0,8).map(e=>e.city)
}
export async function loadMapCities(signal:AbortSignal):Promise<MapCity[]>{return diagnose('map','loadCities',async setContext=>{
 const url=new URL(import.meta.env.BASE_URL+FILE,document.baseURI)
 if(url.origin!==location.origin)throw new CityLoadError('cityDataUnavailable')
 setContext({method:'GET',endpoint:'cities'})
 const response=await fetch(url,{signal,credentials:'omit',redirect:'error'})
 setContext({method:'GET',endpoint:'cities',httpStatus:response.status,network:'online'})
 if(response.status!==200||response.redirected||!response.body)throw new CityLoadError('cityDataFallback')
 const bytes=new Uint8Array(BYTES),reader=response.body.getReader();let offset=0
 try{for(;;){const {done,value}=await reader.read();if(done)break;if(offset+value.length>bytes.length)throw new CityLoadError('cityDataInvalid');bytes.set(value,offset);offset+=value.length}}
 finally{await reader.cancel().catch(()=>{});reader.releaseLock()}
 if(offset!==bytes.length||Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('')!==SHA)throw new CityLoadError('cityDataInvalid')
 return parseCities(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes)))
})}
