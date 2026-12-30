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
import { amountInput, displayDate, quantityText } from '../planning/common'
import { QrCanvas } from './QrCanvas'
import styles from './ShareDialog.module.css'

export interface ShareLotOption {
  id: string; label: string; max: number; maxQuantity?: number; expiresOn?: string
}
export type ShareTarget =
  | { kind: 'recipe'; recipeId: string; title: string }
  | { kind: 'cooked_batch'; title: string; lots: ShareLotOption[]; selectedId: string; initialPortions?:number; initialGroupPortions?:Readonly<Record<string,number>> }
  | { kind: 'product_stock'; title: string; productId: string; lots: ShareLotOption[]; selectedId: string; unitLabel: string; baseQty: number; baseUnit: 'g'|'ml'|'pcs' }
export const sharing = new ShareRepository(catalogue.db)
type Preview = { record: OutgoingTransferRecord; frames: string[] }
const positiveWhole = (raw: string) => /^\d+$/.test(raw.trim()) && Number.isSafeInteger(Number(raw)) && Number(raw) >= 0
export function ShareDialog({target,onDone,returnFocusRef,repository=sharing}: {target: ShareTarget;onDone:()=>void;returnFocusRef:{readonly current:HTMLElement|null};repository?:ShareRepository}) {
  const [measured,setMeasured]=useState(()=>target.kind==='product_stock'&&!(target.lots.find(lot=>lot.id===target.selectedId)?.max??0))
  const [initialQuantities]=useState<Record<string,string>>(()=>target.kind==='recipe'?{}:Object.fromEntries(target.lots.map(lot=>[lot.id,target.kind==='cooked_batch'&&target.initialGroupPortions?String(target.initialGroupPortions[lot.id]??0):lot.id===target.selectedId&&(target.kind==='cooked_batch'||(measured?(lot.maxQuantity??0)>0:lot.max>=1))?(target.kind==='cooked_batch'?String(target.initialPortions??1):measured?'':'1'):'0'])))
  const [quantities,setQuantities]=useState(initialQuantities)
  const [preview,setPreview]=useState<Preview>(),[frame,setFrame]=useState(0),[ready,setReady]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(''),[shown,setShown]=useState(false)
  const locked=useRef(false),notify=useNotify(),autoId=useRef(crypto.randomUUID())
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
    }catch(cause){setError(cause instanceof Error?cause.message:'Не удалось сформировать QR.')}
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
    try{await trackAppOperation(()=>repository.commitOutgoing(preview.record.id));notify('Списано из ваших запасов.','success');onDone()}
    catch(cause){const message=cause instanceof Error?cause.message:'Не удалось списать запас.';setError(message);notify(message,'error')}
    finally{locked.current=false;setBusy(false)}
  }
  function submit(event:FormEvent){event.preventDefault();if(valid&&!busy)void generate(choose())}
  return <EntityDialogShell title="Поделиться через QR" onCancel={onDone} returnFocusRef={returnFocusRef} dirtyOnClose={draftDirty} operation={{dirty:draftDirty,status:busy?'running':preview?'ready':'draft'}}>
    {close=><div className={styles.body}>
      <div className={styles.titleRow}>
        <strong>{target.title}</strong>
        <InfoBadgePopover variant="question" label="О передаче через QR">
          <p>QR содержит передаваемые данные без интернета. Код не зашифрован и не подтверждает подлинность, безопасность еды или факт получения. Другой клиент может использовать показанный код даже после закрытия.</p>
          {target.kind==='recipe'&&<p>Передаётся копия. Исходный рецепт не удаляется.</p>}
        </InfoBadgePopover>
      </div>
      {target.kind!=='recipe'&&<form noValidate onSubmit={submit} className={styles.form}>
        {target.kind==='product_stock'&&target.lots.some(lot=>lot.max>0)&&<label><input type="checkbox" checked={measured} disabled={busy} onChange={event=>toggleMeasure(event.target.checked)}/> Передать в {target.baseUnit==='pcs'?'штуках':target.baseUnit==='ml'?'миллилитрах':'граммах'}</label>}
        <p>{measured?'Укажите количество ('+(target.kind==='product_stock'?quantityText(1000,target.baseUnit).replace(/^1\s*/, ''):'')+'). Для такого QR получателю нужна обновлённая версия приложения.':('Выберите целое количество '+(target.kind==='cooked_batch'?'порций':target.unitLabel)+'.')} До кнопки «Поделился» остаток не изменится.</p>
        {availabilityChanged&&<p role="status">Доступное количество изменилось. Проверьте выбранные порции перед передачей.</p>}
        {waiting&&<p role="status">Проверяем доступные порции…</p>}
        {lots.map((lot,index)=>target.kind==='cooked_batch'?<div key={lot.id} className={styles.portionRow}>
          <strong>{lot.label}</strong>
          <PortionStepper label={lot.label} value={Number(quantities[lot.id]??'0')*1000} min={0} max={Math.max(0,lot.max)*1000} disabled={busy||waiting} valueTestId="share-portions" describedBy={hintId+'-'+index}
            onChange={next=>{setQuantities(old=>({...old,[lot.id]:String(next/1000)}));setPreview(undefined);setReady(false);setError('')}}/>
          <small id={hintId+'-'+index}>Доступно целых: {lot.max}{lot.expiresOn?' · годен до '+displayDate(lot.expiresOn):' · срок не указан'}</small>
          {Number(quantities[lot.id])>lot.max&&<p role="alert">Выбрано больше доступного. Уменьшите количество.</p>}
        </div>:
        <Field key={lot.id} label={lot.label} hint={(measured&&target.kind==='product_stock'?'Доступно: '+quantityText(lotMax(lot),target.baseUnit):'Доступно целых: '+lot.max)+(lot.expiresOn?' · годен до '+displayDate(lot.expiresOn):' · срок не указан')} error={!(parsed(quantities[lot.id]??'')>=0&&parsed(quantities[lot.id]??'')<=lotMax(lot))?'Укажите допустимое количество':undefined}>
          <input inputMode={measured?'decimal':'numeric'} value={quantities[lot.id]??''} disabled={busy} onChange={event=>{setQuantities(old=>({...old,[lot.id]:event.target.value}));setPreview(undefined);setReady(false);setError('')}} />
        </Field>)}
        {valid&&<p>Передаётся: {measured&&target.kind==='product_stock'?quantityText(total,target.baseUnit):total+' '+(target.kind==='cooked_batch'?'порц.':target.unitLabel)+(target.kind==='product_stock'&&Number.isSafeInteger(total*target.baseQty)?' · '+quantityText(total*target.baseQty,target.baseUnit):'')}</p>}
        {shown&&!preview&&<p role="status">Количество изменено. Ранее показанный QR всё ещё может быть действителен. Новый QR получит новый идентификатор.</p>}
        <Button type="submit" variant="tonal" disabled={!valid||busy||Boolean(preview)}>Показать QR</Button>
      </form>}
      {busy&&!preview&&<p role="status">Готовим снимок передачи…</p>}
      {error&&<p role="alert">{error}</p>}
      {target.kind==='recipe'&&!preview&&!busy&&<Button variant="tonal" onClick={()=>void generate(choose(),autoId.current)}>Повторить</Button>}
      {preview&&<div className={styles.preview}>
        <strong aria-live="polite">QR {frame+1} из {preview.frames.length}</strong>
        <QrCanvas key={preview.frames[frame]} frame={preview.frames[frame]!} label={'QR '+(frame+1)+' из '+preview.frames.length} onReady={setReady}/>
        {preview.frames.length>1&&<div className={styles.actions}>
          <Button variant="tonal" disabled={frame===0||busy} onClick={()=>{setReady(false);setFrame(frame-1)}}>Назад</Button>
          <Button variant="tonal" disabled={frame===preview.frames.length-1||busy} onClick={()=>{setReady(false);setFrame(frame+1)}}>Далее</Button>
        </div>}
        {preview.frames.length>1&&<p>Покажите получателю все части QR. Порядок сканирования не важен.</p>}
        {target.kind!=='recipe'&&<Button variant="text" disabled={busy||!valid} onClick={()=>void generate(choose())}>Сформировать новый QR (старый не отзывается)</Button>}
        {target.kind!=='recipe'&&<p>После передачи нажмите «Поделился» для локального списания показанного количества. Приложение не может проверить, получил ли его другой человек.</p>}
      </div>}
      <div className={styles.actions}><Button variant="secondary" disabled={busy} onClick={close}>Закрыть</Button>
        {target.kind!=='recipe'&&<Button disabled={!preview||!ready||!valid||busy} onClick={()=>void commit()}>{busy?'Сохранение…':'Поделился'}</Button>}
      </div>
    </div>}
  </EntityDialogShell>
}
