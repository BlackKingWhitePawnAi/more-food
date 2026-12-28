import {useRef,useState} from 'react'
import {canCorrectActualNutrition,effectiveActualNutrition,type CorrectionPreview,type CorrectionEvidence} from '../../domain/nutrition/actualCorrection'
import {NUTRIENT_KEYS,type NutrientKey,type NutrientTotal} from '../../domain/nutrition'
import type {MealPlanRecord} from '../../infrastructure/planning/types'
import {planning} from '../../infrastructure/planning/repository'
import {EntityDialogShell} from '../../ui/EntityDialogShell'
import {Button} from '../../ui/components'
import {displayDate,fmt,quantityText,useAction} from './common'
import styles from './Planning.module.css'

export const correctionLabels:Record<NutrientKey,string>={kcal:'Энергия, ккал',proteinG:'Белки, г',fatG:'Жиры, г',carbsG:'Углеводы, г'}
const sources={manual:'вручную',label:'этикетка',off:'Open Food Facts',seed:'базовый каталог'}
export function correctionEvidenceText(e:CorrectionEvidence){
  return (e.source==='ingredient'?'По ингредиенту (оценка)':'По текущему товару')+' · '+sources[e.fieldSource??e.sourceKind]+' · '+fmt(e.valuePer100)+' на '+(e.basis==='per100ml'?'100 мл':'100 г')
}
export const correctionTotalText=(n:NutrientTotal)=>n.status==='unknown'?'Неизвестно':(n.estimated?'≈ ':'')+fmt(n.known)+(n.status==='partial'?' + ?':'')
const stamp=(at:string)=>new Intl.DateTimeFormat('ru-RU',{dateStyle:'medium',timeStyle:'short'}).format(new Date(at))

/** Opening this dialog never changes a historical event; only explicit Apply does. */
export function ActualNutritionCorrectionAction({meal,disabled=false}:{meal:MealPlanRecord;disabled?:boolean}){
  const [open,setOpen]=useState(false)
  const trigger=useRef<HTMLButtonElement>(null)
  const [preview,setPreview]=useState<CorrectionPreview|undefined>()
  const [loading,setLoading]=useState(false),[loadError,setLoadError]=useState(''),[applyError,setApplyError]=useState('')
  const action=useAction(),loadGeneration=useRef(0)
  const eligible=canCorrectActualNutrition(meal),applied=meal.actualNutritionCorrection
  function close(){loadGeneration.current++;setOpen(false);setPreview(undefined);setLoading(false);setLoadError('');setApplyError('')}
  async function load(){
    const generation=++loadGeneration.current
    setPreview(undefined);setLoadError('');setApplyError('');setLoading(true)
    try{
      const result=await planning.previewNutritionCorrection(meal.id)
      if(generation===loadGeneration.current)setPreview(result)
    }catch(e){if(generation===loadGeneration.current)setLoadError(e instanceof Error?e.message:'Не удалось проверить данные товара.')}
    finally{if(generation===loadGeneration.current)setLoading(false)}
  }
  if(!eligible&&!applied&&!open)return null
  const current=effectiveActualNutrition(meal),item=meal.snapshot.items[0]
  return <>
    {(eligible||applied)&&<Button variant="text" disabled={disabled||open} onClick={event=>{trigger.current=event.currentTarget;setOpen(true);void load()}}>{eligible?'Уточнить КБЖУ':'История уточнений КБЖУ'}</Button>}
    {open&&<EntityDialogShell title="Уточнение КБЖУ факта" returnFocusRef={trigger} onCancel={close} dirtyOnClose={false} operation={{dirty:false,status:action.busy?'running':'ready'}}>{dismiss=><div className={styles.screen}>
      <div className={styles.panel}><strong>{meal.snapshot.title}</strong>
        <small>{meal.actualDate?displayDate(meal.actualDate):''}{item?.normalizedQty!==undefined&&item.normalizedUnit?' · '+quantityText(item.normalizedQty,item.normalizedUnit):''}</small>
        <p>Только неизвестные показатели. Текущая карточка не подтверждает состав товара в прошлом. Уточняйте, если уверены, что данные подходят к этому употреблению.</p>
        <small>Исходный снимок, известные значения, план и запасы не изменятся.</small>
      </div>
      {loading?<p role="status">Проверяем текущие данные товара…</p>:loadError?<p className={styles.error}>{loadError}</p>:<div className={styles.groupList} aria-label="Сравнение КБЖУ">
        {NUTRIENT_KEYS.map(key=>{const entry=preview?.entries.find(e=>e.nutrient===key);return <div key={key} className={styles.panel}><strong>{correctionLabels[key]}</strong><span>Было: {correctionTotalText(preview?.before[key]??current[key])}</span><span>Станет: {correctionTotalText(preview?.after[key]??current[key])}</span>{entry&&<small>{correctionEvidenceText(entry)}</small>}</div>})}
        {!preview?.entries.length&&eligible&&<p className={styles.muted}>Нет совместимых данных. Проверьте карточку товара и КБЖУ на 100 {item?.normalizedUnit==='ml'?'мл':'г'}. Текущая плотность и вес штуки не пересчитывают исторический факт.</p>}
      </div>}
      {applied&&<section className={styles.groupList} aria-label="История уточнений"><h3>История уточнений</h3>{applied.entries.map(e=><div key={e.nutrient} className={styles.panel}><strong>{correctionLabels[e.nutrient]}: {correctionTotalText(current[e.nutrient])}</strong><small>{correctionEvidenceText(e)} · {stamp(e.at)}</small></div>)}</section>}
      {applyError&&<p className={styles.error}>{applyError}</p>}
      <div className={styles.actions}>
        <Button icon="check" disabled={action.busy||loading||!preview?.entries.length} onClick={()=>{if(preview?.entries.length)void action.run(async()=>{await planning.applyNutritionCorrection(meal.id,preview);close()},'КБЖУ факта уточнены.',message=>{setApplyError(message);return true})}}>Применить уточнение</Button>
        <Button variant="tonal" disabled={action.busy||loading} onClick={()=>void load()}>Обновить просмотр</Button>
        <Button variant="text" disabled={action.busy} onClick={dismiss}>Отмена</Button>
      </div>
    </div>}</EntityDialogShell>}
  </>
}
