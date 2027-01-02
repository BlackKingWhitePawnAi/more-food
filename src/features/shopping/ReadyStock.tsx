import {useLocale} from '../../i18n/react'
import {message,messageWith,localizedValue} from '../../i18n/message'
import {useRef,useState} from 'react'
import {Icon} from '../../app/Icon'
import {planning} from '../../infrastructure/planning/repository'
import type {CookedBatchRecord,MealPlanRecord} from '../../infrastructure/planning/types'
import {freeCookedServings} from '../../infrastructure/sharing/snapshots'
import {ActionMenu} from '../../ui/ActionMenu'
import {Badge,Button,Card} from '../../ui/components'
import {EntityDialogShell} from '../../ui/EntityDialogShell'
import {SectionExpansionItem} from '../../ui/ExpansionItem'
import {FloatingLabel} from '../../ui/FloatingLabel'
import {PortionStepper} from '../../ui/PortionStepper'
import {useQuestion} from '../../ui/QuestionDialog'
import {displayDate,fmt,useAction} from '../planning/common'
import styles from '../planning/Planning.module.css'

export type ReadyStockAction='eat'|'discard'
export function ReadyStock({batches,meals,today,expanded,onToggle,onAction,onShare,blocked}:{
 batches:readonly CookedBatchRecord[];meals:readonly MealPlanRecord[];today:string;expanded:boolean;onToggle:()=>void
 onAction:(batch:CookedBatchRecord,kind:ReadyStockAction,trigger:HTMLButtonElement)=>void
 onShare:(batch:CookedBatchRecord,trigger:HTMLButtonElement)=>void;blocked:boolean
}){
 const {t,locale}=useLocale()
 const total=batches.reduce((sum,batch)=>sum+Math.round(batch.remainingServings*1000),0)/1000
 return <Card className={styles.card+' '+styles.shoppingDisclosure}>
  <SectionExpansionItem headerTestId="shopping.ready.toggle" title={t('readyStock.title')} description={t('readyStock.servings',{count:total})} heading={<><Icon name="meal-plan"/><span>{t('readyStock.title')}</span><Badge>{t('readyStock.servings',{count:total})}</Badge></>} open={expanded} onToggle={onToggle}>
   {!batches.length?<p className={styles.emptyState}>{t('readyStock.empty')}</p>:<ul className={styles.list}>
    {batches.map(batch=>{
     const free=freeCookedServings(batch,meals),expired=Boolean(batch.expiresOn&&batch.expiresOn<today)
     return <li key={batch.id} className={styles.historyCard} data-testid="ready-stock-card">
      <div className={styles.historyCardHeader}><strong className={styles.itemTitle}>{batch.snapshot.title}</strong>
       <ActionMenu testId="shopping.ready.actions" label={t('readyStock.actions',{name:batch.snapshot.title})} cardTrigger disabled={blocked} actions={[
        {testId:'shopping.ready.discard',label:t('shopping.discard'),icon:'delete',danger:true,disabled:free<=0||batch.cookedDate>today,onSelect:trigger=>onAction(batch,'discard',trigger)},
        {testId:'shopping.ready.eat',label:t('readyStock.eat'),icon:'check',disabled:free<=0||batch.cookedDate>today,onSelect:trigger=>onAction(batch,'eat',trigger)},
        {testId:'shopping.ready.share',label:t('shopping.share'),icon:'share',disabled:expired||free<1||batch.cookedDate>today,onSelect:trigger=>onShare(batch,trigger)}
       ]}/>
      </div>
      <div className={styles.categoryRow}><Badge tone="success">{t('readyStock.servings',{count:batch.remainingServings})}</Badge><Badge icon="meal-plan" title={t('readyStock.cookedDate')}>{displayDate(batch.cookedDate,locale)}</Badge><Badge tone={expired?'error':batch.expiresOn?'success':'neutral'}>{batch.expiresOn?t('readyStock.until',{date:displayDate(batch.expiresOn,locale)}):t('readyStock.noExpiry')}</Badge>{expired&&<Badge tone="error">{t('readyStock.expired')}</Badge>}{free<batch.remainingServings&&<Badge>{t('readyStock.free',{quantity:fmt(free,locale)})}</Badge>}</div>
     </li>
    })}
   </ul>}
  </SectionExpansionItem>
 </Card>
}
export function ReadyStockAmountDialog({batch,meals,kind,today,returnFocusRef,onDone}:{
 batch:CookedBatchRecord|undefined;meals:readonly MealPlanRecord[];kind:ReadyStockAction;today:string;returnFocusRef:{readonly current:HTMLElement|null};onDone:()=>void
}){
 const {t,locale}=useLocale()
 const free=batch?Math.round(freeCookedServings(batch,meals)*1000):0
 const [raw,setRaw]=useState(()=>String(Math.min(1000,free)/1000)),[id]=useState(()=>crypto.randomUUID())
 const [confirming,setConfirming]=useState(false),lock=useRef(false),a=useAction(),ask=useQuestion()
 const qty=Number(raw.replace(',','.')),milli=Math.round(qty*1000)
 const valid=Number.isSafeInteger(milli)&&milli>0&&milli<=free&&milli/1000===qty
 const expired=batch?.expiresOn&&batch.expiresOn<today?batch.expiresOn:undefined
 const busy=confirming||a.busy
 async function commit(){
  if(!batch||lock.current||!valid||batch.cookedDate>today)return
  lock.current=true;setConfirming(true)
  try{
   if(kind==='discard'){
    if(!await ask({title:message('readyStock.discardQuestion'),message:messageWith('readyStock.discardHelp',{quantity:localizedValue((_t,l)=>fmt(qty,l))}),confirmLabel:message('shopping.discard'),cancelLabel:message('readyStock.keep')}))return
    await a.run(async()=>{await planning.discardCookedBatch({id,batchId:batch.id,servings:qty,confirmedExpiredOn:expired});onDone()},message('readyStock.discarded'))
   }else{
    if(expired&&!await ask({title:message('readyStock.expiredQuestion'),message:message('readyStock.expiredHelp'),confirmLabel:message('readyStock.record')}))return
    await a.run(async()=>{await planning.eatCookedBatchNow({id,batchId:batch.id,servings:qty,date:today,confirmedExpiredOn:expired});onDone()},message('readyStock.eaten'),undefined,id)
   }
  }finally{lock.current=false;setConfirming(false)}
 }
 return <EntityDialogShell testId="shopping.ready.amount" title={t(kind==='discard'?'readyStock.discardTitle':'readyStock.eatTitle')} returnFocusRef={returnFocusRef} onCancel={onDone} operation={{status:busy?'running':'draft'}}>
  {close=><form className={styles.screen} onSubmit={event=>{event.preventDefault();void commit()}}>
   {batch&&<strong>{batch.snapshot.title}</strong>}
   <Badge>{t('readyStock.free',{quantity:fmt(free/1000,locale)})}</Badge>
   {expired&&<p className={styles.error} role="status">{t('readyStock.expiredWarning')}</p>}
   <FloatingLabel caption={t('planEating.count')}><input data-testid="shopping.readyStock.count" aria-label={t('readyStock.count')} type="number" min="0.001" step="0.001" max={free/1000} disabled={busy} value={raw} onChange={event=>setRaw(event.target.value)}/></FloatingLabel>
   <PortionStepper label={t('readyStock.changeCount')} min={1} max={free} value={Number.isSafeInteger(milli)?milli:0} disabled={busy||free<=0} onChange={next=>setRaw(String(next/1000))}/>
   {a.error&&<p role="alert" className={styles.error}>{a.error}</p>}
   <div className={styles.actions}><Button data-testid="shopping.readyStock.eat" type="submit" variant={kind==='discard'?'danger':'primary'} disabled={!valid||busy}>{t(kind==='discard'?'shopping.discard':'readyStock.eat')}</Button><Button data-testid="shopping.readyStock.cancel" variant="text" disabled={busy} onClick={close}>{t('common.cancel')}</Button></div>
  </form>}
 </EntityDialogShell>
}
