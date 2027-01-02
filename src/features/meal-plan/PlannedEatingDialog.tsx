import {planningFailureField} from '../../infrastructure/planning/failures'
import {useLocale} from '../../i18n/react'
import type {Translate} from '../../i18n/types'
import type {BuiltInLocale} from '../../i18n/locale'
import {createTranslator,formatCivilDate} from '../../i18n/translate'
import {message as describeMessage} from '../../i18n/message'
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
import {useAction,useCurrentLocalDate} from '../planning/common'
import styles from '../planning/Planning.module.css'
import {PlannedCookingDialog} from './PlannedCookingDialog'
import {RestaurantEatingForm} from '../map/RestaurantEatingForm'
import {DirectEatingForm} from './DirectEatingForm'
type FocusRef={readonly current:HTMLElement|null}
export type EatingSource='batch'|'stock'|'restaurant'
function availableBatches(meals:MealPlanRecord[],batches:CookedBatchRecord[],date:string,t:Translate,locale:BuiltInLocale,actual=false){
 const reserved=(id:string)=>meals.filter(m=>m.batchId===id&&m.cookServings===0&&m.status==='planned').reduce((sum,m)=>sum+Math.round(m.eatServings*1000),0)
 return [...meals.filter(m=>!actual&&m.status==='planned'&&m.cookServings>0&&m.date<=date).map(m=>({value:m.id,title:m.snapshot.title,date:m.date,available:Math.round(m.cookServings*1000)-reserved(m.id),kind:t('planEating.planKind')})),
 ...batches.filter(b=>b.remainingServings>0&&b.cookedDate<=date&&(!b.expiresOn||b.expiresOn>=date)).map(b=>({value:b.id,title:b.snapshot.title,date:b.cookedDate,available:Math.round(b.remainingServings*1000)-reserved(b.id),kind:t('planEating.readyKind')}))]
 .filter(b=>b.available>0).map(b=>({...b,label:t('planEating.batchOption',{title:b.title,date:formatCivilDate(locale,b.date,{weekday:'short',day:'numeric',month:'short'}),count:b.available/1000,kind:b.kind})}))
}
export function PlannedEatingDialog({actual,initialDate,selectedDate,source,onSource,returnFocusRef,onCancel,onSaved,onSwitchPlan}:{
 actual:boolean;initialDate:string;selectedDate:string;source:EatingSource;onSource:(source:EatingSource)=>void;returnFocusRef?:FocusRef;onCancel:()=>void;onSaved:(day:string)=>void;onSwitchPlan:()=>void
}){
 const {t,locale}=useLocale()
 const legacyT=createTranslator('ru')
  const names={eatDate:legacyT('planEating.dateField'),eatCount:legacyT('planEating.countField')}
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
 const options=useMemo(()=>availableBatches(meals,batches,date,t,locale,actual),[meals,batches,date,t,locale,actual]),current=options.find(b=>b.value===batchId)
 function choose(id:string){const field=document.getElementById(controlId);if(field&&formRef.current)clearFieldError(formRef.current,field);setBatchId(id)}
 return <EntityDialogShell testId="meal.eating.dialog" presentation="fullscreen" title={actual?t('meal.addConsumption'):t('planEating.title')} closeLabel={t('planEating.close')} returnFocusRef={returnFocusRef} onCancel={onCancel} operation={{status:a.busy?'running':'draft'}}>
 {(close,closeTo)=><><div className={styles.screen}>{actual&&<Button data-testid="mealPlan.plannedEatingDialog.planEatAria" variant="text" icon="meal-plan" disabled={a.busy} onClick={()=>closeTo(onSwitchPlan)}>{t('meal.planEatAria')}</Button>}<SegmentedControl testId="meal.eating.source" label={t('planEating.source')} disabled={a.busy} value={requestedSource} onChange={value=>{setRequestedSource(value);startTransition(()=>onSource(value))}} options={[{value:'batch',label:t('planEating.batchSource')},{value:'stock',label:t('planEating.stockSource')},{value:'restaurant',label:t('recipe.restaurant')}]}/>{sourcePending&&<p role="status">{t('planEating.sourcePending')}</p>}<div hidden={sourcePending} inert={sourcePending}>{source==='batch'?<form ref={formRef} className={styles.screen} noValidate aria-busy={a.busy} onChange={e=>a.refresh(e.currentTarget,e.target,names)} onSubmit={e=>{
   e.preventDefault();if(a.busy)return;const form=e.currentTarget
   if(!current){validateRequiredFields(form,{names,focus:false});a.fail(describeMessage('planEating.batchRequired'),form,document.getElementById(controlId)??undefined);return}
   if(!a.validate(form,names))return
   if(Math.round(Number(count)*1000)>current.available){a.fail(describeMessage('planEating.insufficient'),form,form.elements.namedItem('eatCount') as HTMLElement);return}
   void a.run(async()=>{if(actual)await planning.eatCookedBatchNow({id,batchId,date,servings:Number(count),actualTime:actualTime.time||null});else await planning.scheduleEating({id,batchId,date,servings:Number(count),cookOnly:true});onSaved(date)},actual?describeMessage('directMeal.savedActual'):describeMessage('planEating.savedPlan'),(message,error,legacyText,description)=>{
     const reason=planningFailureField(error),source=legacyText??message
     const name=reason==='servings'||/порци/i.test(source)?'eatCount':reason==='date'||/дата/i.test(source)?'eatDate':undefined
     const target=name?form.elements.namedItem(name):document.getElementById(controlId)
     if(target instanceof HTMLElement){markFieldError(form,target,description??message);return true}
   },actual?id:undefined)
 }}>
   <p className={styles.muted}>{t('planEating.noDoubleDebit')}</p>
   <SearchSelect testId="meal.eating.batch" id={controlId} label={t('planEating.batch')} required value={batchId} options={options} placeholder={t('planEating.chooseBatch')} disabled={a.busy} onChange={choose}
     error={batchId&&!current?t('planEating.batchGone'):undefined}
     onCreate={trigger=>{createTrigger.current=trigger;setCreating(true)}} createLabel={actual?t('readyStock.createBatch'):t('planEating.createBatch')} createTestId="meal.eating.createBatch"/>
   <div className={styles.grid}><FloatingLabel caption={<><RequiredText>{t('directMeal.date')}</RequiredText></>}><input data-testid="meal.eating.date" name="eatDate" required type="date" max={actual?today:undefined} disabled={a.busy} value={date} onChange={e=>{setDate(e.target.value);actualTime.forDate(e.target.value,today);choose('')}}/></FloatingLabel><FloatingLabel caption={<><RequiredText>{t('planEating.count')}</RequiredText></>}><input data-testid="meal.eating.servings" name="eatCount" required type="number" min="0.001" step="0.001" disabled={a.busy} value={count} onChange={e=>setCount(e.target.value)}/></FloatingLabel></div>
   {actual&&<ActualTimeField time={actualTime.time} onTime={actualTime.setTime} busy={a.busy}/>}
   {actual&&!options.length&&<p className={styles.muted}>{t('planEating.noAvailable')}</p>}
   {a.error&&<p className={styles.error}>{a.error}</p>}
   <div className={styles.actions}><Button data-testid="mealPlan.plannedEatingDialog.title" icon="add" disabled={a.busy} type="submit">{actual?t('directMeal.record'):t('planEating.title')}</Button><Button data-testid="mealPlan.plannedEatingDialog.cancel" variant="text" disabled={a.busy} onClick={close}>{t('common.cancel')}</Button></div>
 </form>:source==='restaurant'?<RestaurantEatingForm initialDate={date} initialActual={actual} fixedActual={actual} action={a} onCancel={close} onSaved={onSaved}/>:<DirectEatingForm actual={actual} date={date} selected={selectedDate} busy={a.busy} run={a.run} fail={a.fail} onDate={setDate} onSaved={onSaved}/>}</div></div>{creating&&<PlannedCookingDialog forBatch actualBatch={actual} initialDate={date||initialDate} returnFocusRef={createTrigger} onCancel={()=>setCreating(false)} onSaved={rows=>{
   setCreating(false)
   void (async()=>{try{
     const eligible=availableBatches(await planning.meals(),await planning.batches(),date,t,locale,actual).find(b=>rows.some(r=>r.id===b.value)&&(actual||b.available>=Math.round(Number(count)*1000)))
     if(eligible)choose(eligible.value);else notify(describeMessage('planEating.savedInsufficient'),'info')
   }catch{notify(describeMessage('planEating.savedChoose'),'info')}})()
 }}/>}</>}
 </EntityDialogShell>
}
