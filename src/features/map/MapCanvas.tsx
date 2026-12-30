import {useLocale} from '../../i18n/react'
import {useEffect,useLayoutEffect,useRef,useState,type ReactNode} from 'react'
import {createPortal} from 'react-dom'
import Map from 'ol/Map.js'
import View from 'ol/View.js'
import {createVectorBasemap,loadVectorTemplate} from './vectorBasemap'
import {collectVisiblePois,emptyVisiblePois,type VisiblePois} from './visiblePois'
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
interface Props{initial:MapPosition;request?:MapPosition;markers:readonly MapMarker[];tiles:boolean;tileAttempt:number;popup?:ReactNode;popupMarker?:MapMarker;onDismiss:()=>void;onView:(view:MapPosition,bounds:GeoBounds)=>void;onPoint:(point:GeoPoint)=>void;onSelect:(id:string)=>void;onTileError:()=>void;onVisiblePois:(snapshot:VisiblePois)=>void;onRequestApplied:(view:MapPosition,bounds?:GeoBounds)=>void}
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
 const {t}=useLocale()
 const host=useRef<HTMLDivElement>(null),map=useRef<Map|null>(null),overlays=useRef(new globalThis.Map<string,Overlay>()),latest=useRef(props),initial=useRef(props.initial)
 const [popupHost]=useState(()=>{const element=document.createElement('div');element.className=styles.popupHost!;return element})
 const popupOverlay=useRef<Overlay|null>(null)
 const fitFrame=useRef(0)
 const scheduleFit=useRef<()=>void>(()=>{})
 const selectedId=props.popupMarker?.id,selectedLat=props.popupMarker?.lat,selectedLng=props.popupMarker?.lng
 useLayoutEffect(()=>{latest.current=props},[props])
 useEffect(()=>{
  if(!host.current)return
  const start=initial.current,markers=overlays.current
  const instance=new Map({target:host.current,layers:[],view:new View({center:fromLonLat([start.point.lng,start.point.lat]),zoom:start.zoom,minZoom:2,maxZoom:19,constrainRotation:true,multiWorld:false,showFullExtent:true})})
  map.current=instance
  const popup=new Overlay({element:popupHost,positioning:'bottom-center',offset:[0,-30],stopEvent:true,insertFirst:false})
  instance.addOverlay(popup);popupOverlay.current=popup
  const escape=(event:KeyboardEvent)=>{if(event.key==='Escape'&&latest.current.popupMarker&&!document.querySelector('dialog[open]')){event.preventDefault();event.stopPropagation();const marker=overlays.current.get(latest.current.popupMarker.id)?.getElement();latest.current.onDismiss();(marker as HTMLElement|undefined)?.focus({preventScroll:true})}}
  host.current.addEventListener('keydown',escape)
  const target=host.current
  // Compute the marker's allowable pixel box from the actual map and card.
  // A single scheduled nonanimated center adjustment avoids duplicate
  // autoPan calls based on stale DOM transforms when the sheet resizes.
  // Basemap attribution is fixed in the upper-left map corner; leave a
  // 40px clear strip for it while enabled so the place card cannot cover it.
  const popupTop=()=>latest.current.tiles?40:12
  const sizePopup=()=>target.style.setProperty('--map-popup-height',Math.max(60,target.clientHeight-100-popupTop())+'px')
  const fit=()=>{
   if(fitFrame.current)return
   fitFrame.current=requestAnimationFrame(()=>{
    fitFrame.current=0
    const position=popup.getPosition(),size=instance.getSize()
    if(!position||!size)return
    sizePopup()
    if(!popupHost.offsetHeight)return
    instance.renderSync()
    const pixel=instance.getPixelFromCoordinate(position)
    if(!pixel)return
    const [width,height]=size,halfWidth=popupHost.offsetWidth/2
    if(width===undefined||height===undefined)return
    const clamp=(value:number,min:number,max:number)=>Math.max(min,Math.min(max,value))
    const x=clamp(pixel[0]!,halfWidth+12,width-halfWidth-12)
    const y=clamp(pixel[1]!,popupHost.offsetHeight+30+popupTop(),height-48)
    if(Math.abs(pixel[0]!-x)<1&&Math.abs(pixel[1]!-y)<1)return
    const center=instance.getCoordinateFromPixel([width/2+pixel[0]!-x,height/2+pixel[1]!-y])
    if(center)instance.getView().setCenter(center)
   })
  }
  scheduleFit.current=fit
  const update=()=>{const measured=measure(instance);if(measured?.bounds)latest.current.onView(measured.view,measured.bounds)}
  instance.on('moveend',update)
  // A marker's stopped pointer event can still start OpenLayers' internal
  // double-click window. Dismiss on the immediate background click so a
  // quick marker→map tap cannot be swallowed as a double-click. Remember
  // that exact pointer event: its delayed singleclick must not change the
  // chosen area, and its incidental dblclick must not zoom.
  const dismissedGestures=new WeakSet<Event>()
  instance.on('click',event=>{if(latest.current.popupMarker){dismissedGestures.add(event.originalEvent);latest.current.onDismiss()}})
  instance.on('singleclick',event=>{if(dismissedGestures.has(event.originalEvent))return;const [lng,lat]=toLonLat(event.coordinate);latest.current.onPoint({lat:lat!,lng:lng!})})
  instance.on('dblclick',event=>{if(dismissedGestures.has(event.originalEvent))return false})
  const observer=new ResizeObserver(()=>{instance.updateSize();sizePopup();target.style.setProperty('--map-popup-width',Math.max(80,target.clientWidth-24)+'px');update();if(popup.getPosition())fit()});observer.observe(host.current);update()
  return ()=>{cancelAnimationFrame(fitFrame.current);fitFrame.current=0;scheduleFit.current=()=>{};observer.disconnect();target.removeEventListener('keydown',escape);markers.clear();instance.setTarget(undefined);instance.dispose();popupOverlay.current=null;map.current=null}
 },[popupHost])
 useEffect(()=>{scheduleFit.current()},[props.tiles])
 useEffect(()=>{const instance=map.current;if(!instance||!props.tiles)return
  const controller=new AbortController()
  let installed:ReturnType<typeof createVectorBasemap>|undefined
  void loadVectorTemplate(controller.signal).then(template=>{
    if(controller.signal.aborted||map.current!==instance)return
    installed=createVectorBasemap(template,()=>latest.current.onTileError())
    instance.getLayers().insertAt(0,installed.layer)
    // Query only the last rendered vector tile cache and current footprint.
    // No source load, render request, prefetch, history or persistent tile data.
    let previous='',dirty=true
    const mark=()=>{dirty=true}
    const publish=()=>{
     if(!dirty||controller.signal.aborted||map.current!==instance||!installed)return
     const view=instance.getView(),size=instance.getSize(),resolution=view.getResolution()
     if(view.getAnimating()||view.getInteracting()||!size?.[0]||!size[1]||resolution===undefined)return
     dirty=false
     const grid=installed.source.getTileGridForProjection(view.getProjection())
     const extent=view.calculateExtent(size),sheet=host.current?.closest('section')?.querySelector('[data-testid="map-bottom-sheet"]')
     const height=sheet&&host.current?Math.max(0,Math.min(size[1],sheet.getBoundingClientRect().top-host.current.getBoundingClientRect().top)):size[1]
     const inside=(x:number,y:number)=>{const pixel=instance.getPixelFromCoordinate([x,y]);return Boolean(pixel&&pixel[0]!>=0&&pixel[0]!<=size[0]!&&pixel[1]!>=0&&pixel[1]!<=height)}
     const snapshot=grid.getZForResolution(resolution)>=14?collectVisiblePois(installed.layer.getFeaturesInExtent(extent),extent,inside):emptyVisiblePois
     const signature=JSON.stringify(snapshot)
     if(signature!==previous){previous=signature;latest.current.onVisiblePois(snapshot)}
    }
    installed.source.on('tileloadend',mark);installed.source.on('tileloaderror',mark)
    instance.on('moveend',mark);instance.on('change:size',mark)
    instance.on('postrender',publish)
    const complete=()=>{mark();publish()}
    instance.on('rendercomplete',complete)
    controller.signal.addEventListener('abort',()=>{
     installed?.source.un('tileloadend',mark);installed?.source.un('tileloaderror',mark)
     instance.un('moveend',mark);instance.un('change:size',mark)
     instance.un('postrender',publish);instance.un('rendercomplete',complete)
    },{once:true})
  }).catch(()=>{if(!controller.signal.aborted)latest.current.onTileError()})
  return ()=>{controller.abort();latest.current.onVisiblePois(emptyVisiblePois);if(installed){instance.removeLayer(installed.layer);installed.source.dispose();installed.layer.dispose()}}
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
    const button=document.createElement('button');button.type='button';button.className=styles.marker!;button.dataset.mapMarker=''
    button.addEventListener('click',()=>latest.current.onSelect(m.id))
    overlay=new Overlay({element:button,positioning:'center-center',stopEvent:true})
    entries.set(m.id,overlay);instance.addOverlay(overlay)
   }
   const button=overlay.getElement() as HTMLButtonElement
   const count=m.count,known=count&&count.all>0
   button.textContent=glyph[m.kind]+(count?known?' '+count.match+(count.unknown?' + ?':''):' ?':m.hasMenu?' ●':'')
   button.setAttribute('aria-label',count?known?t('map.markerMatch',{name:m.name,match:count.match,unknown:count.unknown}):t('map.markerNoMenu',{name:m.name}):m.hasMenu?t('map.markerMenu',{name:m.name}):t('map.marker',{name:m.name}))
   button.setAttribute('aria-pressed',String(m.selected))
   button.dataset.match=count?(known&&count.match>0?'yes':known&&count.unknown===0?'zero':'unknown'):'none'
   overlay.setPosition(fromLonLat([m.lng,m.lat]))
  }
 },[props.markers,t])
 // Publish the applied viewport and bounds before clearing the request;
 // moveend can arrive later (or be absent for an unchanged programmatic view).
 useEffect(()=>{const instance=map.current,p=props.request;if(!p||!instance)return;const view=instance.getView();view.setCenter(fromLonLat([p.point.lng,p.point.lat]));view.setZoom(p.zoom);const measured=measure(instance);latest.current.onRequestApplied(measured?.view??p,measured?.bounds)},[props.request])
 useEffect(()=>{
  const overlay=popupOverlay.current
  if(!overlay)return
  if(!selectedId||selectedLat===undefined||selectedLng===undefined){overlay.setPosition(undefined);return}
  overlay.setPosition(fromLonLat([selectedLng,selectedLat]))
  const fit=()=>scheduleFit.current()
  const observer=new ResizeObserver(fit);observer.observe(popupHost);fit()
  return ()=>observer.disconnect()
 },[selectedId,selectedLat,selectedLng,popupHost])
 return <><div ref={host} className={styles.canvas} tabIndex={0} aria-label={t('map.interactive')} role="region" data-no-swipe/>{createPortal(props.popup,popupHost)}</>
}
