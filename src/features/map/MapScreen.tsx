import {annotateSavedVenue} from './sourceLanguage'
import {OriginalLanguageBadge,OriginalLanguageEditor,useOriginalTextLanguage,useOriginalTextLanguages} from '../../i18n/free-text/react'
import {OutlinedSearchField} from '../../ui/SearchField'
import {message as describeMessage,renderMessage,type MessageInput} from '../../i18n/message'
import {useLocale} from '../../i18n/react'
import {formatNumber} from '../../i18n/translate'
import {SegmentedControl} from '../../ui/SegmentedControl'
import {beginDiagnostic,journal} from '../../infrastructure/diagnostics/journal'
import {InfoBadgePopover} from '../../ui/InfoBadgePopover'
import { FloatingLabel } from '../../ui/FloatingLabel'
import {useQuestion} from '../../ui/QuestionDialog'
import {lazy,Suspense,useCallback,useDeferredValue,useEffect,useEffectEvent,useLayoutEffect,useMemo,useRef,useState,type FormEvent,type PointerEvent,type MouseEvent} from 'react'
import {useLiveQuery} from 'dexie-react-hooks'
import {venues,restaurantRecipes,venueFailureMessage} from '../../infrastructure/venues/repository'
import {VENUE_KINDS,normalizeMenuText,safeVenueLink,calculateRestaurantNutrition,matchMenuNutrition,type VenueRecord,type VenueDraft,type VenueKind,type StoredRestaurantRecipe} from '../../domain/venues'
import {canSearch,distanceKm,validPoint,venueProvider,matchesVenueCandidate,VenueSearchError,VenueSearchInputError,type GeoPoint,type GeoBounds,type VenueCandidate,type PoiProviderName} from '../../infrastructure/geo/overpass'
import {loadMapCities,searchCities,CityLoadError,type MapCity} from '../../infrastructure/geo/cities'
import {Button,Card,Chip,Badge,IconButton, ExpansionItem } from '../../ui/components'
import {EntityDialogShell} from '../../ui/EntityDialogShell'
import {RequiredText} from '../../ui/RequiredText'
import {useAction} from '../planning/common'
import {useNotify} from '../../ui/notify'
import {NUTRIENT_KEYS} from '../../domain/nutrition'
import type {MapMarker} from './MapCanvas'
import {emptyVisiblePois,poiKey,sameTilePoint,tileProvenance,type MapPoi,type VisiblePois} from './visiblePois'
import {DEFAULT_MAP_VIEW,clearMapPreference,readMapPreference,writeMapPreference,type MapPosition} from '../../infrastructure/geo/map-preference'
import styles from './Map.module.css'
import {RestaurantEatingDialog} from './RestaurantEatingForm'
import {MenuImportDialog,RestaurantRecipeDialog} from './MenuDialog'
const poiProviderNames={dresel:'Dresel',privateCoffee:'Private.coffee'} as const
const MapCanvas=lazy(()=>import('./MapCanvas'))
const defaultView=(v:MapPosition)=>Math.abs(v.point.lat)<1e-7&&Math.abs(v.point.lng)<1e-7&&v.zoom===2
const coordinate=(s:string)=>s.trim()&&/^[-+]?\d+(?:[.,]\d+)?$/.test(s.trim())?Number(s.replace(',','.')):NaN
const draftOf=({nameNormalized,createdAt,updatedAt,archivedAt,...base}:VenueRecord):VenueDraft=>{void nameNormalized;void createdAt;void updatedAt;void archivedAt;return base}
type FormDraft=Pick<VenueDraft,'id'|'source'|'favorite'>&Partial<VenueDraft>
const localBounds=(p:GeoPoint):GeoBounds=>({south:Math.max(-90,p.lat-.03),west:Math.max(-180,p.lng-.03),north:Math.min(90,p.lat+.03),east:Math.min(180,p.lng+.03)})
function searchErrorMessage(error:unknown):MessageInput{
 if(error instanceof VenueSearchError||error instanceof VenueSearchInputError)return describeMessage(`map.${error.reason}`)
 return describeMessage('map.searchUnavailable')
}
function VenueOriginalName({venue,badge=true}:{venue:Pick<VenueRecord,'id'|'name'>;badge?:boolean}){
 const language=useOriginalTextLanguage({kind:'venue',id:venue.id,field:'name',text:venue.name})
 return <><span lang={language} dir="auto">{venue.name}</span>{badge&&<OriginalLanguageBadge kind="venue" id={venue.id} field="name" text={venue.name}/>}</>
}
function MenuOriginalTitle({dish}:{dish:StoredRestaurantRecipe}){
 const language=useOriginalTextLanguage({kind:'menu',id:dish.id,field:'title',text:dish.title})
 return <><strong lang={language} dir="auto">{dish.title}</strong><OriginalLanguageBadge kind="menu" id={dish.id} field="title" text={dish.title}/></>
}
function VenueEditor({draft,editing,onSaved,onCancel}:{draft:FormDraft;editing:boolean;onSaved:(v:VenueRecord)=>void;onCancel:()=>void}){
 const {t}=useLocale()
 const a=useAction(error=>venueFailureMessage(error)??describeMessage('notice.saveFailed')),notify=useNotify()
 const [nameText,setNameText]=useState(draft.name??'')
 const source=useOriginalTextLanguages({kind:'venue',initialId:editing?draft.id:undefined,initialText:{name:draft.name}})
 function submit(e:FormEvent<HTMLFormElement>){
  e.preventDefault();const data=new FormData(e.currentTarget)
  const name=String(data.get('name')??'').trim(),kind=String(data.get('kind')) as VenueKind,lat=coordinate(String(data.get('lat'))),lng=coordinate(String(data.get('lng'))),address=String(data.get('address')??'').trim()
  if(!name||!VENUE_KINDS.includes(kind)||!validPoint({lat,lng})){a.fail(describeMessage('map.invalidVenue'),e.currentTarget);return}
  const {address:old,...base}=draft;void old
  void a.run(async()=>{const saved=await venues.save({...base,name,kind,lat,lng,...(address?{address}:{})});if(!await annotateSavedVenue({id:base.id,name},saved,source.save))notify(describeMessage('sourceLanguage.saveFailed'),'error');onSaved(saved)},describeMessage('map.saved'))
 }
 return <EntityDialogShell title={editing?t('map.editVenue'):t('map.addVenue')} onCancel={onCancel} dirtyOnClose={source.dirty?true:undefined} operation={{status:a.busy?'running':'draft'}}>{close=><form className={styles.form} onSubmit={submit} noValidate>
  <FloatingLabel caption={<><RequiredText>{t('map.name')}</RequiredText></>}><input required name="name" value={nameText} onChange={e=>setNameText(e.target.value)} lang={source.language('name',nameText.trim())} dir="auto"/></FloatingLabel>
  <OriginalLanguageEditor controller={source} fields={[{field:'name',label:t('map.name'),text:nameText.trim()}]} disabled={a.busy}/>
  <FloatingLabel caption={<><RequiredText>{t('map.kind')}</RequiredText></>}><select name="kind" required defaultValue={draft.kind??''}><option value="">{t('map.chooseKind')}</option>{VENUE_KINDS.map(k=><option key={k} value={k}>{t(`map.kind.${k}`)}</option>)}</select></FloatingLabel>
  <FloatingLabel caption={<>{t('map.address')}</>}><input name="address" defaultValue={draft.address??''}/></FloatingLabel>
  <div className={styles.coords}><FloatingLabel caption={<><RequiredText>{t('map.latitude')}</RequiredText></>}><input required inputMode="decimal" name="lat" defaultValue={draft.lat??''}/></FloatingLabel><FloatingLabel caption={<><RequiredText>{t('map.longitude')}</RequiredText></>}><input required inputMode="decimal" name="lng" defaultValue={draft.lng??''}/></FloatingLabel></div>
  {(draft.source==='osm'||tileProvenance(draft))&&<small>{tileProvenance(draft)?t('map.osmTileSource'):t('map.osmSource')}</small>}
  {a.error&&<p className={styles.error}>{a.error}</p>}
  <div className={styles.actions}><Button disabled={a.busy} type="submit">{t('map.saveVenue')}</Button><Button variant="text" onClick={close}>{t('common.cancel')}</Button></div></form>}</EntityDialogShell>
}
export default function MapScreen({active,onShopping}:{active:boolean;onShopping:()=>void}){
 const {locale,t}=useLocale()
 const fmt=(n:number)=>formatNumber(locale,n,{maximumFractionDigits:3})
 const quantityText=(qty:number,unit:string)=>t('shopping.quantity',{quantity:fmt(qty/1000),unit:unit==='g'?t('starter.grams'):unit==='ml'?t('shopping.ml'):unit==='pcs'?t('shopping.pcs'):unit})
 const saved=useLiveQuery(()=>venues.list(true),[],[]),dishes=useLiveQuery(()=>restaurantRecipes.list(undefined,true),[],[])
 const [stored]=useState(readMapPreference)
 const preference=useRef(stored)
 const [view,setView]=useState(stored?.view??DEFAULT_MAP_VIEW),[bounds,setBounds]=useState<GeoBounds>(),[request,setRequest]=useState<MapPosition>(),[tiles,setTiles]=useState(stored?.tiles??true),[tileError,setTileError]=useState(false),[tileAttempt,setTileAttempt]=useState(0)
 const [cities,setCities]=useState<MapCity[]>([]),[cityActive,setCityActive]=useState(false),[cityQuery,setCityQuery]=useState(''),[cityErrorMessage,setCityError]=useState<MessageInput>(''),[cityRetry,setCityRetry]=useState(0)
 const cityError=renderMessage(t,cityErrorMessage)
 const [point,setPoint]=useState<GeoPoint|undefined>(stored?.point),[city,setCity]=useState(stored?.city),[locating,setLocating]=useState(false),[query,setQuery]=useState('')
 const [maxKcal,setMaxKcal]=useState(''),[minProtein,setMinProtein]=useState(''),[onlyMenu,setOnlyMenu]=useState(false),[menuSort,setMenuSort]=useState<'default'|'kcal'|'protein'>('default')
 const [panelExpanded,setPanelExpanded]=useState(true)
 const screenRef=useRef<HTMLElement>(null),sheetRef=useRef<HTMLDivElement>(null),sheetScrollRef=useRef<HTMLDivElement>(null),searchDetailsRef=useRef<HTMLDivElement>(null),sheetContentRef=useRef<HTMLDivElement>(null)
 const [sheetMoving,setSheetMoving]=useState(false)
 const handleDrag=useRef<{id:number;y:number;start:number;collapsed:number;expanded:number;wasExpanded:boolean;dragged:boolean;interrupted:boolean}|null>(null)
 const settleTimer=useRef<number|undefined>(undefined),suppressClick=useRef(false)
 useLayoutEffect(()=>{if(!panelExpanded&&!sheetMoving&&sheetScrollRef.current)sheetScrollRef.current.scrollTop=0},[panelExpanded,sheetMoving])
 const finishSheetMotion=useCallback(()=>{
  if(settleTimer.current!==undefined){window.clearTimeout(settleTimer.current);settleTimer.current=undefined}
  const sheet=sheetRef.current
  if(sheet){sheet.style.removeProperty('height');delete sheet.dataset.motion}
  setSheetMoving(false)
 },[])
 useEffect(()=>()=>{if(settleTimer.current!==undefined)window.clearTimeout(settleTimer.current)},[])
 useEffect(()=>{
  if(!active)return
  const resize=()=>{if(handleDrag.current||settleTimer.current!==undefined){handleDrag.current=null;suppressClick.current=true;finishSheetMotion()}}
  window.addEventListener('resize',resize);window.visualViewport?.addEventListener('resize',resize)
  return ()=>{window.removeEventListener('resize',resize);window.visualViewport?.removeEventListener('resize',resize)}
 },[active,finishSheetMotion])

 // Measure the actual natural detents, including current text size, viewport,
 // keyboard and search content, synchronously before the browser paints.
 function sheetDetents(){
  const sheet=sheetRef.current,details=searchDetailsRef.current,content=sheetContentRef.current,scroll=sheetScrollRef.current
  if(!sheet||!details||!content||!scroll)return
  const oldHeight=sheet.style.height,oldMotion=sheet.dataset.motion,oldExpanded=sheet.dataset.expanded,oldDetailsHidden=details.hidden,oldContentHidden=content.hidden,oldScroll=scroll.scrollTop
  const start=sheet.getBoundingClientRect().height
  delete sheet.dataset.motion;sheet.style.removeProperty('height')
  sheet.dataset.expanded='false';details.hidden=true;content.hidden=true
  const collapsed=sheet.getBoundingClientRect().height
  sheet.dataset.expanded='true';details.hidden=false;content.hidden=false
  const expanded=sheet.getBoundingClientRect().height
  sheet.dataset.expanded=oldExpanded;details.hidden=oldDetailsHidden;content.hidden=oldContentHidden
  if(oldMotion){
   // A second gesture or tap takes over the currently painted height, not
   // the old animation's target. Freeze it and cancel the prior cleanup.
   if(settleTimer.current!==undefined){window.clearTimeout(settleTimer.current);settleTimer.current=undefined}
   sheet.dataset.motion='drag';sheet.style.height=start+'px'
  }else sheet.style.height=oldHeight
  scroll.scrollTop=oldScroll
  return {start,collapsed:Math.min(collapsed,expanded),expanded:Math.max(collapsed,expanded)}
 }
 function exposeSheetMotion(height:number){
  const sheet=sheetRef.current
  if(!sheet)return
  if(settleTimer.current!==undefined){window.clearTimeout(settleTimer.current);settleTimer.current=undefined}
  sheet.style.height=height+'px';sheet.dataset.motion='drag'
  setSheetMoving(true)
 }
 function settleSheet(expanded:boolean,detents:{collapsed:number;expanded:number}){
  const sheet=sheetRef.current
  setPanelExpanded(expanded)
  if(!sheet||window.matchMedia('(prefers-reduced-motion: reduce)').matches){finishSheetMotion();return}
  exposeSheetMotion(sheet.getBoundingClientRect().height)
  // Commit the current height as the animation's start before changing it.
  void sheet.offsetHeight
  sheet.dataset.motion='settle'
  sheet.style.height=(expanded?detents.expanded:detents.collapsed)+'px'
  settleTimer.current=window.setTimeout(finishSheetMotion,240)
 }
 function beginSheetDrag(e:PointerEvent<HTMLButtonElement>){
  if(e.button!==0||!e.isPrimary)return
  const interrupted=Boolean(sheetRef.current?.dataset.motion)
  const detents=sheetDetents()
  if(!detents)return
  suppressClick.current=false
  handleDrag.current={id:e.pointerId,y:e.clientY,wasExpanded:panelExpanded,dragged:false,interrupted,...detents}
  e.currentTarget.setPointerCapture(e.pointerId)
 }
 function moveSheetDrag(e:PointerEvent<HTMLButtonElement>){
  const drag=handleDrag.current
  if(!drag||drag.id!==e.pointerId)return
  const dy=e.clientY-drag.y
  if(!drag.dragged&&Math.abs(dy)<6)return
  drag.dragged=true
  exposeSheetMotion(Math.max(drag.collapsed,Math.min(drag.expanded,drag.start-dy)))
 }
 function endSheetDrag(e:PointerEvent<HTMLButtonElement>,cancelled=false){
  const drag=handleDrag.current
  if(!drag||drag.id!==e.pointerId)return
  handleDrag.current=null
  const dy=e.clientY-drag.y
  if(!cancelled&&Math.abs(dy)>=6)drag.dragged=true
  suppressClick.current=drag.dragged||cancelled
  if(drag.dragged||drag.interrupted)settleSheet(!cancelled&&Math.abs(dy)>32?dy<0:drag.wasExpanded,drag)
 }
 function toggleSheet(e:MouseEvent<HTMLButtonElement>){
  if(suppressClick.current&&e.detail>0){suppressClick.current=false;return}
  suppressClick.current=false
  const detents=sheetDetents()
  if(detents)settleSheet(!panelExpanded,detents)
  else setPanelExpanded(x=>!x)
 }
 // Search is always reachable in the compact detent. Focusing or editing
 // this exact input opens its actions without replacing it or issuing a request.
 function expandForSearch(){
  if(panelExpanded)return
  const detents=sheetDetents()
  if(detents)settleSheet(true,detents)
  else setPanelExpanded(true)
 }
 function closePlace(){screenRef.current?.querySelector<HTMLButtonElement>('[data-map-marker][aria-pressed=true]')?.focus({preventScroll:true});setSelected('')}
 const [filter,setFilter]=useState<'all'|'grocery'|'food'|'favorite'>('all'),[archived,setArchived]=useState(false),[withMenu,setWithMenu]=useState(false),[selected,setSelected]=useState('')
 const dataFilter=useDeferredValue(filter),dataArchived=useDeferredValue(archived),dataWithMenu=useDeferredValue(withMenu),dataOnlyMenu=useDeferredValue(onlyMenu)
 const categoryPending=dataFilter!==filter||dataArchived!==archived||dataWithMenu!==withMenu||dataOnlyMenu!==onlyMenu
 const ask=useQuestion()
 const [cacheBusy,setCacheBusy]=useState(false),clearLock=useRef(false)
 const [visiblePois,setVisiblePois]=useState<VisiblePois>(emptyVisiblePois),[tileMode,setTileMode]=useState<'auto'|'show'|'hide'>('auto')
 const autoDone=useRef(false),openedWithArea=useRef(false),autoCity=useRef(false),latestView=useRef(view)
 useLayoutEffect(()=>{latestView.current=view},[view])
 const [searching,setSearching]=useState(false),[searched,setSearched]=useState(false),[results,setResults]=useState<VenueCandidate[]>([]),[resultsCenter,setResultsCenter]=useState<MapPosition>(),[searchInfo,setSearchInfo]=useState<{fetchedAt:string;truncated:boolean;stale:boolean;fromCache:boolean;provider?:PoiProviderName;nearby?:boolean;query:string;category:string}>(),[errorState,setErrorState]=useState<{message:MessageInput;retryAt?:number}>({message:''}),[form,setForm]=useState<{draft:FormDraft;editing:boolean}>()
 const setError=useCallback((message:MessageInput,retryAt?:number)=>setErrorState({message,retryAt}),[])
 const error=renderMessage(t,errorState.message)+(errorState.retryAt!==undefined?' '+t('map.retryAt',{time:new Date(errorState.retryAt).toLocaleTimeString(locale,{hour:'2-digit',minute:'2-digit',second:'2-digit'})}):'')
 const controller=useRef<AbortController|null>(null),requestCenter=useRef<MapPosition|undefined>(undefined),generation=useRef(0),visible=useRef(active)
 const [eat,setEat]=useState<{recipe:StoredRestaurantRecipe;actual:boolean}>()
 const [menuEditor,setMenuEditor]=useState<{venue:VenueRecord;mode:'import'|'dish';dish?:StoredRestaurantRecipe}>()
 const a=useAction(error=>venueFailureMessage(error)??describeMessage('notice.saveFailed')),notify=useNotify()
 useLayoutEffect(()=>{visible.current=active;if(active){autoDone.current=false;autoCity.current=false;openedWithArea.current=latestView.current.zoom>=10}},[active])
 const cancel=useCallback(()=>{controller.current?.abort();generation.current++;setLocating(false)},[])
 useEffect(()=>active?cancel:undefined,[active,cancel])
 useEffect(()=>{
  if(!active||!cityActive||cities.length)return
  const c=new AbortController()
  void loadMapCities(c.signal).then(rows=>{if(!c.signal.aborted){setCities(rows);setCityError('')}}).catch(error=>{if(!c.signal.aborted)setCityError(describeMessage(error instanceof CityLoadError?`map.${error.reason}`:'map.cityLoadError'))})
  return ()=>c.abort()
 },[active,cityActive,cities.length,cityRetry])
 const cityMatches=useMemo(()=>searchCities(cities,cityQuery),[cities,cityQuery])
 const menuByVenue=useMemo(()=>new Map(saved.map(v=>[v.id,dishes.filter(d=>d.venueId===v.id&&!d.archivedAt)])),[saved,dishes])
 const match=useCallback((v:VenueDraft)=>[v.name,v.address,v.metadata?.brand,v.metadata?.nameRu,...(v.metadata?.altNames??[])].some(value=>normalizeMenuText(value??'').includes(normalizeMenuText(query))),[query])
 const existingCandidate=useCallback((v:MapPoi)=>v.source==='osm'?saved.find(s=>s.source==='osm'&&s.sourceId===v.sourceId):saved.find(s=>sameTilePoint(s,v)),[saved])
 const externalAvailable=!archived&&!withMenu&&filter!=='favorite'
 const visibleSaved=useMemo(()=>saved.filter(v=>Boolean(v.archivedAt)===dataArchived&&(dataFilter==='all'||dataFilter==='favorite'&&v.favorite||dataFilter==='grocery'&&v.kind==='grocery'||dataFilter==='food'&&v.kind!=='grocery')&&(!dataWithMenu||Boolean(menuByVenue.get(v.id)?.length))&&match(v)),[saved,dataArchived,dataFilter,dataWithMenu,menuByVenue,match])
 const candidates=useMemo(()=>dataArchived||dataWithMenu||dataFilter==='favorite'?[]:results.filter(v=>(!existingCandidate(v)||Boolean(existingCandidate(v)?.archivedAt))&&(dataFilter==='all'||dataFilter==='grocery'&&v.kind==='grocery'||dataFilter==='food'&&v.kind!=='grocery')&&matchesVenueCandidate(v,query)),[dataArchived,dataWithMenu,dataFilter,results,existingCandidate,query])
 const showTilePlaces=externalAvailable&&(tileMode==='show'||tileMode==='auto'&&(searching||!searched||Boolean(error)||Boolean(searchInfo?.stale)))
 const dataShowTilePlaces=useDeferredValue(showTilePlaces)
 const filterPending=categoryPending||dataShowTilePlaces!==showTilePlaces
 const matchingTilePois=useMemo(()=>dataShowTilePlaces&&tiles&&!locating?visiblePois.rows.filter(v=>(!existingCandidate(v)||Boolean(existingCandidate(v)?.archivedAt))&&!candidates.some(other=>sameTilePoint(other,v))&&(dataFilter==='all'||dataFilter==='grocery'&&v.kind==='grocery'||dataFilter==='food'&&v.kind!=='grocery')&&matchesVenueCandidate(v,query)):[],[dataShowTilePlaces,tiles,locating,visiblePois,existingCandidate,candidates,dataFilter,query])
 const tileCandidates=useMemo(()=>matchingTilePois.slice(0,80),[matchingTilePois])
 const allCandidates:MapPoi[]=useMemo(()=>[...candidates,...tileCandidates],[candidates,tileCandidates])
 const numericThreshold=(raw:string)=>raw.trim()?Number(raw.replace(',','.')):undefined
 const thresholds=useMemo(()=>({maxKcal:numericThreshold(maxKcal),minProteinG:numericThreshold(minProtein),onlyMenu:dataOnlyMenu}),[maxKcal,minProtein,dataOnlyMenu])
 const validThresholds=[thresholds.maxKcal,thresholds.minProteinG].every(v=>v===undefined||Number.isFinite(v)&&v>=0)
 const thresholdActive=Boolean(maxKcal.trim()||minProtein.trim()||dataOnlyMenu)
 const countsByVenue=useMemo(()=>new Map([...menuByVenue].map(([id,menu])=>{const matches=validThresholds?menu.map(d=>matchMenuNutrition(calculateRestaurantNutrition(d),thresholds)):[];return [id,{match:matches.filter(x=>x==='match').length,unknown:matches.filter(x=>x==='unknown').length,all:menu.length}]})),[menuByVenue,validThresholds,thresholds])
 const counts=useCallback((id:string)=>countsByVenue.get(id)??{match:0,unknown:0,all:0},[countsByVenue])
 const markerCount=useCallback((id?:string)=>thresholdActive&&validThresholds?counts(id??''):undefined,[thresholdActive,validThresholds,counts])
 const markers:MapMarker[]=useMemo(()=>[...visibleSaved.map(v=>({id:'saved:'+v.id,name:v.name,kind:v.kind,lat:v.lat,lng:v.lng,selected:selected==='saved:'+v.id,hasMenu:Boolean(menuByVenue.get(v.id)?.length),count:markerCount(v.id)})),...allCandidates.map(v=>({id:poiKey(v),name:v.name,kind:v.kind,lat:v.lat,lng:v.lng,selected:selected===poiKey(v),hasMenu:false,count:markerCount()}))],[visibleSaved,allCandidates,selected,menuByVenue,markerCount])
 const place=filterPending?undefined:visibleSaved.find(v=>'saved:'+v.id===selected),candidate=filterPending?undefined:allCandidates.find(v=>poiKey(v)===selected)
 function clearResults(){setResults([]);setResultsCenter(undefined);setSearched(false);setSearchInfo(undefined);setTileMode('auto');setSelected(id=>id.startsWith('osm:')||id.startsWith('tile:')?'':id)}
 function choose(id:string,move=false){
  if(clearLock.current)return
  // A subsequent explicit selection wins over an old geolocation callback.
  if(locating)cancel()
  setSelected(id);if(move&&!id.startsWith('tile:')){const m=markers.find(x=>x.id===id);if(m)setRequest({point:{lat:m.lat,lng:m.lng},zoom:16})}
 }
 function persistView(v:MapPosition){
  // Ignore the unselected default; a view change is not the device's location.
  if(clearLock.current||!preference.current&&defaultView(v))return
  preference.current={...preference.current,version:1,view:v}
  writeMapPreference(preference.current)
 }
 function setArea(p:GeoPoint,cityName?:string,newView?:MapPosition){if(!clearLock.current&&validPoint(p)){
  const chosen={lat:p.lat,lng:p.lng}
  setPoint(chosen);setCity(cityName)
  preference.current={version:1,tiles,view:newView??view,point:chosen,...(cityName?{city:cityName}:{})}
  writeMapPreference(preference.current)
 }}
 function selectArea(p:GeoPoint,zoom:number,cityName?:string){
  if(clearLock.current)return
  cancel();clearResults();if(cityName)autoCity.current=true;const position={point:{lat:p.lat,lng:p.lng},zoom};setArea(p,cityName,position);setRequest(position);setTileError(false);setError('')
 }
 function changeTiles(){
  if(clearLock.current)return
  const next=!tiles;setTiles(next);setTileError(false)
  const updated={...preference.current,version:1 as const,view:preference.current?.view??view,tiles:next}
  if(!next)preference.current=updated // retain safe intent even if the write fails
  if(writeMapPreference(updated))preference.current=updated
  else {
   // Never re-enable external tile requests after the user explicitly disabled them.
   if(next)setTiles(false)
   notify(describeMessage('map.tilePreferenceFailed'),'error')
  }
 }
 async function clearLocationOrCache(reset:boolean){
  if(clearLock.current)return
  const accepted=await ask(reset?{title:describeMessage('map.resetQuestion'),message:describeMessage('map.resetMessage'),confirmLabel:describeMessage('map.reset')}:{title:describeMessage('map.clearCacheQuestion'),message:describeMessage('map.clearCacheMessage'),confirmLabel:describeMessage('map.clear')})
  if(!accepted||clearLock.current)return
  clearLock.current=true;setCacheBusy(true);cancel()
  try{
   if(reset){
    const result=clearMapPreference(tiles)
    journal.record('map','resetLocation',result==='failed'?'error':'success',undefined,result==='failed'?'storage_unavailable':undefined)
    if(result==='failed'){notify(describeMessage('map.locationRemoveFailed'),'error');return}
    setSelected('');setPoint(undefined);setCity(undefined);setCityQuery('');setQuery('')
    preference.current={version:1,view:DEFAULT_MAP_VIEW,tiles}
    if(result==='removed')notify(describeMessage('map.locationRemoved'),'info')
   }
   clearResults()
   if(!await venueProvider.clearCache())notify(describeMessage('map.cacheFailed'),'error')
   else if(!reset)notify(describeMessage('map.cacheCleared'),'success')
   if(reset)setRequest(DEFAULT_MAP_VIEW)
   setError('')
  }finally{clearLock.current=false;setCacheBusy(false)}
 }
 function locate(){
  if(clearLock.current)return
  const finish=beginDiagnostic('map','locate')
  if(!navigator.geolocation){finish('error','unavailable');setError(describeMessage('map.noGeolocation'));return}
  const id=++generation.current;setLocating(true);setError('');controller.current?.abort()
  // Pause the raster layer while permission is pending without overwriting
  // its user-controlled state; backing out or declining restores it.
  navigator.geolocation.getCurrentPosition(pos=>{if(id!==generation.current||!visible.current){finish('cancelled','aborted');return}setLocating(false);const p={lat:pos.coords.latitude,lng:pos.coords.longitude};if(validPoint(p)){finish('success');selectArea(p,16)}else {finish('error','invalid');setError(describeMessage('map.noLocation'))}},error=>{if(id===generation.current&&visible.current){finish('error',error.code===1?'permission_denied':error.code===3?'timeout':'unavailable');setLocating(false);setError(describeMessage('map.locationDenied'))}else finish('cancelled','aborted')},{timeout:10000,maximumAge:0,enableHighAccuracy:false})
 }
 async function search(nameQuery='',automatic=false){
  if(clearLock.current||searching||controller.current||locating||request||!externalAvailable)return
  // A previous reference point is used for distances, never as a substitute
  // for the current visible viewport after panning or zooming out.
  if(view.zoom<10){setError(describeMessage('map.zoomRegion'));return}
  const center=view.point
  const area=bounds??localBounds(center)
  if(!canSearch(area)){setError(describeMessage('map.areaLarge'));return}
  autoDone.current=true;setTileMode(mode=>mode==='show'?'show':'auto')
  const c=new AbortController();controller.current=c;requestCenter.current={point:center,zoom:view.zoom};setSearching(true);setError('')
  try{const category=automatic?'all':filter;const {rows,...info}=await venueProvider.searchDetailed(area,{category,query:nameQuery.trim(),nearby:automatic},c.signal);if(!c.signal.aborted&&visible.current){setResults(rows);setSearchInfo({...info,query:nameQuery.trim(),category});setResultsCenter({point:center,zoom:view.zoom});setSearched(true);setSelected(id=>id.startsWith('osm:')&&!rows.some(v=>'osm:'+v.sourceId===id)?'':id)}}catch(e){if(!c.signal.aborted&&visible.current)setError(searchErrorMessage(e),e instanceof VenueSearchError&&e.retryAt&&Number.isFinite(e.retryAt)?e.retryAt:undefined)}finally{if(controller.current===c){controller.current=null;setSearching(false)}}
 }
 // At most one automatic bounded nearby search per explicit map opening.
 // World view is silent; a later explicit city selection may qualify.
 const searchOnOpen=useEffectEvent(()=>{void search('',true)})
 useEffect(()=>{
  if(!active||autoDone.current||!externalAvailable||cacheBusy||searching||locating||request||!bounds||!canSearch(bounds)||view.zoom<10||!autoCity.current&&!openedWithArea.current)return
  searchOnOpen()
 },[active,externalAvailable,cacheBusy,searching,locating,request,bounds,view.zoom,city])
 const previousArea=resultsCenter&&(distanceKm(resultsCenter.point,view.point)>.75||Math.abs(resultsCenter.zoom-view.zoom)>.3)
 function openForm(draft:FormDraft,editing=false){if(form){notify(describeMessage('map.draftOpen'),'info');return}setForm({draft,editing})}
 function addCandidate(v:MapPoi){const existing=existingCandidate(v);if(existing){setArchived(Boolean(existing.archivedAt));setWithMenu(false);setFilter('all');setQuery('');setSelected('saved:'+existing.id);return}const d:FormDraft={id:crypto.randomUUID(),favorite:false,source:v.source,sourceUrl:v.sourceUrl,name:v.name,kind:v.kind,lat:v.lat,lng:v.lng,...(v.source==='osm'?{sourceId:v.sourceId,fetchedAt:v.fetchedAt,...(v.address?{address:v.address}:{})}:{}),...(v.metadata?{metadata:v.metadata}:{})};openForm(d)}
 function candidateAction(v:MapPoi){return existingCandidate(v)?.archivedAt?t('map.openArchive'):t('map.savePlace')}
 const menu=place?menuByVenue.get(place.id)??[]:[],presentation=menu.map(d=>({dish:d,n:calculateRestaurantNutrition(d)})).sort((a,b)=>{if(menuSort==='default')return 0;const key=menuSort==='kcal'?'kcal':'proteinG',x=a.n.perServing[key],y=b.n.perServing[key];if(x.status!=='complete')return y.status==='complete'?1:0;if(y.status!=='complete')return -1;return menuSort==='kcal'?x.known-y.known:y.known-x.known}),complete=presentation.filter(({n})=>NUTRIENT_KEYS.every(k=>n.perServing[k].status==='complete')).length
 const popup=(place||candidate)?<Card className={styles.popupCard} data-glass-surface aria-label={t('map.card')}><div className={styles.heading}><h2>{place?<VenueOriginalName venue={place} badge={false}/>:<span dir="auto">{candidate!.name}</span>}</h2><IconButton density="card" icon="close" label={t('map.closeCard')} onClick={closePlace}/></div>{place&&<OriginalLanguageBadge kind="venue" id={place.id} field="name" text={place.name}/>}<Badge>{t(`map.kind.${(place??candidate)!.kind}`)}</Badge>{(place??candidate)!.address&&<p>{(place??candidate)!.address}</p>}{point&&<small>{t('map.distance',{value:fmt(distanceKm(point,(place??candidate)!))})}</small>}
    <small>{t('map.source',{value:(place??candidate)!.source==='osm'?'OpenStreetMap':tileProvenance((place??candidate)!)?t('map.osmTile'):(place??candidate)!.source==='manual'?t('map.savedManually'):t('map.otherSource')})}{(place??candidate)!.fetchedAt?' · '+(place??candidate)!.fetchedAt!.slice(0,10):''}</small>
    {(place??candidate)!.metadata&&<div className={styles.form}>{(place??candidate)!.metadata?.brand&&<small>{t('map.brand',{value:(place??candidate)!.metadata?.brand??''})}</small>}{(place??candidate)!.metadata?.openingHours&&<small>{t('map.hours',{value:(place??candidate)!.metadata?.openingHours??''})}</small>}{(place??candidate)!.metadata?.phone&&<small>{t('map.phone',{value:(place??candidate)!.metadata?.phone??''})}</small>}{(place??candidate)!.metadata?.cuisine&&<small>{t('map.cuisine',{value:(place??candidate)!.metadata?.cuisine??''})}</small>}{safeVenueLink((place??candidate)!.metadata?.website)&&<a href={safeVenueLink((place??candidate)!.metadata?.website)} target="_blank" rel="noopener noreferrer">{t('map.website')}</a>}</div>}
    {safeVenueLink((place??candidate)!.sourceUrl)&&<a href={safeVenueLink((place??candidate)!.sourceUrl)} target="_blank" rel="noopener noreferrer">{tileProvenance((place??candidate)!)?t('map.osmLicense'):t('map.openSource')}</a>}
    {candidate?<Button onClick={()=>addCandidate(candidate)}>{candidateAction(candidate)}</Button>:place?.archivedAt?<Button onClick={()=>void a.run(async()=>{await venues.archive(place.id,false);setArchived(false);setQuery('');setFilter('all')},describeMessage('map.restored'))}>{t('map.restore')}</Button>:place&&<div className={styles.actions}>
     <Button variant="tonal" icon="favorite" onClick={()=>void a.run(()=>venues.save({...draftOf(place),favorite:!place.favorite}),describeMessage('map.favoriteUpdated'))}>{place.favorite?t('map.removeFavorite'):t('map.addFavorite')}</Button><Button variant="tonal" icon="edit" onClick={()=>openForm(draftOf(place),true)}>{t('map.edit')}</Button><Button variant="text" onClick={async()=>{if(await ask({title:describeMessage('map.archiveQuestion'),message:describeMessage('map.archiveMessage'),confirmLabel:describeMessage('map.archive')}))void a.run(()=>venues.archive(place.id),describeMessage('map.archived'))}}>{t('map.toArchive')}</Button>
    </div>}
    {place?.kind==='grocery'?<><p className={styles.muted}>{t('map.stockNotChecked')}</p><Button onClick={onShopping}>{t('map.viewShopping')}</Button></>:place&&<><h3>{t('map.menu')}</h3>{!place.archivedAt&&<div className={styles.actions}><Button variant="tonal" onClick={()=>{if(menuEditor){notify(describeMessage('map.resumeMenu'),'info');return}setMenuEditor({venue:place,mode:'import'})}}>{t('map.importMenu')}</Button><Button variant="tonal" onClick={()=>{if(menuEditor){notify(describeMessage('map.resumeMenu'),'info');return}setMenuEditor({venue:place,mode:'dish'})}}>{t('map.addDish')}</Button></div>}<div className={styles.actions}><Badge>{t('map.dishCount',{count:menu.length})}</Badge><Badge>{t('map.complete',{count:complete})}</Badge><Badge>{t('map.incomplete',{count:menu.length-complete})}</Badge>{thresholdActive&&validThresholds&&<><Badge tone="success">{t('map.matchCount',{count:counts(place.id).match})}</Badge><Badge>{t('map.unknownCount',{count:counts(place.id).unknown})}</Badge></>}</div><FloatingLabel caption={<>{t('map.menuSort')}</>}><select value={menuSort} onChange={e=>setMenuSort(e.target.value as typeof menuSort)}><option value="default">{t('map.menuOrder')}</option><option value="kcal">{t('map.sortKcal')}</option><option value="protein">{t('map.sortProtein')}</option></select></FloatingLabel>{presentation.length?<ul className={styles.places}>{presentation.map(({dish,n})=><li key={dish.id}><MenuOriginalTitle dish={dish}/>{thresholdActive&&validThresholds&&<Badge tone={matchMenuNutrition(n,thresholds)==='match'?'success':'neutral'}>{t(`map.match.${matchMenuNutrition(n,thresholds)}`)}</Badge>}{dish.menuCategory&&<small>{dish.menuCategory}</small>}{dish.portion&&<small>{quantityText(dish.portion.milli,dish.portion.unit)}</small>}{dish.menuPrice&&<small>{fmt(dish.menuPrice.amount)} {dish.menuPrice.currency??t('map.unknownCurrency')}</small>}<small>{NUTRIENT_KEYS.map(k=>{const v=n.perServing[k];return t(`meal.total.${k}`)+': '+(v.status==='unknown'?'—':(v.estimated?'≈ ':'')+fmt(v.known)+(v.status==='partial'?' + ?':''))}).join(' · ')}</small>{!place.archivedAt&&<Button variant="text" onClick={()=>{if(menuEditor){notify(describeMessage('map.resumeMenuShort'),'info');return}setMenuEditor({venue:place,mode:'dish',dish})}}>{t('map.editDish')}</Button>}{!place.archivedAt&&<div className={styles.actions}><Button variant="tonal" onClick={()=>{if(!eat)setEat({recipe:dish,actual:true})}}>{dish.portion?.unit==='ml'?t('scanner.drink'):t('meal.eat')}</Button><Button variant="text" onClick={()=>{if(!eat)setEat({recipe:dish,actual:false})}}>{t('meal.plan')}</Button></div>}</li>)}</ul>:<p>{t('map.menuEmpty')}</p>}</>}
   </Card>:null
 return <section ref={screenRef} className={styles.screen} aria-label={t('map.title')} data-no-swipe>
   <div className={styles.mapStage} inert={cacheBusy} data-filter-pending={filterPending||undefined}><Suspense fallback={<p role="status">{t('shell.loadingMap')}</p>}>{active&&<MapCanvas initial={view} request={request} tiles={tiles&&!locating} tileAttempt={tileAttempt} markers={markers} popup={filterPending?null:popup} popupMarker={filterPending?undefined:markers.find(m=>m.id===selected)} onDismiss={()=>setSelected('')} onPoint={p=>{if(locating)cancel();if(selected)setSelected('');if(place||candidate)return;setArea(p)}} onSelect={id=>choose(id)} onTileError={()=>setTileError(true)} onVisiblePois={setVisiblePois} onRequestApplied={(v,b)=>{persistView(v);setView(v);setBounds(b);setRequest(undefined)}} onView={(v,b)=>{if(clearLock.current)return;if(!request)persistView(v);setView(v);setBounds(b);if(controller.current&&requestCenter.current&&(distanceKm(requestCenter.current.point,v.point)>.75||Math.abs(requestCenter.current.zoom-v.zoom)>.3))controller.current.abort()}}/>}</Suspense></div>
  <div ref={sheetRef} className={styles.sheet} data-glass-surface data-testid="map-bottom-sheet" data-expanded={panelExpanded}><div className={styles.sheetHeader}><button type="button" className={styles.sheetHandle} aria-expanded={panelExpanded} aria-controls="map-search-details map-panel-content" onPointerDown={beginSheetDrag} onPointerMove={moveSheetDrag} onPointerUp={e=>endSheetDrag(e)} onPointerCancel={e=>endSheetDrag(e,true)} onLostPointerCapture={e=>endSheetDrag(e,true)} onClick={toggleSheet}>{panelExpanded?t('map.collapsePanel'):t('map.expandPanel')}</button></div><div ref={sheetScrollRef} className={styles.sheetScroll} data-testid="map-sheet-scroll"><Card variant="outlined" className={styles.searchCard}><form className={styles.searchForm} onSubmit={e=>{e.preventDefault();if(query.trim().length>=2)void search(query)}}><div className={styles.searchHeading}><OutlinedSearchField label={t('map.searchPlaces')} clearLabel={t('map.clearPlacesSearch')} maxLength={80} placeholder={t('map.searchHint')} value={query} onFocus={expandForSearch} onChange={text=>{setQuery(text);expandForSearch()}}/><InfoBadgePopover variant="question" label={t('map.privacy')}>{tiles?t('map.tilesOn'):t('map.tilesOff')}{' '}{t('map.privacyFinal')}</InfoBadgePopover></div><div ref={searchDetailsRef} id="map-search-details" hidden={!panelExpanded&&!sheetMoving} inert={!panelExpanded} className={styles.searchDetails}><div className={styles.searchActions}><Button type="submit" variant="tonal" icon="search" disabled={cacheBusy||!externalAvailable||query.trim().length<2||searching||locating||Boolean(request)}>{t('map.searchName')}</Button><Button data-testid="tour-map-search" icon="search" disabled={cacheBusy||!externalAvailable||searching||locating||Boolean(request)} onClick={()=>void search()}>{searching?t('map.searching'):t('map.searchHere')}</Button>{searching&&<Button variant="text" onClick={()=>controller.current?.abort()}>{t('map.cancelSearch')}</Button>}{tiles&&visiblePois.eligible&&<Button variant="text" aria-pressed={showTilePlaces} icon="map" disabled={cacheBusy||!externalAvailable||locating||Boolean(request)} onClick={()=>setTileMode(showTilePlaces?'hide':'show')}>{showTilePlaces?t('map.hideTilePlaces'):t('map.tilePlaces')}</Button>}</div><small className={styles.muted}>{t('map.searchPrivacyFinalHint')}</small>
   {searched&&!results.length&&!error&&<p role="status">{previousArea?t('map.nonePrevious'):t('map.noneCurrent')}</p>}
   {error&&<p role="alert" className={styles.error}>{error}</p>}</div></form>
  </Card><div ref={sheetContentRef} id="map-panel-content" hidden={!panelExpanded&&!sheetMoving} inert={!panelExpanded} className={styles.panelContent}><Card className={styles.card}><div className={styles.heading}><h2>{t('map.places')}</h2><Button icon="add" onClick={()=>openForm({id:crypto.randomUUID(),source:'manual',favorite:false,...point})}>{t('map.addManual')}</Button></div>
   <div className={styles.filters}><SegmentedControl label={t('map.category')} value={filter} onChange={setFilter} options={[{value:'all',label:t('recipe.all')},{value:'grocery',label:t('map.stores')},{value:'food',label:t('map.foodPlaces')},{value:'favorite',label:t('map.favorites')}]}/><Chip selected={withMenu} onClick={()=>setWithMenu(!withMenu)}>{t('map.withMenu')}</Chip><Chip selected={archived} onClick={()=>setArchived(!archived)}>{t('map.archiveLabel')}</Chip></div>
   <ExpansionItem heading={<>{t('map.myQuery')}</>}><div className={styles.coords}><FloatingLabel caption={<>{t('map.kcalMax')}</>}><input inputMode="decimal" value={maxKcal} onChange={e=>setMaxKcal(e.target.value)}/></FloatingLabel><FloatingLabel caption={<>{t('map.proteinMin')}</>}><input inputMode="decimal" value={minProtein} onChange={e=>setMinProtein(e.target.value)}/></FloatingLabel></div><label><input type="checkbox" checked={onlyMenu} onChange={e=>setOnlyMenu(e.target.checked)}/>{' '}{t('map.onlyMenu')}</label>{!validThresholds&&<p role="alert">{t('map.invalidThreshold')}</p>}</ExpansionItem>
  </Card>
  <div className={styles.columns}><Card className={styles.card}><h2>{t('map.area')}</h2>
   <a href="https://overpass.private.coffee/" target="_blank" rel="noopener noreferrer">{t('map.termsPrivateCoffee')}</a><a href="https://ovp.dresel.systems/impressum.html" target="_blank" rel="noopener noreferrer">{t('map.termsDresel')}</a>
   <div className={styles.actions}><Button variant="tonal" icon="location" disabled={cacheBusy||locating} onClick={locate}>{locating?t('map.locating'):t('map.myLocation')}</Button><Button variant="tonal" icon="map" disabled={cacheBusy||locating} onClick={changeTiles} aria-pressed={tiles}>{tiles?t('map.hideTiles'):t('map.showTiles')}</Button></div>
   <OutlinedSearchField label={t('map.findCity')} clearLabel={t('map.clearCitySearch')} data-testid="tour-map-city" disabled={cacheBusy} placeholder={t('map.cityPlaceholder')} value={cityQuery} onFocus={()=>setCityActive(true)} onChange={text=>{setCityQuery(text);setCityActive(true)}}/>
   {cityActive&&!cities.length&&!cityError&&<small role="status">{t('map.loadingCities')}</small>}
   {cityError&&<div className={styles.actions}><small>{cityError}</small><Button variant="text" onClick={()=>{setCityError('');setCityRetry(n=>n+1)}}>{t('map.retryCities')}</Button></div>}
   {cityMatches.length>0&&<div role="group" aria-label={t('map.cities')}>{cityMatches.map(city=><Button variant="text" disabled={cacheBusy} key={city.id} onClick={()=>{selectArea(city,15,city.name+' · '+city.country);setCityQuery('')}}>{city.name} · {city.country}</Button>)}</div>}
   {cityQuery.trim().length>=2&&cities.length>0&&!cityMatches.length&&<small>{t('map.noCity')}</small>}
   {city&&<small aria-label={t('map.selectedCity')}>{city}</small>}
   {(point||!defaultView(view))&&<Button variant="text" disabled={cacheBusy} onClick={()=>void clearLocationOrCache(true)}>{t('map.resetLocation')}</Button>}
   <Button variant="text" disabled={cacheBusy} onClick={()=>void clearLocationOrCache(false)}>{t('map.clearCache')}</Button>{cacheBusy&&<small role="status">{t('map.clearingCache')}</small>}
   {cityActive&&<small><a href="https://www.geonames.org/" target="_blank" rel="noopener noreferrer">GeoNames · CC BY 4.0</a></small>}
   {(tiles||allCandidates.length>0||visibleSaved.some(v=>v.source==='osm'||tileProvenance(v)))&&<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">© OpenStreetMap contributors</a>}
   <small className={styles.muted}>{t('map.legend')}{' · '}{thresholdActive&&validThresholds?t('map.legendMatches'):t('map.legendMenu')}</small>
   {tileError&&<div className={styles.actions}><small role="status">{t('map.tilesUnavailable')}</small><Button variant="text" icon="repeat" onClick={()=>{setTileError(false);setTileAttempt(n=>n+1)}}>{t('map.retryTiles')}</Button></div>}
  </Card>{filterPending?<p role="status">{t('map.updatingPlaces')}</p>:<div className={styles.side}>

   <Card className={styles.card}><h2>{dataArchived?t('map.archivedPlaces'):t('map.savedPlaces')}</h2>{visibleSaved.length?<ul className={styles.places}>{visibleSaved.map(v=><li key={v.id}><Button variant="text" onClick={()=>choose('saved:'+v.id,true)}><VenueOriginalName venue={v} badge={false}/></Button><OriginalLanguageBadge kind="venue" id={v.id} field="name" text={v.name}/><small>{t(`map.kind.${v.kind}`)}{v.favorite?' · '+t('map.favorites'):''}{menuByVenue.get(v.id)?.length?' · '+t('map.withMenu'):''}</small>{thresholdActive&&validThresholds&&<small>{counts(v.id).all?t('map.matchSummary',{match:counts(v.id).match,unknown:counts(v.id).unknown}):t('map.noMenuData')}</small>}</li>)}</ul>:<p>{t('map.noSaved')}</p>}</Card>
   {searched&&!dataArchived&&<Card className={styles.card}><h2>{t('map.results')}</h2>{previousArea&&<p role="status">{t('map.previousArea')}</p>}<small>{t('map.osmLimited')}</small>{searchInfo&&<><small>{searchInfo.provider==='dresel'?poiProviderNames.dresel:poiProviderNames.privateCoffee} · {t('map.received',{date:searchInfo.fetchedAt.slice(0,10)})}{searchInfo.fromCache?' · '+t('map.cached'):''}</small>{searchInfo.nearby&&<small>{t('map.nearbyCached')}</small>}{searchInfo.stale&&<p role="status">{t('map.stale')}</p>}{searchInfo.truncated&&<p role="status">{t('map.truncated')}</p>}{searchInfo.query&&<small>{t('map.query',{query:searchInfo.query})}</small>}{(searchInfo.query!==query.trim()||searchInfo.category!==filter)&&<small>{t('map.previousFilters')}</small>}</>}{!candidates.length&&<p>{t('map.noMatch')}</p>}<ul className={styles.places}>{candidates.map(v=><li key={v.sourceId}><Button variant="text" onClick={()=>choose('osm:'+v.sourceId,true)}>{v.name}</Button><small>{t(`map.kind.${v.kind}`)}{v.approximate?' · '+t('map.approximate'):''}</small><Button variant="tonal" onClick={()=>addCandidate(v)}>{candidateAction(v)}</Button></li>)}</ul></Card>}
   {dataShowTilePlaces&&<Card className={styles.card} aria-label={t('map.tilePlaces')}><h2>{t('map.tilePlaces')}</h2>
    <small>{t('map.tileLimited')}</small>
    {!tiles?<p>{t('map.enableTiles')}</p>:!visiblePois.eligible?<p>{t('map.zoomStreet')}</p>:tileCandidates.length?<ul className={styles.places}>{tileCandidates.map(v=><li key={v.key}><Button variant="text" onClick={()=>choose(v.key,true)}>{v.name}</Button><small>{t(`map.kind.${v.kind}`)} · {t('map.approximate')}</small><Button variant="tonal" onClick={()=>addCandidate(v)}>{candidateAction(v)}</Button></li>)}</ul>:<p>{t('map.noTilePlaces')}</p>}
    {(visiblePois.truncated||matchingTilePois.length>80)&&<small>{t('map.tileTruncated')}</small>}
   </Card>}
  </div>}</div></div></div></div>
  {eat&&<RestaurantEatingDialog recipe={eat.recipe} actual={eat.actual} onCancel={()=>setEat(undefined)} onSaved={()=>setEat(undefined)}/>}
  {menuEditor&&(menuEditor.mode==='import'?<MenuImportDialog venue={menuEditor.venue} onCancel={()=>setMenuEditor(undefined)} onSaved={()=>setMenuEditor(undefined)}/>:<RestaurantRecipeDialog venue={menuEditor.venue} initial={menuEditor.dish} onCancel={()=>setMenuEditor(undefined)} onSaved={()=>setMenuEditor(undefined)}/>)}
  {form&&<VenueEditor {...form} onCancel={()=>setForm(undefined)} onSaved={v=>{setForm(undefined);setArchived(Boolean(v.archivedAt));setWithMenu(false);setFilter('all');setQuery('');setSelected('saved:'+v.id);setRequest({point:v,zoom:16})}}/>}
 </section>
}
