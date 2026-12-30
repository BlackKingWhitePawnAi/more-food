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
import {isDebitPending} from './readyFoodPending'
import {consumptionUndoAction,fmt} from '../planning/common'
import styles from './ReadyFoodCarousel.module.css'

type PositionedCelebration={id:number;x:number;y:number}
type ShareBatch=(batch:CookedBatchRecord,trigger:HTMLButtonElement,portions:number)=>void
const portionRules=new Intl.PluralRules('ru-RU',{maximumFractionDigits:3})
function portionsText(value:number){const form=portionRules.select(value);return fmt(value)+' '+(form==='one'?'порция':form==='many'?'порций':'порции')}
const shortDate=new Intl.DateTimeFormat('ru-RU',{day:'numeric',month:'short',timeZone:'UTC'})
function PortionsCard({batch,free,today,busy,onEat,onShare,shareBlocked}:{batch:CookedBatchRecord;free:number;today:string;busy:boolean;onShare:ShareBatch;shareBlocked:boolean;onEat:(batch:CookedBatchRecord,qty:number,event:MouseEvent<HTMLButtonElement>)=>Promise<boolean>}){
 const notify=useNotify(),[chosen,setChosen]=useState(1)
 const available=Math.round(free*1000),minimum=Math.min(1000,available),quantity=Math.max(minimum,Math.min(available,Math.round(chosen*1000)))
 const soon=Boolean(batch.expiresOn&&batch.expiresOn<=addDays(today,1))
 return <article className={styles.card} data-testid="ready-food-card" aria-label={batch.snapshot.title}>
  <div className={styles.cardHeader}>
   <h3>{batch.snapshot.title}</h3>
   <IconButton className={styles.share} icon="share" label="Поделиться готовой партией" variant="text" disabled={shareBlocked||busy||free<1} onClick={event=>{if(quantity%1000!==0){notify('Для QR выберите целое количество порций.','info');return}onShare(batch,event.currentTarget,quantity/1000)}}/>
  </div>
  <span className={styles.available} role="img" aria-label={'Доступно порций: '+fmt(free)} data-testid="ready-food-available">{portionsText(free)}</span>
  {batch.expiresOn?<p className={styles.expiry+(soon?' '+styles.expirySoon:'')} data-testid="ready-food-expiry" data-expiry-soon={soon}>
   <Icon name="clock" size={20}/><span>До {shortDate.format(new Date(batch.expiresOn+'T00:00:00Z'))}{soon&&<span className={styles.srOnly}>. Срок истекает {batch.expiresOn===today?'сегодня':'завтра'}.</span>}</span>
  </p>:<p className={styles.expiry} data-testid="ready-food-unknown-expiry"><Icon name="clock" size={20}/><span>Срок не указан</span></p>}
  <div className={styles.controls} data-testid="ready-food-controls">
   <PortionStepper label={'Количество порций '+batch.snapshot.title} value={quantity} min={minimum} max={available} disabled={busy} onChange={next=>setChosen(next/1000)} valueTestId="ready-food-portions"/>
   <Button className={styles.eatButton} data-testid="ready-food-eat" icon="check" variant="primary" disabled={busy||quantity<=0} onClick={async event=>{if(await onEat(batch,quantity/1000,event))setChosen(1)}}>Съесть</Button>
  </div>
 </article>
}
export function ReadyFoodCarousel({batches,meals,today,active,onEaten,onShare,shareBlocked}:{batches:readonly CookedBatchRecord[];meals:readonly MealPlanRecord[];today:string;active:boolean;onEaten:()=>void;onShare:ShareBatch;shareBlocked:boolean}){
 const {notify,notifyError}=useReportNotify(),[saving,setSaving]=useState(false),lock=useRef(false),[pending,setPending]=useState<string>(),pendingRef=useRef<string|undefined>(undefined),[celebration,setCelebration]=useState<PositionedCelebration>(),timer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined),sequence=useRef(0)
 useEffect(()=>()=>clearTimeout(timer.current),[])
 // IndexedDB commits before live queries refresh. Hold the action lock through
 // that gap, preventing a second tap against the old displayed quantities.
 const waiting=isDebitPending(pending,meals)
 useEffect(()=>{
  if(!pending||waiting)return
  // Acknowledge only this committed meal (including a voided row). Clear the
  // latch permanently; later unrelated batch credits cannot re-arm it.
  queueMicrotask(()=>{if(pendingRef.current===pending){pendingRef.current=undefined;setPending(undefined)}})
 },[pending,waiting])
 const busy=saving||waiting
 const rows=batches.filter(b=>b.cookedDate<=today&&(!b.expiresOn||b.expiresOn>=today)).map(batch=>({batch,free:freeCookedServings(batch,meals)})).filter(row=>row.free>0).sort((a,b)=>(a.batch.expiresOn??'9999-12-31').localeCompare(b.batch.expiresOn??'9999-12-31')||a.batch.cookedDate.localeCompare(b.batch.cookedDate)||a.batch.id.localeCompare(b.batch.id))
 async function eat(batch:CookedBatchRecord,qty:number,event:MouseEvent<HTMLButtonElement>){
  if(lock.current||isDebitPending(pendingRef.current,meals))return false
  lock.current=true;setSaving(true)
  const rect=event.currentTarget.getBoundingClientRect(),x=rect.left+rect.width/2,y=rect.top+rect.height/2
  try{
   const id=crypto.randomUUID()
   await trackAppOperation(()=>planning.eatCookedBatchNow({id,batchId:batch.id,servings:qty,date:today}))
   pendingRef.current=id;setPending(id)
   onEaten();notify('Съедено: '+fmt(qty)+' порц.','success',consumptionUndoAction(id,notify,notifyError))
   clearTimeout(timer.current);setCelebration({id:++sequence.current,x,y});timer.current=setTimeout(()=>setCelebration(undefined),850)
   return true
  }catch(error){notify(error instanceof Error?error.message:'Не удалось записать приём пищи.','error');return false}
  finally{lock.current=false;setSaving(false)}
 }
 return <>{active&&rows.length>0&&<section className={styles.shelf} aria-label="Готовая еда" data-no-swipe-start aria-busy={busy||undefined}>
  <h2>Готовая еда</h2><div className={styles.rail} role="region" aria-label="Готовые блюда" tabIndex={0}>
  {rows.map(({batch,free})=><PortionsCard key={batch.id} batch={batch} free={free} today={today} busy={busy} onEat={eat} onShare={onShare} shareBlocked={shareBlocked}/>)}
  </div></section>}
  {celebration&&<div key={celebration.id} className={styles.celebration} data-testid="ready-food-celebration" aria-hidden="true" style={{left:celebration.x,top:celebration.y}}>{Array.from({length:8},(_,i)=><span key={i} style={{'--angle':i*45+'deg'} as CSSProperties}>{i%2?'🎊':'🎉'}</span>)}</div>}
 </>
}
