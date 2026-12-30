// Geofabrik public extract extent metadata, not a POI/map download.
// https://download.geofabrik.de/asia/asia.geojson
// https://download.geofabrik.de/europe/europe.geojson
import regions from './dresel-regions.json'
import type {GeoBounds} from './overpass'
type Coordinate=readonly number[]
function inside(lng:number,lat:number,ring:readonly Coordinate[]){
 let result=false
 for(let i=0,j=ring.length-1;i<ring.length;j=i++){
  const a=ring[i]!,b=ring[j]!,x=a[0]!,y=a[1]!,u=b[0]!,v=b[1]!
  if((y>lat)!==(v>lat)&&lng<(u-x)*(lat-y)/(v-y)+x)result=!result
 }
 return result
}
function covered(bounds:GeoBounds,region:readonly (readonly (readonly Coordinate[])[])[]){
 const {south,west,north,east}=bounds
 const probes=[[west,south],[west,north],[east,south],[east,north],[(west+east)/2,(south+north)/2]]
 return region.some(polygon=>probes.every(([lng,lat])=>inside(lng!,lat!,polygon[0]??[])&&!polygon.slice(1).some(h=>inside(lng!,lat!,h))))
}
/** Only positively verified regional endpoints. No guessing by country, no
 * endpoint cycling on empty responses. Both regions overlap at some borders;
 * the documented fixed order is Asia, then Europe. */
export function dreselRegion(bounds:GeoBounds):'asia'|'europe'|undefined{
 if(covered(bounds,regions.asia))return 'asia'
 if(covered(bounds,regions.europe))return 'europe'
}
export const dreselEndpoint=(region:'asia'|'europe')=>region==='asia'?'https://ovp.dresel.systems/api-as/interpreter':'https://ovp.dresel.systems/api/interpreter'
