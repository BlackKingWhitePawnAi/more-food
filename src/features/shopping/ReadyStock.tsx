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
 const total=batches.reduce((sum,batch)=>sum+Math.round(batch.remainingServings*1000),0)/1000
 return <Card className={styles.card+' '+styles.shoppingDisclosure}>
  <SectionExpansionItem title="Готовые блюда" heading={<><Icon name="meal-plan"/><span>Готовые блюда</span><Badge>{fmt(total)} порций</Badge></>} open={expanded} onToggle={onToggle}>
   {!batches.length?<p className={styles.emptyState}>Нет готовых блюд.</p>:<ul className={styles.list}>
    {batches.map(batch=>{
     const free=freeCookedServings(batch,meals),expired=Boolean(batch.expiresOn&&batch.expiresOn<today)
     return <li key={batch.id} className={styles.historyCard} data-testid="ready-stock-card">
      <div className={styles.historyCardHeader}><strong className={styles.itemTitle}>{batch.snapshot.title}</strong>
       <ActionMenu label={'Действия: '+batch.snapshot.title} cardTrigger disabled={blocked} actions={[
        {label:'Списать',icon:'delete',danger:true,disabled:free<=0||batch.cookedDate>today,onSelect:trigger=>onAction(batch,'discard',trigger)},
        {label:'Съесть',icon:'check',disabled:free<=0||batch.cookedDate>today,onSelect:trigger=>onAction(batch,'eat',trigger)},
        {label:'Поделиться',icon:'share',disabled:expired||free<1||batch.cookedDate>today,onSelect:trigger=>onShare(batch,trigger)}
       ]}/>
      </div>
      <div className={styles.categoryRow}><Badge tone="success">{fmt(batch.remainingServings)} порций</Badge><Badge icon="meal-plan" title="Дата приготовления">{displayDate(batch.cookedDate)}</Badge><Badge tone={expired?'error':batch.expiresOn?'success':'neutral'}>{batch.expiresOn?'До '+displayDate(batch.expiresOn):'Срок не указан'}</Badge>{expired&&<Badge tone="error">Просрочено</Badge>}{free<batch.remainingServings&&<Badge>Свободно {fmt(free)}</Badge>}</div>
     </li>
    })}
   </ul>}
  </SectionExpansionItem>
 </Card>
}
export function ReadyStockAmountDialog({batch,meals,kind,today,returnFocusRef,onDone}:{
 batch:CookedBatchRecord|undefined;meals:readonly MealPlanRecord[];kind:ReadyStockAction;today:string;returnFocusRef:{readonly current:HTMLElement|null};onDone:()=>void
}){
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
    if(!await ask({title:'Списать готовое блюдо?',message:fmt(qty)+' порций будет списано без записи в дневнике питания.',confirmLabel:'Списать',cancelLabel:'Оставить'}))return
    await a.run(async()=>{await planning.discardCookedBatch({id,batchId:batch.id,servings:qty,confirmedExpiredOn:expired});onDone()},'Готовое блюдо списано.')
   }else{
    if(expired&&!await ask({title:'Записать употребление просроченной еды?',message:'Срок хранения истёк. Не рекомендуем употреблять такую еду. Запишите только уже съеденные порции.',confirmLabel:'Записать употребление'}))return
    await a.run(async()=>{await planning.eatCookedBatchNow({id,batchId:batch.id,servings:qty,date:today,confirmedExpiredOn:expired});onDone()},'Употребление записано.',undefined,id)
   }
  }finally{lock.current=false;setConfirming(false)}
 }
 return <EntityDialogShell title={kind==='discard'?'Списать готовое блюдо':'Съесть готовое блюдо'} returnFocusRef={returnFocusRef} onCancel={onDone} operation={{status:busy?'running':'draft'}}>
  {close=><form className={styles.screen} onSubmit={event=>{event.preventDefault();void commit()}}>
   {batch&&<strong>{batch.snapshot.title}</strong>}
   <Badge>Свободно {fmt(free/1000)}</Badge>
   {expired&&<p className={styles.error} role="status">Срок хранения истёк. Не рекомендуем употреблять.</p>}
   <FloatingLabel caption="Порций"><input aria-label="Количество порций" type="number" min="0.001" step="0.001" max={free/1000} disabled={busy} value={raw} onChange={event=>setRaw(event.target.value)}/></FloatingLabel>
   <PortionStepper label="Изменить количество порций" min={1} max={free} value={Number.isSafeInteger(milli)?milli:0} disabled={busy||free<=0} onChange={next=>setRaw(String(next/1000))}/>
   {a.error&&<p role="alert" className={styles.error}>{a.error}</p>}
   <div className={styles.actions}><Button type="submit" variant={kind==='discard'?'danger':'primary'} disabled={!valid||busy}>{kind==='discard'?'Списать':'Съесть'}</Button><Button variant="text" disabled={busy} onClick={close}>Отмена</Button></div>
  </form>}
 </EntityDialogShell>
}
