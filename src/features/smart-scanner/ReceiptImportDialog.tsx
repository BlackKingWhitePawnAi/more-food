import type {DiagnosticTrace} from '../../infrastructure/diagnostics/journal'
import { FloatingLabel } from '../../ui/FloatingLabel'
import { useEffect,useEffectEvent,useMemo, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { fiscalReceiptId, type FiscalIdentity } from '../../domain/receipt/fiscal'
import { createReceiptAlias, matchReceiptItem, receiptLineSignature } from '../../domain/receipt/matcher'
import { decimalInteger } from '../../domain/receipt/numbers'
import { parseReceiptText, receiptFingerprint, receiptLineId } from '../../domain/receipt/parser'
import {parseReceiptJson,RECEIPT_JSON_EXAMPLE,MAX_RECEIPT_JSON_BYTES} from '../../domain/receipt/json'
import {receiptProviderConfig} from '../../domain/receipt/provider'
import type { NormalizedReceipt, ReceiptItem } from '../../domain/receipt/types'
import { convertQuantity } from '../../domain/quantities'
import { catalogue } from '../../infrastructure/catalogue/repository'
import { initialTransform, prepareLabelFrame } from '../../infrastructure/ocr/image-preparation'
import {normalizeReceiptImage} from '../../infrastructure/ocr/receipt-image'
import {readOcrLanguagePreference} from '../label-ocr/ocrLanguagePreference'
import { receiptRepository } from '../../infrastructure/planning/receiptRepository'
import { EntityDialogShell } from '../../ui/EntityDialogShell'
import { SearchSelect } from '../../ui/SearchSelect'
import { Button, ExpansionItem, IconButton } from '../../ui/components'
import { useNotify } from '../../ui/notify'
import {useQuestion} from '../../ui/QuestionDialog'
import {ImageCropDialog} from '../../ui/ImageCropDialog'
import { ProductFormDialog } from '../catalogue/CatalogueScreen'
import { unitLabel, useAction, useCurrentLocalDate } from '../planning/common'
import styles from '../planning/Planning.module.css'
import receiptStyles from './ReceiptImportDialog.module.css'
import {nextRecognitionProgress,type RecognitionProgress} from '../label-ocr/recognitionProgress'

const units = ['g','kg','ml','l','pcs','pack'] as const
type Row = {
  enabled?: boolean; productId?: string; name?: string; quantity?: string; unit?: string; alias?: boolean;
  food?: boolean
}
const symbols: Record<typeof units[number], string> = {g:'г',kg:'кг',ml:'мл',l:'л',pcs:'шт. товара',pack:'упак.'}
const emptyReceipt = (fiscal?: FiscalIdentity): NormalizedReceipt => ({
  id:fiscal ? fiscalReceiptId(fiscal) : '', fiscal:fiscal ?? null, merchant:null, inn:null, date:fiscal?.date ?? null,
  totalMinor:fiscal?.totalMinor ?? null, operation:fiscal?.operation ?? 'unknown', items:[], warnings:[], provenance:'manual',
})
function money(minor: number) {
  return new Intl.NumberFormat('ru-RU',{style:'currency',currency:'RUB'}).format(minor/100)
}
export function ReceiptImportDialog({ fiscal, onClose,diagnosticTrace,onImported,onCancelled }: { fiscal?: FiscalIdentity; onClose: () => void; diagnosticTrace?:DiagnosticTrace; onImported?:()=>void; onCancelled?:()=>void }) {
  const today=useCurrentLocalDate(), action=useAction(), notify=useNotify(),ask=useQuestion()
  const products=useLiveQuery(()=>catalogue.products(),[],[])
  const ingredients=useLiveQuery(()=>catalogue.ingredients(),[],[])
  const aliases=useLiveQuery(()=>receiptRepository.aliases(),[],[])
  const [receipt,setReceipt]=useState(()=>emptyReceipt(fiscal))
  const [date,setDate]=useState(fiscal?.date ?? today)
  const [rows,setRows]=useState<Record<string,Row>>({})
  const [removedIds,setRemovedIds]=useState<string[]>([])
  const [text,setText]=useState(''),[parsedText,setParsedText]=useState(''),[json,setJson]=useState(''),[parsedJson,setParsedJson]=useState('')
  const [unknownSale,setUnknownSale]=useState(false),[summaryChecked,setSummaryChecked]=useState(false)
  const [ocr,setOcr]=useState(false)
  type CropQueue={files:File[];index:number;selected:File[];generation:number}
  const [cropQueue,setCropQueue]=useState<CropQueue>()
  const activeCrop=useRef<CropQueue|undefined>(undefined)
  const [progress,setProgress]=useState<RecognitionProgress>()
  const [overlap,setOverlap]=useState(false)
  const [saved,setSaved]=useState(false)
  const [createItem,setCreateItem]=useState<ReceiptItem>()
  const [mutation,setMutation]=useState(false),mutationLock=useRef(false)
  const [suspended,setSuspended]=useState(false)
  const [sourceError,setSourceError]=useState('')
  const attemptedText=useRef(-1),pendingText=useRef(false)
  function beginMutation(){if(mutationLock.current)return false;mutationLock.current=true;setMutation(true);return true}
  function endMutation(){mutationLock.current=false;setMutation(false)}
  const activeRun=useRef<AbortController | null>(null),fileGeneration=useRef(0),chooserGeneration=useRef(-1)
  const fileInput=useRef<HTMLInputElement>(null),jsonInput=useRef<HTMLInputElement>(null)
  const sourceInput=useRef<HTMLTextAreaElement>(null),screen=useRef<HTMLDivElement>(null),pastePending=useRef(false)
  useEffect(()=>()=>{activeRun.current?.abort();activeRun.current=null;activeCrop.current=undefined;fileGeneration.current++},[])
  useEffect(()=>{
    const dialog=screen.current?.closest('dialog')
    if(!dialog)return
    const observer=new MutationObserver(()=>{
      setSuspended(!dialog.open)
      if(!dialog.open&&activeCrop.current){activeCrop.current=undefined;setCropQueue(undefined);fileGeneration.current++}
    })
    observer.observe(dialog,{attributes:true,attributeFilter:['open']})
    return ()=>observer.disconnect()
  },[])
  const supported=receipt.operation==='sale'||receipt.operation==='unknown'
  const productOptions=products.map(product=>({value:product.id,label:[product.name,product.brand].filter(Boolean).join(' · '),keywords:[product.gtin14??'']}))
  const match=useMemo(()=>new Map(receipt.items.map(item=>[item.id,matchReceiptItem(
    {...item,rawName:rows[item.id]?.name??item.rawName},receipt,products,aliases,ingredients)])),
    [receipt,products,aliases,ingredients,rows])
  const receiptId=receipt.id||receiptFingerprint(date+'\n'+receipt.items.map(item=>{
    const row=rows[item.id]
    return [row?.name??item.rawName,row?.quantity??item.quantity,row?.unit??item.unit].join('|')
  }).join('\n'))
  const imported=useLiveQuery(()=>receiptRepository.importedLines(receiptId),[receiptId],[])
  const already=new Set(imported.map(record=>record.itemId))
  const visibleItems=receipt.items.filter(item=>!removedIds.includes(item.id))
  const dirty=Boolean(text.trim()||json.trim()||receipt.items.length||ocr||sourceError||cropQueue)
  const staleText=text!==parsedText
  const staleJson=json!==parsedJson
  const unresolvedSource=staleText||staleJson||Boolean(sourceError)
  const busy=ocr||action.busy||mutation||Boolean(cropQueue)
  const summaryMismatch=receipt.warnings.some(w=>/отличается от.*QR/.test(w))
  function update(itemId:string,change:Row) {
    setSaved(false)
    setOverlap(false)
    setRows(previous=>({...previous,[itemId]:{...previous[itemId],...change}}))
  }

  function replaceReceipt(next:NormalizedReceipt){
    fileGeneration.current++;pendingText.current=false
    setReceipt(next);setRows({});setRemovedIds([]);setSaved(false);setOverlap(false);setUnknownSale(false);setSummaryChecked(false)
    setSourceError('')
    if(next.date)setDate(next.date)
  }
  async function confirmReplace(){return !receipt.items.length||await ask({title:'Заменить позиции чека?',message:'Несохранённые исправления будут потеряны.',confirmLabel:'Заменить позиции',cancelLabel:'Оставить прежние'})}
  function parseText(value:string, provenance:'text'|'ocr') {
    if(!value.trim())throw new Error('Текст чека пуст.')
    const next=parseReceiptText(value,{fiscal,provenance})
    if(!next.items.length)throw new Error('В тексте нет позиций чека.')
    return next
  }
  function acceptText(value:string,next:NormalizedReceipt){
    replaceReceipt(next);setText(value);setParsedText(value);setJson('');setParsedJson('')
  }
  function restoreSource(){
    if(mutationLock.current||activeRun.current||action.busy)return
    fileGeneration.current++;pendingText.current=false;setText(parsedText);setJson(parsedJson);setSourceError('')
  }
  function reportSourceError(error:unknown,fallback:string){
    const message=error instanceof Error?error.message:fallback
    setSourceError(message);notify(message,'error')
  }
  // Only an actual edit/paste triggers parsing. A changed source with reviewed
  // rows or deleted candidates needs consent; the prior draft stays intact.
  const autoParse=useEffectEvent(async(value:string,generation:number)=>{
    if(generation!==fileGeneration.current||activeCrop.current||ocr||action.busy||suspended||value===parsedText||!pendingText.current||attemptedText.current===generation||!screen.current?.closest('dialog')?.open||!beginMutation())return
    attemptedText.current=generation;pendingText.current=false
    try{
      const next=parseText(value,'text')
      if(receipt.items.length&&!await confirmReplace())return
      if(generation===fileGeneration.current&&!activeRun.current)acceptText(value,next)
    }catch(error){reportSourceError(error,'Проверьте текст чека.')}
    finally{endMutation()}
  })
  useEffect(()=>{
    if(busy||suspended||text===parsedText)return
    const generation=fileGeneration.current,delay=pastePending.current?0:300
    pastePending.current=false
    const timer=window.setTimeout(()=>void autoParse(text,generation),delay)
    return ()=>window.clearTimeout(timer)
  },[text,parsedText,busy,suspended])

  async function removeItem(item:ReceiptItem){
    if(busy||already.has(item.id)||!beginMutation())return
    try{
      if(!await ask({title:'Удалить позицию чека?',message:'Позиция исчезнет из черновика, исходный чек сохранится.',confirmLabel:'Удалить',cancelLabel:'Оставить'}))return
      setRemovedIds(previous=>previous.includes(item.id)?previous:[...previous,item.id])
      update(item.id,{enabled:false})
      requestAnimationFrame(()=>{
        const next=screen.current?.querySelector<HTMLInputElement>('[data-receipt-row] input[type=checkbox]:not(:disabled)')
        ;(next??sourceInput.current)?.focus({preventScroll:true})
      })
    }finally{endMutation()}
  }

  async function acceptJson(value:string,generation:number){
    setJson(value)
    const next=parseReceiptJson(value,fiscal)
    if(!await confirmReplace()||generation!==fileGeneration.current)return
    replaceReceipt(next);setParsedJson(value);setText('');setParsedText('')
  }
  async function parseJson(value:string){
    if(busy||!beginMutation())return
    const generation=++fileGeneration.current;pendingText.current=false
    try{await acceptJson(value,generation)}
    catch(error){reportSourceError(error,'Проверьте JSON чека.')}
    finally{endMutation()}
  }
  async function readJson(file?:File){
    if(!file||busy||!beginMutation())return
    const generation=++fileGeneration.current;pendingText.current=false
    setSourceError('Новый JSON-файл ещё не подтверждён.')
    try{if(file.size>MAX_RECEIPT_JSON_BYTES)throw new Error('JSON чека больше 2 МиБ.');const bytes=await file.arrayBuffer()
      if(generation===fileGeneration.current)await acceptJson(new TextDecoder('utf-8',{fatal:true}).decode(bytes),generation)}
    catch(error){if(generation===fileGeneration.current)reportSourceError(error,'Не удалось прочитать JSON.')}
    finally{endMutation()}
  }

  function addItem() {
    const id=receiptLineId(receipt.items.length)
    const item:ReceiptItem={id,rawName:'',rawText:'',gtin14:null,quantity:null,unit:null,priceMinor:null,
      lineTotalMinor:null,kind:'item',provenance:'manual'}
    setReceipt(previous=>({...previous,items:[...previous.items,item]}))
    update(id,{enabled:true})
  }

  async function recognize(files:File[],generation:number) {
    // The last crop selection has already acquired the mutation lock. Keep it
    // through confirmation, and only hand off to the OCR run for this source.
    const abort=new AbortController()
    try{
      if(generation!==fileGeneration.current||!screen.current?.closest('dialog')?.open||!await confirmReplace()||generation!==fileGeneration.current||!screen.current?.closest('dialog')?.open)return
      activeRun.current=abort
    }finally{endMutation()}
    setOcr(true)
    setProgress({label:'Подготовка фото чека…'})
    try {
      const { recognizeLabelImages, runLabelRecognitionTask }=await import('../../infrastructure/ocr/recognition')
      const result=await runLabelRecognitionTask(async()=>{
        const frames:Blob[]=[]
        for (const file of files) {
          const frame=await prepareLabelFrame(file,initialTransform())
          if (abort.signal.aborted) return []
          const normalized=await normalizeReceiptImage(frame.blob)
          if(abort.signal.aborted)return []
          frames.push(normalized)
        }
        if(abort.signal.aborted)return []
        setProgress({label:'Подготовка к распознаванию чека…'})
        return recognizeLabelImages(frames,message=>{
          if(activeRun.current===abort&&!abort.signal.aborted)setProgress(previous=>nextRecognitionProgress(previous??{label:'Подготовка к распознаванию чека…'},message,files.length))
        },abort.signal,readOcrLanguagePreference())
      },{trace:diagnosticTrace,signal:abort.signal,engine:'tesseract'})
      if (abort.signal.aborted||generation!==fileGeneration.current) return
      const recognized=result.filter(value=>value.trim()).join('\n')
      if (!recognized) throw new Error('Текст чека не распознан. Попробуйте новый кадр или введите позиции.')
      acceptText(recognized,parseText(recognized,'ocr'))
      setProgress(undefined)
    } catch (error) {
      if (!abort.signal.aborted) reportSourceError(error,'Распознавание недоступно.')
      if(activeRun.current===abort)setProgress(undefined)
    } finally {
      if(activeRun.current===abort){activeRun.current=null;setOcr(false);setProgress(undefined)}
    }
  }

  function save() {
    if(busy||mutationLock.current||activeCrop.current||activeRun.current||unresolvedSource)return
    const selected=visibleItems.filter(item=>rows[item.id]?.enabled&&!already.has(item.id))
    if (!selected.length) { action.fail('Выберите позиции для покупки.'); return }
    void action.run(async()=>{
      if(unresolvedSource)throw new Error('Источник чека изменён. Проверьте его заново.')
      if(summaryMismatch&&!summaryChecked)throw new Error('Сверьте расхождение итоговых реквизитов с QR.')
      if(receipt.operation==='unknown'&&!unknownSale)throw new Error('Подтвердите, что это чек продажи.')
      if (!supported) throw new Error('Эта операция не добавляет товары в запасы.')
      const reviewed = new Map<string,ReceiptItem>()
      const lines=selected.map(item=>{
        const row=rows[item.id]!
        const product=products.find(entry=>entry.id===(row.productId??match.get(item.id)?.productId))
        const ingredient=ingredients.find(entry=>entry.id===product?.ingredientId)
        const name=(row.name??item.rawName).trim()
        if (!product||!ingredient||!name) throw new Error('Укажите название и товар для каждой выбранной позиции.')
        const sourceUnit=row.unit??(product.purchaseMode==='packaged'&&item.unit==='pcs'?null:item.unit)
        const rawQuantity=decimalInteger((row.quantity??String(item.quantity??'')).trim(),3)
        if (!rawQuantity||!sourceUnit||!units.some(unit=>unit===sourceUnit)) throw new Error('Проверьте количество и единицу позиции «'+name+'».')
        let milli=rawQuantity
        let fromUnit:'g'|'ml'|'pcs'
        if (sourceUnit==='pack') {
          if (product.purchaseMode!=='packaged'||!product.packageQty) throw new Error('У товара «'+name+'» не указана фасовка.')
          const scaled=BigInt(rawQuantity)*BigInt(product.packageQty)
          if (scaled%1000n||scaled/1000n>BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('Уточните количество упаковок позиции «'+name+'».')
          milli=Number(scaled/1000n)
          fromUnit=product.packageUnit
        } else {
          if (sourceUnit==='kg'||sourceUnit==='l') milli*=1000
          if(!Number.isSafeInteger(milli)||milli<=0)throw new Error('Количество «'+name+'» слишком велико.')
          fromUnit=sourceUnit==='kg'?'g':sourceUnit==='l'?'ml':sourceUnit as 'g'|'ml'|'pcs'
        }
        const converted=convertQuantity({milli,unit:fromUnit},ingredient.baseUnit,ingredient)
        if (!converted.ok) throw new Error('Укажите количество «'+name+'» в единице '+unitLabel(ingredient.baseUnit)+'.')
        const reviewedItem:ReceiptItem={...item,rawName:name,rawText:item.rawText||name,
          kind:row.food?'item':item.kind}
        reviewed.set(item.id,reviewedItem)
        const alias=row.alias?createReceiptAlias(reviewedItem,receipt,product):null
        return {itemId:item.id,productId:product.id,quantity:converted.value.milli,unit:ingredient.baseUnit,
          ...(item.rawName.trim()?{sourceItem:item}:{}),...(alias?{alias}:{})}
      })
      if (!overlap && (await receiptRepository.possibleOverlaps(date,lines.map(line=>line.productId),receiptId)).length) {
        throw new Error('По этой дате уже есть покупка одного из товаров. Сверьте журнал и отметьте подтверждение, если это другой приход.')
      }
      await receiptRepository.import({
        receipt:{...receipt,id:receiptId,items:receipt.items.map(item=>reviewed.get(item.id)??item)},
        sourceItems:receipt.items.map(item=>item.rawName.trim()?item:reviewed.get(item.id)??item),
        purchasedOn:date,lines,acceptPossibleOverlap:overlap,acceptUnknownSale:unknownSale,
      },diagnosticTrace)
      onImported?.()
      setReceipt(previous=>({...previous,id:receiptId,items:previous.items.map(item=>
        item.rawName.trim()?item:reviewed.get(item.id)??item)}))
      setSaved(true)
      setRows(previous=>Object.fromEntries(Object.entries(previous).map(([id,row])=>[id,{...row,enabled:false}])))
    },'Выбранные позиции добавлены в покупки.')
  }

  return <EntityDialogShell title="Импорт чека" onCancel={()=>{if(!saved)onCancelled?.();onClose()}}
    dirtyOnClose={()=>!(saved&&!unresolvedSource&&visibleItems.every(item=>already.has(item.id)||item.kind==='excluded')||!dirty)}
    operation={{status:action.busy||ocr?'running':'draft',progress:ocr?progress?.fraction:undefined}}>
    {close=><div ref={screen} className={styles.screen} aria-busy={ocr||action.busy}>
      {fiscal&&<section aria-label="Реквизиты чека">
        <p>Дата чека {fiscal.date} · {money(fiscal.totalMinor)}</p>
        <p>{supported?'Реквизиты распознаны. Добавьте позиции чека.':'Этот вид расчёта не создаёт приход товаров.'}</p>
      </section>}
      {(!fiscal||fiscal.operation==='sale')&&<>
        <FloatingLabel caption={<>Текст электронного чека</>}><textarea ref={sourceInput} rows={5} value={text} disabled={busy} onPaste={()=>{pastePending.current=true}} onChange={event=>{if(mutationLock.current)return;fileGeneration.current++;pendingText.current=true;setText(event.target.value)}} /></FloatingLabel>
        <div className={styles.actions}>
          <Button icon="camera" variant="tonal" disabled={busy} onClick={()=>{if(mutationLock.current||activeCrop.current||activeRun.current||action.busy)return;chooserGeneration.current=fileGeneration.current;fileInput.current?.click()}}>Распознать фото чека</Button>
          <input ref={fileInput} type="file" hidden multiple accept="image/jpeg,image/png,image/webp" onChange={event=>{
            const files=Array.from(event.currentTarget.files??[])
            event.currentTarget.value=''
            if(files.length>6){notify('Загрузите до шести снимков.','error');return}
            if(!files.length||chooserGeneration.current!==fileGeneration.current||mutationLock.current||activeRun.current||activeCrop.current||action.busy||!screen.current?.closest('dialog')?.open)return
            const queue={files,index:0,selected:[],generation:++fileGeneration.current}
            activeCrop.current=queue;setCropQueue(queue)
          }} />
          <Button variant="text" disabled={busy||unresolvedSource} onClick={addItem}>Ввести позицию вручную</Button>
          {ocr&&<Button variant="text" onClick={()=>activeRun.current?.abort()}>Отменить OCR</Button>}
        </div>
        {ocr&&progress&&<div className={receiptStyles.progress}><div className={receiptStyles.progressLabel}><span role="status">{progress.label}</span>{progress.fraction!==undefined&&<span aria-hidden="true">{Math.floor(progress.fraction*100)}%</span>}</div><progress aria-label="Ход распознавания чека" max={1} value={progress.fraction}/></div>}
        {sourceError&&<p role="alert" className={styles.error}>{sourceError}</p>}
        {staleText&&<p>Исходный текст изменён. Проверьте новые позиции или <Button variant="text" disabled={busy} onClick={restoreSource}>Вернуть прежний текст</Button>.</p>}
        {sourceError&&!staleText&&!staleJson&&<Button variant="text" disabled={busy} onClick={restoreSource}>Оставить прежний источник</Button>}
        <ExpansionItem heading={<>Импорт электронного JSON-чека</>}><p>JSON остаётся на устройстве. Не отправляйте фискальные реквизиты внешним сервисам без отдельного согласия.</p>
          <FloatingLabel caption={<>JSON чека</>}><textarea rows={4} value={json} disabled={busy} onChange={event=>{if(mutationLock.current)return;fileGeneration.current++;pendingText.current=false;setJson(event.target.value)}} /></FloatingLabel>
          {staleJson&&<p>JSON изменён. Проверьте его заново или <Button variant="text" disabled={busy} onClick={restoreSource}>Вернуть прежний JSON</Button>.</p>}
          <Button variant="tonal" disabled={busy} onClick={()=>void parseJson(json)}>Проверить JSON чека</Button>
          <Button variant="secondary" disabled={busy} onClick={()=>jsonInput.current?.click()}>Выбрать JSON-файл чека</Button>
          <input ref={jsonInput} type="file" hidden accept="application/json,.json" onChange={event=>{const file=event.currentTarget.files?.[0];event.currentTarget.value='';void readJson(file)}}/>
          <ExpansionItem heading={<>Формат JSON v1</>}><pre style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{RECEIPT_JSON_EXAMPLE}</pre></ExpansionItem>
        </ExpansionItem>
        {fiscal&&!receiptProviderConfig.available&&<p className={styles.muted}>{receiptProviderConfig.reason}</p>}
        {receipt.items.length>0&&<div className={styles.grid}>
          <FloatingLabel caption={<>Магазин</>}><input disabled={busy} value={receipt.merchant??''} onChange={event=>{const value=event.currentTarget.value;setReceipt(previous=>({...previous,merchant:value||null}))}} /></FloatingLabel>
          <FloatingLabel caption={<>ИНН магазина</>}><input disabled={busy} inputMode="numeric" value={receipt.inn??''} onChange={event=>{const value=event.currentTarget.value;setReceipt(previous=>({...previous,inn:value||null}))}} /></FloatingLabel>
        </div>}
        {receipt.warnings.map(warning=><p key={warning}>{warning}</p>)}
        {summaryMismatch&&<label className={receiptStyles.check}><input type="checkbox" disabled={busy} checked={summaryChecked} onChange={event=>setSummaryChecked(event.target.checked)}/> Сверил исходный чек с QR, распознаны именно его позиции</label>}
        {visibleItems.length===0&&removedIds.length>0&&<p role="status">Все позиции удалены из черновика.</p>}
        {visibleItems.map(item=>{
          const row=rows[item.id]??{}
          const matched=match.get(item.id)
          const productId=row.productId??matched?.productId??''
          const product=products.find(entry=>entry.id===productId)
          const currentUnit=row.unit??(product?.purchaseMode==='packaged'&&item.unit==='pcs'?'':item.unit??'')
          const previousImport=imported.find(record=>record.itemId===item.id)
          const isImported=Boolean(previousImport)
          const sourceChanged=previousImport&&previousImport.signature!==receiptLineSignature(item)
          return <fieldset key={item.id} data-receipt-row disabled={busy||isImported}>
            <legend>{item.rawName||'Позиция чека'}</legend>
            {isImported?<p>{sourceChanged?'Эта позиция уже занимала строку с другим названием. Сверьте порядок строк чека.':'Уже добавлено'}</p>:<>
              <div className={receiptStyles.rowActions}><label className={receiptStyles.check}><input type="checkbox" disabled={item.kind==='excluded'&&!row.food} checked={row.enabled??false} onChange={event=>update(item.id,{enabled:event.target.checked})} /> <span>Добавить в покупки</span></label><IconButton icon="delete" variant="text" label={'Удалить позицию: '+(item.rawName||'Позиция чека')} onClick={()=>void removeItem(item)}/></div>
              {item.kind==='excluded'&&<label className={receiptStyles.check}><input type="checkbox" checked={row.food??false}
                onChange={event=>update(item.id,{food:event.target.checked,enabled:false})} /> Это пищевая позиция</label>}
              {item.rawText&&<p>{item.rawText}</p>}
              <div className={styles.grid}>
                <FloatingLabel caption={<>Название в чеке</>}><input value={row.name??item.rawName} onChange={event=>update(item.id,{name:event.target.value})} /></FloatingLabel>
                <FloatingLabel caption={<>Количество</>}><input inputMode="decimal" value={row.quantity??item.quantity??''} onChange={event=>update(item.id,{quantity:event.target.value})} /></FloatingLabel>
                <FloatingLabel caption={<>Единица</>}><select value={currentUnit} onChange={event=>update(item.id,{unit:event.target.value})}>
                  <option value="">Выберите</option>{units.map(unit=><option key={unit} value={unit}>{symbols[unit]}</option>)}
                </select></FloatingLabel>
              </div>
              <SearchSelect label="Товар из каталога" value={productId} options={productOptions}
                onChange={id=>update(item.id,{productId:id})} onCreate={()=>{if(!busy&&beginMutation())setCreateItem(item)}} createLabel="Создать товар" />
              {Boolean(matched?.candidates.length)&&!productId&&<p>Возможные товары: {matched?.candidates.flatMap(id=>products.find(product=>product.id===id)?.name??[]).join(', ')}</p>}
              {productId&&(receipt.merchant||receipt.inn)&&<label className={receiptStyles.check}><input type="checkbox" checked={row.alias??false} onChange={event=>update(item.id,{alias:event.target.checked})} /> Запомнить соответствие для этого магазина</label>}
            </>}
          </fieldset>
        })}
        {visibleItems.length>0&&<>
          <FloatingLabel caption={<>Дата покупки</>}><input type="date" max={today} value={date} disabled={busy} onChange={event=>{setDate(event.target.value);setOverlap(false)}} /></FloatingLabel>
          <label className={receiptStyles.check}><input type="checkbox" checked={overlap} disabled={busy} onChange={event=>setOverlap(event.target.checked)} /> Это отдельная покупка, если товар уже есть в журнале за этот день</label>
          {receipt.operation==='unknown'&&<label className={receiptStyles.check}><input type="checkbox" disabled={busy} checked={unknownSale} onChange={event=>setUnknownSale(event.target.checked)}/> Подтверждаю, что это чек продажи, не возврат или коррекция</label>}
          <Button icon="check" disabled={!supported||busy||unresolvedSource||summaryMismatch&&!summaryChecked||receipt.operation==='unknown'&&!unknownSale} onClick={save}>Добавить в покупки</Button>
        </>}
      </>}
      {!supported&&!fiscal&&<p>Этот вид расчёта не создаёт приход товаров. Проверьте исходный чек.</p>}
      {action.error&&<p className={styles.error}>{action.error}</p>}
      <Button variant="text" disabled={action.busy} onClick={close}>Вернуться к сканеру</Button>
      {cropQueue&&<ImageCropDialog key={cropQueue.index} file={cropQueue.files[cropQueue.index]!} onCancel={()=>{
        if(activeCrop.current!==cropQueue||mutationLock.current||cropQueue.generation!==fileGeneration.current||!screen.current?.closest('dialog')?.open)return
        activeCrop.current=undefined;setCropQueue(undefined)
      }} onSelect={file=>{
        if(activeCrop.current!==cropQueue||mutationLock.current||activeRun.current||action.busy||cropQueue.generation!==fileGeneration.current||!screen.current?.closest('dialog')?.open)return
        const selected=[...cropQueue.selected,file],index=cropQueue.index+1
        if(index<cropQueue.files.length){const queue={...cropQueue,index,selected};activeCrop.current=queue;setCropQueue(queue)}
        else if(beginMutation()){
          activeCrop.current=undefined;setCropQueue(undefined)
          requestAnimationFrame(()=>void recognize(selected,cropQueue.generation))
        }
      }}/>}
      {createItem&&<ProductFormDialog portal title="Новый товар" ingredients={ingredients}
        initialName={rows[createItem.id]?.name??createItem.rawName} lookupLocal={gtin=>catalogue.findByBarcode(gtin)}
        cancel={()=>{setCreateItem(undefined);endMutation()}} save={async(draft,photo)=>{
          const product=await catalogue.saveProduct(draft,photo,diagnosticTrace)
          update(createItem.id,{productId:product.id})
          setCreateItem(undefined);endMutation()
          notify('Товар сохранён.')
        }} />}
    </div>}
  </EntityDialogShell>
}
