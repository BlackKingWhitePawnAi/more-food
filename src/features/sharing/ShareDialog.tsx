import { useEffect, useId, useRef, useState } from 'react'
import {useLiveQuery} from 'dexie-react-hooks'
import {freeCookedServings} from '../../infrastructure/sharing/snapshots'
import {useCurrentLocalDate} from '../planning/common'
import {PortionStepper} from '../../ui/PortionStepper'
import type { FormEvent } from 'react'
import { trackAppOperation } from '../../app/updateGuard'
import { catalogue } from '../../infrastructure/catalogue/repository'
import { ShareRepository } from '../../infrastructure/sharing/repository'
import type { OutgoingSelection, OutgoingTransferRecord } from '../../infrastructure/sharing/records'
import { encodeTransfer } from '../../domain/sharing/codec'
import { validateShareEnvelope } from '../../domain/sharing/schema'
import { Button, Field } from '../../ui/components'
import { EntityDialogShell } from '../../ui/EntityDialogShell'
import { InfoBadgePopover } from '../../ui/InfoBadgePopover'
import { useNotify } from '../../ui/notify'
import { amountInput } from '../planning/common'
import { useLocale } from '../../i18n/react'
import {shareFailureMessage} from '../../i18n/shareFailure'
import { message, renderMessage, type MessageInput } from '../../i18n/message'
import { formatCivilDate, formatNumber } from '../../i18n/translate'
import {shareLotLabel,shareTargetTitle,shareUnitLabel,type ShareLotPresentation} from './sharePresentation'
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
const positiveWhole = (raw: string) => /^\d+$/.test(raw.trim()) && Number.isSafeInteger(Number(raw)) && Number(raw) >= 0
export function ShareDialog({target,onDone,returnFocusRef,repository=sharing}: {target: ShareTarget;onDone:()=>void;returnFocusRef:{readonly current:HTMLElement|null};repository?:ShareRepository}) {
  const [measured,setMeasured]=useState(()=>target.kind==='product_stock'&&!(target.lots.find(lot=>lot.id===target.selectedId)?.max??0))
  const [initialQuantities]=useState<Record<string,string>>(()=>target.kind==='recipe'?{}:Object.fromEntries(target.lots.map(lot=>[lot.id,target.kind==='cooked_batch'&&target.initialGroupPortions?String(target.initialGroupPortions[lot.id]??0):lot.id===target.selectedId&&(target.kind==='cooked_batch'||(measured?(lot.maxQuantity??0)>0:lot.max>=1))?(target.kind==='cooked_batch'?String(target.initialPortions??1):measured?'':'1'):'0'])))
  const [quantities,setQuantities]=useState(initialQuantities)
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
  const availability=useLiveQuery(async()=>{
    if(target.kind!=='cooked_batch')return undefined
    return repository.db.transaction('r',[repository.db.cookedBatches,repository.db.mealPlans],async()=>{
      const [batches,meals]=await Promise.all([repository.db.cookedBatches.bulkGet(target.lots.map(lot=>lot.id)),repository.db.mealPlans.toArray()])
      return Object.fromEntries(target.lots.map((lot,index)=>{
        const batch=batches[index]
        return [lot.id,{max:batch&&batch.cookedDate<=today&&(!batch.expiresOn||batch.expiresOn>=today)?Math.floor(freeCookedServings(batch,meals)):0,expiresOn:batch?.expiresOn}]
      }))
    })
  },[repository,target,today])
  const waiting=target.kind==='cooked_batch'&&availability===undefined
  const lots=target.kind==='recipe'?[]:target.kind==='cooked_batch'?target.lots.map(lot=>({...lot,...availability?.[lot.id]})):target.lots
  const availabilityChanged=target.kind==='cooked_batch'&&lots.some(lot=>target.lots.some(original=>original.id===lot.id&&(lot.max!==original.max||lot.expiresOn!==original.expiresOn)))
  const draftDirty=target.kind!=='recipe'&&!preview&&lots.some(lot=>quantities[lot.id]!== (target.kind==='cooked_batch'?initialQuantities[lot.id]:lot.id===target.selectedId&&(measured?(lot.maxQuantity??0)>0:lot.max>=1)?(measured?'':'1'):'0'))
  const parsed=(raw:string)=>{if(!measured)return positiveWhole(raw)?Number(raw):NaN;try{return raw.trim()?amountInput(raw):NaN}catch{return NaN}}
  const lotMax=(lot:ShareLotOption)=>measured?(lot.maxQuantity??0):lot.max
  const total=lots.reduce((sum,lot)=>sum+parsed(quantities[lot.id]??''),0)
  const valid=target.kind==='recipe'||(!waiting&&Number.isSafeInteger(total)&&total>0&&lots.every(lot=>parsed(quantities[lot.id]??'')>=0&&parsed(quantities[lot.id]??'')<=lotMax(lot)))
  function toggleMeasure(next:boolean){
    setMeasured(next);setQuantities(Object.fromEntries(lots.map(lot=>[lot.id,lot.id===('selectedId'in target?target.selectedId:'')?(next?'':lot.max?'1':'0'):'0'])))
    setPreview(undefined);setReady(false);setError('')
  }
  function choose():OutgoingSelection{
    if(target.kind==='recipe')return {kind:'recipe',recipeId:target.recipeId}
    const picked=lots.filter(lot=>parsed(quantities[lot.id]??'')>0)
    return target.kind==='cooked_batch'?{kind:'cooked_batch',lots:picked.map(lot=>({batchId:lot.id,portions:Number(quantities[lot.id])}))}
      :{kind:'product_stock',productId:target.productId,lots:picked.map(lot=>measured?{lotId:lot.id,quantity:parsed(quantities[lot.id]??'')}:{lotId:lot.id,units:Number(quantities[lot.id])})}
  }
  async function generate(selection:OutgoingSelection,id?:ReturnType<typeof crypto.randomUUID>){
    if(locked.current)return
    locked.current=true;setBusy(true);setError('');setPreview(undefined);setReady(false)
    try{
      const record=await trackAppOperation(()=>repository.prepare(selection,id))
      const frames=await encodeTransfer(record.envelope,validateShareEnvelope)
      setPreview({record,frames});setFrame(0);setShown(true)
    }catch(cause){setError(shareFailureMessage(cause)??(cause instanceof Error?cause.message:message('qr.generateFailed')))}
    finally{locked.current=false;setBusy(false)}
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
    catch(cause){const description=shareFailureMessage(cause)??(cause instanceof Error?cause.message:message('qr.debitFailed'));setError(description);notify(description,'error')}
    finally{locked.current=false;setBusy(false)}
  }
  function submit(event:FormEvent){event.preventDefault();if(valid&&!busy)void generate(choose())}
  return <EntityDialogShell title={t('qr.shareTitle')} onCancel={onDone} returnFocusRef={returnFocusRef} dirtyOnClose={draftDirty} operation={{dirty:draftDirty,status:busy?'running':preview?'ready':'draft'}}>
    {close=><div className={styles.body}>
      <div className={styles.titleRow}>
        <strong>{shareTargetTitle(target,locale)}</strong>
        <InfoBadgePopover variant="question" label={t('qr.infoTitle')}>
          <p>{t('qr.privacy')}</p>
          {target.kind==='recipe'&&<p>{t('qr.copyHint')}</p>}
        </InfoBadgePopover>
      </div>
      {target.kind!=='recipe'&&<form noValidate onSubmit={submit} className={styles.form}>
        {target.kind==='product_stock'&&target.lots.some(lot=>lot.max>0)&&<label><input type="checkbox" checked={measured} disabled={busy} onChange={event=>toggleMeasure(event.target.checked)}/> {target.baseUnit==='pcs'?t('qr.measurePcs'):target.baseUnit==='ml'?t('qr.measureMl'):t('qr.measureG')}</label>}
        <p>{measured&&target.kind==='product_stock'?t('qr.measuredHint',{unit:unitLabel(target.baseUnit)}):target.kind==='cooked_batch'?t('qr.wholeServingsHint'):t('qr.wholeQuantityHint',{unit:wholeUnit})} {t('qr.noDebitUntilConfirm')}</p>
        {availabilityChanged&&<p role="status">{t('qr.availabilityChanged')}</p>}
        {waiting&&<p role="status">{t('qr.checkingServings')}</p>}
        {lots.map((lot,index)=>target.kind==='cooked_batch'?<div key={lot.id} className={styles.portionRow}>
          <strong>{lotLabel(lot)}</strong>
          <PortionStepper label={lotLabel(lot)} value={Number(quantities[lot.id]??'0')*1000} min={0} max={Math.max(0,lot.max)*1000} disabled={busy||waiting} valueTestId="share-portions" describedBy={hintId+'-'+index}
            onChange={next=>{setQuantities(old=>({...old,[lot.id]:String(next/1000)}));setPreview(undefined);setReady(false);setError('')}}/>
          <small id={hintId+'-'+index}>{t('qr.availableWhole',{count:lot.max})} · {expiryText(lot.expiresOn)}</small>
          {Number(quantities[lot.id])>lot.max&&<p role="alert">{t('qr.overAvailable')}</p>}
        </div>:
        <Field key={lot.id} label={lotLabel(lot)} hint={(measured&&target.kind==='product_stock'?t('qr.availableAmount',{quantity:quantityText(lotMax(lot),target.baseUnit)}):t('qr.availableWhole',{count:lot.max}))+' · '+expiryText(lot.expiresOn)} error={!(parsed(quantities[lot.id]??'')>=0&&parsed(quantities[lot.id]??'')<=lotMax(lot))?t('qr.validQuantity'):undefined}>
          <input inputMode={measured?'decimal':'numeric'} value={quantities[lot.id]??''} disabled={busy} onChange={event=>{setQuantities(old=>({...old,[lot.id]:event.target.value}));setPreview(undefined);setReady(false);setError('')}} />
        </Field>)}
        {valid&&<p>{t('qr.transferred',{quantity:measured&&target.kind==='product_stock'?quantityText(total,target.baseUnit):target.kind==='cooked_batch'?fmt(total)+' '+t('qr.servingShort'):fmt(total)+' '+wholeUnit+(Number.isSafeInteger(total*target.baseQty)?' · '+quantityText(total*target.baseQty,target.baseUnit):'')})}</p>}
        {shown&&!preview&&<p role="status">{t('qr.changedQr')}</p>}
        <Button type="submit" variant="tonal" disabled={!valid||busy||Boolean(preview)}>{t('qr.show')}</Button>
      </form>}
      {busy&&!preview&&<p role="status">{t('qr.preparing')}</p>}
      {error&&<p role="alert">{renderMessage(t,error)}</p>}
      {target.kind==='recipe'&&!preview&&!busy&&<Button variant="tonal" onClick={()=>void generate(choose(),autoId.current)}>{t('qr.retry')}</Button>}
      {preview&&<div className={styles.preview}>
        <strong aria-live="polite">{t('qr.frame',{number:frame+1,total:preview.frames.length})}</strong>
        <QrCanvas key={preview.frames[frame]} frame={preview.frames[frame]!} label={t('qr.frame',{number:frame+1,total:preview.frames.length})} onReady={setReady}/>
        {preview.frames.length>1&&<div className={styles.actions}>
          <Button variant="tonal" disabled={frame===0||busy} onClick={()=>{setReady(false);setFrame(frame-1)}}>{t('qr.back')}</Button>
          <Button variant="tonal" disabled={frame===preview.frames.length-1||busy} onClick={()=>{setReady(false);setFrame(frame+1)}}>{t('qr.next')}</Button>
        </div>}
        {preview.frames.length>1&&<p>{t('qr.allParts')}</p>}
        {target.kind!=='recipe'&&<Button variant="text" disabled={busy||!valid} onClick={()=>void generate(choose())}>{t('qr.regenerate')}</Button>}
        {target.kind!=='recipe'&&<p>{t('qr.debitHint')}</p>}
      </div>}
      <div className={styles.actions}><Button variant="secondary" disabled={busy} onClick={close}>{t('qr.close')}</Button>
        {target.kind!=='recipe'&&<Button disabled={!preview||!ready||!valid||busy} onClick={()=>void commit()}>{busy?t('qr.saving'):t('qr.shared')}</Button>}
      </div>
    </div>}
  </EntityDialogShell>
}
