import {validPoint,type GeoPoint} from './overpass'

export const MAP_LOCATION_KEY='more-food:map-location:v1'
export interface MapPosition{point:GeoPoint;zoom:number}
export interface MapPreference{version:1;view:MapPosition;point?:GeoPoint;city?:string;tiles?:boolean}
export const DEFAULT_MAP_VIEW:MapPosition={point:{lat:0,lng:0},zoom:2}

function object(value:unknown):Record<string,unknown>|undefined{
 return value&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,unknown>:undefined
}
function parsePoint(value:unknown):GeoPoint|undefined{
 const v=object(value)
 if(typeof v?.lat==='number'&&typeof v.lng==='number'&&validPoint({lat:v.lat,lng:v.lng}))return {lat:v.lat,lng:v.lng}
}
export function parseMapPreference(value:unknown):MapPreference|undefined{
 const v=object(value),view=object(v?.view),center=parsePoint(view?.point)
 if(v?.version!==1||!center||typeof view?.zoom!=='number'||!Number.isFinite(view.zoom)||view.zoom<2||view.zoom>19)return
 const point=parsePoint(v.point)
 if(v.point!==undefined&&!point)return
 const city=point&&typeof v.city==='string'&&v.city.trim()&&v.city.length<=200?v.city:undefined
 return {version:1,view:{point:center,zoom:view.zoom},...(point?{point}:{}),...(city?{city}:{}),...(typeof v.tiles==='boolean'?{tiles:v.tiles}:{})}
}
export function readMapPreference():MapPreference|undefined{
 try{return parseMapPreference(JSON.parse(localStorage.getItem(MAP_LOCATION_KEY)??'null'))}catch{return undefined}
}
export function writeMapPreference(preference:MapPreference):boolean{
 const valid=parseMapPreference(preference)
 if(!valid)return false
 try{
  const serialized=JSON.stringify(valid)
  if(localStorage.getItem(MAP_LOCATION_KEY)!==serialized)localStorage.setItem(MAP_LOCATION_KEY,serialized)
  return localStorage.getItem(MAP_LOCATION_KEY)===serialized
 }catch{return false}
}

/** Remove an old precise location even if the browser refuses new writes. */
export function clearMapPreference(tiles:boolean):'reset'|'removed'|'failed'{
 if(writeMapPreference({version:1,view:DEFAULT_MAP_VIEW,tiles}))return 'reset'
 try{localStorage.removeItem(MAP_LOCATION_KEY);return localStorage.getItem(MAP_LOCATION_KEY)===null?'removed':'failed'}catch{return 'failed'}
}
