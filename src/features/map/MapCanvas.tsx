import {useEffect,useLayoutEffect,useRef} from 'react'
import Map from 'ol/Map.js'
import View from 'ol/View.js'
import TileLayer from 'ol/layer/Tile.js'
import XYZ from 'ol/source/XYZ.js'
import Overlay from 'ol/Overlay.js'
import {fromLonLat,toLonLat,transformExtent} from 'ol/proj.js'
import 'ol/ol.css'
import type {VenueKind} from '../../domain/venues'
import type {GeoBounds,GeoPoint} from '../../infrastructure/geo/overpass'
import styles from './Map.module.css'
export interface MarkerCount{match:number;unknown:number;all:number}
export interface MapMarker extends GeoPoint{id:string;name:string;kind:VenueKind;hasMenu:boolean;selected:boolean;count?:MarkerCount}
import type {MapPosition} from '../../infrastructure/geo/map-preference'
export type {MapPosition} from '../../infrastructure/geo/map-preference'
interface Props{initial:MapPosition;request?:MapPosition;markers:readonly MapMarker[];tiles:boolean;tileAttempt:number;onView:(view:MapPosition,bounds:GeoBounds)=>void;onPoint:(point:GeoPoint)=>void;onSelect:(id:string)=>void;onTileError:()=>void;onRequestApplied:(view:MapPosition,bounds?:GeoBounds)=>void}
function measure(instance:Map){
 const olView=instance.getView(),center=olView.getCenter(),zoom=olView.getZoom(),size=instance.getSize()
 if(!center||zoom===undefined)return
 const [lng,lat]=toLonLat(center),view={point:{lat:lat!,lng:lng!},zoom}
 if(!size||!size[0]||!size[1])return {view}
 const [west,south,east,north]=transformExtent(olView.calculateExtent(size),'EPSG:3857','EPSG:4326')
 return {view,bounds:{west:west!,south:south!,east:east!,north:north!}}
}
const glyph={grocery:'🛒',cafe:'☕',restaurant:'🍴',fastFood:'🍔',other:'🍽'}
export default function MapCanvas(props:Props){
 const host=useRef<HTMLDivElement>(null),map=useRef<Map|null>(null),overlays=useRef(new globalThis.Map<string,Overlay>()),latest=useRef(props),initial=useRef(props.initial)
 useLayoutEffect(()=>{latest.current=props},[props])
 useEffect(()=>{
  if(!host.current)return
  const start=initial.current,markers=overlays.current
  const instance=new Map({target:host.current,layers:[],view:new View({center:fromLonLat([start.point.lng,start.point.lat]),zoom:start.zoom,minZoom:2,maxZoom:19,constrainRotation:true,multiWorld:false})})
  map.current=instance
  const update=()=>{const measured=measure(instance);if(measured?.bounds)latest.current.onView(measured.view,measured.bounds)}
  instance.on('moveend',update)
  instance.on('singleclick',event=>{const [lng,lat]=toLonLat(event.coordinate);latest.current.onPoint({lat:lat!,lng:lng!})})
  const observer=new ResizeObserver(()=>{instance.updateSize();update()});observer.observe(host.current);update()
  return ()=>{observer.disconnect();markers.clear();instance.setTarget(undefined);instance.dispose();map.current=null}
 },[])
 useEffect(()=>{const instance=map.current;if(!instance||!props.tiles)return
  const tiles=new XYZ({url:'https://tile.openstreetmap.org/{z}/{x}/{y}.png',attributions:'© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap contributors</a>',attributionsCollapsible:false,wrapX:false,maxZoom:19})
  tiles.on('tileloaderror',()=>latest.current.onTileError())
  const layer=new TileLayer({source:tiles,preload:0});instance.getLayers().insertAt(0,layer)
  return ()=>{instance.removeLayer(layer);tiles.dispose();layer.dispose()}
 },[props.tiles,props.tileAttempt])
 // OpenLayers positions actual focusable marker buttons. They expose the
 // same count as the venue list to keyboard/assistive technology users.
 useEffect(()=>{
  const instance=map.current;if(!instance)return
  const entries=overlays.current,ids=new Set(props.markers.map(m=>m.id))
  for(const [id,overlay] of entries)if(!ids.has(id)){instance.removeOverlay(overlay);entries.delete(id)}
  for(const m of props.markers){
   let overlay=entries.get(m.id)
   if(!overlay){
    const button=document.createElement('button');button.type='button';button.className=styles.marker!
    button.addEventListener('click',()=>latest.current.onSelect(m.id))
    overlay=new Overlay({element:button,positioning:'center-center',stopEvent:true})
    entries.set(m.id,overlay);instance.addOverlay(overlay)
   }
   const button=overlay.getElement() as HTMLButtonElement
   const count=m.count,known=count&&count.all>0
   button.textContent=glyph[m.kind]+(count?known?' '+count.match+(count.unknown?' + ?':''):' ?':m.hasMenu?' ●':'')
   button.setAttribute('aria-label','Метка '+m.name+(count?known?': подходит '+count.match+', неизвестно '+count.unknown:': нет данных меню':m.hasMenu?': с меню':''))
   button.setAttribute('aria-pressed',String(m.selected))
   button.dataset.match=count?(known&&count.match>0?'yes':known&&count.unknown===0?'zero':'unknown'):'none'
   overlay.setPosition(fromLonLat([m.lng,m.lat]))
  }
 },[props.markers])
 // Publish the applied viewport and bounds before clearing the request;
 // moveend can arrive later (or be absent for an unchanged programmatic view).
 useEffect(()=>{const instance=map.current,p=props.request;if(!p||!instance)return;const view=instance.getView();view.setCenter(fromLonLat([p.point.lng,p.point.lat]));view.setZoom(p.zoom);const measured=measure(instance);latest.current.onRequestApplied(measured?.view??p,measured?.bounds)},[props.request])
 return <div ref={host} className={styles.canvas} tabIndex={0} aria-label="Интерактивная карта" role="region" data-no-swipe/>
}
