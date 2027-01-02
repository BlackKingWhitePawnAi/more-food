import {useLocale} from '../../i18n/react'
import {message as describeMessage} from '../../i18n/message'
import {formatNumber} from '../../i18n/translate'
import {useActualTime} from '../planning/ActualTimeField'
import type {DiagnosticTrace} from '../../infrastructure/diagnostics/journal'
import {ConsumptionAmountFields} from './ConsumptionAmountFields'
import {useState} from 'react'
import {EntityDialogShell} from '../../ui/EntityDialogShell'
import {FloatingLabel} from '../../ui/FloatingLabel'
import {Button} from '../../ui/components'
import type {OffDraft} from '../../infrastructure/scanner/off'
import {planning} from '../../infrastructure/planning/repository'
import {useAction,amountInput,useCurrentLocalDate} from '../planning/common'
import {NUTRIENT_KEYS,type NutrientKey} from '../../domain/nutrition'
import {recipeDomainMessage} from '../recipes/recipeMessages'
import {ScannedConsumptionError,scannedConsumptionSnapshot} from '../../domain/nutrition/scanned'
import styles from '../planning/Planning.module.css'

export function EatUnknownScannedProduct({gtin,off,onDone,onCancel,diagnosticTrace}:{diagnosticTrace?:DiagnosticTrace;gtin:string;off?:OffDraft;onDone:()=>void;onCancel:()=>void}){
  const {locale,t}=useLocale()
  const [id]=useState(()=>crypto.randomUUID()),today=useCurrentLocalDate(),action=useAction()
  const [name,setName]=useState(off?.name??''),[date,setDate]=useState(today)
  const actualTime=useActualTime(today,today)
  const [unit,setUnit]=useState<'g'|'ml'|''>(off?.nutrition?.basis==='per100ml'?'ml':off?.nutrition?.basis==='per100g'?'g':off?.packageUnit??'')
  const [quantity,setQuantity]=useState(()=>off?.packageUnit===unit&&off.packageQty?String(off.packageQty/1000):'')
  const [fields,setFields]=useState(()=>Object.fromEntries(NUTRIENT_KEYS.map(key=>[key,off?.nutrition?.[key]==null?'':String(off.nutrition[key])])) as Record<NutrientKey,string>)
  
  function read(){
    if(!unit)throw new RangeError('unit-basis')
    const nutrition={basis:unit==='g'?'per100g' as const:'per100ml' as const,kcal:null as number|null,proteinG:null as number|null,fatG:null as number|null,carbsG:null as number|null}
    for(const k of NUTRIENT_KEYS)nutrition[k]=fields[k].trim()===''?null:Number(fields[k])
    return {gtin14:gtin,name:name.trim(),quantity:amountInput(quantity),unit,nutrition,source:off?'off' as const:'manual' as const}
  }
  let preview:ReturnType<typeof scannedConsumptionSnapshot>|undefined
  try{preview=scannedConsumptionSnapshot(read())}catch{/* incomplete */}
  return <EntityDialogShell testId="scanner.unknown.consume" title={unit==='ml'?t('scanEat.drinkNow'):unit==='g'?t('scanEat.eatNow'):t('scanEat.consumeNow')} onCancel={onCancel} operation={{status:action.busy?'running':'draft'}}>{close=><form className={styles.screen} noValidate aria-busy={action.busy} onChange={event=>action.refresh(event.currentTarget,event.target)} onSubmit={event=>{
    event.preventDefault()
    if(!action.validate(event.currentTarget))return
    try{const consumption=read();scannedConsumptionSnapshot(consumption);void action.run(async()=>{await planning.recordScannedEating({id,date,consumption,actualTime:actualTime.time||undefined},diagnosticTrace);onDone()},describeMessage('scanEat.recorded'),undefined,id)}
    catch(error){action.fail(error instanceof ScannedConsumptionError?(error.domain?recipeDomainMessage(error.domain):describeMessage('recipeIntegration.scanNutrition')):describeMessage(error instanceof RangeError?'scanEat.chooseUnitBasis':'scanEat.checkData'),event.currentTarget)}
  }}>
    {off&&<small>{t('scanEat.source')}{' '}<a data-testid="scanner.unknown.source" href={off.provenance.sourceUrl} target="_blank" rel="noreferrer">Open Food Facts</a> · {off.provenance.license}.{' '}{t('scanEat.verifyPackage')}</small>}
    <FloatingLabel caption={t('scanEat.name')}><input data-testid="smartScanner.eatUnknownScannedProduct.name" name="name" disabled={action.busy} required value={name} maxLength={300} onChange={e=>{setName(e.target.value)}}/></FloatingLabel>
    <ConsumptionAmountFields quantity={quantity} onQuantity={setQuantity} packageMilli={off?.packageUnit===unit?off?.packageQty:undefined} date={date} today={today} onDate={value=>{setDate(value);actualTime.forDate(value,today)}} time={actualTime.time} onTime={actualTime.setTime} busy={action.busy} unitControl={<FloatingLabel caption={t('scanEat.unitBasis')}><select data-testid="smartScanner.eatUnknownScannedProduct.unitBasis" name="unit" required disabled={action.busy} value={unit} onChange={e=>{setUnit(e.target.value as 'g'|'ml'|'');setFields({kcal:'',proteinG:'',fatG:'',carbsG:''});setQuantity('')}}><option value="">{t('scanEat.chooseUnit')}</option><option value="g">{t('scanEat.gramBasis')}</option><option value="ml">{t('scanEat.mlBasis')}</option></select></FloatingLabel>}/>
    <strong>{unit==='g'?t('scanEat.basisG'):unit==='ml'?t('scanEat.basisMl'):t('scanEat.basisBoth')}</strong>
    <div className={styles.grid}>{NUTRIENT_KEYS.map(k=><FloatingLabel key={k} caption={t(`scanEat.metric.${k}`)}><input data-testid="scanner.unknown.nutrient" data-inspector-variant={k} name={k} disabled={action.busy} type="number" min="0" step="any" value={fields[k]} onChange={e=>{setFields(old=>({...old,[k]:e.target.value}))}}/></FloatingLabel>)}</div>
    {preview&&<section className={styles.summary} aria-label={t('scanEat.amountNutrition')}>{NUTRIENT_KEYS.map(k=><small key={k}>{t(`scanEat.short.${k}`)}: {preview!.perServing[k].status==='unknown'?'?':formatNumber(locale,preview!.perServing[k].known,{maximumFractionDigits:3})+(k==='kcal'?'':' '+t('starter.grams'))}</small>)}</section>}
    {NUTRIENT_KEYS.some(k=>fields[k]==='')&&<small>{t('scanEat.unknownNutrients')}</small>}
    {action.error&&<p role="alert">{action.error}</p>}
    <div className={styles.actions}><Button data-testid="smartScanner.eatUnknownScannedProduct.recordDiary" icon="check" type="submit" disabled={action.busy}>{t('scanEat.recordDiary')}</Button><Button data-testid="smartScanner.eatUnknownScannedProduct.cancel" variant="text" disabled={action.busy} onClick={close}>{t('common.cancel')}</Button></div>
  </form>}</EntityDialogShell>
}
