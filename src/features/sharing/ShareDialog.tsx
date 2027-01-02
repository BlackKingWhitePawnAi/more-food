import { useEffect, useId, useRef, useState } from 'react'
import {useLiveQuery} from 'dexie-react-hooks'
import {freeCookedServings,oneStockUnit} from '../../infrastructure/sharing/snapshots'
import {useCurrentLocalDate} from '../planning/common'
import {PortionStepper} from '../../ui/PortionStepper'
import type { FormEvent } from 'react'
import { trackAppOperation } from '../../app/updateGuard'
import { catalogue } from '../../infrastructure/catalogue/repository'
import { ShareRepository } from '../../infrastructure/sharing/repository'
import type { OutgoingSelection, OutgoingTransferRecord } from '../../infrastructure/sharing/records'
import { encodeTransfer } from '../../domain/sharing/codec'
import { validateShareEnvelope } from '../../domain/sharing/schema'
import { recipeEvidenceLegacyBlockReason } from '../../domain/recipes'
import { Button, Field } from '../../ui/components'
import { EntityDialogShell } from '../../ui/EntityDialogShell'
import { InfoBadgePopover } from '../../ui/InfoBadgePopover'
import { useNotify } from '../../ui/notify'
import { useLocale } from '../../i18n/react'
import {shareFailureMessage} from '../../i18n/shareFailure'
import { message, renderMessage, type MessageInput } from '../../i18n/message'
import { formatCivilDate, formatNumber } from '../../i18n/translate'
import {shareLotLabel,shareTargetTitle,shareUnitLabel,type ShareLotPresentation} from './sharePresentation'
import {directReservations} from '../../domain/forecast'
import {formatShareAmount,initialShareAmount,parseShareAmount} from './shareQuantity'
import { QrCanvas } from './QrCanvas'
import styles from './ShareDialog.module.css'

export interface ShareLotOption {
  id: string; label?: string; presentation?:ShareLotPresentation; max: number; maxQuantity?: number; expiresOn?: string
}
export type ShareTarget =
  | { kind: 'recipe'; recipeId: string; title: string }
  | { kind: 'cooked_batch'; title: string; titleMessage?:import('../../i18n/message').MessageDescriptor; lots: ShareLotOption[]; selectedId: string; initialPortions?:number; initialGroupPortions?:Readonly<Record<string,number>> }
  | { kind: 'product_stock'; title: string; productId: string; lots: ShareLotOption[]; selectedId: string; unitLabel?: string; purchaseMode?:'packaged'|'loose'; baseQty: number; baseUnit: 'g'|'ml'|'pcs' }
