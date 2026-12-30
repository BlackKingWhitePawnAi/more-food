import {useLocale} from '../../i18n/react'
import {formatCivilDate} from '../../i18n/translate'
import {message} from '../../i18n/message'
import {useEffect,useRef,useState,type MouseEvent,type CSSProperties} from 'react'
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
import {consumptionUndoAction} from '../planning/common'
import {isDebitPending} from './readyFoodPending'
import {useLongPressSelection} from './useLongPressSelection'
import {MAX_CONSUMPTION_GROUP} from '../../domain/forecast/consumptionGroup'
import styles from './ReadyFoodCarousel.module.css'

type PositionedCelebration={id:number;x:number;y:number}
type ShareGroup=(selection:readonly {batchId:string;portions:number}[],trigger:HTMLButtonElement)=>void
type ShareBatch=(batch:CookedBatchRecord,trigger:HTMLButtonElement,portions:number)=>void
function PortionsCard({batch,free,today,busy,onEat,onShare,shareBlocked,selectionMode,selected,onToggle,onQuantity}:{batch:CookedBatchRecord;free:number;today:string;busy:boolean;onShare:ShareBatch;shareBlocked:boolean;selectionMode:boolean;selected?:number;onToggle:(qty:number)=>void;onQuantity:(qty:number)=>void;onEat:(batch:CookedBatchRecord,qty:number,event:MouseEvent<HTMLButtonElement>)=>Promise<boolean>}){
 const {locale,t}=useLocale(),notify=useNotify(),[chosen,setChosen]=useState(1)
 const available=Math.round(free*1000),minimum=Math.min(1000,available),quantity=selected??Math.max(minimum,Math.min(available,Math.round(chosen*1000)))
 const gesture=useLongPressSelection(()=>onToggle(quantity),selectionMode,busy)
 const soon=Boolean(batch.expiresOn&&batch.expiresOn<=addDays(today,1))
 return <article {...gesture} tabIndex={busy?-1:0} className={styles.card} data-testid="ready-food-card" data-selected={selected!==undefined} aria-label={batch.snapshot.title} aria-description={t(selected!==undefined?'readyFood.selectedHint':'readyFood.selectHint')}>
  <div className={styles.cardHeader}>
   <h3>{batch.snapshot.title}</h3>
   {selectionMode?<IconButton className={styles.share} icon={selected!==undefined?"check":"add"} label={t(selected!==undefined?'readyFood.deselectItem':'readyFood.selectItem',{name:batch.snapshot.title})} aria-pressed={selected!==undefined} variant={selected!==undefined?"tonal":"text"} disabled={busy} onClick={()=>onToggle(quantity)}/>:<IconButton className={styles.share} icon="share" label={t('readyFood.shareBatch')} variant="text" disabled={shareBlocked||busy||free<1} onClick={event=>{if(quantity%1000!==0){notify(message('readyFood.qrWhole'),'info');return}onShare(batch,event.currentTarget,quantity/1000)}}/>}
  </div>
  <span className={styles.available} role="img" aria-label={t('readyFood.available',{count:free})} data-testid="ready-food-available">{t('readyFood.portions',{count:free})}</span>
  {batch.expiresOn?<p className={styles.expiry+(soon?' '+styles.expirySoon:'')} data-testid="ready-food-expiry" data-expiry-soon={soon}>
   <Icon name="clock" size={20}/><span>{t('readyFood.until',{date:formatCivilDate(locale,batch.expiresOn,{day:'numeric',month:'short'})})}{soon&&<span className={styles.srOnly}>{t(batch.expiresOn===today?'readyFood.untilToday':'readyFood.untilTomorrow')}</span>}</span>
  </p>:<p className={styles.expiry} data-testid="ready-food-unknown-expiry"><Icon name="clock" size={20}/><span>{t('readyFood.noExpiry')}</span></p>}
  <div className={styles.controls} data-testid="ready-food-controls" data-selecting={selectionMode}>
   <PortionStepper label={t('readyFood.quantity',{name:batch.snapshot.title})} value={quantity} min={minimum} max={available} disabled={busy} onChange={next=>{if(selected!==undefined)onQuantity(next);else setChosen(next/1000)}} valueTestId="ready-food-portions"/>
   {!selectionMode&&<Button className={styles.eatButton} data-testid="ready-food-eat" icon="check" variant="primary" disabled={busy||quantity<=0} onClick={async event=>{if(await onEat(batch,quantity/1000,event))setChosen(1)}}>{t('readyFood.eat')}</Button>}
  </div>
  {selected!==undefined&&selected>available&&<p role="alert">{t('readyFood.changed')}</p>}
 </article>
}
export function ReadyFoodCarousel({batches,meals,today,active,onEaten,onShare,onGroupShare,shareBlocked}:{batches:readonly CookedBatchRecord[];meals:readonly MealPlanRecord[];today:string;active:boolean;onEaten:()=>void;onShare:ShareBatch;onGroupShare:ShareGroup;shareBlocked:boolean}){
 const {t}=useLocale(),{notify,notifyError}=useReportNotify(),[selection,setSelection]=useState<Record<string,number>>({}),[saving,setSaving]=useState(false),lock=useRef(false),[pending,setPending]=useState<string[]>([]),pendingRef=useRef<string[]>([]),[celebration,setCelebration]=useState<PositionedCelebration>(),timer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined),sequence=useRef(0)
 useEffect(()=>()=>clearTimeout(timer.current),[])
 // IndexedDB commits before live queries refresh. Hold the action lock through
 // that gap, preventing a second tap against the old displayed quantities.
 const waiting=pending.some(id=>isDebitPending(id,meals))
 useEffect(()=>{if(pending.length&&!waiting)queueMicrotask(()=>{if(pendingRef.current===pending){pendingRef.current=[];setPending([])}})},[pending,waiting])
 const busy=saving||waiting
 const rows=batches.filter(b=>b.cookedDate<=today&&(!b.expiresOn||b.expiresOn>=today)).map(batch=>({batch,free:freeCookedServings(batch,meals)})).filter(row=>row.free>0).sort((a,b)=>(a.batch.expiresOn??'9999-12-31').localeCompare(b.batch.expiresOn??'9999-12-31')||a.batch.cookedDate.localeCompare(b.batch.cookedDate)||a.batch.id.localeCompare(b.batch.id))
 if(!active&&Object.keys(selection).length)setSelection({})
 const selectedIds=Object.keys(selection),mode=selectedIds.length>0
 const chosen=selectedIds.map(id=>({batchId:id,servings:selection[id]!/1000}))
 const valid=mode&&chosen.every(lot=>{const row=rows.find(r=>r.batch.id===lot.batchId);return row&&lot.servings>0&&Math.round(lot.servings*1000)<=Math.round(row.free*1000)})
 const qrValid=valid&&chosen.every(lot=>Number.isInteger(lot.servings))
 function toggle(id:string,qty:number){
  if(!Object.hasOwn(selection,id)&&Object.keys(selection).length>=MAX_CONSUMPTION_GROUP){notify(message('readyFood.maxSelection'),'info');return}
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
   notify(message('readyFood.recorded',{count:lots.reduce((sum,l)=>sum+l.servings,0)}),'success',consumptionUndoAction(saved[0]!.id,notify,notifyError))
  }catch(error){notifyError(error instanceof Error?error.message:message('readyFood.recordFailed'),error)}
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
   onEaten();notify(message('readyFood.recorded',{count:qty}),'success',consumptionUndoAction(id,notify,notifyError))
   clearTimeout(timer.current);setCelebration({id:++sequence.current,x,y});timer.current=setTimeout(()=>setCelebration(undefined),850)
   return true
  }catch(error){notifyError(error instanceof Error?error.message:message('readyFood.recordFailed'),error);return false}
  finally{lock.current=false;setSaving(false)}
 }
 return <>{active&&(rows.length>0||mode)&&<section className={styles.shelf} aria-label={t('readyFood.title')} data-no-swipe-start aria-busy={busy||undefined}>
  <h2>{t('readyFood.title')}</h2>{mode&&<div className={styles.groupActions} role="group" aria-label={t('readyFood.selectedDishes')}><strong role="status">{t('readyFood.selectedCount',{count:selectedIds.length})}</strong><IconButton icon="close" label={t('readyFood.clearSelection')} disabled={busy} onClick={()=>setSelection({})}/><Button variant="tonal" icon="share" disabled={!qrValid||busy||shareBlocked} onClick={event=>onGroupShare(chosen.map(lot=>({batchId:lot.batchId,portions:lot.servings})),event.currentTarget)}>{t('readyFood.share')}</Button><Button icon="check" disabled={!valid||busy||shareBlocked} onClick={()=>void eatGroup()}>{t('readyFood.eat')}</Button>{!valid?<p role="alert">{t('readyFood.invalidSelection')}</p>:!qrValid&&<p role="status">{t('readyFood.qrWhole')}</p>}</div>}<div className={styles.rail} role="region" aria-label={t('readyFood.dishes')} tabIndex={0}>
  {rows.map(({batch,free})=><PortionsCard key={batch.id} batch={batch} free={free} today={today} busy={busy} onEat={eat} onShare={onShare} shareBlocked={shareBlocked} selectionMode={mode} selected={selection[batch.id]} onToggle={qty=>toggle(batch.id,qty)} onQuantity={qty=>setSelection(old=>({...old,[batch.id]:qty}))}/>)}
  </div></section>}
  {celebration&&<div key={celebration.id} className={styles.celebration} data-testid="ready-food-celebration" aria-hidden="true" style={{left:celebration.x,top:celebration.y}}>{Array.from({length:8},(_,i)=><span key={i} style={{'--angle':i*45+'deg'} as CSSProperties}>{i%2?'🎊':'🎉'}</span>)}</div>}
 </>
}
