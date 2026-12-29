import {mapColors,mapFonts,mapGeometry} from '../../design/render-tokens'
import type {FeatureLike} from 'ol/Feature'
import MVT from 'ol/format/MVT'
import VectorTileLayer from 'ol/layer/VectorTile'
import VectorTileSource from 'ol/source/VectorTile'
import Fill from 'ol/style/Fill'
import Stroke from 'ol/style/Stroke'
import Style from 'ol/style/Style'
import Text from 'ol/style/Text'

/** Configuration is a same-origin data file, deliberately not worker-cached
 * so the official service can be disabled/reconfigured without changing JS. */
export function validateVectorTemplate(value:unknown):string|undefined{
 if(!value||typeof value!=='object'||Array.isArray(value))return
 const template=(value as {template?:unknown}).template
 return typeof template==='string'&&/^https:\/\/vector\.openstreetmap\.org\/shortbread_v[1-9][0-9]*\/\{z\}\/\{x\}\/\{y\}\.mvt$/.test(template)?template:undefined
}
export async function loadVectorTemplate(signal:AbortSignal):Promise<string>{
 const response=await fetch(import.meta.env.BASE_URL+'map-vector-source.json',{signal,cache:'no-cache',credentials:'same-origin',redirect:'error'})
 if(!response.ok||response.redirected)throw Error('Map configuration unavailable')
 const template=validateVectorTemplate(await response.json())
 if(!template)throw Error('Map configuration invalid')
 return template
}
export const OSM_ATTRIBUTION='© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap contributors</a>'

const fill=(color:string,zIndex:number,stroke?:string)=>new Style({fill:new Fill({color}),...(stroke?{stroke:new Stroke({color:stroke,width:.5})}:{}),zIndex})
const line=(color:string,width:number,zIndex:number,lineDash?:number[])=>new Style({stroke:new Stroke({color,width,lineDash,lineCap:'round',lineJoin:'round'}),zIndex})
const ocean=fill(mapColors.ocean,0),water=fill(mapColors.water,3),green=fill(mapColors.green,1),land=fill(mapColors.land,1),site=fill(mapColors.site,2),building=fill(mapColors.building,5,mapColors.buildingStroke)
const river=line(mapColors.river,1.4,4),pier=line(mapColors.pier,1.2,4),rail=line(mapColors.rail,1.2,8,[4,3]),regionalBoundary=line(mapColors.regionalBoundary,1,7,[4,4]),ferry=line(mapColors.ferry,1,5,[5,4])
const minorRoad=[line(mapColors.minorRoad,2.8,9),line(mapColors.minorRoadCenter,1.7,10)],road=[line(mapColors.road,4.1,11),line(mapColors.roadCenter,2.9,12)],mainRoad=[line(mapColors.mainRoad,5.2,13),line(mapColors.mainRoadCenter,3.8,14)],path=line(mapColors.path,.8,8,[2,3])
const greenKinds=new Set(['forest','grass','meadow','park','garden','village_green','recreation_ground','wood','scrub','heath','grassland','orchard','vineyard','allotments','nature_reserve','cemetery','golf_course','pitch'])
const majorKinds=new Set(['motorway','trunk','primary','motorway_link','trunk_link','primary_link'])
const roadKinds=new Set(['secondary','tertiary','secondary_link','tertiary_link'])
const pathKinds=new Set(['path','footway','cycleway','bridleway','steps','track'])
const labelCache=new Map<string,Style>()
function label(value:string,kind:'place'|'street'|'water'|'region'|'address'):Style|undefined{
 const name=value.trim().slice(0,120);if(!name)return
 const key=kind+':'+name
 const old=labelCache.get(key);if(old)return old
 if(labelCache.size>=600)labelCache.delete(labelCache.keys().next().value!)
 const style=new Style({zIndex:kind==='street'?20:kind==='address'?19:25,text:new Text({
  text:name,font:kind==='place'?mapFonts.place:kind==='region'?mapFonts.region:mapFonts.other,
  placement:kind==='street'?'line':'point',overflow:kind!=='street',
  fill:new Fill({color:kind==='water'?mapColors.waterText:kind==='region'?mapColors.regionText:mapColors.label}),stroke:new Stroke({color:mapColors.labelOutline,width:mapGeometry.labelOutlineWidth})
 })})
 labelCache.set(key,style);return style
}
function nameOf(feature:FeatureLike):string{const name=feature.get('name:ru')??feature.get('name_ru')??feature.get('name');return typeof name==='string'?name:''}
const zoomOf=(resolution:number)=>Math.log2(156543.03392804097/resolution)

/** Shortbread 1.x local cartography. Political boundaries are not modified
 * in OSM data: ALL country lines (admin_level 2, disputed or maritime) are
 * omitted uniformly. Only confirmed region-level lines are rendered. */
export function shortbreadStyle(feature:FeatureLike,resolution:number):Style|Style[]|undefined{
 const layer=feature.get('layer'),kind=String(feature.get('kind')??''),zoom=zoomOf(resolution)
 switch(layer){
  case 'boundaries':return Number(feature.get('admin_level'))===4?regionalBoundary:undefined
  case 'boundary_labels':return zoom<=9?label(nameOf(feature),'region'):undefined
  case 'ocean':return ocean
  case 'water_polygons':return water
  case 'water_lines':return river
  case 'dam_lines':case 'pier_lines':return pier
  case 'dam_polygons':case 'pier_polygons':return site
  case 'water_polygons_labels':return label(nameOf(feature),'water')
  case 'land':return greenKinds.has(kind)?green:land
  case 'sites':return greenKinds.has(kind)?green:site
  case 'buildings':return building
  case 'street_polygons':case 'bridges':return site
  case 'streets':return feature.get('rail')===true?rail:majorKinds.has(kind)?mainRoad:roadKinds.has(kind)?road:pathKinds.has(kind)?path:minorRoad
  case 'ferries':return ferry
  case 'place_labels':return label(nameOf(feature),'place')
  case 'street_labels':return zoom>=12?label(nameOf(feature),'street'):undefined
  case 'street_labels_points':case 'streets_polygons_labels':return zoom>=14?label(nameOf(feature),'place'):undefined
  case 'addresses':{const number=feature.get('housenumber');return zoom>=17&&typeof number==='string'?label(number,'address'):undefined}
  // Local application markers convey verified/search-selected POIs; do not
  // overload the view with additional unselectable distant symbols.
  default:return undefined
 }
}
export function createVectorBasemap(template:string,onError:()=>void){
 const source=new VectorTileSource({url:template,format:new MVT({layerName:'layer'}),attributions:OSM_ATTRIBUTION,attributionsCollapsible:false,wrapX:false,tileSize:512,maxZoom:14})
 source.on('tileloaderror',onError)
 const layer=new VectorTileLayer({source,style:shortbreadStyle,declutter:true,preload:0,renderMode:'hybrid'})
 return {source,layer}
}
