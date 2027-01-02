import {planningFailureMessage} from '../../i18n/planningFailure'
import {useRef,useState} from 'react'
import {useLocale} from '../../i18n/react'
import type {Translate} from '../../i18n/types'
import type {BuiltInLocale} from '../../i18n/locale'
import {formatCivilDate,formatNumber} from '../../i18n/translate'
import {message,renderMessage,type MessageInput} from '../../i18n/message'
import {canCorrectActualNutrition,effectiveActualNutrition,type CorrectionPreview,type CorrectionEvidence} from '../../domain/nutrition/actualCorrection'
import {NUTRIENT_KEYS,type NutrientKey,type NutrientTotal} from '../../domain/nutrition'
import type {MealPlanRecord} from '../../infrastructure/planning/types'
import {planning} from '../../infrastructure/planning/repository'
import {EntityDialogShell} from '../../ui/EntityDialogShell'
import {Button} from '../../ui/components'
import {useAction} from './common'
import styles from './Planning.module.css'

export const correctionLabel=(t:Translate,key:NutrientKey)=>key==='kcal'?t('correction.energy'):t(`recipe.nutrition.${key}`)
const fmt=(locale:BuiltInLocale,value:number)=>formatNumber(locale,value,{maximumFractionDigits:3})
export const correctionDate=(locale:BuiltInLocale,date:string)=>formatCivilDate(locale,date,{weekday:'short',day:'numeric',month:'short'})
export const correctionQuantity=(t:Translate,locale:BuiltInLocale,qty:number,unit:string)=>`${fmt(locale,qty/1000)} ${unit==='g'||unit==='ml'||unit==='pcs'?t(`common.unit.${unit}`):unit}`
export function correctionEvidenceText(t:Translate,locale:BuiltInLocale,e:CorrectionEvidence){
  const source=e.fieldSource??e.sourceKind
  const sourceText=source==='off'?t('scanner.source.off'):source==='manual'?t('correction.manual'):source==='label'?t('correction.label'):t('correction.seed')
  return t('correction.evidence',{origin:t(e.source==='ingredient'?'correction.ingredient':'correction.currentProduct'),source:sourceText,amount:fmt(locale,e.valuePer100),basis:t(e.basis==='per100ml'?'catalogue.per100ml':'catalogue.per100g')})
}
export const correctionTotalText=(t:Translate,locale:BuiltInLocale,n:NutrientTotal)=>n.status==='unknown'?t('recipe.nutrition.unknown'):(n.estimated?'≈ ':'')+fmt(locale,n.known)+(n.status==='partial'?' + ?':'')
const stamp=(locale:BuiltInLocale,at:string)=>new Intl.DateTimeFormat(locale,{dateStyle:'medium',timeStyle:'short'}).format(new Date(at))

/** Opening this dialog never changes a historical event; only explicit Apply does. */
export function ActualNutritionCorrectionAction({meal,disabled=false}:{meal:MealPlanRecord;disabled?:boolean}){
  const {t,locale}=useLocale()
  const [open,setOpen]=useState(false)
  const trigger=useRef<HTMLButtonElement>(null)
  const [preview,setPreview]=useState<CorrectionPreview|undefined>()
  const [loading,setLoading]=useState(false),[loadError,setLoadError]=useState<MessageInput>(''),[applyError,setApplyError]=useState('')
  const action=useAction(),loadGeneration=useRef(0)
  const eligible=canCorrectActualNutrition(meal),applied=meal.actualNutritionCorrection
  function close(){loadGeneration.current++;setOpen(false);setPreview(undefined);setLoading(false);setLoadError('');setApplyError('')}
  async function load(){
    const generation=++loadGeneration.current
    setPreview(undefined);setLoadError('');setApplyError('');setLoading(true)
    try{
      const result=await planning.previewNutritionCorrection(meal.id)
      if(generation===loadGeneration.current)setPreview(result)
    }catch(e){if(generation===loadGeneration.current)setLoadError(planningFailureMessage(e)??message('correction.loadFailed'))}
    finally{if(generation===loadGeneration.current)setLoading(false)}
  }
  if(!eligible&&!applied&&!open)return null
  const current=effectiveActualNutrition(meal),item=meal.snapshot.items[0]
  return <>
    {(eligible||applied)&&<Button data-testid="planning.actualNutritionCorrection.historyAction" variant="text" disabled={disabled||open} onClick={event=>{trigger.current=event.currentTarget;setOpen(true);void load()}}>{eligible?t('correction.action'):t('correction.historyAction')}</Button>}
    {open&&<EntityDialogShell title={t('correction.title')} returnFocusRef={trigger} onCancel={close} dirtyOnClose={false} operation={{dirty:false,status:action.busy?'running':'ready'}}>{dismiss=><div className={styles.screen}>
      <div className={styles.panel}><strong>{meal.snapshot.title}</strong>
        <small>{meal.actualDate?correctionDate(locale,meal.actualDate):''}{item?.normalizedQty!==undefined&&item.normalizedUnit?' · '+correctionQuantity(t,locale,item.normalizedQty,item.normalizedUnit):''}</small>
        <p>{t('correction.warning')}</p>
        <small>{t('correction.unchanged')}</small>
      </div>
      {loading?<p role="status">{t('correction.loading')}</p>:loadError?<p className={styles.error}>{renderMessage(t,loadError)}</p>:<div className={styles.groupList} aria-label={t('correction.compare')}>
        {NUTRIENT_KEYS.map(key=>{const entry=preview?.entries.find(e=>e.nutrient===key);return <div key={key} className={styles.panel}><strong>{correctionLabel(t,key)}</strong><span>{t('correction.before',{value:correctionTotalText(t,locale,preview?.before[key]??current[key])})}</span><span>{t('correction.after',{value:correctionTotalText(t,locale,preview?.after[key]??current[key])})}</span>{entry&&<small>{correctionEvidenceText(t,locale,entry)}</small>}</div>})}
        {!preview?.entries.length&&eligible&&<p className={styles.muted}>{t('correction.noCompatible',{basis:t(item?.normalizedUnit==='ml'?'catalogue.per100ml':'catalogue.per100g')})}</p>}
      </div>}
      {applied&&<section className={styles.groupList} aria-label={t('correction.history')}><h3>{t('correction.history')}</h3>{applied.entries.map(e=><div key={e.nutrient} className={styles.panel}><strong>{correctionLabel(t,e.nutrient)}: {correctionTotalText(t,locale,current[e.nutrient])}</strong><small>{correctionEvidenceText(t,locale,e)} · {stamp(locale,e.at)}</small></div>)}</section>}
      {applyError&&<p className={styles.error}>{applyError}</p>}
      <div className={styles.actions}>
        <Button data-testid="planning.actualNutritionCorrection.apply" icon="check" disabled={action.busy||loading||!preview?.entries.length} onClick={()=>{if(preview?.entries.length)void action.run(async()=>{await planning.applyNutritionCorrection(meal.id,preview);close()},message('correction.applied'),message=>{setApplyError(message);return true})}}>{t('correction.apply')}</Button>
        <Button data-testid="planning.actualNutritionCorrection.refresh" variant="tonal" disabled={action.busy||loading} onClick={()=>void load()}>{t('correction.refresh')}</Button>
        <Button data-testid="planning.actualNutritionCorrection.cancel" variant="text" disabled={action.busy} onClick={dismiss}>{t('common.cancel')}</Button>
      </div>
    </div>}</EntityDialogShell>}
  </>
}
