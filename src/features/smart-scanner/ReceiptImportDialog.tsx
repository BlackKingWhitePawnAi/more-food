import {OriginalLanguageBadge,OriginalLanguageEditor,useOriginalTextLanguage,useOriginalTextLanguages} from '../../i18n/free-text/react'
import {productPresentation} from '../../i18n/content/products'
import {receiptFailureMessage} from '../../i18n/receiptFailure'
import {useLocale} from '../../i18n/react'
import {createTranslator} from '../../i18n/translate'
import {message,messageWith,renderMessage,type MessageInput} from '../../i18n/message'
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
import { useAction, useCurrentLocalDate } from '../planning/common'
import styles from '../planning/Planning.module.css'
import receiptStyles from './ReceiptImportDialog.module.css'
import {receiptTextId,saveAddedReceiptLanguages,type LineLanguageDraft} from './receiptSourceLanguage'
import {nextRecognitionProgress,type RecognitionProgress} from '../label-ocr/recognitionProgress'

const units = ['g','kg','ml','l','pcs','pack'] as const
type Row = {
  enabled?: boolean; productId?: string; name?: string; quantity?: string; unit?: string; alias?: boolean;
  food?: boolean
}
// Keep original domain errors and warnings intact; translate only their known UI presentation.
const legacyReceiptKeys=[
 'receipt.jsonMalformed',
 'receipt.jsonWrongFiscal',
 'receipt.jsonNeedFiscal',
 'receipt.jsonSummaryMismatch',
 'receipt.textTooLong',
 'receipt.textWrongFiscal',
 'receipt.textInvalidFiscal',
 'receipt.warningSeparateLine',
 'receipt.warningSkippedLines',
 'receipt.warningUnnumbered',
 'receipt.warningDateMismatch',
 'receipt.warningAmountMismatch',
 'receipt.warningApproxRepeat',
 'receipt.warningNonSale',
 'receipt.warningUnknownQuantity',
 'receipt.warningApproxJson',
 'receipt.warningUnknownJsonQuantity',
 'receipt.repositoryOnlySale',
 'receipt.repositoryConfirmSale',
 'receipt.repositoryFiscalMismatch',
 'receipt.repositoryInvalidDetails',
 'receipt.repositoryUniqueItems',
 'receipt.repositoryInvalidItems',
 'receipt.repositoryLineOrder',
 'receipt.repositoryMissingName',
 'receipt.repositoryRecordedFiscal',
 'receipt.repositoryRecordedLine',
 'receipt.repositoryManualOverlap',
 'receipt.repositoryStaleMatch',
 'receipt.jsonTooLarge',
 'receipt.ocrBusy',
 'receipt.ocrImages',
 'receipt.ocrLanguages',
 'receipt.ocrTimeout',
 'receipt.ocrResult',
 'receipt.ocrManual',
 'receipt.ocrReceive',
 'receipt.ocrPrepareFrame',
 'receipt.ocrStart',
 'receipt.ocrRead',
 'receipt.photoType',
 'receipt.photoRead',
 'receipt.photoResolution',
 'receipt.photoUnreadable',
 'receipt.photoCropLarge',
 'receipt.photoProcess',
 'receipt.photoPreview',
 'receipt.photoImageProcessing',
 'receipt.photoArea',
] as const
const legacyT=createTranslator('ru')
const legacyReceiptMessages=new Map<string,typeof legacyReceiptKeys[number]>(legacyReceiptKeys.map(key=>[legacyT(key),key] as const))
// Historical raw producer text stays valid after the owner's copy edits.
legacyReceiptMessages.set('В выбранных позициях есть строки, которые нельзя добавить в покупки.','receipt.repositoryInvalidItems')
class ReceiptSourceError extends Error {
  constructor(readonly description:MessageInput){super(typeof description==='string'?description:description.key)}
}
function describeReceiptMessage(text:string):MessageInput|undefined {
  const key=legacyReceiptMessages.get(text)
  if(key)return message(key)
  if(text===legacyT('receipt.jsonInvalidStructure')||text==='Проверьте JSON чека: структура.')return message('receipt.jsonInvalidStructure')
  return undefined
}
function describeReceiptError(error:unknown):MessageInput{
 return error instanceof ReceiptSourceError?error.description:receiptFailureMessage(error)??(error instanceof Error?describeReceiptMessage(error.message):undefined)??message('notice.saveFailed')
}
const emptyReceipt = (fiscal?: FiscalIdentity): NormalizedReceipt => ({
  id:fiscal ? fiscalReceiptId(fiscal) : '', fiscal:fiscal ?? null, merchant:null, inn:null, date:fiscal?.date ?? null,
  totalMinor:fiscal?.totalMinor ?? null, operation:fiscal?.operation ?? 'unknown', items:[], warnings:[], provenance:'manual',
})
function money(minor: number,locale:string) {
  return new Intl.NumberFormat(locale,{style:'currency',currency:'RUB'}).format(minor/100)
}
function ReceiptLineLanguageEditor({itemId,text,drafts,disabled,label,showOriginal}:{itemId:string;text:string;drafts:Map<string,LineLanguageDraft>;disabled:boolean;label:string;showOriginal:boolean}){
  const controller=useOriginalTextLanguages({kind:'receipt'})
  useEffect(()=>{
    const draft={text,save:controller.save}
    drafts.set(itemId,draft)
    return ()=>{if(drafts.get(itemId)===draft)drafts.delete(itemId)}
  },[controller,text,itemId,drafts])
  return <>{showOriginal&&<p lang={controller.language('text',text)} dir="auto">{text}</p>}<OriginalLanguageEditor controller={controller} disabled={disabled} fields={[{field:'text',label,text}]}/></>
}
function ImportedReceiptText({receiptId,itemId,text}:{receiptId:string;itemId:string;text:string}){
  const source={kind:'receipt' as const,id:receiptTextId(receiptId,itemId),field:'text' as const,text}
  const language=useOriginalTextLanguage(source)
  return <><p lang={language} dir="auto">{text}</p><OriginalLanguageBadge {...source}/></>
}
export function ReceiptImportDialog({ fiscal, onClose,diagnosticTrace,onImported,onCancelled }: { fiscal?: FiscalIdentity; onClose: () => void; diagnosticTrace?:DiagnosticTrace; onImported?:()=>void; onCancelled?:()=>void }) {
  const {t,locale}=useLocale()
  const symbols:Record<typeof units[number],string>={g:t('common.unit.g'),kg:t('common.unit.kg'),ml:t('common.unit.ml'),l:t('common.unit.l'),pcs:t('receipt.pieces'),pack:t('receipt.packs')}
  const today=useCurrentLocalDate(), action=useAction(describeReceiptError), notify=useNotify(),ask=useQuestion()
  const products=useLiveQuery(()=>catalogue.products(),[],[])
  const ingredients=useLiveQuery(()=>catalogue.ingredients(),[],[])
  const aliases=useLiveQuery(()=>receiptRepository.aliases(),[],[])
  const [receipt,setReceipt]=useState(()=>emptyReceipt(fiscal))
  const [date,setDate]=useState(fiscal?.date ?? today)
  const [rows,setRows]=useState<Record<string,Row>>({})
  const sourceLanguageDrafts=useRef(new Map<string,LineLanguageDraft>())
  const [sourceRevision,setSourceRevision]=useState(0),[annotationRevision,setAnnotationRevision]=useState(0)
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
  const [sourceError,setSourceError]=useState<MessageInput>('')
  const [saveError,setSaveError]=useState<MessageInput>()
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
  const productOptions=products.map(product=>{const presentation=productPresentation(product,ingredients.find(ingredient=>ingredient.id===product.ingredientId),locale);return {value:product.id,label:[presentation.name,product.brand].filter(Boolean).join(' · '),keywords:[product.gtin14??'',...presentation.searchFields]}})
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
    sourceLanguageDrafts.current.clear();setSourceRevision(previous=>previous+1)
    setReceipt(next);setRows({});setRemovedIds([]);setSaved(false);setOverlap(false);setUnknownSale(false);setSummaryChecked(false)
    setSourceError('')
    if(next.date)setDate(next.date)
  }
  async function confirmReplace(){return !receipt.items.length||await ask({title:message('receipt.replaceTitle'),message:message('receipt.replaceMessage'),confirmLabel:message('receipt.replaceConfirm'),cancelLabel:message('receipt.keepItems')})}
  function parseText(value:string, provenance:'text'|'ocr') {
    if(!value.trim())throw new ReceiptSourceError(message('receipt.emptyText'))
    const next=parseReceiptText(value,{fiscal,provenance})
    if(!next.items.length)throw new ReceiptSourceError(message('receipt.noTextItems'))
    return next
  }
  function acceptText(value:string,next:NormalizedReceipt){
    replaceReceipt(next);setText(value);setParsedText(value);setJson('');setParsedJson('')
  }
  function restoreSource(){
    if(mutationLock.current||activeRun.current||action.busy)return
    fileGeneration.current++;pendingText.current=false;setText(parsedText);setJson(parsedJson);setSourceError('')
  }
  function reportSourceError(error:unknown,fallback:MessageInput){
    const description=error instanceof ReceiptSourceError?error.description:receiptFailureMessage(error)??(error instanceof Error?describeReceiptMessage(error.message):undefined)??fallback
    setSourceError(description);notify(description,'error')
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
    }catch(error){reportSourceError(error,message('receipt.checkText'))}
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
      if(!await ask({title:message('receipt.removeTitle'),message:message('receipt.removeMessage'),confirmLabel:message('receipt.remove'),cancelLabel:message('receipt.keep')}))return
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
    catch(error){reportSourceError(error,message('receipt.checkJson'))}
    finally{endMutation()}
  }
  async function readJson(file?:File){
    if(!file||busy||!beginMutation())return
    const generation=++fileGeneration.current;pendingText.current=false
    setSourceError(message('receipt.jsonPending'))
    try{if(file.size>MAX_RECEIPT_JSON_BYTES)throw new ReceiptSourceError(message('receipt.jsonTooLarge'));const bytes=await file.arrayBuffer()
      if(generation===fileGeneration.current)await acceptJson(new TextDecoder('utf-8',{fatal:true}).decode(bytes),generation)}
    catch(error){if(generation===fileGeneration.current)reportSourceError(error,message('receipt.jsonReadFailed'))}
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
    setProgress({label:t('receipt.preparingPhoto'),labelMessage:message('receipt.preparingPhoto')})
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
        setProgress({label:t('receipt.preparingRecognition'),labelMessage:message('receipt.preparingRecognition')})
        return recognizeLabelImages(frames,progressMessage=>{
          if(activeRun.current===abort&&!abort.signal.aborted)setProgress(previous=>nextRecognitionProgress(previous??{label:t('receipt.preparingRecognition'),labelMessage:message('receipt.preparingRecognition')},progressMessage,files.length,t))
        },abort.signal,readOcrLanguagePreference())
      },{trace:diagnosticTrace,signal:abort.signal,engine:'tesseract'})
      if (abort.signal.aborted||generation!==fileGeneration.current) return
      const recognized=result.filter(value=>value.trim()).join('\n')
      if (!recognized) throw new ReceiptSourceError(message('receipt.noRecognizedText'))
      acceptText(recognized,parseText(recognized,'ocr'))
      setProgress(undefined)
    } catch (error) {
      if (!abort.signal.aborted) reportSourceError(error,message('receipt.recognitionUnavailable'))
      if(activeRun.current===abort)setProgress(undefined)
    } finally {
      if(activeRun.current===abort){activeRun.current=null;setOcr(false);setProgress(undefined)}
    }
  }

  function failSave(description:MessageInput):never {
    setSaveError(description)
    throw new ReceiptSourceError(description)
  }
  function save() {
    if(busy||mutationLock.current||activeCrop.current||activeRun.current||unresolvedSource)return
    const selected=visibleItems.filter(item=>rows[item.id]?.enabled&&!already.has(item.id))
    if (!selected.length) { action.fail(message('receipt.chooseItems')); return }
    setSaveError(undefined)
    void action.run(async()=>{
      if(unresolvedSource)failSave(message('receipt.sourceChanged'))
      if(summaryMismatch&&!summaryChecked)failSave(message('receipt.checkSummary'))
      if(receipt.operation==='unknown'&&!unknownSale)failSave(message('receipt.confirmSale'))
      if (!supported) failSave(message('receipt.cannotStock'))
      const reviewed = new Map<string,ReceiptItem>()
      const lines=selected.map(item=>{
        const row=rows[item.id]!
        const product=products.find(entry=>entry.id===(row.productId??match.get(item.id)?.productId))
        const ingredient=ingredients.find(entry=>entry.id===product?.ingredientId)
        const name=(row.name??item.rawName).trim()
        if (!product||!ingredient||!name) failSave(message('receipt.requireNameProduct'))
        const sourceUnit=row.unit??(product.purchaseMode==='packaged'&&item.unit==='pcs'?null:item.unit)
        const rawQuantity=decimalInteger((row.quantity??String(item.quantity??'')).trim(),3)
        if (!rawQuantity||!sourceUnit||!units.some(unit=>unit===sourceUnit)) failSave(message('receipt.checkQuantityUnit',{name}))
        let milli=rawQuantity
        let fromUnit:'g'|'ml'|'pcs'
        if (sourceUnit==='pack') {
          if (product.purchaseMode!=='packaged'||!product.packageQty) failSave(message('receipt.missingPackaging',{name}))
          const scaled=BigInt(rawQuantity)*BigInt(product.packageQty)
          if (scaled%1000n||scaled/1000n>BigInt(Number.MAX_SAFE_INTEGER)) failSave(message('receipt.checkPackages',{name}))
          milli=Number(scaled/1000n)
          fromUnit=product.packageUnit
        } else {
          if (sourceUnit==='kg'||sourceUnit==='l') milli*=1000
          if(!Number.isSafeInteger(milli)||milli<=0)failSave(message('receipt.quantityTooLarge',{name}))
          fromUnit=sourceUnit==='kg'?'g':sourceUnit==='l'?'ml':sourceUnit as 'g'|'ml'|'pcs'
        }
        const converted=convertQuantity({milli,unit:fromUnit},ingredient.baseUnit,ingredient)
        if (!converted.ok) failSave(messageWith('receipt.quantityInUnit',{name,unit:message(`common.unit.${ingredient.baseUnit}`)}))
        const reviewedItem:ReceiptItem={...item,rawName:name,rawText:item.rawText||name,
          kind:row.food?'item':item.kind}
        reviewed.set(item.id,reviewedItem)
        const alias=row.alias?createReceiptAlias(reviewedItem,receipt,product):null
        return {itemId:item.id,productId:product.id,quantity:converted.value.milli,unit:ingredient.baseUnit,
          ...(item.rawName.trim()?{sourceItem:item}:{}),...(alias?{alias}:{})}
      })
      if (!overlap && (await receiptRepository.possibleOverlaps(date,lines.map(line=>line.productId),receiptId)).length) {
        failSave(message('receipt.possibleOverlap'))
      }
      const languageDrafts=new Map(sourceLanguageDrafts.current)
      const result=await receiptRepository.import({
        receipt:{...receipt,id:receiptId,items:receipt.items.map(item=>reviewed.get(item.id)??item)},
        sourceItems:receipt.items.map(item=>item.rawName.trim()?item:reviewed.get(item.id)??item),
        purchasedOn:date,lines,acceptPossibleOverlap:overlap,acceptUnknownSale:unknownSale,
      },diagnosticTrace)
      if(languageDrafts.size){
        if(!await saveAddedReceiptLanguages(receiptId,result.added,reviewed,languageDrafts))notify(message('sourceLanguage.saveFailed'),'info')
        setAnnotationRevision(previous=>previous+1)
      }
      onImported?.()
      setReceipt(previous=>({...previous,id:receiptId,items:previous.items.map(item=>
        item.rawName.trim()?item:reviewed.get(item.id)??item)}))
      setSaved(true)
      setRows(previous=>Object.fromEntries(Object.entries(previous).map(([id,row])=>[id,{...row,enabled:false}])))
    },message('receipt.imported'))
  }

  return <EntityDialogShell testId="scanner.receipt.dialog" title={t('receipt.title')} onCancel={()=>{if(!saved)onCancelled?.();onClose()}}
    dirtyOnClose={()=>!(saved&&!unresolvedSource&&visibleItems.every(item=>already.has(item.id)||item.kind==='excluded')||!dirty)}
    operation={{status:action.busy||ocr?'running':'draft',progress:ocr?progress?.fraction:undefined}}>
    {close=><div ref={screen} className={styles.screen} aria-busy={ocr||action.busy}>
      {fiscal&&<section aria-label={t('receipt.details')}>
        <p>{t('receipt.dateTotal',{date:fiscal.date,amount:money(fiscal.totalMinor,locale)})}</p>
        <p>{supported?t('receipt.detailsRead'):t('receipt.notPurchase')}</p>
      </section>}
      {(!fiscal||fiscal.operation==='sale')&&<>
        <FloatingLabel caption={t('receipt.electronicText')}><textarea data-testid="smartScanner.receiptImportDialog.electronicText" ref={sourceInput} rows={5} value={text} disabled={busy} onPaste={()=>{pastePending.current=true}} onChange={event=>{if(mutationLock.current)return;fileGeneration.current++;pendingText.current=true;setText(event.target.value)}} /></FloatingLabel>
        <div className={styles.actions}>
          <Button data-testid="smartScanner.receiptImportDialog.recognizePhoto" icon="camera" variant="tonal" disabled={busy} onClick={()=>{if(mutationLock.current||activeCrop.current||activeRun.current||action.busy)return;chooserGeneration.current=fileGeneration.current;fileInput.current?.click()}}>{t('receipt.recognizePhoto')}</Button>
          <input ref={fileInput} type="file" hidden multiple accept="image/jpeg,image/png,image/webp" onChange={event=>{
            const files=Array.from(event.currentTarget.files??[])
            event.currentTarget.value=''
            if(files.length>6){notify(message('receipt.photoLimit'),'error');return}
            if(!files.length||chooserGeneration.current!==fileGeneration.current||mutationLock.current||activeRun.current||activeCrop.current||action.busy||!screen.current?.closest('dialog')?.open)return
            const queue={files,index:0,selected:[],generation:++fileGeneration.current}
            activeCrop.current=queue;setCropQueue(queue)
          }} />
          <Button data-testid="smartScanner.receiptImportDialog.manualItem" variant="text" disabled={busy||unresolvedSource} onClick={addItem}>{t('receipt.manualItem')}</Button>
          {ocr&&<Button data-testid="smartScanner.receiptImportDialog.cancelOcr" variant="text" onClick={()=>activeRun.current?.abort()}>{t('receipt.cancelOcr')}</Button>}
        </div>
        {ocr&&progress&&<div className={receiptStyles.progress}><div className={receiptStyles.progressLabel}><span role="status">{renderMessage(t,progress.labelMessage??progress.label)}</span>{progress.fraction!==undefined&&<span aria-hidden="true">{Math.floor(progress.fraction*100)}%</span>}</div><progress aria-label={t('receipt.progress')} max={1} value={progress.fraction}/></div>}
        {sourceError&&<p role="alert" className={styles.error}>{renderMessage(t,sourceError)}</p>}
        {staleText&&<p>{t('receipt.staleText')}{' '}<Button data-testid="smartScanner.receiptImportDialog.restoreText" variant="text" disabled={busy} onClick={restoreSource}>{t('receipt.restoreText')}</Button>.</p>}
        {sourceError&&!staleText&&!staleJson&&<Button data-testid="smartScanner.receiptImportDialog.keepSource" variant="text" disabled={busy} onClick={restoreSource}>{t('receipt.keepSource')}</Button>}
        <ExpansionItem data-testid="smartScanner.receiptImportDialog.jsonImport" heading={t('receipt.jsonImport')}><p>{t('receipt.jsonPrivacy')}</p>
          <FloatingLabel caption={t('receipt.jsonField')}><textarea data-testid="smartScanner.receiptImportDialog.jsonField" rows={4} value={json} disabled={busy} onChange={event=>{if(mutationLock.current)return;fileGeneration.current++;pendingText.current=false;setJson(event.target.value)}} /></FloatingLabel>
          {staleJson&&<p>{t('receipt.staleJson')}{' '}<Button data-testid="smartScanner.receiptImportDialog.restoreJson" variant="text" disabled={busy} onClick={restoreSource}>{t('receipt.restoreJson')}</Button>.</p>}
          <Button data-testid="smartScanner.receiptImportDialog.validateJson" variant="tonal" disabled={busy} onClick={()=>void parseJson(json)}>{t('receipt.validateJson')}</Button>
          <Button data-testid="smartScanner.receiptImportDialog.chooseJsonFile" variant="secondary" disabled={busy} onClick={()=>jsonInput.current?.click()}>{t('receipt.chooseJsonFile')}</Button>
          <input ref={jsonInput} type="file" hidden accept="application/json,.json" onChange={event=>{const file=event.currentTarget.files?.[0];event.currentTarget.value='';void readJson(file)}}/>
          <ExpansionItem data-testid="smartScanner.receiptImportDialog.jsonFormat" heading={t('receipt.jsonFormat')}><pre style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{RECEIPT_JSON_EXAMPLE.replace('"Название позиции"',JSON.stringify(t('receipt.exampleName'))).replace('"Исходная строка"',JSON.stringify(t('receipt.exampleRaw')))}</pre></ExpansionItem>
        </ExpansionItem>
        {fiscal&&!receiptProviderConfig.available&&<p className={styles.muted}>{t('receipt.providerUnavailable')}</p>}
        {receipt.items.length>0&&<div className={styles.grid}>
          <FloatingLabel caption={t('receipt.merchant')}><input data-testid="smartScanner.receiptImportDialog.merchant" disabled={busy} value={receipt.merchant??''} onChange={event=>{const value=event.currentTarget.value;setReceipt(previous=>({...previous,merchant:value||null}))}} /></FloatingLabel>
          <FloatingLabel caption={t('receipt.merchantInn')}><input data-testid="smartScanner.receiptImportDialog.merchantInn" disabled={busy} inputMode="numeric" value={receipt.inn??''} onChange={event=>{const value=event.currentTarget.value;setReceipt(previous=>({...previous,inn:value||null}))}} /></FloatingLabel>
        </div>}
        {receipt.warnings.map(warning=><p key={warning}>{renderMessage(t,describeReceiptMessage(warning)??warning)}</p>)}
        {summaryMismatch&&<label className={receiptStyles.check}><input data-testid="smartScanner.receiptImportDialog.confirmSummary" type="checkbox" disabled={busy} checked={summaryChecked} onChange={event=>setSummaryChecked(event.target.checked)}/> {t('receipt.confirmSummary')}</label>}
        {visibleItems.length===0&&removedIds.length>0&&<p role="status">{t('receipt.allRemoved')}</p>}
        {visibleItems.map(item=>{
          const row=rows[item.id]??{}
          const matched=match.get(item.id)
          const productId=row.productId??matched?.productId??''
          const product=products.find(entry=>entry.id===productId)
          const currentUnit=row.unit??(product?.purchaseMode==='packaged'&&item.unit==='pcs'?'':item.unit??'')
          const previousImport=imported.find(record=>record.itemId===item.id)
          const isImported=Boolean(previousImport)
          const sourceChanged=previousImport&&previousImport.signature!==receiptLineSignature(item)
          const originalLineText=item.rawText||(row.name??item.rawName).trim()
          return <fieldset key={item.id} data-receipt-row disabled={busy||isImported}>
            <legend>{item.rawName||t('receipt.item')}</legend>
            {previousImport?<><p>{sourceChanged?t('receipt.changedImportedLine'):t('receipt.alreadyImported')}</p><ImportedReceiptText key={annotationRevision} receiptId={previousImport.receiptId} itemId={previousImport.itemId} text={previousImport.rawText}/></>:<>
              <div className={receiptStyles.rowActions}><label className={receiptStyles.check}><input data-testid="scanner.receipt.includeItem" type="checkbox" disabled={item.kind==='excluded'&&!row.food} checked={row.enabled??false} onChange={event=>update(item.id,{enabled:event.target.checked})} /> <span>{t('receipt.addToPurchases')}</span></label><IconButton data-testid="smartScanner.receiptImportDialog.item" icon="delete" variant="text" label={t('receipt.removeItemLabel',{name:item.rawName||t('receipt.item')})} onClick={()=>void removeItem(item)}/></div>
              {item.kind==='excluded'&&<label className={receiptStyles.check}><input data-testid="smartScanner.receiptImportDialog.foodItem" type="checkbox" checked={row.food??false}
                onChange={event=>update(item.id,{food:event.target.checked,enabled:false})} /> {t('receipt.foodItem')}</label>}
              {originalLineText&&<ReceiptLineLanguageEditor key={JSON.stringify([sourceRevision,item.id,originalLineText])} itemId={item.id} text={originalLineText} drafts={sourceLanguageDrafts.current} disabled={busy} label={t('receipt.item')} showOriginal={Boolean(item.rawText)}/>}
              <div className={styles.grid}>
                <FloatingLabel caption={t('receipt.itemName')}><input data-testid="smartScanner.receiptImportDialog.itemName" value={row.name??item.rawName} onChange={event=>update(item.id,{name:event.target.value})} /></FloatingLabel>
                <FloatingLabel caption={t('common.quantity')}><input data-testid="smartScanner.receiptImportDialog.quantity" inputMode="decimal" value={row.quantity??item.quantity??''} onChange={event=>update(item.id,{quantity:event.target.value})} /></FloatingLabel>
                <FloatingLabel caption={t('receipt.unit')}><select data-testid="smartScanner.receiptImportDialog.unit" value={currentUnit} onChange={event=>update(item.id,{unit:event.target.value})}>
                  <option value="">{t('receipt.choose')}</option>{units.map(unit=><option key={unit} value={unit}>{symbols[unit]}</option>)}
                </select></FloatingLabel>
              </div>
              <SearchSelect testId="smartScanner.receiptImportDialog.catalogueProduct" label={t('receipt.catalogueProduct')} value={productId} options={productOptions}
                onChange={id=>update(item.id,{productId:id})} onCreate={()=>{if(!busy&&beginMutation())setCreateItem(item)}} createLabel={t('common.createProduct')} />
              {Boolean(matched?.candidates.length)&&!productId&&<p>{t('receipt.candidates',{names:matched?.candidates.flatMap(id=>{const product=products.find(p=>p.id===id);return product?[productPresentation(product,ingredients.find(i=>i.id===product.ingredientId),locale).name]:[]}).join(', ')??''})}</p>}
              {productId&&(receipt.merchant||receipt.inn)&&<label className={receiptStyles.check}><input data-testid="smartScanner.receiptImportDialog.rememberAlias" type="checkbox" checked={row.alias??false} onChange={event=>update(item.id,{alias:event.target.checked})} /> {t('receipt.rememberAlias')}</label>}
            </>}
          </fieldset>
        })}
        {visibleItems.length>0&&<>
          <FloatingLabel caption={t('receipt.purchasedOn')}><input data-testid="smartScanner.receiptImportDialog.purchasedOn" type="date" max={today} value={date} disabled={busy} onChange={event=>{setDate(event.target.value);setOverlap(false)}} /></FloatingLabel>
          <label className={receiptStyles.check}><input data-testid="smartScanner.receiptImportDialog.confirmOverlap" type="checkbox" checked={overlap} disabled={busy} onChange={event=>setOverlap(event.target.checked)} /> {t('receipt.confirmOverlap')}</label>
          {receipt.operation==='unknown'&&<label className={receiptStyles.check}><input data-testid="smartScanner.receiptImportDialog.confirmUnknown" type="checkbox" disabled={busy} checked={unknownSale} onChange={event=>setUnknownSale(event.target.checked)}/> {t('receipt.confirmUnknown')}</label>}
          <Button data-testid="smartScanner.receiptImportDialog.addToPurchases" icon="check" disabled={!supported||busy||unresolvedSource||summaryMismatch&&!summaryChecked||receipt.operation==='unknown'&&!unknownSale} onClick={save}>{t('receipt.addToPurchases')}</Button>
        </>}
      </>}
      {!supported&&!fiscal&&<p>{t('receipt.checkUnsupported')}</p>}
      {action.error&&<p className={styles.error}>{renderMessage(t,saveError??action.error)}</p>}
      <Button data-testid="smartScanner.receiptImportDialog.backScanner" variant="text" disabled={action.busy} onClick={close}>{t('receipt.backScanner')}</Button>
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
      {createItem&&<ProductFormDialog portal title={t('receipt.newProduct')} ingredients={ingredients}
        initialName={rows[createItem.id]?.name??createItem.rawName} lookupLocal={gtin=>catalogue.findByBarcode(gtin)}
        cancel={()=>{setCreateItem(undefined);endMutation()}} save={async(draft,photo)=>{
          const product=await catalogue.saveProduct(draft,photo,diagnosticTrace)
          update(createItem.id,{productId:product.id})
          setCreateItem(undefined);endMutation()
          notify(message('common.productSaved'))
        }} />}
    </div>}
  </EntityDialogShell>
}