export const sharing = new ShareRepository(catalogue.db)
type Preview = { record: OutgoingTransferRecord; frames: string[] }
export function ShareDialog({target,onDone,returnFocusRef,repository=sharing}: {target: ShareTarget;onDone:()=>void;returnFocusRef:{readonly current:HTMLElement|null};repository?:ShareRepository}) {
  const [measured,setMeasured]=useState(()=>target.kind==='product_stock'&&!(target.lots.find(lot=>lot.id===target.selectedId)?.max??0))
  const [initialQuantities]=useState<Record<string,string>>(()=>target.kind==='recipe'?{}:Object.fromEntries(target.lots.map(lot=>[lot.id,target.kind==='cooked_batch'&&target.initialGroupPortions?String(target.initialGroupPortions[lot.id]??0):lot.id===target.selectedId?(target.kind==='cooked_batch'?String(target.initialPortions??1):initialShareAmount(measured?lot.maxQuantity??0:lot.max,measured)):'0'])))
  const [quantities,setQuantities]=useState(initialQuantities)
  const [compatible,setCompatible]=useState(false),[evidence,setEvidence]=useState<{blocked:string|null}>(),[formatChanged,setFormatChanged]=useState(false)
  const [preview,setPreview]=useState<Preview>(),[frame,setFrame]=useState(0),[ready,setReady]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState<MessageInput>(''),[shown,setShown]=useState(false)
  const locked=useRef(false),notify=useNotify(),autoId=useRef(crypto.randomUUID())
  const {locale,t}=useLocale()
  const lotLabel=(lot:ShareLotOption)=>shareLotLabel(lot,locale)
  const wholeUnit=target.kind==='product_stock'?shareUnitLabel(target,locale):''
  const displayDate=(date:string)=>formatCivilDate(locale,date,{weekday:'short',day:'numeric',month:'short'})
  const fmt=(value:number)=>formatNumber(locale,value,{maximumFractionDigits:3})
  const unitLabel=(unit:'g'|'ml'|'pcs')=>unit==='g'?t('recipe.unit.g'):unit==='ml'?t('recipe.unit.ml'):t('recipe.unit.pcs')
  const quantityText=(qty:number,unit:'g'|'ml'|'pcs')=>fmt(qty/1000)+' '+unitLabel(unit)
  const expiryText=(date:string|undefined)=>date?t('qr.expiry',{date:displayDate(date)}):t('qr.expiryUnknown')
  const today=useCurrentLocalDate(),hintId=useId()
  const availability=useLiveQuery(async():Promise<Record<string,Pick<ShareLotOption,'max'|'maxQuantity'|'expiresOn'>>|undefined>=>{
    if(target.kind==='recipe')return undefined
    if(target.kind==='cooked_batch')return repository.db.transaction('r',[repository.db.cookedBatches,repository.db.mealPlans],async()=>{
      const [batches,meals]=await Promise.all([repository.db.cookedBatches.bulkGet(target.lots.map(lot=>lot.id)),repository.db.mealPlans.toArray()])
      return Object.fromEntries(target.lots.map((lot,index)=>{
        const batch=batches[index]
        return [lot.id,{max:batch&&batch.cookedDate<=today&&(!batch.expiresOn||batch.expiresOn>=today)?Math.floor(freeCookedServings(batch,meals)):0,expiresOn:batch?.expiresOn}]
      }))
    })
    return repository.db.transaction('r',[repository.db.stockLots,repository.db.mealPlans,repository.db.products,repository.db.ingredients],async()=>{
      const [stock,meals,product]=await Promise.all([repository.db.stockLots.bulkGet(target.lots.map(lot=>lot.id)),repository.db.mealPlans.toArray(),repository.db.products.get(target.productId)])
      const ingredient=product?await repository.db.ingredients.get(product.ingredientId):undefined
      const {held}=directReservations(stock.filter(lot=>lot!==undefined),meals)
      let sameBasis=false
      if(product&&ingredient&&ingredient.baseUnit===target.baseUnit)try{sameBasis=oneStockUnit(product,ingredient)===target.baseQty}catch{/* a changed package basis is unavailable in whole-unit mode */}
      return Object.fromEntries(target.lots.map((option,index)=>{
        const lot=stock[index]
        const maxQuantity=lot&&product&&ingredient?.baseUnit===target.baseUnit&&lot.productId===target.productId&&lot.unit===target.baseUnit&&lot.state==='active'&&lot.purchasedOn<=today&&(!lot.openedOn||lot.openedOn<=today)&&(!lot.expiresOn||lot.expiresOn>=today)
          ?Math.max(0,lot.remainingQty-(held.get(lot.id)??0)):0
        return [option.id,{maxQuantity,max:sameBasis&&target.baseQty>0?Math.floor(maxQuantity/target.baseQty):0,expiresOn:lot?.expiresOn}]
      }))
    })
  },[repository,target,today])
  const waiting=target.kind!=='recipe'&&availability===undefined
  const lots=target.kind==='recipe'?[]:target.lots.map(lot=>({...lot,...availability?.[lot.id]}))
  const availabilityChanged=target.kind!=='recipe'&&lots.some(lot=>target.lots.some(original=>original.id===lot.id&&(lot.max!==original.max||lot.maxQuantity!==original.maxQuantity||lot.expiresOn!==original.expiresOn)))
  const draftDirty=target.kind!=='recipe'&&!preview&&target.lots.some(lot=>quantities[lot.id]!== (target.kind==='cooked_batch'?initialQuantities[lot.id]:lot.id===target.selectedId?initialShareAmount(measured?lot.maxQuantity??0:lot.max,measured):'0'))
  const parsed=(raw:string)=>parseShareAmount(raw,measured)
  const lotMax=(lot:ShareLotOption)=>measured?(lot.maxQuantity??0):lot.max
  const total=lots.reduce((sum,lot)=>sum+parsed(quantities[lot.id]??''),0)
  const valid=target.kind==='recipe'||(!waiting&&Number.isSafeInteger(total)&&total>0&&lots.every(lot=>parsed(quantities[lot.id]??'')>=0&&parsed(quantities[lot.id]??'')<=lotMax(lot)))
  function changeQuantity(id:string,raw:string){
    setQuantities(old=>({...old,[id]:raw}));setPreview(undefined);setReady(false);setError('')
  }
  function toggleMeasure(next:boolean){
    setMeasured(next);setQuantities(Object.fromEntries(lots.map(lot=>[lot.id,lot.id===('selectedId'in target?target.selectedId:'')?initialShareAmount(next?lot.maxQuantity??0:lot.max,next):'0'])))
    setPreview(undefined);setReady(false);setError('')
  }
  function choose():OutgoingSelection{
    if(target.kind==='recipe')return {kind:'recipe',recipeId:target.recipeId,...(compatible?{compatibleWithoutEvidence:true as const}:{})}
    const picked=lots.filter(lot=>parsed(quantities[lot.id]??'')>0)
    return target.kind==='cooked_batch'?{kind:'cooked_batch',lots:picked.map(lot=>({batchId:lot.id,portions:Number(quantities[lot.id])}))}
      :{kind:'product_stock',productId:target.productId,lots:picked.map(lot=>measured?{lotId:lot.id,quantity:parsed(quantities[lot.id]??'')}:{lotId:lot.id,units:Number(quantities[lot.id])})}
  }
  async function generate(selection:OutgoingSelection,id?:ReturnType<typeof crypto.randomUUID>){
    if(locked.current)return
    locked.current=true;setBusy(true);setError('');setPreview(undefined);setReady(false)
    try{
      const record=await trackAppOperation(()=>repository.prepare(selection,id))
      if(selection.kind==='recipe'&&!selection.compatibleWithoutEvidence&&record.envelope.kind==='recipe'){
        const intents=record.envelope.payload.recipe.ingredientIntents??[]
        setEvidence(intents.length?{blocked:recipeEvidenceLegacyBlockReason(intents)}:undefined)
      }
      const frames=await encodeTransfer(record.envelope,validateShareEnvelope)
      setPreview({record,frames});setFrame(0);setShown(true)
    }catch(cause){setError(shareFailureMessage(cause)??message('qr.generateFailed'))}
    finally{locked.current=false;setBusy(false)}
  }
  /** A mode change is an explicit new immutable transfer, not a revision to the
   * registered ID. The existing lock prevents racing generations; no old
   * canvas remains while preparing the new frame(s). */
  function changeRecipeCompatibility(next:boolean){
    if(target.kind!=='recipe'||!evidence||evidence.blocked||locked.current||next===compatible)return
    const id=crypto.randomUUID()
    autoId.current=id
    setCompatible(next);setFormatChanged(true)
    void generate({kind:'recipe',recipeId:target.recipeId,...(next?{compatibleWithoutEvidence:true as const}:{})},id)
  }
  // Share is an explicit action opening this dialog. A recipe copy has no
  // quantity or debit button; immediately render its immutable code.
  useEffect(()=>{
    if(target.kind==='recipe')void generate({kind:'recipe',recipeId:target.recipeId},autoId.current)
    // The target and request ID are fixed for this dialog instance.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[])
  async function commit(){
    if(!preview||!ready||!valid||locked.current||target.kind==='recipe')return
    locked.current=true;setBusy(true);setError('')
    try{await trackAppOperation(()=>repository.commitOutgoing(preview.record.id));notify(message('qr.debited'),'success');onDone()}
    catch(cause){const description=shareFailureMessage(cause)??message('qr.debitFailed');setError(description);notify(description,'error')}
    finally{locked.current=false;setBusy(false)}
  }
  function submit(event:FormEvent){event.preventDefault();if(valid&&!busy)void generate(choose())}
  return <EntityDialogShell testId="sharing.dialog.root" title={t('qr.shareTitle')} onCancel={onDone} returnFocusRef={returnFocusRef} dirtyOnClose={draftDirty} operation={{dirty:draftDirty,status:busy?'running':preview?'ready':'draft'}}>
    {close=><div className={styles.body}>
      <div className={styles.titleRow}>
        <strong>{shareTargetTitle(target,locale)}</strong>
        <InfoBadgePopover variant="question" label={t('qr.infoTitle')}>
          <p>{t('qr.privacy')}</p>
          {target.kind==='recipe'&&<p>{t('qr.copyHint')}</p>}
          {target.kind==='product_stock'&&<><p>{t('qr.noDebitUntilConfirm')}</p><p>{t('qr.stockVersionHint')}</p></>}
        </InfoBadgePopover>
      </div>
      {target.kind==='recipe'&&evidence&&<div className={styles.recipeCompatibility}>
        <small role="status">{compatible?t('qr.compatibleInfo'):evidence.blocked?t('qr.evidenceBlocked'):t('qr.evidenceVersionHint')}</small>
        {!evidence.blocked&&<label className={styles.measureToggle}><input data-testid="sharing.shareDialog.compatibleToggle" type="checkbox" aria-describedby={hintId} checked={compatible} disabled={busy} onChange={event=>changeRecipeCompatibility(event.target.checked)}/> {t('qr.compatibleToggle')}</label>}
        {!evidence.blocked&&<small id={hintId}>{t('qr.compatibleDetails')}</small>}
        {formatChanged&&shown&&<small>{t('qr.previousCodeValid')}</small>}
      </div>}
      {target.kind!=='recipe'&&<form noValidate onSubmit={submit} className={styles.form}>
        {target.kind==='product_stock'&&target.lots.some(lot=>lot.max>0)&&<label className={styles.measureToggle}><input data-testid="sharing.quantity.measured" type="checkbox" checked={measured} disabled={busy||waiting} onChange={event=>toggleMeasure(event.target.checked)}/> {target.baseUnit==='pcs'?t('qr.measurePcs'):target.baseUnit==='ml'?t('qr.measureMl'):t('qr.measureG')}</label>}
        {target.kind==='cooked_batch'&&<p>{t('qr.wholeServingsHint')} {t('qr.noDebitUntilConfirm')}</p>}
        {availabilityChanged&&<p role="status">{t(target.kind==='cooked_batch'?'qr.availabilityChanged':'qr.stockAvailabilityChanged')}</p>}
        {waiting&&<p role="status">{t(target.kind==='cooked_batch'?'qr.checkingServings':'qr.checkingStock')}</p>}
        {lots.map((lot,index)=>target.kind==='cooked_batch'?<div key={lot.id} className={styles.portionRow}>
          <strong>{lotLabel(lot)}</strong>
          <PortionStepper label={lotLabel(lot)} value={Number(quantities[lot.id]??'0')*1000} min={0} max={Math.max(0,lot.max)*1000} disabled={busy||waiting} valueTestId="share-portions" describedBy={hintId+'-'+index}
            onChange={next=>changeQuantity(lot.id,String(next/1000))}/>
          <small id={hintId+'-'+index}>{t('qr.availableWhole',{count:lot.max})} · {expiryText(lot.expiresOn)}</small>
          {Number(quantities[lot.id])>lot.max&&<p role="alert">{t('qr.overAvailable')}</p>}
        </div>:
        target.kind==='product_stock'&&<StockQuantitySlider key={lot.id} lot={lot} index={index} max={lotMax(lot)} measured={measured}
          unit={measured?unitLabel(target.baseUnit):wholeUnit} raw={quantities[lot.id]??'0'} disabled={busy||waiting}
          onChange={raw=>changeQuantity(lot.id,raw)}/>)}
        {valid&&<p>{t('qr.transferred',{quantity:measured&&target.kind==='product_stock'?quantityText(total,target.baseUnit):target.kind==='cooked_batch'?fmt(total)+' '+t('qr.servingShort'):fmt(total)+' '+wholeUnit+(Number.isSafeInteger(total*target.baseQty)?' · '+quantityText(total*target.baseQty,target.baseUnit):'')})}</p>}
        {shown&&!preview&&<p role="status">{t('qr.changedQr')}</p>}
        <Button data-testid="sharing.dialog.show" type="submit" variant="tonal" disabled={!valid||busy||Boolean(preview)}>{t('qr.show')}</Button>
      </form>}
      {busy&&!preview&&<p role="status">{t('qr.preparing')}</p>}
      {error&&<p role="alert">{renderMessage(t,error)}</p>}
      {target.kind==='recipe'&&!preview&&!busy&&<Button data-testid="sharing.shareDialog.retry" variant="tonal" onClick={()=>void generate(choose(),autoId.current)}>{t('qr.retry')}</Button>}
      {preview&&<div className={styles.preview}>
        <strong aria-live="polite">{t('qr.frame',{number:frame+1,total:preview.frames.length})}</strong>
        <QrCanvas key={preview.frames[frame]} frame={preview.frames[frame]!} label={t('qr.frame',{number:frame+1,total:preview.frames.length})} onReady={setReady}/>
        {preview.frames.length>1&&<div className={styles.actions}>
          <Button data-testid="sharing.shareDialog.back" variant="tonal" disabled={frame===0||busy} onClick={()=>{setReady(false);setFrame(frame-1)}}>{t('qr.back')}</Button>
          <Button data-testid="sharing.shareDialog.next" variant="tonal" disabled={frame===preview.frames.length-1||busy} onClick={()=>{setReady(false);setFrame(frame+1)}}>{t('qr.next')}</Button>
        </div>}
        {preview.frames.length>1&&<p>{t('qr.allParts')}</p>}
        {target.kind!=='recipe'&&<Button data-testid="sharing.shareDialog.regenerate" variant="text" disabled={busy||!valid} onClick={()=>void generate(choose())}>{t('qr.regenerate')}</Button>}
        {target.kind!=='recipe'&&<p>{t('qr.debitHint')}</p>}
      </div>}
      <div className={styles.actions}><Button data-testid="sharing.shareDialog.close" variant="secondary" disabled={busy} onClick={close}>{t('qr.close')}</Button>
        {target.kind!=='recipe'&&<Button data-testid="sharing.dialog.commit" disabled={!preview||!ready||!valid||busy} onClick={()=>void commit()}>{busy?t('qr.saving'):t('qr.shared')}</Button>}
      </div>
    </div>}
  </EntityDialogShell>
}

/** Native slider works in integer thousandths for measured stock, or whole
 * package counts. Exact editing remains beside the slider for tiny fractions. */
function StockQuantitySlider({lot,index,max,measured,unit,raw,disabled,onChange}:{
  lot:ShareLotOption;index:number;max:number;measured:boolean;unit:string;raw:string;disabled:boolean;onChange:(raw:string)=>void
}){
  const {locale,t}=useLocale(),label=shareLotLabel(lot,locale)
  const id=useId(),value=parseShareAmount(raw,measured),valid=Number.isSafeInteger(value)&&value>=0&&value<=max
  const position=Number.isSafeInteger(value)?Math.min(max,Math.max(0,value)):0
  const shown=(amount:number)=>formatNumber(locale,measured?amount/1000:amount,{maximumFractionDigits:3})+' '+unit
  return <div className={styles.quantityRow} role="group" aria-labelledby={id+'-title'}>
    <div className={styles.quantityHeader}>
      <strong id={id+'-title'}>{label}</strong>
      <Field label={unit} className={styles.exact}>
        <input data-testid="sharing.shareDialog.exactStockQuantity" aria-label={t('qr.exactStockQuantity',{label,unit,index:index+1})} inputMode={measured?'decimal':'numeric'} value={raw}
          aria-invalid={!valid||undefined} aria-describedby={id+'-hint'+(!valid?' '+id+'-error':'')} disabled={disabled}
          onChange={event=>onChange(event.target.value)}/>
      </Field>
    </div>
    <input data-testid="sharing.shareDialog.stockQuantity" className={styles.quantitySlider} type="range" min={0} max={max} step={1} value={position}
      aria-label={t('qr.stockQuantity',{label,index:index+1})} aria-valuetext={shown(position)} aria-describedby={id+'-hint'}
      disabled={disabled||max===0} onChange={event=>onChange(formatShareAmount(Number(event.target.value),measured))}/>
    <div className={styles.sliderHint} id={id+'-hint'}><span>0 {unit}</span><span>{t('qr.availableAmount',{quantity:shown(max)})}</span></div>
    <small>{lot.expiresOn?t('qr.expiry',{date:formatCivilDate(locale,lot.expiresOn,{weekday:'short',day:'numeric',month:'short'})}):t('qr.expiryUnknown')}</small>
    {!valid&&<small id={id+'-error'} role="alert" className={styles.quantityError}>{t('qr.validQuantity')}</small>}
  </div>
}
