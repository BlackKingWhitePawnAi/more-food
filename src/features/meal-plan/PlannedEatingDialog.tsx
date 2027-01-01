import {SegmentedControl} from '../../ui/SegmentedControl'
import {ActualTimeField,useActualTime} from '../planning/ActualTimeField'
import { FloatingLabel } from '../../ui/FloatingLabel'
import {startTransition,useId,useMemo,useRef,useState} from 'react'
import {addDays,isLocalDate} from '../../domain/forecast'
import {useLiveQuery} from 'dexie-react-hooks'
import {planning} from '../../infrastructure/planning/repository'
import type {CookedBatchRecord,MealPlanRecord} from '../../infrastructure/planning/types'
import {EntityDialogShell} from '../../ui/EntityDialogShell'
import {SearchSelect} from '../../ui/SearchSelect'
import {RequiredText} from '../../ui/RequiredText'
import {Button} from '../../ui/components'
import {clearFieldError,markFieldError,validateRequiredFields} from '../../ui/formValidation'
import {useNotify} from '../../ui/notify'
import {displayDate,fmt,useAction,useCurrentLocalDate} from '../planning/common'
import styles from '../planning/Planning.module.css'
import {PlannedCookingDialog} from './PlannedCookingDialog'
import {RestaurantEatingForm} from '../map/RestaurantEatingForm'
import {DirectEatingForm} from './DirectEatingForm'
type FocusRef={readonly current:HTMLElement|null}
export type EatingSource='batch'|'stock'|'restaurant'
function availableBatches(meals:MealPlanRecord[],batches:CookedBatchRecord[],date:string,actual=false){
 const reserved=(id:string)=>meals.filter(m=>m.batchId===id&&m.cookServings===0&&m.status==='planned').reduce((sum,m)=>sum+Math.round(m.eatServings*1000),0)
 return [...meals.filter(m=>!actual&&m.status==='planned'&&m.cookServings>0&&m.date<=date).map(m=>({value:m.id,title:m.snapshot.title,date:m.date,available:Math.round(m.cookServings*1000)-reserved(m.id),kind:'план'})),
 ...batches.filter(b=>b.remainingServings>0&&b.cookedDate<=date&&(!b.expiresOn||b.expiresOn>=date)).map(b=>({value:b.id,title:b.snapshot.title,date:b.cookedDate,available:Math.round(b.remainingServings*1000)-reserved(b.id),kind:'готово'}))]
 .filter(b=>b.available>0).map(b=>({...b,label:`${b.title} · ${displayDate(b.date)} · ${fmt(b.available/1000)} порц. (${b.kind})`}))
}
const names={eatDate:'дату употребления',eatCount:'число порций'}
export function PlannedEatingDialog({actual,initialDate,selectedDate,source,onSource,returnFocusRef,onCancel,onSaved,onSwitchPlan}:{
 actual:boolean;initialDate:string;selectedDate:string;source:EatingSource;onSource:(source:EatingSource)=>void;returnFocusRef?:FocusRef;onCancel:()=>void;onSaved:(day:string)=>void;onSwitchPlan:()=>void
}){
 const a=useAction(),notify=useNotify(),today=useCurrentLocalDate(),batches=useLiveQuery(()=>planning.batches(),[],[])
 const [requestedSource,setRequestedSource]=useState(source)
 const sourcePending=requestedSource!==source
 const [date,setDate]=useState(initialDate),[batchId,setBatchId]=useState(''),[count,setCount]=useState('1'),[creating,setCreating]=useState(false)
 const actualTime=useActualTime(initialDate,today)
 const [id]=useState(()=>crypto.randomUUID())
 const rangeEnd=isLocalDate(date)?date:initialDate
 const rangeStart=rangeEnd<today?rangeEnd:today>addDays(rangeEnd,-61)?today:addDays(rangeEnd,-61)
 // calendarMeals includes ALL persisted events; the requested range limits only
 // virtual cooking occurrences. Thus even later materialized portion reserves
 // reduce the currently available ready-food count.
 const meals=useLiveQuery(()=>planning.calendarMeals(rangeStart,rangeEnd),[rangeStart,rangeEnd,today],[])
 const formRef=useRef<HTMLFormElement>(null),createTrigger=useRef<HTMLButtonElement|null>(null),controlId=useId()
 const options=useMemo(()=>availableBatches(meals,batches,date,actual),[meals,batches,date,actual]),current=options.find(b=>b.value===batchId)
 function choose(id:string){const field=document.getElementById(controlId);if(field&&formRef.current)clearFieldError(formRef.current,field);setBatchId(id)}
 return <EntityDialogShell presentation="fullscreen" title={actual?"Добавить употребление":"Запланировать употребление"} closeLabel="Закрыть форму употребления" returnFocusRef={returnFocusRef} onCancel={onCancel} operation={{status:a.busy?'running':'draft'}}>
 {(close,closeTo)=><><div className={styles.screen}>{actual&&<Button variant="text" icon="meal-plan" disabled={a.busy} onClick={()=>closeTo(onSwitchPlan)}>Запланировать съесть</Button>}<SegmentedControl label="Источник употребления" disabled={a.busy} value={requestedSource} onChange={value=>{setRequestedSource(value);startTransition(()=>onSource(value))}} options={[{value:'batch',label:'Готовое блюдо'},{value:'stock',label:'Товар из запасов'},{value:'restaurant',label:'Рестораны'}]}/>{sourcePending&&<p role="status">Открываем выбранный источник…</p>}<div hidden={sourcePending} inert={sourcePending}>{source==='batch'?<form ref={formRef} className={styles.screen} noValidate aria-busy={a.busy} onChange={e=>a.refresh(e.currentTarget,e.target,names)} onSubmit={e=>{
   e.preventDefault();if(a.busy)return;const form=e.currentTarget
   if(!current){validateRequiredFields(form,{names,focus:false});a.fail('Выберите доступную партию.',form,document.getElementById(controlId)??undefined);return}
   if(!a.validate(form,names))return
   if(Math.round(Number(count)*1000)>current.available){a.fail('В этой партии недостаточно свободных порций.',form,form.elements.namedItem('eatCount') as HTMLElement);return}
   void a.run(async()=>{if(actual)await planning.eatCookedBatchNow({id,batchId,date,servings:Number(count),actualTime:actualTime.time||null});else await planning.scheduleEating({id,batchId,date,servings:Number(count),cookOnly:true});onSaved(date)},actual?'Употребление записано.':'Употребление порции добавлено.',message=>{
     const name=/порци/i.test(message)?'eatCount':/дата/i.test(message)?'eatDate':undefined
     const target=name?form.elements.namedItem(name):document.getElementById(controlId)
     if(target instanceof HTMLElement){markFieldError(form,target,message);return true}
   },actual?id:undefined)
 }}>
   <p className={styles.muted}>Сырьё не списывается повторно.</p>
   <SearchSelect id={controlId} label="Партия" required value={batchId} options={options} placeholder="Выберите партию" disabled={a.busy} onChange={choose}
     error={batchId&&!current?'Выбранная партия больше недоступна.':undefined}
     onCreate={trigger=>{createTrigger.current=trigger;setCreating(true)}} createLabel={actual?"Создать готовую партию":"Запланировать приготовление партии"}/>
   <div className={styles.grid}><FloatingLabel caption={<><RequiredText>Дата</RequiredText></>}><input name="eatDate" required type="date" max={actual?today:undefined} disabled={a.busy} value={date} onChange={e=>{setDate(e.target.value);actualTime.forDate(e.target.value,today);choose('')}}/></FloatingLabel><FloatingLabel caption={<><RequiredText>Порций</RequiredText></>}><input name="eatCount" required type="number" min="0.001" step="0.001" disabled={a.busy} value={count} onChange={e=>setCount(e.target.value)}/></FloatingLabel></div>
   {actual&&<ActualTimeField time={actualTime.time} onTime={actualTime.setTime} busy={a.busy}/>}
   {actual&&!options.length&&<p className={styles.muted}>Нет свободных готовых порций на выбранную дату. Просроченные партии доступны в разделе управления партиями.</p>}
   {a.error&&<p className={styles.error}>{a.error}</p>}
   <div className={styles.actions}><Button icon="add" disabled={a.busy} type="submit">{actual?'Записать в дневник':'Запланировать употребление'}</Button><Button variant="text" disabled={a.busy} onClick={close}>Отмена</Button></div>
 </form>:source==='restaurant'?<RestaurantEatingForm initialDate={date} initialActual={actual} fixedActual={actual} action={a} onCancel={close} onSaved={onSaved}/>:<DirectEatingForm actual={actual} date={date} selected={selectedDate} busy={a.busy} run={a.run} fail={a.fail} onDate={setDate} onSaved={onSaved}/>}</div></div>{creating&&<PlannedCookingDialog forBatch actualBatch={actual} initialDate={date||initialDate} returnFocusRef={createTrigger} onCancel={()=>setCreating(false)} onSaved={rows=>{
   setCreating(false)
   void (async()=>{try{
     const eligible=availableBatches(await planning.meals(),await planning.batches(),date,actual).find(b=>rows.some(r=>r.id===b.value)&&(actual||b.available>=Math.round(Number(count)*1000)))
     if(eligible)choose(eligible.value);else notify('Приготовление сохранено, но свободных порций на выбранную дату недостаточно.','info')
   }catch{notify('Приготовление сохранено. Выберите партию из списка.','info')}})()
 }}/>}</>}
 </EntityDialogShell>
}
