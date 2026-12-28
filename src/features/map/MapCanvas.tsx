import {useEffect,useLayoutEffect,useRef} from 'react'
import Map from 'ol/Map.js'
import View from 'ol/View.js'
import TileLayer from 'ol/layer/Tile.js'
import VectorLayer from 'ol/layer/Vector.js'
import XYZ from 'ol/source/XYZ.js'
import VectorSource from 'ol/source/Vector.js'
import Feature from 'ol/Feature.js'
import Point from 'ol/geom/Point.js'
import Style from 'ol/style/Style.js'
import Circle from 'ol/style/Circle.js'
import Fill from 'ol/style/Fill.js'
import Stroke from 'ol/style/Stroke.js'
import Text from 'ol/style/Text.js'
import {fromLonLat,toLonLat,transformExtent} from 'ol/proj.js'
import 'ol/ol.css'
import type {VenueKind} from '../../domain/venues'
import type {GeoBounds,GeoPoint} from '../../infrastructure/geo/overpass'
import styles from './Map.module.css'
export interface MapMarker extends GeoPoint{id:string;name:string;kind:VenueKind;hasMenu:boolean;selected:boolean}
export interface MapPosition{point:GeoPoint;zoom:number}
interface Props{initial:MapPosition;request?:MapPosition;markers:readonly MapMarker[];tiles:boolean;onView:(view:MapPosition,bounds:GeoBounds)=>void;onPoint:(point:GeoPoint)=>void;onSelect:(id:string)=>void;onTileError:()=>void;onRequestApplied:()=>void}
const glyph={grocery:'🛒',cafe:'☕',restaurant:'🍴',fastFood:'🍔',other:'🍽'}
export default function MapCanvas(props:Props){
 const host=useRef<HTMLDivElement>(null),map=useRef<Map|null>(null),source=useRef<VectorSource|null>(null),latest=useRef(props),initial=useRef(props.initial)
 useLayoutEffect(()=>{latest.current=props},[props])
 useEffect(()=>{
  if(!host.current)return
  const start=initial.current,vector=new VectorSource({wrapX:false}),layer=new VectorLayer({source:vector})
  const instance=new Map({target:host.current,layers:[layer],view:new View({center:fromLonLat([start.point.lng,start.point.lat]),zoom:start.zoom,minZoom:2,maxZoom:19,constrainRotation:true,multiWorld:false})})
  map.current=instance;source.current=vector
  const update=()=>{const view=instance.getView(),center=view.getCenter(),zoom=view.getZoom(),size=instance.getSize();if(!center||zoom===undefined||!size)return
   const [lng,lat]=toLonLat(center),[west,south,east,north]=transformExtent(view.calculateExtent(size),'EPSG:3857','EPSG:4326')
   latest.current.onView({point:{lat:lat!,lng:lng!},zoom}, {west:west!,south:south!,east:east!,north:north!})}
  instance.on('moveend',update)
  instance.on('singleclick',event=>{const hit=instance.forEachFeatureAtPixel(event.pixel,f=>f.get('id') as string|undefined);if(hit){latest.current.onSelect(hit);return}const [lng,lat]=toLonLat(event.coordinate);latest.current.onPoint({lat:lat!,lng:lng!})})
  const observer=new ResizeObserver(()=>{instance.updateSize();update()});observer.observe(host.current);update()
  return ()=>{observer.disconnect();instance.setTarget(undefined);instance.dispose();map.current=null;source.current=null}
 },[])
 useEffect(()=>{const instance=map.current;if(!instance||!props.tiles)return
  const tiles=new XYZ({url:'https://tile.openstreetmap.org/{z}/{x}/{y}.png',attributions:'© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap contributors</a>',attributionsCollapsible:false,wrapX:false,maxZoom:19})
  tiles.on('tileloaderror',()=>latest.current.onTileError())
  const layer=new TileLayer({source:tiles,preload:0});instance.getLayers().insertAt(0,layer)
  return ()=>{instance.removeLayer(layer);tiles.dispose();layer.dispose()}
 },[props.tiles])
 useEffect(()=>{const vector=source.current;if(!vector)return;vector.clear()
  for(const m of props.markers){const feature=new Feature(new Point(fromLonLat([m.lng,m.lat])));feature.set('id',m.id)
   feature.setStyle(new Style({image:new Circle({radius:21,fill:new Fill({color:m.selected?'#FFD747':'#FFFDF5'}),stroke:new Stroke({color:'#2D7A40',width:2})}),text:new Text({text:glyph[m.kind]+(m.hasMenu?' ●':''),font:'18px system-ui',fill:new Fill({color:'#182B1B'})})}));vector.addFeature(feature)}
 },[props.markers])
 useEffect(()=>{if(!props.request||!map.current)return;const view=map.current.getView(),p=props.request;view.setCenter(fromLonLat([p.point.lng,p.point.lat]));view.setZoom(p.zoom);latest.current.onRequestApplied()},[props.request])
 return <div ref={host} className={styles.canvas} tabIndex={0} aria-label="Интерактивная карта" role="region" data-no-swipe/>
}
