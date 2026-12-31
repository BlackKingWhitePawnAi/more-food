import {useEffect,useRef,useState,type MouseEvent,type CSSProperties} from 'react'
import {createPortal} from 'react-dom'
import type {CookedBatchRecord,MealPlanRecord} from '../../infrastructure/planning/types'
import {freeCookedServings} from '../../infrastructure/sharing/snapshots'
import {planning} from '../../infrastructure/planning/repository'
import {trackAppOperation} from '../../app/updateGuard'
import {Button,IconButton} from '../../ui/components'
import {PortionStepper} from '../../ui/PortionStepper'
import {Icon} from '../../app/Icon'
import {addDays} from '../../domain/forecast'
import {useNotify} from '../../ui/notify'
import {useReportNotify} from '../diagnostics/ErrorReportProvider'
import {DiagnosticRejection} from '../../infrastructure/diagnostics/journal'
import {consumptionUndoAction,fmt} from '../planning/common'
import {isDebitPending} from './readyFoodPending'
import {useLongPressSelection} from './useLongPressSelection'
import {MAX_CONSUMPTION_GROUP} from '../../domain/forecast/consumptionGroup'
import styles from './ReadyFoodCarousel.module.css'

type PositionedCelebration={id:number;x:number;y:number}
type ShareGroup=(selection:readonly {batchId:string;portions:number}[],trigger:HTMLButtonElement)=>void
type ShareBatch=(batch:CookedBatchRecord,trigger:HTMLButtonElement,portions:number)=>void
const portionRules=new Intl.PluralRules('ru-RU',{maximumFractionDigits:3})
function portionsText(value:number){const form=portionRules.select(value);return fmt(value)+' '+(form==='one'?'порция':form==='many'?'порций':'порции')}
const shortDate=new Intl.DateTimeFormat('ru-RU',{day:'numeric',month:'short',timeZone:'UTC'})
function PortionsCard({batch,free,today,busy,onEat,onShare,shareBlocked,selectionMode,selected,onToggle,onQuantity}:{batch:CookedBatchRecord;free:number;today:string;busy:boolean;onShare:ShareBatch;shareBlocked:boolean;selectionMode:boolean;selected?:number;onToggle:(qty:number)=>void;onQuantity:(qty:number)=>void;onEat:(batch:CookedBatchRecord,qty:number,event:MouseEvent<HTMLButtonElement>)=>Promise<boolean>}){
 const notify=useNotify(),[chosen,setChosen]=useState(1)
 const available=Math.round(free*1000),minimum=Math.min(1000,available),quantity=selected??Math.max(minimum,Math.min(available,Math.round(chosen*1000)))
 const gesture=useLongPressSelection(()=>onToggle(quantity),selectionMode,busy)
 const soon=Boolean(batch.expiresOn&&batch.expiresOn<=addDays(today,1))
 return <article {...gesture} tabIndex={busy?-1:0} className={styles.card} data-testid="ready-food-card" data-selected={selected!==undefined} aria-label={batch.snapshot.title} aria-description={selected!==undefined?'Выбрано. Enter или пробел — снять выбор.':'Удерживайте или нажмите Enter для выбора.'}>
  <div className={styles.cardHeader}>
   <h3>{batch.snapshot.title}</h3>
   {selectionMode?<IconButton density="card" className={styles.share} icon={selected!==undefined?"check":"add"} label={selected!==undefined?"Снять выбор "+batch.snapshot.title:"Выбрать "+batch.snapshot.title} aria-pressed={selected!==undefined} variant={selected!==undefined?"tonal":"text"} disabled={busy} onClick={()=>onToggle(quantity)}/>:<IconButton density="card" className={styles.share} icon="share" label="Поделиться готовой партией" variant="text" disabled={shareBlocked||busy||free<1} onClick={event=>{if(quantity%1000!==0){notify('Для QR выберите целое количество порций.','info');return}onShare(batch,event.currentTarget,quantity/1000)}}/>}
  </div>
  <span className={styles.available} role="img" aria-label={'Доступно порций: '+fmt(free)} data-testid="ready-food-available">{portionsText(free)}</span>
  {batch.expiresOn?<p className={styles.expiry+(soon?' '+styles.expirySoon:'')} data-testid="ready-food-expiry" data-expiry-soon={soon}>
   <Icon name="clock" size={20}/><span>До {shortDate.format(new Date(batch.expiresOn+'T00:00:00Z'))}{soon&&<span className={styles.srOnly}>. Срок истекает {batch.expiresOn===today?'сегодня':'завтра'}.</span>}</span>
  </p>:<p className={styles.expiry} data-testid="ready-food-unknown-expiry"><Icon name="clock" size={20}/><span>Срок не указан</span></p>}
  <div className={styles.controls} data-testid="ready-food-controls" data-selecting={selectionMode}>
   <PortionStepper label={'Количество порций '+batch.snapshot.title} value={quantity} min={minimum} max={available} disabled={busy} onChange={next=>{if(selected!==undefined)onQuantity(next);else setChosen(next/1000)}} valueTestId="ready-food-portions"/>
   {!selectionMode&&<Button className={styles.eatButton} data-testid="ready-food-eat" icon="check" variant="primary" disabled={busy||quantity<=0} onClick={async event=>{if(await onEat(batch,quantity/1000,event))setChosen(1)}}>Съесть</Button>}
  </div>
  {selected!==undefined&&selected>available&&<p role="alert">Остаток изменился. Уменьшите выбранное количество.</p>}
 </article>
}
export function ReadyFoodCarousel({batches,meals,today,active,onEaten,onShare,onGroupShare,shareBlocked}:{batches:readonly CookedBatchRecord[];meals:readonly MealPlanRecord[];today:string;active:boolean;onEaten:()=>void;onShare:ShareBatch;onGroupShare:ShareGroup;shareBlocked:boolean}){
 const {notify,notifyError}=useReportNotify(),[selection,setSelection]=useState<Record<string,number>>({}),[saving,setSaving]=useState(false),lock=useRef(false),[pending,setPending]=useState<string[]>([]),pendingRef=useRef<string[]>([]),[celebration,setCelebration]=useState<PositionedCelebration>(),timer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined),sequence=useRef(0)
 useEffect(()=>()=>clearTimeout(timer.current),[])
 // IndexedDB commits before live queries refresh. Hold the action lock through
 // that gap, preventing a second tap against the old displayed quantities.
 const waiting=pending.some(id=>isDebitPending(id,meals))
 useEffect(()=>{if(pending.length&&!waiting)queueMicrotask(()=>{if(pendingRef.current===pending){pendingRef.current=[];setPending([])}})},[pending,waiting])
 const busy=saving||waiting
 const rows=batches.filter(b=>b.cookedDate<=today&&(!b.expiresOn||b.expiresOn>=today)).map(batch=>({batch,free:freeCookedServings(batch,meals)})).filter(row=>row.free>0).sort((a,b)=>(a.batch.expiresOn??'9999-12-31').localeCompare(b.batch.expiresOn??'9999-12-31')||a.batch.cookedDate.localeCompare(b.batch.cookedDate)||a.batch.id.localeCompare(b.batch.id))
 if(!active&&Object.keys(selection).length)setSelection({})
 const selectedIds=Object.keys(selection),mode=selectedIds.length>0
 const [dockOffsets,setDockOffsets]=useState({keyboard:0,operation:0})
 const dockRef=useRef<HTMLDivElement>(null)
 useEffect(()=>{
  if(!mode||!active)return
  const viewport=window.visualViewport
  let observed:HTMLElement|null=null
  const resize=new ResizeObserver(update)
  const dock=dockRef.current,shell=dock?.closest<HTMLElement>('[data-ready-fab-root]')
  if(dock)resize.observe(dock)
  // Add only the visible dock's own height; OperationFab reserves its trigger and gap separately.
  function reserveDock(){
   if(!shell||!dock)return
   if(getComputedStyle(dock).visibility==='hidden'){shell.style.removeProperty('--ready-group-fab-reserve');return}
   shell.style.setProperty('--ready-group-fab-reserve',`calc(${Math.ceil(dock.getBoundingClientRect().height)}px + var(--space-2))`)
  }
  function update(){
   const trigger=document.querySelector<HTMLElement>('[data-operation-fab-trigger]')
   if(trigger!==observed){if(observed)resize.unobserve(observed);observed=trigger;if(trigger)resize.observe(trigger)}
   const keyboard=viewport?Math.max(0,window.innerHeight-viewport.height-viewport.offsetTop):0
   const operation=trigger?.getBoundingClientRect().height??0
   setDockOffsets(old=>old.keyboard===keyboard&&old.operation===operation?old:{keyboard,operation})
   if(dock){const constrained=dock.scrollHeight>dock.clientHeight+1;const changed=constrained!==dock.hasAttribute('data-constrained');dock.toggleAttribute('data-constrained',constrained);dock.tabIndex=constrained?0:-1;if(changed&&constrained)dock.scrollTop=dock.scrollHeight;reserveDock()}
  }
  const changes=new MutationObserver(update)
  changes.observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['aria-expanded','inert']})
  update()
  viewport?.addEventListener('resize',update);viewport?.addEventListener('scroll',update)
  window.addEventListener('resize',update)
  return ()=>{resize.disconnect();changes.disconnect();shell?.style.removeProperty('--ready-group-fab-reserve');viewport?.removeEventListener('resize',update);viewport?.removeEventListener('scroll',update);window.removeEventListener('resize',update)}
 },[mode,active])
 const chosen=selectedIds.map(id=>({batchId:id,servings:selection[id]!/1000}))
 const valid=mode&&chosen.every(lot=>{const row=rows.find(r=>r.batch.id===lot.batchId);return row&&lot.servings>0&&Math.round(lot.servings*1000)<=Math.round(row.free*1000)})
 const qrValid=valid&&chosen.every(lot=>Number.isInteger(lot.servings))
 function toggle(id:string,qty:number){
  if(!Object.hasOwn(selection,id)&&Object.keys(selection).length>=MAX_CONSUMPTION_GROUP){notify("Выбрано максимальное число блюд.","info");return}
  setSelection(old=>{
   if(Object.hasOwn(old,id)){const next={...old};delete next[id];return next}
   if(Object.keys(old).length>=MAX_CONSUMPTION_GROUP)return old
   return {...old,[id]:qty}
  })
 }
 async function eatGroup(){
  if(!valid||lock.current||pendingRef.current.some(id=>isDebitPending(id,meals)))return
  lock.current=true;setSaving(true)
  try{
   const id=crypto.randomUUID(),lots=chosen
   const saved=await trackAppOperation(()=>planning.eatCookedGroupNow({id,date:today,lots}))
   const debits=saved.map(meal=>meal.id)
   pendingRef.current=debits;setPending(debits);setSelection({});onEaten()
   notify('Съедено: '+fmt(lots.reduce((sum,l)=>sum+l.servings,0))+' порц.','success',consumptionUndoAction(saved[0]!.id,notify,notifyError))
  }catch(error){notifyError(error instanceof DiagnosticRejection?error.message:'Не удалось записать приём пищи.',error)}
  finally{lock.current=false;setSaving(false)}
 }
 async function eat(batch:CookedBatchRecord,qty:number,event:MouseEvent<HTMLButtonElement>){
  if(lock.current||pendingRef.current.some(id=>isDebitPending(id,meals)))return false
  lock.current=true;setSaving(true)
  const rect=event.currentTarget.getBoundingClientRect(),x=rect.left+rect.width/2,y=rect.top+rect.height/2
  try{
   const id=crypto.randomUUID()
   await trackAppOperation(()=>planning.eatCookedBatchNow({id,batchId:batch.id,servings:qty,date:today}))
   const debits=[id];pendingRef.current=debits;setPending(debits)
   onEaten();notify('Съедено: '+fmt(qty)+' порц.','success',consumptionUndoAction(id,notify,notifyError))
   clearTimeout(timer.current);setCelebration({id:++sequence.current,x,y});timer.current=setTimeout(()=>setCelebration(undefined),850)
   return true
  }catch(error){notify(error instanceof Error?error.message:'Не удалось записать приём пищи.','error');return false}
  finally{lock.current=false;setSaving(false)}
 }
 // The action dock lives beside OperationFab, outside animated section transforms.
 // The selected rail continues to own all quantities and transaction guards.
 const groupDock=active&&mode?<div className={styles.groupDock} ref={dockRef} data-ready-group-fab data-no-swipe role="group" aria-label="Выбранные блюда" style={{'--fab-keyboard':dockOffsets.keyboard+'px','--fab-operation-height':dockOffsets.operation+'px'} as CSSProperties}>
  <div className={styles.selectionBadge}><strong role="status">Выбрано: {selectedIds.length}</strong><IconButton icon="close" label="Снять выбор" disabled={busy} onClick={()=>setSelection({})}/></div>
  <IconButton className={styles.secondaryFab} icon="share" label="Поделиться" variant="tonal" disabled={!qrValid||busy||shareBlocked} onClick={event=>onGroupShare(chosen.map(lot=>({batchId:lot.batchId,portions:lot.servings})),event.currentTarget)}/>
  <IconButton className={styles.primaryFab} icon="check" label="Съесть" variant="primary" disabled={!valid||busy||shareBlocked} onClick={()=>void eatGroup()}/>
 </div>:null
 const dockRoot=groupDock?document.querySelector<HTMLElement>('[data-ready-fab-root]'):null
 return <>{active&&(rows.length>0||mode)&&<section className={styles.shelf} aria-label="Готовая еда" data-no-swipe-start aria-busy={busy||undefined}>
  <h2>Готовая еда</h2>{mode&&(!valid?<p className={styles.selectionHint} role="alert">Количество изменилось, или партия закончилась/просрочена. Проверьте выбор.</p>:!qrValid&&<p className={styles.selectionHint} role="status">Для QR выберите целое количество порций.</p>)} <div className={styles.rail} role="region" aria-label="Готовые блюда" tabIndex={0}>
  {rows.map(({batch,free})=><PortionsCard key={batch.id} batch={batch} free={free} today={today} busy={busy} onEat={eat} onShare={onShare} shareBlocked={shareBlocked} selectionMode={mode} selected={selection[batch.id]} onToggle={qty=>toggle(batch.id,qty)} onQuantity={qty=>setSelection(old=>({...old,[batch.id]:qty}))}/>)}
  </div></section>}
  {groupDock&&(dockRoot?createPortal(groupDock,dockRoot):groupDock)}
  {celebration&&<div key={celebration.id} className={styles.celebration} data-testid="ready-food-celebration" aria-hidden="true" style={{left:celebration.x,top:celebration.y}}>{Array.from({length:8},(_,i)=><span key={i} style={{'--angle':i*45+'deg'} as CSSProperties}>{i%2?'🎊':'🎉'}</span>)}</div>}
 </>
}
