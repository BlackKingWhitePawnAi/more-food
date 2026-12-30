import type {FeatureLike} from 'ol/Feature'
import type {Extent} from 'ol/extent'
import {toLonLat} from 'ol/proj'
import {normalizeMenuText,type VenueDraft,type VenueKind} from '../../domain/venues'
import {validPoint,type GeoPoint,type VenueCandidate} from '../../infrastructure/geo/overpass'

/** Shortbread's POI layer contains rendered points, not canonical OSM object IDs.
 * Never persist these transient keys or manufacture a node/way/relation. */
export const TILE_POI_SOURCE='https://www.openstreetmap.org/copyright'
export type TilePoi=GeoPoint&{key:string;name:string;kind:VenueKind;source:'other';sourceUrl:typeof TILE_POI_SOURCE;approximate:true;address?:never;fetchedAt?:never;sourceId?:never;metadata?:VenueDraft['metadata']}
export type MapPoi=VenueCandidate|TilePoi
export interface VisiblePois{eligible:boolean;rows:TilePoi[];truncated:boolean}
export const emptyVisiblePois:VisiblePois={eligible:false,rows:[],truncated:false}
const maxSnapshot=240
const text=(v:unknown)=>typeof v==='string'&&v.trim()&&!Array.from(v).some(c=>c.charCodeAt(0)<32||c.charCodeAt(0)===127)?v.trim().slice(0,200):undefined
function kindOf(feature:FeatureLike):VenueKind|undefined{
 const a=feature.get('amenity'),s=feature.get('shop')
 if(a==='cafe'||a==='restaurant')return a
 if(a==='fast_food')return 'fastFood'
 if(a==='food_court'||a==='canteen')return 'other'
 if(a==='marketplace'||['supermarket','convenience','grocery','bakery','butcher','confectionery'].includes(String(s)))return 'grocery'
}
const round=(x:number)=>Math.round(x*1e7)/1e7
export const poiKey=(v:MapPoi)=>v.source==='osm'?'osm:'+v.sourceId:v.key
export const tileProvenance=(v:Pick<VenueDraft,'source'|'sourceUrl'>)=>v.source==='other'&&v.sourceUrl===TILE_POI_SOURCE
/** Exact category + normalized name + coordinate (MVT point estimate). No
 * fuzzy merge of adjacent branches of a chain; local explicit IDs remain. */
export function sameTilePoint(a:Pick<VenueDraft,'name'|'kind'|'lat'|'lng'>,b:Pick<VenueDraft,'name'|'kind'|'lat'|'lng'>){
 return a.kind===b.kind&&normalizeMenuText(a.name)===normalizeMenuText(b.name)&&round(a.lat)===round(b.lat)&&round(a.lng)===round(b.lng)
}
export function collectVisiblePois(features:readonly FeatureLike[],extent:Extent,insideViewport:(x:number,y:number)=>boolean=()=>true):VisiblePois{
 const [left,bottom,right,top]=extent;if(left===undefined||bottom===undefined||right===undefined||top===undefined)return emptyVisiblePois
 const points=new Map<string,{row:TilePoi;distance:number}>(),cx=(left+right)/2,cy=(bottom+top)/2
 for(const f of features){
  if(f.get('layer')!=='pois')continue
  const geometry=f.getGeometry();if(!geometry||geometry.getType()!=='Point')continue
  const box=geometry.getExtent(),x=box[0],y=box[1]
  if(x===undefined||y===undefined||!Number.isFinite(x)||!Number.isFinite(y)||x<left||x>right||y<bottom||y>top||!insideViewport(x,y))continue
  const nameRu=text(f.get('name_ru')),original=text(f.get('name')),name=nameRu??original,kind=kindOf(f)
  if(!name||!kind)continue
  const [lng,lat]=toLonLat([x,y]);if(lng===undefined||lat===undefined||!validPoint({lat,lng}))continue
  const point={lat:round(lat),lng:round(lng)},key='tile:'+JSON.stringify([kind,normalizeMenuText(name),point.lat,point.lng])
  if(points.has(key))continue
  const cuisine=text(f.get('cuisine')),metadata={...(nameRu?{nameRu}:{}),...(original&&original!==name?{altNames:[original]}:{}),...(cuisine?{cuisine}:{})}
  const row:TilePoi={...point,key,name,kind,source:'other',sourceUrl:TILE_POI_SOURCE,approximate:true,...(Object.keys(metadata).length?{metadata}:{})}
  points.set(key,{row,distance:(x-cx)**2+(y-cy)**2})
 }
 const sorted=[...points.values()].sort((a,b)=>a.distance-b.distance||a.row.key.localeCompare(b.row.key))
 return {eligible:true,truncated:sorted.length>maxSnapshot,rows:sorted.slice(0,maxSnapshot).map(x=>x.row)}
}
