import {OutlinedSearchField} from '../../ui/SearchField'
import {SegmentedControl} from '../../ui/SegmentedControl'
import {beginDiagnostic,journal} from '../../infrastructure/diagnostics/journal'
import {consumptionAction} from '../planning/consumptionLabels'
import {InfoBadgePopover} from '../../ui/InfoBadgePopover'
import { FloatingLabel } from '../../ui/FloatingLabel'
import {useQuestion} from '../../ui/QuestionDialog'
import {lazy,Suspense,useCallback,useDeferredValue,useEffect,useEffectEvent,useLayoutEffect,useMemo,useRef,useState,type FormEvent,type PointerEvent,type MouseEvent} from 'react'
import {useLiveQuery} from 'dexie-react-hooks'
import {venues,restaurantRecipes} from '../../infrastructure/venues/repository'
import {VENUE_KINDS,normalizeMenuText,safeVenueLink,calculateRestaurantNutrition,matchMenuNutrition,type VenueRecord,type VenueDraft,type VenueKind,type StoredRestaurantRecipe} from '../../domain/venues'
import {canSearch,distanceKm,validPoint,venueProvider,matchesVenueCandidate,VenueSearchError,type GeoPoint,type GeoBounds,type VenueCandidate,type PoiProviderName} from '../../infrastructure/geo/overpass'
import {loadMapCities,searchCities,type MapCity} from '../../infrastructure/geo/cities'
import {Button,Card,Chip,Badge,IconButton, ExpansionItem } from '../../ui/components'
import {EntityDialogShell} from '../../ui/EntityDialogShell'
import {RequiredText} from '../../ui/RequiredText'
import {useAction,fmt,quantityText} from '../planning/common'
import {useNotify} from '../../ui/notify'
import {NUTRIENT_KEYS} from '../../domain/nutrition'
import type {MapMarker} from './MapCanvas'
import {emptyVisiblePois,poiKey,sameTilePoint,tileProvenance,type MapPoi,type VisiblePois} from './visiblePois'
import {DEFAULT_MAP_VIEW,clearMapPreference,readMapPreference,writeMapPreference,type MapPosition} from '../../infrastructure/geo/map-preference'
import styles from './Map.module.css'
import {RestaurantEatingDialog} from './RestaurantEatingForm'
import {MenuImportDialog,RestaurantRecipeDialog} from './MenuDialog'
const MapCanvas=lazy(()=>import('./MapCanvas'))
const kinds:Record<VenueKind,string>={grocery:'Магазин',cafe:'Кафе',restaurant:'Ресторан',fastFood:'Быстрая еда',other:'Готовая еда'}
const defaultView=(v:MapPosition)=>Math.abs(v.point.lat)<1e-7&&Math.abs(v.point.lng)<1e-7&&v.zoom===2
const coordinate=(s:string)=>s.trim()&&/^[-+]?\d+(?:[.,]\d+)?$/.test(s.trim())?Number(s.replace(',','.')):NaN
const draftOf=({nameNormalized,createdAt,updatedAt,archivedAt,...base}:VenueRecord):VenueDraft=>{void nameNormalized;void createdAt;void updatedAt;void archivedAt;return base}
type FormDraft=Pick<VenueDraft,'id'|'source'|'favorite'>&Partial<VenueDraft>
const localBounds=(p:GeoPoint):GeoBounds=>({south:Math.max(-90,p.lat-.03),west:Math.max(-180,p.lng-.03),north:Math.min(90,p.lat+.03),east:Math.min(180,p.lng+.03)})
function VenueEditor({draft,editing,onSaved,onCancel}:{draft:FormDraft;editing:boolean;onSaved:(v:VenueRecord)=>void;onCancel:()=>void}){
 const a=useAction()
 function submit(e:FormEvent<HTMLFormElement>){
  e.preventDefault();const data=new FormData(e.currentTarget)
  const name=String(data.get('name')??'').trim(),kind=String(data.get('kind')) as VenueKind,lat=coordinate(String(data.get('lat'))),lng=coordinate(String(data.get('lng'))),address=String(data.get('address')??'').trim()
  if(!name||!VENUE_KINDS.includes(kind)||!validPoint({lat,lng})){a.fail('Укажите название, тип и корректные координаты.',e.currentTarget);return}
  const {address:old,...base}=draft;void old
  void a.run(async()=>{onSaved(await venues.save({...base,name,kind,lat,lng,...(address?{address}:{})}))},'Заведение сохранено.')
 }
 return <EntityDialogShell title={editing?'Редактировать заведение':'Добавить заведение'} onCancel={onCancel} operation={{status:a.busy?'running':'draft'}}>{close=><form className={styles.form} onSubmit={submit} noValidate>
  <FloatingLabel caption={<><RequiredText>Название</RequiredText></>}><input required name="name" defaultValue={draft.name??''}/></FloatingLabel>
  <FloatingLabel caption={<><RequiredText>Тип заведения</RequiredText></>}><select name="kind" required defaultValue={draft.kind??''}><option value="">Выберите тип</option>{VENUE_KINDS.map(k=><option key={k} value={k}>{kinds[k]}</option>)}</select></FloatingLabel>
  <FloatingLabel caption={<>Адрес</>}><input name="address" defaultValue={draft.address??''}/></FloatingLabel>
  <div className={styles.coords}><FloatingLabel caption={<><RequiredText>Широта</RequiredText></>}><input required inputMode="decimal" name="lat" defaultValue={draft.lat??''}/></FloatingLabel><FloatingLabel caption={<><RequiredText>Долгота</RequiredText></>}><input required inputMode="decimal" name="lng" defaultValue={draft.lng??''}/></FloatingLabel></div>
  {(draft.source==='osm'||tileProvenance(draft))&&<small>Источник: OpenStreetMap{tileProvenance(draft)?' · подложка, без идентификатора объекта':''}. Проверьте точку.</small>}
  {a.error&&<p className={styles.error}>{a.error}</p>}
  <div className={styles.actions}><Button disabled={a.busy} type="submit">Сохранить заведение</Button><Button variant="text" onClick={close}>Отмена</Button></div></form>}</EntityDialogShell>
}
export default function MapScreen({active,onShopping}:{active:boolean;onShopping:()=>void}){
 const saved=useLiveQuery(()=>venues.list(true),[],[]),dishes=useLiveQuery(()=>restaurantRecipes.list(undefined,true),[],[])
 const [stored]=useState(readMapPreference)
 const preference=useRef(stored)
 const [view,setView]=useState(stored?.view??DEFAULT_MAP_VIEW),[bounds,setBounds]=useState<GeoBounds>(),[request,setRequest]=useState<MapPosition>(),[tiles,setTiles]=useState(stored?.tiles??true),[tileError,setTileError]=useState(false),[tileAttempt,setTileAttempt]=useState(0)
 const [cities,setCities]=useState<MapCity[]>([]),[cityActive,setCityActive]=useState(false),[cityQuery,setCityQuery]=useState(''),[cityError,setCityError]=useState(''),[cityRetry,setCityRetry]=useState(0)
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
 function closePlace(){screenRef.current?.querySelector<HTMLButtonElement>('[aria-label^="Метка "][aria-pressed=true]')?.focus({preventScroll:true});setSelected('')}
 const [filter,setFilter]=useState<'all'|'grocery'|'food'|'favorite'>('all'),[archived,setArchived]=useState(false),[withMenu,setWithMenu]=useState(false),[selected,setSelected]=useState('')
 const dataFilter=useDeferredValue(filter),dataArchived=useDeferredValue(archived),dataWithMenu=useDeferredValue(withMenu),dataOnlyMenu=useDeferredValue(onlyMenu)
 const categoryPending=dataFilter!==filter||dataArchived!==archived||dataWithMenu!==withMenu||dataOnlyMenu!==onlyMenu
 const ask=useQuestion()
 const [cacheBusy,setCacheBusy]=useState(false),clearLock=useRef(false)
 const [visiblePois,setVisiblePois]=useState<VisiblePois>(emptyVisiblePois),[tileMode,setTileMode]=useState<'auto'|'show'|'hide'>('auto')
 const autoDone=useRef(false),openedWithArea=useRef(false),autoCity=useRef(false),latestView=useRef(view)
 useLayoutEffect(()=>{latestView.current=view},[view])
 const [searching,setSearching]=useState(false),[searched,setSearched]=useState(false),[results,setResults]=useState<VenueCandidate[]>([]),[resultsCenter,setResultsCenter]=useState<MapPosition>(),[searchInfo,setSearchInfo]=useState<{fetchedAt:string;truncated:boolean;stale:boolean;fromCache:boolean;provider?:PoiProviderName;nearby?:boolean;query:string;category:string}>(),[error,setError]=useState(''),[form,setForm]=useState<{draft:FormDraft;editing:boolean}>()
 const controller=useRef<AbortController|null>(null),requestCenter=useRef<MapPosition|undefined>(undefined),generation=useRef(0),visible=useRef(active)
 const [eat,setEat]=useState<{recipe:StoredRestaurantRecipe;actual:boolean}>()
 const [menuEditor,setMenuEditor]=useState<{venue:VenueRecord;mode:'import'|'dish';dish?:StoredRestaurantRecipe}>()
 const a=useAction(),notify=useNotify()
 useLayoutEffect(()=>{visible.current=active;if(active){autoDone.current=false;autoCity.current=false;openedWithArea.current=latestView.current.zoom>=10}},[active])
 const cancel=useCallback(()=>{controller.current?.abort();generation.current++;setLocating(false)},[])
 useEffect(()=>active?cancel:undefined,[active,cancel])
 useEffect(()=>{
  if(!active||!cityActive||cities.length)return
  const c=new AbortController()
  void loadMapCities(c.signal).then(rows=>{if(!c.signal.aborted){setCities(rows);setCityError('')}}).catch(e=>{if(!c.signal.aborted)setCityError(e instanceof Error?e.message:'Не удалось загрузить список городов.')})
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
   notify('Не удалось сохранить настройки подложки.','error')
  }
 }
 async function clearLocationOrCache(reset:boolean){
  if(clearLock.current)return
  const accepted=await ask(reset?{title:'Сбросить местоположение?',message:'Выбранная точка, область карты и кэш поиска будут забыты. Сохранённые заведения останутся.',confirmLabel:'Сбросить'}:{title:'Очистить кэш поиска?',message:'Будут удалены временные результаты и недавние запросы. Местоположение, сохранённые заведения и меню останутся.',confirmLabel:'Очистить'})
  if(!accepted||clearLock.current)return
  clearLock.current=true;setCacheBusy(true);cancel()
  try{
   if(reset){
    const result=clearMapPreference(tiles)
    journal.record('map','resetLocation',result==='failed'?'error':'success',undefined,result==='failed'?'storage_unavailable':undefined)
    if(result==='failed'){notify('Не удалось удалить сохранённое местоположение. Проверьте настройки хранилища браузера.','error');return}
    setSelected('');setPoint(undefined);setCity(undefined);setCityQuery('');setQuery('')
    preference.current={version:1,view:DEFAULT_MAP_VIEW,tiles}
    if(result==='removed')notify('Местоположение удалено. Настройка подложки может не сохраниться.','info')
   }
   clearResults()
   if(!await venueProvider.clearCache())notify('Не удалось очистить кэш результатов поиска. Повторите «Очистить кэш поиска».','error')
   else if(!reset)notify('Кэш поиска очищен.','success')
   if(reset)setRequest(DEFAULT_MAP_VIEW)
   setError('')
  }finally{clearLock.current=false;setCacheBusy(false)}
 }
 function locate(){
  if(clearLock.current)return
  const finish=beginDiagnostic('map','locate')
  if(!navigator.geolocation){finish('error','unavailable');setError('Геолокация недоступна.');return}
  const id=++generation.current;setLocating(true);setError('');controller.current?.abort()
  // Pause the raster layer while permission is pending without overwriting
  // its user-controlled state; backing out or declining restores it.
  navigator.geolocation.getCurrentPosition(pos=>{if(id!==generation.current||!visible.current){finish('cancelled','aborted');return}setLocating(false);const p={lat:pos.coords.latitude,lng:pos.coords.longitude};if(validPoint(p)){finish('success');selectArea(p,16)}else {finish('error','invalid');setError('Местоположение недоступно. Выберите город или точку на карте.')}},error=>{if(id===generation.current&&visible.current){finish('error',error.code===1?'permission_denied':error.code===3?'timeout':'unavailable');setLocating(false);setError('Местоположение недоступно или разрешение отклонено. Выберите город или точку на карте.')}else finish('cancelled','aborted')},{timeout:10000,maximumAge:0,enableHighAccuracy:false})
 }
 async function search(nameQuery='',automatic=false){
  if(clearLock.current||searching||controller.current||locating||request||!externalAvailable)return
  // A previous reference point is used for distances, never as a substitute
  // for the current visible viewport after panning or zooming out.
  if(view.zoom<10){setError('Выберите город или приблизьте карту к нужному району.');return}
  const center=view.point
  const area=bounds??localBounds(center)
  if(!canSearch(area)){setError('Приблизьте карту: выбранная область слишком большая.');return}
  autoDone.current=true;setTileMode(mode=>mode==='show'?'show':'auto')
  const c=new AbortController();controller.current=c;requestCenter.current={point:center,zoom:view.zoom};setSearching(true);setError('')
  try{const category=automatic?'all':filter;const {rows,...info}=await venueProvider.searchDetailed(area,{category,query:nameQuery.trim(),nearby:automatic},c.signal);if(!c.signal.aborted&&visible.current){setResults(rows);setSearchInfo({...info,query:nameQuery.trim(),category});setResultsCenter({point:center,zoom:view.zoom});setSearched(true);setSelected(id=>id.startsWith('osm:')&&!rows.some(v=>'osm:'+v.sourceId===id)?'':id)}}catch(e){if(!c.signal.aborted&&visible.current)setError((e instanceof Error?e.message:'Поиск недоступен.')+(e instanceof VenueSearchError&&e.retryAt&&Number.isFinite(e.retryAt)?' Повторить после '+new Date(e.retryAt).toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit',second:'2-digit'})+'.':''))}finally{if(controller.current===c){controller.current=null;setSearching(false)}}
 }
 // At most one automatic bounded nearby search per explicit map opening.
 // World view is silent; a later explicit city selection may qualify.
 const searchOnOpen=useEffectEvent(()=>{void search('',true)})
 useEffect(()=>{
  if(!active||autoDone.current||!externalAvailable||cacheBusy||searching||locating||request||!bounds||!canSearch(bounds)||view.zoom<10||!autoCity.current&&!openedWithArea.current)return
  searchOnOpen()
 },[active,externalAvailable,cacheBusy,searching,locating,request,bounds,view.zoom,city])
 const previousArea=resultsCenter&&(distanceKm(resultsCenter.point,view.point)>.75||Math.abs(resultsCenter.zoom-view.zoom)>.3)
 function openForm(draft:FormDraft,editing=false){if(form){notify('Продолжите открытый черновик через незавершённые операции.','info');return}setForm({draft,editing})}
 function addCandidate(v:MapPoi){const existing=existingCandidate(v);if(existing){setArchived(Boolean(existing.archivedAt));setWithMenu(false);setFilter('all');setQuery('');setSelected('saved:'+existing.id);return}const d:FormDraft={id:crypto.randomUUID(),favorite:false,source:v.source,sourceUrl:v.sourceUrl,name:v.name,kind:v.kind,lat:v.lat,lng:v.lng,...(v.source==='osm'?{sourceId:v.sourceId,fetchedAt:v.fetchedAt,...(v.address?{address:v.address}:{})}:{}),...(v.metadata?{metadata:v.metadata}:{})};openForm(d)}
 function candidateAction(v:MapPoi){return existingCandidate(v)?.archivedAt?'Открыть из архива':'Сохранить место'}
 const menu=place?menuByVenue.get(place.id)??[]:[],presentation=menu.map(d=>({dish:d,n:calculateRestaurantNutrition(d)})).sort((a,b)=>{if(menuSort==='default')return 0;const key=menuSort==='kcal'?'kcal':'proteinG',x=a.n.perServing[key],y=b.n.perServing[key];if(x.status!=='complete')return y.status==='complete'?1:0;if(y.status!=='complete')return -1;return menuSort==='kcal'?x.known-y.known:y.known-x.known}),complete=presentation.filter(({n})=>NUTRIENT_KEYS.every(k=>n.perServing[k].status==='complete')).length
 const popup=(place||candidate)?<Card className={styles.popupCard} data-glass-surface aria-label="Карточка заведения"><div className={styles.heading}><h2>{(place??candidate)!.name}</h2><IconButton density="card" icon="close" label="Закрыть карточку заведения" onClick={closePlace}/></div><Badge>{kinds[(place??candidate)!.kind]}</Badge>{(place??candidate)!.address&&<p>{(place??candidate)!.address}</p>}{point&&<small>{fmt(distanceKm(point,(place??candidate)!))} км по прямой</small>}
    <small>Источник: {(place??candidate)!.source==='osm'?'OpenStreetMap':tileProvenance((place??candidate)!)?'OpenStreetMap · подложка':(place??candidate)!.source==='manual'?'Сохранено вручную':'Другой источник'}{(place??candidate)!.fetchedAt?' · '+(place??candidate)!.fetchedAt!.slice(0,10):''}</small>
    {(place??candidate)!.metadata&&<div className={styles.form}>{(place??candidate)!.metadata?.brand&&<small>Бренд: {(place??candidate)!.metadata?.brand}</small>}{(place??candidate)!.metadata?.openingHours&&<small>Часы работы по источнику: {(place??candidate)!.metadata?.openingHours}</small>}{(place??candidate)!.metadata?.phone&&<small>Телефон: {(place??candidate)!.metadata?.phone}</small>}{(place??candidate)!.metadata?.cuisine&&<small>Кухня: {(place??candidate)!.metadata?.cuisine}</small>}{safeVenueLink((place??candidate)!.metadata?.website)&&<a href={safeVenueLink((place??candidate)!.metadata?.website)} target="_blank" rel="noopener noreferrer">Сайт заведения</a>}</div>}
    {safeVenueLink((place??candidate)!.sourceUrl)&&<a href={safeVenueLink((place??candidate)!.sourceUrl)} target="_blank" rel="noopener noreferrer">{tileProvenance((place??candidate)!)?'Источник и лицензия OSM':'Открыть источник'}</a>}
    {candidate?<Button onClick={()=>addCandidate(candidate)}>{candidateAction(candidate)}</Button>:place?.archivedAt?<Button onClick={()=>void a.run(async()=>{await venues.archive(place.id,false);setArchived(false);setQuery('');setFilter('all')},'Заведение восстановлено.')}>Восстановить</Button>:place&&<div className={styles.actions}>
     <Button variant="tonal" icon="favorite" onClick={()=>void a.run(()=>venues.save({...draftOf(place),favorite:!place.favorite}),'Избранное обновлено.')}>{place.favorite?'Убрать из избранного':'В избранное'}</Button><Button variant="tonal" icon="edit" onClick={()=>openForm(draftOf(place),true)}>Редактировать</Button><Button variant="text" onClick={async()=>{if(await ask({title:'Архивировать заведение?',message:'Меню и история сохранятся.',confirmLabel:'Архивировать'}))void a.run(()=>venues.archive(place.id),'Заведение архивировано.')}}>В архив</Button>
    </div>}
    {place?.kind==='grocery'?<><p className={styles.muted}>Наличие товаров здесь не проверяется.</p><Button onClick={onShopping}>Посмотреть закупки</Button></>:place&&<><h3>Меню</h3>{!place.archivedAt&&<div className={styles.actions}><Button variant="tonal" onClick={()=>{if(menuEditor){notify('Продолжите черновик меню через незавершённые операции.','info');return}setMenuEditor({venue:place,mode:'import'})}}>Импортировать меню</Button><Button variant="tonal" onClick={()=>{if(menuEditor){notify('Продолжите черновик меню через незавершённые операции.','info');return}setMenuEditor({venue:place,mode:'dish'})}}>Добавить блюдо вручную</Button></div>}<div className={styles.actions}><Badge>Блюд: {menu.length}</Badge><Badge>Полное КБЖУ: {complete}</Badge><Badge>Неполное: {menu.length-complete}</Badge>{thresholdActive&&validThresholds&&<><Badge tone="success">Подходит: {counts(place.id).match}</Badge><Badge>Неизвестно: {counts(place.id).unknown}</Badge></>}</div><FloatingLabel caption={<>Сортировка меню</>}><select value={menuSort} onChange={e=>setMenuSort(e.target.value as typeof menuSort)}><option value="default">По меню</option><option value="kcal">По возрастанию ккал</option><option value="protein">По убыванию белка</option></select></FloatingLabel>{presentation.length?<ul className={styles.places}>{presentation.map(({dish,n})=><li key={dish.id}><strong>{dish.title}</strong>{thresholdActive&&validThresholds&&<Badge tone={matchMenuNutrition(n,thresholds)==='match'?'success':'neutral'}>{({match:'Подходит','no-match':'Не подходит',unknown:'Неизвестно'})[matchMenuNutrition(n,thresholds)]}</Badge>}{dish.menuCategory&&<small>{dish.menuCategory}</small>}{dish.portion&&<small>{quantityText(dish.portion.milli,dish.portion.unit)}</small>}{dish.menuPrice&&<small>{fmt(dish.menuPrice.amount)} {dish.menuPrice.currency??'валюта неизвестна'}</small>}<small>{NUTRIENT_KEYS.map((k,i)=>{const v=n.perServing[k];return ['ккал','Б','Ж','У'][i]+': '+(v.status==='unknown'?'—':(v.estimated?'≈ ':'')+fmt(v.known)+(v.status==='partial'?' + ?':''))}).join(' · ')}</small>{!place.archivedAt&&<Button variant="text" onClick={()=>{if(menuEditor){notify('Продолжите черновик меню.','info');return}setMenuEditor({venue:place,mode:'dish',dish})}}>Редактировать блюдо</Button>}{!place.archivedAt&&<div className={styles.actions}><Button variant="tonal" onClick={()=>{if(!eat)setEat({recipe:dish,actual:true})}}>{consumptionAction(dish.portion?.unit)}</Button><Button variant="text" onClick={()=>{if(!eat)setEat({recipe:dish,actual:false})}}>Запланировать</Button></div>}</li>)}</ul>:<p>Меню пока не добавлено.</p>}</>}
   </Card>:null
 return <section ref={screenRef} className={styles.screen} aria-label="Карта заведений" data-no-swipe>
   <div className={styles.mapStage} inert={cacheBusy} data-filter-pending={filterPending||undefined}><Suspense fallback={<p role="status">Загрузка карты…</p>}>{active&&<MapCanvas initial={view} request={request} tiles={tiles&&!locating} tileAttempt={tileAttempt} markers={markers} popup={filterPending?null:popup} popupMarker={filterPending?undefined:markers.find(m=>m.id===selected)} onDismiss={()=>setSelected('')} onPoint={p=>{if(locating)cancel();if(selected)setSelected('');if(place||candidate)return;setArea(p)}} onSelect={id=>choose(id)} onTileError={()=>setTileError(true)} onVisiblePois={setVisiblePois} onRequestApplied={(v,b)=>{persistView(v);setView(v);setBounds(b);setRequest(undefined)}} onView={(v,b)=>{if(clearLock.current)return;if(!request)persistView(v);setView(v);setBounds(b);if(controller.current&&requestCenter.current&&(distanceKm(requestCenter.current.point,v.point)>.75||Math.abs(requestCenter.current.zoom-v.zoom)>.3))controller.current.abort()}}/>}</Suspense></div>
  <div ref={sheetRef} className={styles.sheet} data-glass-surface data-testid="map-bottom-sheet" data-expanded={panelExpanded}><div className={styles.sheetHeader}><button type="button" className={styles.sheetHandle} aria-expanded={panelExpanded} aria-controls="map-search-details map-panel-content" onPointerDown={beginSheetDrag} onPointerMove={moveSheetDrag} onPointerUp={e=>endSheetDrag(e)} onPointerCancel={e=>endSheetDrag(e,true)} onLostPointerCapture={e=>endSheetDrag(e,true)} onClick={toggleSheet}>{panelExpanded?'Свернуть панель':'Развернуть панель'}</button></div><div ref={sheetScrollRef} className={styles.sheetScroll} data-testid="map-sheet-scroll"><Card variant="outlined" className={styles.searchCard}><form className={styles.searchForm} onSubmit={e=>{e.preventDefault();if(query.trim().length>=2)void search(query)}}><div className={styles.searchHeading}><OutlinedSearchField label="Поиск мест" clearLabel="Очистить поиск мест" maxLength={80} placeholder="Название в сохранённых местах и результатах" value={query} onFocus={expandForSearch} onChange={text=>{setQuery(text);expandForSearch()}}/><InfoBadgePopover variant="question" label="Приватность карты и поиск">{tiles?'При включённой подложке OSM получает область карты и IP. ':'Подложка OSM выключена. '}При открытии карты с выбранным районом и по кнопке поиск передаёт Private.coffee область и IP (метаданные до 48 часов). При сбое в покрываемом регионе возможен запрос к Dresel (IP, область и запрос в журналах до 14 дней). Название передаётся только по кнопке поиска. Места из подложки читаются на устройстве без новых запросов. Не вводите личные имена и адреса. На устройстве сохраняются выбранная область и последние результаты с запросами (до 8, актуальны 24 часа; до 7 суток при ошибке). Поиск адресов недоступен, можно выбрать город или точку на карте.</InfoBadgePopover></div><div ref={searchDetailsRef} id="map-search-details" hidden={!panelExpanded&&!sheetMoving} inert={!panelExpanded} className={styles.searchDetails}><div className={styles.searchActions}><Button type="submit" variant="tonal" icon="search" disabled={cacheBusy||!externalAvailable||query.trim().length<2||searching||locating||Boolean(request)}>Искать по названию</Button><Button data-testid="tour-map-search" icon="search" disabled={cacheBusy||!externalAvailable||searching||locating||Boolean(request)} onClick={()=>void search()}>{searching?'Ищем…':'Искать здесь'}</Button>{searching&&<Button variant="text" onClick={()=>controller.current?.abort()}>Отменить поиск</Button>}{tiles&&visiblePois.eligible&&<Button variant="text" aria-pressed={showTilePlaces} icon="map" disabled={cacheBusy||!externalAvailable||locating||Boolean(request)} onClick={()=>setTileMode(showTilePlaces?'hide':'show')}>{showTilePlaces?'Скрыть места на карте':'Места на карте'}</Button>}</div><small className={styles.muted}>При открытии карты с выбранным районом ищем поблизости. Не вводите личные данные.</small>
   {searched&&!results.length&&!error&&<p role="status">{previousArea?'В предыдущем районе ничего не найдено.':'В этом районе ничего не найдено.'}</p>}
   {error&&<p role="alert" className={styles.error}>{error}</p>}</div></form>
  </Card><div ref={sheetContentRef} id="map-panel-content" hidden={!panelExpanded&&!sheetMoving} inert={!panelExpanded} className={styles.panelContent}><Card className={styles.card}><div className={styles.heading}><h2>Места</h2><Button icon="add" onClick={()=>openForm({id:crypto.randomUUID(),source:'manual',favorite:false,...point})}>Добавить вручную</Button></div>
   <div className={styles.filters}><SegmentedControl label="Категория места" value={filter} onChange={setFilter} options={[{value:'all',label:'Все'},{value:'grocery',label:'Магазины'},{value:'food',label:'Кафе и рестораны'},{value:'favorite',label:'Избранное'}]}/><Chip selected={withMenu} onClick={()=>setWithMenu(!withMenu)}>С меню</Chip><Chip selected={archived} onClick={()=>setArchived(!archived)}>Архив</Chip></div>
   <ExpansionItem heading={<>Подходит под мой запрос</>}><div className={styles.coords}><FloatingLabel caption={<>Ккал до</>}><input inputMode="decimal" value={maxKcal} onChange={e=>setMaxKcal(e.target.value)}/></FloatingLabel><FloatingLabel caption={<>Белок от, г</>}><input inputMode="decimal" value={minProtein} onChange={e=>setMinProtein(e.target.value)}/></FloatingLabel></div><label><input type="checkbox" checked={onlyMenu} onChange={e=>setOnlyMenu(e.target.checked)}/> Только данные из меню</label>{!validThresholds&&<p role="alert">Введите неотрицательные числа.</p>}</ExpansionItem>
  </Card>
  <div className={styles.columns}><Card className={styles.card}><h2>Область карты</h2>
   <a href="https://overpass.private.coffee/" target="_blank" rel="noopener noreferrer">Условия и приватность Private.coffee</a><a href="https://ovp.dresel.systems/impressum.html" target="_blank" rel="noopener noreferrer">Условия и приватность Dresel</a>
   <div className={styles.actions}><Button variant="tonal" icon="location" disabled={cacheBusy||locating} onClick={locate}>{locating?'Определяем…':'Моё местоположение'}</Button><Button variant="tonal" icon="map" disabled={cacheBusy||locating} onClick={changeTiles} aria-pressed={tiles}>{tiles?'Скрыть подложку':'Показать подложку OSM'}</Button></div>
   <OutlinedSearchField label="Найти город" clearLabel="Очистить поиск города" data-testid="tour-map-city" disabled={cacheBusy} placeholder="Например, Екатеринбург" value={cityQuery} onFocus={()=>setCityActive(true)} onChange={text=>{setCityQuery(text);setCityActive(true)}}/>
   {cityActive&&!cities.length&&!cityError&&<small role="status">Загрузка списка городов…</small>}
   {cityError&&<div className={styles.actions}><small>{cityError}</small><Button variant="text" onClick={()=>{setCityError('');setCityRetry(n=>n+1)}}>Повторить загрузку городов</Button></div>}
   {cityMatches.length>0&&<div role="group" aria-label="Города">{cityMatches.map(city=><Button variant="text" disabled={cacheBusy} key={city.id} onClick={()=>{selectArea(city,15,city.name+' · '+city.country);setCityQuery('')}}>{city.name} · {city.country}</Button>)}</div>}
   {cityQuery.trim().length>=2&&cities.length>0&&!cityMatches.length&&<small>Город не найден. Можно выбрать точку на карте.</small>}
   {city&&<small aria-label="Выбранный город">{city}</small>}
   {(point||!defaultView(view))&&<Button variant="text" disabled={cacheBusy} onClick={()=>void clearLocationOrCache(true)}>Сбросить местоположение</Button>}
   <Button variant="text" disabled={cacheBusy} onClick={()=>void clearLocationOrCache(false)}>Очистить кэш поиска</Button>{cacheBusy&&<small role="status">Очищаем кэш поиска…</small>}
   {cityActive&&<small><a href="https://www.geonames.org/" target="_blank" rel="noopener noreferrer">GeoNames · CC BY 4.0</a></small>}
   {(tiles||allCandidates.length>0||visibleSaved.some(v=>v.source==='osm'||tileProvenance(v)))&&<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">© OpenStreetMap contributors</a>}
   <small className={styles.muted}>🛒 Магазин · ☕ Кафе · 🍴 Ресторан · {thresholdActive&&validThresholds?'Число — подходящие блюда; ? — неизвестно':'● С меню'}</small>
   {tileError&&<div className={styles.actions}><small role="status">Часть подложки недоступна.</small><Button variant="text" icon="repeat" onClick={()=>{setTileError(false);setTileAttempt(n=>n+1)}}>Повторить подложку</Button></div>}
  </Card>{filterPending?<p role="status">Обновляем места…</p>:<div className={styles.side}>

   <Card className={styles.card}><h2>{dataArchived?'Архив мест':'Сохранённые места'}</h2>{visibleSaved.length?<ul className={styles.places}>{visibleSaved.map(v=><li key={v.id}><Button variant="text" onClick={()=>choose('saved:'+v.id,true)}>{v.name}</Button><small>{kinds[v.kind]}{v.favorite?' · Избранное':''}{menuByVenue.get(v.id)?.length?' · С меню':''}</small>{thresholdActive&&validThresholds&&<small>{counts(v.id).all?'Подходит: '+counts(v.id).match+' · неизвестно: '+counts(v.id).unknown:'Нет данных меню'}</small>}</li>)}</ul>:<p>Нет подходящих сохранённых мест.</p>}</Card>
   {searched&&!dataArchived&&<Card className={styles.card}><h2>Результаты поиска</h2>{previousArea&&<p role="status">Результаты предыдущей области. Чтобы обновить их, нажмите «Искать здесь».</p>}<small>OpenStreetMap · ограниченная выборка, данные могут быть неполными.</small>{searchInfo&&<><small>{searchInfo.provider==='dresel'?'Dresel':'Private.coffee'} · Получено: {searchInfo.fetchedAt.slice(0,10)}{searchInfo.fromCache?' · сохранённая выдача':''}</small>{searchInfo.nearby&&<small>Сохранённая выдача близлежащей области; результаты могут быть неполными.</small>}{searchInfo.stale&&<p role="status">Устаревшие результаты. Сервис поиска недоступен.</p>}{searchInfo.truncated&&<p role="status">Показана часть результатов. Приблизьте район или уточните название.</p>}{searchInfo.query&&<small>Запрос: {searchInfo.query}</small>}{(searchInfo.query!==query.trim()||searchInfo.category!==filter)&&<small>Фильтры применены к предыдущей выдаче. Для нового поиска подтвердите запрос.</small>}</>}{!candidates.length&&<p>Нет совпадений с выбранными фильтрами.</p>}<ul className={styles.places}>{candidates.map(v=><li key={v.sourceId}><Button variant="text" onClick={()=>choose('osm:'+v.sourceId,true)}>{v.name}</Button><small>{kinds[v.kind]}{v.approximate?' · приблизительная точка':''}</small><Button variant="tonal" onClick={()=>addCandidate(v)}>{candidateAction(v)}</Button></li>)}</ul></Card>}
   {dataShowTilePlaces&&<Card className={styles.card} aria-label="Места на карте"><h2>Места на карте</h2>
    <small>OpenStreetMap · только загруженная видимая область, неполная выборка. Точки приблизительные; адреса и идентификаторы не проверены.</small>
    {!tiles?<p>Включите подложку, чтобы посмотреть места на карте.</p>:!visiblePois.eligible?<p>Приблизьте карту до уровня улиц.</p>:tileCandidates.length?<ul className={styles.places}>{tileCandidates.map(v=><li key={v.key}><Button variant="text" onClick={()=>choose(v.key,true)}>{v.name}</Button><small>{kinds[v.kind]} · приблизительная точка</small><Button variant="tonal" onClick={()=>addCandidate(v)}>{candidateAction(v)}</Button></li>)}</ul>:<p>В загруженной части карты нет подходящих мест. Это не означает, что их нет.</p>}
    {(visiblePois.truncated||matchingTilePois.length>80)&&<small>Показаны не все места. Приблизьте карту или уточните название.</small>}
   </Card>}
  </div>}</div></div></div></div>
  {eat&&<RestaurantEatingDialog recipe={eat.recipe} actual={eat.actual} onCancel={()=>setEat(undefined)} onSaved={()=>setEat(undefined)}/>}
  {menuEditor&&(menuEditor.mode==='import'?<MenuImportDialog venue={menuEditor.venue} onCancel={()=>setMenuEditor(undefined)} onSaved={()=>setMenuEditor(undefined)}/>:<RestaurantRecipeDialog venue={menuEditor.venue} initial={menuEditor.dish} onCancel={()=>setMenuEditor(undefined)} onSaved={()=>setMenuEditor(undefined)}/>)}
  {form&&<VenueEditor {...form} onCancel={()=>setForm(undefined)} onSaved={v=>{setForm(undefined);setArchived(Boolean(v.archivedAt));setWithMenu(false);setFilter('all');setQuery('');setSelected('saved:'+v.id);setRequest({point:v,zoom:16})}}/>}
 </section>
}
