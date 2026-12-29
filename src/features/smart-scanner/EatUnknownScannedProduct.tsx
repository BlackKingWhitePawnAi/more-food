import {useState} from 'react'
import {EntityDialogShell} from '../../ui/EntityDialogShell'
import {FloatingLabel} from '../../ui/FloatingLabel'
import {Button} from '../../ui/components'
import type {OffDraft} from '../../infrastructure/scanner/off'
import {planning} from '../../infrastructure/planning/repository'
import {amountInput,useAction,useCurrentLocalDate} from '../planning/common'
import {consumptionAction} from '../planning/consumptionLabels'
import {NUTRIENT_KEYS,type NutrientKey} from '../../domain/nutrition'
import {scannedConsumptionSnapshot} from '../../domain/nutrition/scanned'
import styles from '../planning/Planning.module.css'

const labels:Record<NutrientKey,string>={kcal:'Ккал',proteinG:'Белки, г',fatG:'Жиры, г',carbsG:'Углеводы, г'}
export function EatUnknownScannedProduct({gtin,off,onDone,onCancel}:{gtin:string;off?:OffDraft;onDone:()=>void;onCancel:()=>void}){
  const [id]=useState(()=>crypto.randomUUID()),today=useCurrentLocalDate(),action=useAction()
  const [name,setName]=useState(off?.name??''),[date,setDate]=useState(today)
  const [unit,setUnit]=useState<'g'|'ml'|''>(off?.nutrition?.basis==='per100ml'?'ml':off?.nutrition?.basis==='per100g'?'g':off?.packageUnit??'')
  const [quantity,setQuantity]=useState(()=>off?.packageUnit===unit&&off.packageQty?String(off.packageQty/1000):'')
  const [fields,setFields]=useState(()=>Object.fromEntries(NUTRIENT_KEYS.map(key=>[key,off?.nutrition?.[key]==null?'':String(off.nutrition[key])])) as Record<NutrientKey,string>)
  
  function read(){
    if(!unit)throw new Error('Укажите единицу количества и базу КБЖУ.')
    const nutrition={basis:unit==='g'?'per100g' as const:'per100ml' as const,kcal:null as number|null,proteinG:null as number|null,fatG:null as number|null,carbsG:null as number|null}
    for(const k of NUTRIENT_KEYS)nutrition[k]=fields[k].trim()===''?null:Number(fields[k])
    return {gtin14:gtin,name:name.trim(),quantity:amountInput(quantity),unit,nutrition,source:off?'off' as const:'manual' as const}
  }
  let preview:ReturnType<typeof scannedConsumptionSnapshot>|undefined
  try{preview=scannedConsumptionSnapshot(read())}catch{/* incomplete */}
  return <EntityDialogShell title={consumptionAction(unit||undefined,'Употребить')+' сейчас'} onCancel={onCancel} operation={{status:action.busy?'running':'draft'}}>{close=><form className={styles.screen} noValidate onChange={event=>action.refresh(event.currentTarget,event.target)} onSubmit={event=>{
    event.preventDefault()
    if(!action.validate(event.currentTarget))return
    try{const consumption=read();scannedConsumptionSnapshot(consumption);void action.run(async()=>{await planning.recordScannedEating({id,date,consumption});onDone()},'Употребление записано в дневник.')}
    catch(error){action.fail(error instanceof Error?error.message:'Проверьте данные.',event.currentTarget)}
  }}>
    {off&&<small>Источник: <a href={off.provenance.sourceUrl} target="_blank" rel="noreferrer">Open Food Facts</a> · {off.provenance.license}. Проверьте по упаковке.</small>}
    <FloatingLabel caption="Название"><input name="name" required value={name} maxLength={300} onChange={e=>{setName(e.target.value)}}/></FloatingLabel>
    <div className={styles.grid}>
      <FloatingLabel caption="Количество"><input name="quantity" required inputMode="decimal" value={quantity} onChange={e=>setQuantity(e.target.value)}/></FloatingLabel>
      <FloatingLabel caption="Единица и база КБЖУ"><select name="unit" required value={unit} onChange={e=>{setUnit(e.target.value as 'g'|'ml');setFields({kcal:'',proteinG:'',fatG:'',carbsG:''});setQuantity('')}}><option value="">Выберите единицу</option><option value="g">г / 100 г</option><option value="ml">мл / 100 мл</option></select></FloatingLabel>
      <FloatingLabel caption="Дата употребления"><input name="date" type="date" max={today} required value={date} onChange={e=>setDate(e.target.value)}/></FloatingLabel>
    </div>
    {off?.packageUnit===unit&&off.packageQty!==undefined&&<FloatingLabel caption="Количество от упаковки"><input aria-label="Количество от упаковки" type="range" min="0.01" max="1" step="0.01" value={Math.max(.01,Math.min(1,Number(quantity)/(off.packageQty/1000)||.01))} onChange={e=>setQuantity(String(Math.round(Number(e.target.value)*off.packageQty!)/1000))}/></FloatingLabel>}
    <strong>КБЖУ на 100 {unit==='g'?'г':unit==='ml'?'мл':'г/мл'}</strong>
    <div className={styles.grid}>{NUTRIENT_KEYS.map(k=><FloatingLabel key={k} caption={labels[k]}><input name={k} type="number" min="0" step="any" value={fields[k]} onChange={e=>{setFields(old=>({...old,[k]:e.target.value}))}}/></FloatingLabel>)}</div>
    {preview&&<div className={styles.grid}>{NUTRIENT_KEYS.map(k=><small key={k}>{({kcal:'Ккал',proteinG:'Б',fatG:'Ж',carbsG:'У'})[k]}: {preview!.perServing[k].status==='unknown'?'?':Number(preview!.perServing[k].known.toFixed(2))+(k==='kcal'?'':' г')}</small>)}</div>}
    {NUTRIENT_KEYS.some(k=>fields[k]==='')&&<small>Не все КБЖУ известны. Неизвестные показатели останутся неизвестными.</small>}
    {action.error&&<p role="alert">{action.error}</p>}
    <div className={styles.actions}><Button icon="check" type="submit" disabled={action.busy}>Записать в дневник</Button><Button variant="text" disabled={action.busy} onClick={close}>Отмена</Button></div>
  </form>}</EntityDialogShell>
}
