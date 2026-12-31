import {beginDiagnostic,errorCode,journal,createDiagnosticTrace,type DiagnosticTrace,type DiagnosticContext} from '../../infrastructure/diagnostics/journal'
import {consumptionAction} from '../planning/consumptionLabels'
import {ShareAssembler} from '../../domain/sharing/codec'
import {validateShareEnvelope,type ShareEnvelopeV1} from '../../domain/sharing/schema'
import {ShareReceivePanel} from '../sharing/ShareReceivePanel'
import {hasPendingAppOperation} from '../../app/updateGuard'
import { RequiredText } from '../../ui/RequiredText'
import { useCallback, useEffect, useEffectEvent, useId, useLayoutEffect, useRef, useState, type PointerEvent, type ComponentProps } from 'react'
import { displayGTIN } from '../../domain/catalogue/validation'
import type { Ingredient, Nutrition, Product, Provenance } from '../../domain/catalogue/types'
import type { FiscalIdentity } from '../../domain/receipt/fiscal'
import type { OffDraft, OffLookupResult } from '../../infrastructure/scanner/off'
import { applyScannerTrackControls, cameraChoiceLabels, getScannerTrackControls, listCameras, preferredRearCamera, requestOneX, type CameraChoice } from '../../infrastructure/scanner/camera'
import { scannerResultKey, type ScannerDetection, type ScannerResult } from '../../infrastructure/scanner/classification'
import { createScannerDecoder, type ScannerDecoder } from '../../infrastructure/scanner/live-decoder'
import { readScannerPhoto, scanLiveFrames } from '../../infrastructure/scanner/live-frames'
import styles from './ScannerDialog.module.css'
import {FoodCandidateTrigger,FoodVisionPanel} from './vision/FoodVisionPanel'
import {useFoodVision} from './vision/useFoodVision'
import { Badge, Button as M3Button, Card, IconButton, ExpansionItem } from '../../ui/components'
import { useInlineOperation } from '../../app/operations'
import { useNotify } from '../../ui/notify'
import {discardDraftQuestion,useQuestion} from '../../ui/QuestionDialog'
import {InfoBadgePopover} from '../../ui/InfoBadgePopover'
import {ImageCropDialog} from '../../ui/ImageCropDialog'

function Button({ variant = 'primary', className = '', ...props }: ComponentProps<typeof M3Button>) {
  return <M3Button {...props} variant={variant} className={`${styles.action} ${styles['action_'+variant]} ${className}`} />
}

interface Candidate {
  gtin: string
  product?: Product
}

export type UnknownProductAction='create'|'buy'|'eat'

interface ScannerDialogProps {
  diagnosticTrace?:DiagnosticTrace
  lookup: (gtin: string) => Promise<Product | undefined>
  onSelect: (product: Product) => void
  onCreate?: (gtin: string, offDraft?: OffDraft) => void
  onCreateManual?: () => void
  onCreateLabel?: (gtin?: string, offDraft?: OffDraft) => void
  onSupplementLabel?: (product: Product) => void
  onBarcode?: (gtin:string) => void
  onClose: () => void
  smart?: {
    initialProduct?: Product
    initialIngredient?:Ingredient
    initialGtin?: string
    initialOffDraft?: OffDraft
    initialFiscal?: FiscalIdentity
    onBuy(product: Product): void
    onEat(product: Product): void
    onIngredient(ingredient:Ingredient,action:'buy'|'eat'):void
    ingredientUnit?(product:Product):Ingredient['baseUnit']|undefined
    onUnknownAction?(intent:UnknownProductAction,gtin:string,offDraft?:OffDraft):void
    onReceipt(fiscal: FiscalIdentity): void
  }
}

type CameraState = 'off' | 'requesting' | 'active'

const unitLabels = { g: 'г', ml: 'мл', pcs: 'шт.' } as const

function needsLabel(product: Product) {
  return !product.brand || !product.composition ||
    (product.purchaseMode === 'packaged' && !product.packageQty) ||
    !product.nutrition || Object.values(product.nutrition).some(value => value == null)
}

const sourceLabels: Record<Provenance['source'],string> = {seed:'Справочные данные',manual:'Ручной ввод',label:'Этикетка',off:'Open Food Facts'}

function NutritionPreview({nutrition,unconfirmedNutrition}: {nutrition?: Nutrition;unconfirmedNutrition?:OffDraft['unconfirmedNutrition']}) {
  const candidate=nutrition??unconfirmedNutrition
  if(!candidate)return <p className={styles.hint}>КБЖУ не указаны.</p>
  const values = [
    ['Ккал',candidate.kcal],['Белки, г',candidate.proteinG],['Жиры, г',candidate.fatG],['Углеводы, г',candidate.carbsG],
  ] as const
  return <div className={styles.nutrition}>
    {nutrition?<p>КБЖУ на {nutrition.basis === 'per100g' ? '100 г' : '100 мл'}</p>:<>
      <p><strong>КБЖУ · база не подтверждена</strong></p>
      <p className={styles.hint}>Числа найдены, но неизвестно, на 100 г или 100 мл они рассчитаны. Подтвердите базу по этикетке в карточке товара; автоматически значения не будут перенесены.</p>
    </>}
    <dl>{values.map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value === null ? 'Нет данных' : value.toLocaleString('ru-RU')}</dd></div>)}</dl>
  </div>
}
function safeOffLink(url: string | undefined): string | undefined {
  if (!url) return undefined
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'https:' && parsed.hostname === 'world.openfoodfacts.org' &&
      !parsed.username && !parsed.password && !parsed.port && !parsed.search && !parsed.hash &&
      /^\/product\/\d{8,14}\/?$/.test(parsed.pathname) ? parsed.href : undefined
  } catch { return undefined }
}
function SourcePreview({provenance}: {provenance: Provenance}) {
  const link = provenance.source === 'off' ? safeOffLink(provenance.sourceUrl) : undefined
  return <p className={styles.hint}>Источник: {link ? <a href={link} target="_blank" rel="noopener noreferrer">Open Food Facts (открыть источник)</a> : sourceLabels[provenance.source]}
    {provenance.license && <> · {provenance.license}</>}
  </p>
}

export function ScannerDialog({ lookup, onSelect, onCreate, onCreateManual, onCreateLabel, onSupplementLabel, onBarcode, onClose, smart,diagnosticTrace }: ScannerDialogProps) {
  const notify = useNotify(),ask=useQuestion()
  const errorId=useId()
  const shown=useRef(true)
  function notifyVisible(message:string,tone:'success'|'info'|'error'='success'){if(shown.current&&!document.hidden&&dialog.current?.open)notify(message,tone)}
  const dialog = useRef<HTMLDialogElement>(null)
  const video = useRef<HTMLVideoElement>(null)
  const reticle = useRef<HTMLDivElement>(null)
  const media = useRef<MediaStream | null>(null)
  const decoder = useRef<ScannerDecoder | null>(null)
  const stopFrames = useRef<(() => void) | null>(null)
  const photoInput = useRef<HTMLInputElement>(null)
  const [cropFile,setCropFile]=useState<File>()
  const [pageHidden,setPageHidden]=useState(()=>document.hidden)
  const cropOpen=useRef(false)
  const [ownTrace]=useState(createDiagnosticTrace),trace=diagnosticTrace??ownTrace
  const sessionDiagnostic=useRef<ReturnType<typeof beginDiagnostic<'scanner'>>|undefined>(undefined)
  const exitReason=useRef<DiagnosticContext['reason']>('componentUnmount')
  const foodVision=useFoodVision(trace),foodPopupId=useId()
  const foodPopupFocus=useRef<HTMLElement|null>(null)
  function openFoodPopup(){
    foodPopupFocus.current=document.activeElement instanceof HTMLElement?document.activeElement:null
    foodVision.openPopup()
  }
  function closeFoodPopup(){
    const target=foodPopupFocus.current;foodPopupFocus.current=null
    foodVision.closePopup()
    // A manually uploaded photo can have usable candidates even if one
    // pinned model failed. Closing its list is not cancellation: keep the
    // checked pixels and failure state for explicit retry. With no live
    // camera keep the photo result available to reopen as well.
    const canRetryModel=Boolean(foodVision.error)||Object.values(foodVision.status??{}).some(model=>model.state==='error')
    if(pausedPreview.current&&media.current&&!canRetryModel&&!candidate&&!receipt&&!shareEnvelope&&!results.length&&!foodIngredient){
      pausedPreview.current=false;foodVision.stop();resumeFrames(generation.current)
    }
    const token=generation.current
    requestAnimationFrame(()=>{if(cropOpen.current||token!==generation.current||!dialog.current?.open)return
      const focus=target?.isConnected?target:dialog.current.querySelector<HTMLElement>('[data-testid="food-candidates-trigger"],[data-testid="food-photo-trigger"]')
      focus?.focus({preventScroll:true});focus?.scrollIntoView({block:'nearest',behavior:'instant'})
    })
  }
  function dismissFoodForCode(){
    const active=document.activeElement
    const needsFocus=active instanceof HTMLElement&&Boolean(active.closest('[data-testid="food-candidates-popup"],[data-testid="food-candidates-trigger"]'))
    foodVision.codeEvidence();foodPopupFocus.current=null
    if(needsFocus){
      const token=generation.current
      requestAnimationFrame(()=>{
        if(token!==generation.current||!dialog.current?.open||active.isConnected)return
        dialog.current.querySelector<HTMLElement>('[aria-label="Закрыть сканер"]')?.focus({preventScroll:true})
      })
    }
  }
  const closing=useRef(false)
  const generation = useRef(0)
  const accepted = useRef<number | null>(null)
  const offController = useRef<AbortController | null>(null)
  const [offResult, setOffResult] = useState<OffLookupResult | null>(()=>smart?.initialOffDraft?{status:'found',draft:smart.initialOffDraft}:null)
  const [offLoading, setOffLoading] = useState(false)
  const [offConfirmed, setOffConfirmed] = useState(Boolean(smart?.initialOffDraft))
  // Visible scanner owns one preview; results pause decoding, not hardware.
  const initialCameraPending=useRef(true)
  const [camera, setCamera] = useState<CameraState>('requesting')
  const [recognizing,setRecognizing]=useState(false)
  const cameraOpening=useRef<number|null>(null)
  const pausedPreview=useRef(Boolean(smart?.initialProduct||smart?.initialGtin||smart?.initialIngredient||smart?.initialFiscal))
  const [cameraChoices, setCameraChoices] = useState<CameraChoice[]>([])
  const [activeCameraId, setActiveCameraId] = useState('')
  const [cameraWarning, setCameraWarning] = useState('')
  const [busy, setBusy] = useState(false)
  const [candidate, setCandidate] = useState<Candidate | null>(() => smart?.initialProduct||smart?.initialGtin
    ? { gtin:smart.initialProduct?.gtin14 ?? smart.initialGtin ?? '', product:smart.initialProduct } : null)
  const [foodIngredient,setFoodIngredient]=useState(smart?.initialIngredient)
  const [receipt, setReceipt] = useState<FiscalIdentity|undefined>(smart?.initialFiscal)
  const assembler=useRef(new ShareAssembler(validateShareEnvelope)),shareJob=useRef<number|null>(null),hasPartial=useRef(false)
  const [shareProgress,setShareProgress]=useState<{received:number;total:number}>(),[shareEnvelope,setShareEnvelope]=useState<ShareEnvelopeV1>()
  const [results, setResults] = useState<ScannerResult[]>([])
  const [unknownCode, setUnknownCode] = useState(false)
  const [torch, setTorch] = useState<boolean>()
  const [zoom, setZoom] = useState<{min:number;max:number;step:number;value:number}>()
  const touches=useRef(new Map<number,{x:number;y:number}>())
  const pinch=useRef<{distance:number;zoom:number}|null>(null)
  const controlQueue=useRef<Promise<void>>(Promise.resolve())
  const zoomRevision=useRef(0),torchPending=useRef(false)
  const [torchBusy,setTorchBusy]=useState(false)
  const [error, setErrorState] = useState('')
  const [announcedError, setAnnouncedError] = useState(false)
  function setError(message: string) { setAnnouncedError(false); setErrorState(message) }
  function reportAsyncError(message: string) { setAnnouncedError(true); setErrorState(message); notifyVisible(message, 'error') }

  const qrDiagnostic=useRef<ReturnType<typeof beginDiagnostic<'scanner'>>|undefined>(undefined)
  const qrErrorReported=useRef(false)
  function finishQr(status:'success'|'error'|'cancelled'){qrDiagnostic.current?.(status,status==='cancelled'?'aborted':status==='error'?'invalid':undefined);qrDiagnostic.current=undefined;qrErrorReported.current=false}
  const cameraDiagnostic=useRef<ReturnType<typeof beginDiagnostic<'scanner'>>|undefined>(undefined)
  function pauseFrames(){
    stopFrames.current?.();stopFrames.current=null
    decoder.current?.close();decoder.current=null
    setRecognizing(false)
  }
  function stopMedia(diagnosticStatus:'success'|'error'|'cancelled'|'preserve'='cancelled',reason:DiagnosticContext['reason']='superseded') {
    if(diagnosticStatus!=='preserve'){cameraDiagnostic.current?.(diagnosticStatus,diagnosticStatus==='cancelled'?'aborted':diagnosticStatus==='error'?'unknown':undefined,{reason});cameraDiagnostic.current=undefined}
    pauseFrames()
    const stream = media.current
    media.current = null
    if (stream) for (const track of stream.getTracks()) track.stop()
    if (video.current) video.current.srcObject = null
  }

  function clearCamera() {
    setCamera('off')
    setCameraChoices([])
    setActiveCameraId('')
    setCameraWarning('')
    setTorch(undefined)
    setZoom(undefined)
    touches.current.clear();pinch.current=null
    controlQueue.current=Promise.resolve();zoomRevision.current++;torchPending.current=false;setTorchBusy(false)
    setUnknownCode(false)
  }

  /** Pause hardware synchronously, even while permission is pending. Keep
   * an already decoded candidate/confirmed preview, but abort pending OFF. */
  function pauseScanner(){
    finishQr('cancelled')
    initialCameraPending.current=false
    pausedPreview.current=Boolean(candidate||receipt||shareEnvelope||results.length||foodIngredient)
    foodVision.stop('hidden');foodPopupFocus.current=null
    generation.current++
    accepted.current=null
    stopMedia('cancelled','hidden')
    if(offController.current){
      offController.current.abort('hidden');offController.current=null
      setOffResult({status:'cancelled',reason:'Поиск приостановлен. При необходимости повторите его.'})
      setOffConfirmed(false)
    }
    setOffLoading(false);setBusy(false)
    clearCamera()
  }
  function cancelOff(reason:DiagnosticContext['reason']='userCancelled') {
    offController.current?.abort(reason)
    offController.current = null
    setOffLoading(false)
    setOffResult(null)
    setOffConfirmed(false)
  }

  function cancelOperation(keepPreview=false,reason:DiagnosticContext['reason']='superseded') {
    finishQr('cancelled')
    initialCameraPending.current=false
    foodVision.stop(reason);foodPopupFocus.current=null
    generation.current++
    cancelOff(reason)
    accepted.current = null
    if(keepPreview&&media.current){pauseFrames()}else{stopMedia(reason==='actionSelected'?'success':'cancelled',reason);clearCamera()}
    setBusy(false)
  }

  function begin(preserveShare=false,keepPreview=true,reason:DiagnosticContext['reason']='superseded'): number {
    cancelOperation(keepPreview,reason)
    pausedPreview.current=false
    foodVision.resume()
    shareJob.current=null
    setShareEnvelope(undefined)
    if(!preserveShare){assembler.current=new ShareAssembler(validateShareEnvelope);hasPartial.current=false;setShareProgress(undefined)}
    setError('')
    setCandidate(null)
    setFoodIngredient(undefined)
    setReceipt(undefined)
    setResults([])
    return generation.current
  }

  function holdResult(){
    pausedPreview.current=true
    pauseFrames()
    // The preview remains live after detection. Its duration ends when hardware is released.
  }

  async function accept(gtin: string, token: number, decoded=false) {
    if (token !== generation.current || accepted.current === token) return
    accepted.current = token
    setError('')
    holdResult()
    setBusy(true)
    if(decoded)journal.record('scanner','barcodeDetected','success',undefined,undefined,{trace,context:{format:'gtin'}})
    const finish=beginDiagnostic('scanner','lookupCatalogue',trace)
    try {
      const product = onBarcode?undefined:await lookup(gtin)
      if (token !== generation.current){finish('cancelled','aborted');return}
      finish('success',undefined,{outcome:onBarcode?'notAttempted':product?'found':'notFound'})
      setCandidate({ gtin, ...(product ? { product } : {}) })
      if(!product&&!onBarcode&&decoded&&smart?.onUnknownAction)void searchOff(gtin,token)
      else notifyVisible(onBarcode?'Штрихкод распознан.':product?'Товар найден в каталоге.':'Код распознан. Добавьте карточку товара.', product?'success':'info')
    } catch(error) {
      finish(token===generation.current?'error':'cancelled',token===generation.current?errorCode(error):'aborted')
      if (token === generation.current) reportAsyncError('Не удалось открыть каталог. Повторите попытку или введите товар вручную.')
    } finally { if (token === generation.current) setBusy(false) }
  }

  async function acceptShare(text:string,token:number){
    if(!smart||token!==generation.current||accepted.current===token||shareJob.current!==null)return
    shareJob.current=token
    qrDiagnostic.current??=beginDiagnostic('scanner','qr',trace)
    try{
      const result=await assembler.current.accept(text)
      if(token!==generation.current)return
      setError('')
      if(result.status==='partial'){
        hasPartial.current=true;setShareProgress({received:result.received,total:result.total})
        return
      }
      finishQr('success')
      hasPartial.current=false;setShareProgress(undefined);accepted.current=token
      holdResult();setShareEnvelope(result.envelope)
    }catch(cause){
      if(token!==generation.current)return
      setError(cause instanceof Error?'Ошибка передачи MoreFood: '+cause.message:'Некорректный QR MoreFood.')
      if(!hasPartial.current){finishQr('error');accepted.current=token;holdResult()}
      else if(!qrErrorReported.current){qrErrorReported.current=true;journal.record('scanner','qr','error',undefined,'invalid')}
    }finally{if(shareJob.current===token)shareJob.current=null}
  }

  async function acceptScan(result: ScannerResult, token: number) {
    if(token!==generation.current||accepted.current===token)return
    if(result.kind==='share'){await acceptShare(result.text,token);return}
    if(result.kind==='product'){await accept(result.gtin,token,true);return}
    if(!smart)return
    accepted.current=token
    holdResult()
    setError('')
    journal.record('scanner','qr','success',undefined,undefined,{trace,context:{format:'receipt',outcome:'detected'}})
    setReceipt(result.fiscal)
  }

  async function handleDetection({ results:found, unsupported }: ScannerDetection, token: number, fromPhoto = false) {
    if(cropOpen.current||token!==generation.current||accepted.current===token)return
    if(found.length||unsupported)dismissFoodForCode()
    if(hasPartial.current){
      for(const result of found)if(result.kind==='share')await acceptShare(result.text,token)
      return
    }
    if(found.length===1){await acceptScan(found[0]!,token);return}
    if(found.length>1){
      if(!smart){setError('На изображении несколько товаров. Наведите камеру на один штрихкод.');return}
      accepted.current=token
      holdResult()
      setError('')
      setResults(found)
      return
    }
    if(fromPhoto)setError(unsupported?'Код на фото не поддерживается. Выберите другой кадр.':'Код на фото не распознан. Попробуйте более чёткий снимок.')
    else if(smart&&unsupported)setUnknownCode(true)
  }

  async function decodePhoto(file: File) {
    if(hasPendingAppOperation())return
    const token=begin(hasPartial.current)
    const finish=beginDiagnostic('scanner','photo',trace)
    setBusy(true)
    try {
      const pixels=await readScannerPhoto(file)
      if(token!==generation.current)return
      const local=createScannerDecoder(true)
      decoder.current=local
      const detection=await local.decode(pixels)
      await handleDetection(detection,token,true)
      if(token===generation.current)finish(detection.results.length?'success':'error',detection.results.length?undefined:'invalid')
    } catch(e) {
      if(token===generation.current)finish('error',errorCode(e))
      if(token===generation.current)reportAsyncError(e instanceof Error&&e.message.startsWith('Выберите')?e.message:'Не удалось распознать код на фото. Выберите другой файл.')
    } finally {
      finish('cancelled','aborted')
      if(token===generation.current){pauseFrames();setBusy(false);if(!pausedPreview.current)resumeFrames(token)}
    }
  }

  /** A manually chosen food photo still gets full-frame code priority.
   * Preserve the same snapshot because the code worker transfers its buffer. */
  async function decodeFoodPhoto(file:File){
    if(!smart||hasPartial.current||hasPendingAppOperation())return
    const token=begin()
    const finish=beginDiagnostic('scanner','foodPhoto',trace)
    setBusy(true)
    let local:ScannerDecoder|undefined
    try{
      const raw=await readScannerPhoto(file)
      if(token!==generation.current)return
      const checkedFrame=new ImageData(new Uint8ClampedArray(raw.data),raw.width,raw.height)
      local=createScannerDecoder(true,true)
      decoder.current=local
      const detection=await local.decode(raw)
      if(token!==generation.current)return
      if(detection.results.length){finish('success');await handleDetection(detection,token,true);return}
      if(detection.unsupported){finish('error','invalid');setError('Код на фото не поддерживается. Выберите другой снимок.');return}
      foodPopupFocus.current=dialog.current?.querySelector<HTMLElement>('[data-testid="food-photo-trigger"]')??null
      pausedPreview.current=true;foodVision.runPhoto(checkedFrame);finish('success')
    }catch(e){
      if(token===generation.current){finish('error',errorCode(e));reportAsyncError(e instanceof Error?e.message:'Не удалось обработать фото еды.')}
    }finally{
      finish('cancelled','aborted')
      if(local&&decoder.current===local){decoder.current=null;local.close()}
      if(token===generation.current){setBusy(false);if(!pausedPreview.current)resumeFrames(token)}
    }
  }

  function selectFoodProduct(product:Product){
    setFoodIngredient(undefined);cancelOperation(true);holdResult();setReceipt(undefined);setResults([]);setCandidate({gtin:product.gtin14??'',product})
  }

  function actOnFoodIngredient(ingredient:Ingredient,action:'buy'|'eat'){
    if(!smart)return
    exitReason.current='actionSelected';cancelOperation(false,'actionSelected');smart.onIngredient(ingredient,action)
  }

  async function searchOff(gtin:string,token:number) {
    // Header auto lookup only after an accepted decoded local miss. Other
    // scanners and manual entry still require the explicit lookup button.
    // Only normalized GTIN reaches this adapter, never image/GS1 payload.
    if(token!==generation.current||!onCreate||offController.current||!shown.current||document.hidden)return
    const controller = new AbortController()
    offController.current = controller
    setOffLoading(true)
    setOffConfirmed(false)
    setOffResult(null)
    try {
      const { lookupOffProduct } = await import('../../infrastructure/scanner/off')
      if (controller.signal.aborted || token !== generation.current) return
      const result = await lookupOffProduct(gtin,{signal:controller.signal,diagnosticTrace:trace})
      if (controller.signal.aborted || token !== generation.current || offController.current !== controller) return
      // Defend the UI handoff as well as relying on the response validator.
      const checked:OffLookupResult = result.status === 'found' && result.draft.gtin14 !== gtin
        ? {status:'invalid_response',reason:'Ответ относится к другому товару.'}
        : result
      setOffResult(checked)
      if (checked.status === 'found') notifyVisible('Данные Open Food Facts получены. Сверьте их с этикеткой.')
      else if (checked.status === 'not_found') notifyVisible('В Open Food Facts товар не найден.', 'info')
      else if (checked.status !== 'cancelled') notifyVisible(checked.reason, 'error')
    } catch {
      if (controller.signal.aborted || token !== generation.current || offController.current !== controller) return
      const reason = 'Не удалось выполнить онлайн-поиск. Используйте ручной ввод или фото этикетки.'
      setOffResult({status:'unavailable',reason})
      notifyVisible(reason,'error')
    } finally {
      if (offController.current === controller) {
        offController.current = null
        setOffLoading(false)
      }
    }
  }

  function openUnknownAction(intent:UnknownProductAction){
    if(!candidate||candidate.product||!smart?.onUnknownAction)return
    const gtin=candidate.gtin,draft=offResult?.status==='found'?offResult.draft:undefined
    exitReason.current='actionSelected';cancelOperation(false,'actionSelected')
    smart.onUnknownAction(intent,gtin,draft)
  }

  function openDraft(gtin: string, draft?: OffDraft) {
    exitReason.current='actionSelected';cancelOperation(false,'actionSelected')
    onCreate?.(gtin,draft)
  }
  function openLabel(gtin?: string, offDraft?: OffDraft) {
    exitReason.current='actionSelected';cancelOperation(false,'actionSelected')
    onCreateLabel?.(gtin,offDraft)
  }
  function openManual() {
    cancelOperation()
    onCreateManual?.()
  }

  function discardScanner(){
    if(hasPendingAppOperation()){notifyVisible('Дождитесь завершения сохранения.','info');return}
    exitReason.current='userClosed';cancelOperation(false,'userClosed')
    onClose()
  }

  async function close() {
    if(closing.current||hasPendingAppOperation())return
    closing.current=true
    try{
      // A completed scan result is reproducible; protect a partial transfer
      // before discarding its session.
      const dirty=hasPartial.current
      if(dirty&&!await ask(discardDraftQuestion))return
      if(!shown.current||!dialog.current?.open||hasPendingAppOperation())return
      discardScanner()
    }finally{closing.current=false}
  }
  async function cancelPartialShare(){
    if(!hasPartial.current)return
    if(await ask({title:'Прервать передачу QR?',message:'Полученные части будут забыты. Запасы и рецепты не изменятся.',confirmLabel:'Прервать',cancelLabel:'Продолжить сканирование'})){begin();resumeFrames(generation.current)}
  }

  async function startCamera(requestedId?: string,preserveShare=hasPartial.current,keepResult=false) {
    if(!shown.current||document.hidden||!dialog.current?.open||hasPendingAppOperation())return
    if (requestedId && requestedId === activeCameraId) return
    const previousId = activeCameraId
    const previousChoices = cameraChoices
    if(!requestedId&&media.current?.getVideoTracks()[0]?.readyState==='live'){
      if(!keepResult){const token=begin(preserveShare);resumeFrames(token)}
      return
    }
    if(keepResult&&cameraOpening.current===generation.current)return
    const token = keepResult?generation.current:begin(preserveShare,false,requestedId?'modeChanged':'superseded')
    cameraOpening.current=token
    setError('')
    const cameraAttempt=beginDiagnostic('scanner','camera',trace,{mode:smart?'smart':'barcode'})
    cameraDiagnostic.current=cameraAttempt
    if (!navigator.mediaDevices?.getUserMedia) {
      cameraDiagnostic.current?.('error','unavailable');cameraDiagnostic.current=undefined
      setError('Камера недоступна. Требуется защищённое соединение HTTPS и разрешение браузера. Проверьте разрешение камеры и повторите попытку.')
      cameraOpening.current=null;setCamera('off');return
    }
    setCamera('requesting')
    // Keep the manual switch controls mounted while the new stream opens.
    // They announce unavailable and ignore further presses; Stop/Close
    // still cancels the generation. Keyboard focus stays on the chosen chip.
    if(requestedId) {
      setCameraChoices(previousChoices)
      setActiveCameraId(previousId)
    }
    try {
      const devices = navigator.mediaDevices
      // Adopt each stream immediately so Stop/Close can release it even while
      // enumeration or optional zoom configuration is still pending.
      async function open(deviceId?: string): Promise<MediaStream | undefined> {
        if (token !== generation.current) return undefined
        const stream = await devices.getUserMedia({
          video:{
            ...(deviceId ? {deviceId:{exact:deviceId}} : {facingMode:{ideal:'environment'}}),
            width:{ideal:1920},height:{ideal:1080},
          },audio:false,
        })
        if (token !== generation.current) {
          for (const track of stream.getTracks()) track.stop()
          return undefined
        }
        media.current = stream
        for (const track of stream.getVideoTracks()) {
          track.addEventListener('ended', () => {
            if (media.current !== stream) return
            stopMedia('error');cancelOperation()
            reportAsyncError('Камера отключена. Повторите попытку.')
          }, { once:true })
        }
        return stream
      }
      async function fallback(deviceId?: string): Promise<MediaStream | undefined> {
        if (deviceId && token === generation.current) {
          try { return await open(deviceId) } catch { /* Fall back to browser selection once. */ }
        }
        return open()
      }
      let stream: MediaStream | undefined
      let failedSwitch = false
      if (requestedId) {
        try { stream = await open(requestedId) }
        catch {
          if (token !== generation.current) return
          failedSwitch = true
          stream = await fallback(previousId)
        }
      } else {
        stream = await open()
      }
      if (!stream || token !== generation.current) return
      let choices = await listCameras(devices)
      if (token !== generation.current) return
      const firstTrack = stream.getVideoTracks()[0]
      if (!firstTrack) throw new Error('Camera track unavailable')
      const currentId = firstTrack.getSettings?.().deviceId ?? ''
      // Only an explicit, unique main lens label justifies one automatic switch.
      const mainId = requestedId ? undefined : preferredRearCamera(choices,currentId,firstTrack.label)
      if (mainId) {
        stopMedia('preserve')
        try { stream = await open(mainId) }
        catch {
          if (token !== generation.current) return
          failedSwitch = true
          stream = await fallback(currentId)
        }
        if (!stream || token !== generation.current) return
        choices = await listCameras(devices)
        if (token !== generation.current) return
      }
      const track = stream.getVideoTracks()[0]
      if (!track || track.readyState === 'ended') throw new Error('Camera track unavailable')
      await requestOneX(track)
      if (token !== generation.current) return
      const capabilities=getScannerTrackControls(track)
      if(capabilities.focusMode?.includes('continuous')){
        try { await applyScannerTrackControls(track,{focusMode:'continuous'}) }
        catch { /* Optional autofocus, even when advertised. */ }
        if(token!==generation.current)return
      }
      if (track.readyState !== 'live') throw new Error('Camera track unavailable')
      setCameraChoices(choices)
      setActiveCameraId(track.getSettings?.().deviceId ?? '')
      const element = video.current
      if (!element) throw new Error('Video element unavailable')
      element.srcObject = stream
      await element.play()
      if (token !== generation.current) return
      const actualSettings=track.getSettings?.()
      const stats:DiagnosticContext={width:actualSettings?.width,height:actualSettings?.height,fps:actualSettings?.frameRate,facingMode:actualSettings?.facingMode as DiagnosticContext['facingMode'],permission:'granted'}
      journal.record('scanner','cameraInitialized','success',cameraAttempt.elapsed(),undefined,{trace:cameraAttempt.trace,context:stats})
      setCamera('active')
      if(capabilities.torch)setTorch(false)
      const limits=capabilities.zoom
      if(limits&&Number.isFinite(limits.min)&&Number.isFinite(limits.max)&&limits.max>limits.min){
        const actual=(track.getSettings?.() as MediaTrackSettings&{zoom?:number}|undefined)?.zoom
        setZoom({min:limits.min,max:limits.max,step:limits.step>0?limits.step:.1,value:actual??Math.min(limits.max,Math.max(limits.min,1))})
      }
      if (failedSwitch) {
        const message = 'Выбранная камера недоступна. Открыта доступная камера; можно выбрать другую.'
        setCameraWarning(message)
        notifyVisible(message, 'error')
      }
      if(!pausedPreview.current)resumeFrames(token)
    } catch(error) {
      if (token === generation.current) {
        cameraDiagnostic.current?.('error',errorCode(error),{permission:errorCode(error)==='permission_denied'?'denied':'unknown'});cameraDiagnostic.current=undefined
        cancelOperation()
        reportAsyncError('Камера недоступна или разрешение не выдано. Проверьте настройки браузера, затем повторите попытку.')
      }
    }finally{if(cameraOpening.current===token)cameraOpening.current=null}
  }

  function resumeFrames(token:number){
    const element=video.current
    if(cropOpen.current||!element||!media.current||!shown.current||document.hidden||token!==generation.current||pausedPreview.current)return
    pauseFrames();foodVision.resume();setRecognizing(true)
    cameraDiagnostic.current??=beginDiagnostic('scanner','camera',trace,{mode:smart?'smart':'barcode'})
    try{
      const local=createScannerDecoder(Boolean(smart),Boolean(smart))
      decoder.current=local
      stopFrames.current=scanLiveFrames({
        video:element,guide:()=>reticle.current,fit:'cover',decoder:local,
        isCurrent:()=>!cropOpen.current&&token===generation.current&&accepted.current!==token&&shown.current&&!document.hidden&&media.current!==null,
        onDetection:detection=>{void handleDetection(detection,token)},
        ...(smart?{
          wantsClearFrame:()=>!cropOpen.current&&token===generation.current&&shown.current&&!document.hidden&&!hasPartial.current&&shareJob.current===null&&!hasPendingAppOperation()&&foodVision.wantsFrame(),
          onClearFrame:(pixels:ImageData)=>{
            if(cropOpen.current||token!==generation.current||accepted.current===token||!shown.current||document.hidden||hasPartial.current||shareJob.current!==null||hasPendingAppOperation())return
            setUnknownCode(false)
            foodVision.offerFrame(pixels)
          },
          onCodeEvidence:()=>{if(!cropOpen.current&&token===generation.current)dismissFoodForCode()},
        }:{}),
        onError:()=>{if(cropOpen.current||token!==generation.current)return;stopMedia('error');cancelOperation();reportAsyncError('Не удалось распознать кадр камеры. Повторите попытку.')},
      })
    }catch{stopMedia('error');cancelOperation();reportAsyncError('Не удалось распознать кадр камеры. Повторите попытку.')}
  }

  function distance(){const [a,b]=[...touches.current.values()];return a&&b?Math.hypot(a.x-b.x,a.y-b.y):0}
  function pointerDown(event:PointerEvent<HTMLDivElement>){
    if(!zoom||event.pointerType!=='touch'||(event.target as HTMLElement).closest('button'))return
    touches.current.set(event.pointerId,{x:event.clientX,y:event.clientY});event.currentTarget.setPointerCapture(event.pointerId)
    if(touches.current.size===2)pinch.current={distance:distance(),zoom:zoom.value}
  }
  function pointerMove(event:PointerEvent<HTMLDivElement>){
    if(!zoom||!touches.current.has(event.pointerId))return
    touches.current.set(event.pointerId,{x:event.clientX,y:event.clientY})
    const start=pinch.current;if(!start||start.distance<=0||touches.current.size!==2)return
    const next=Math.max(zoom.min,Math.min(zoom.max,zoom.min+Math.round((start.zoom*distance()/start.distance-zoom.min)/zoom.step)*zoom.step))
    if(next!==zoom.value){setZoom({...zoom,value:next});void changeTrack({zoom:next})}
  }
  function pointerEnd(event:PointerEvent<HTMLDivElement>){touches.current.delete(event.pointerId);pinch.current=null}

  async function changeTrack(changes:{torch?:boolean;zoom?:number}) {
    const track=media.current?.getVideoTracks()[0]
    if(!track||changes.torch!==undefined&&torchPending.current)return
    if(changes.torch!==undefined){torchPending.current=true;setTorchBusy(true)}
    const revision=changes.zoom!==undefined?++zoomRevision.current:undefined
    const current=()=>media.current?.getVideoTracks()[0]===track&&(revision===undefined||revision===zoomRevision.current)
    try {
      const next=controlQueue.current.catch(()=>{}).then(async()=>{if(current())await applyScannerTrackControls(track,changes)})
      controlQueue.current=next
      await next
      if(!current())return
      if(changes.torch!==undefined)setTorch(changes.torch)
      if(changes.zoom!==undefined){
        const actual=(track.getSettings?.() as MediaTrackSettings&{zoom?:number}|undefined)?.zoom
        setZoom(previous=>previous?{...previous,value:actual??changes.zoom!}:undefined)
      }
    } catch {
      if(current()){
        setCameraWarning('Не удалось изменить настройку камеры. Сканирование продолжается.')
        const actual=(track.getSettings?.() as MediaTrackSettings&{zoom?:number}|undefined)?.zoom
        if(changes.zoom!==undefined&&actual!==undefined)setZoom(previous=>previous?{...previous,value:actual}:undefined)
      }
    }finally{if(changes.torch!==undefined&&current()){torchPending.current=false;setTorchBusy(false)}}
  }

  function scanAgain() {
    if(hasPendingAppOperation())return
    void startCamera(undefined,false)
  }

  function cancelFoodPhoto(){
    foodVision.stop('userCancelled');pausedPreview.current=false
    if(media.current)resumeFrames(generation.current)
  }
  function resumeScanner(){
    shown.current=true
    if(dialog.current&&!dialog.current.open)dialog.current.showModal()
    if(!document.hidden)void startCamera(undefined,true,true)
  }
  // The inline-operation registry invokes resume after commit (also outside
  // React event handlers). Point its stable callback at the latest committed
  // scanner handler, including the current candidate and generation guards.
  const resumeScannerRef=useRef<()=>void>(()=>{})
  useLayoutEffect(()=>{resumeScannerRef.current=resumeScanner})
  const resumeRegistered=useCallback(()=>resumeScannerRef.current(),[])
  const registration=useInlineOperation({
    label:smart?'Сканер':'Сканер товара',status:busy||camera!=='off'||offLoading?'running':error||(offResult&&offResult.status!=='found'&&offResult.status!=='not_found'&&offResult.status!=='cancelled')?'error':candidate||receipt||shareEnvelope||shareProgress||results.length?'ready':'draft',
    dirty:true,onCancel:discardScanner,
    onSuspend:()=>{shown.current=false;cropOpen.current=false;foodVision.resumeAfterCrop();setCropFile(undefined);pauseScanner();dialog.current?.close()},
    onResume:resumeRegistered,
  })
  const initialVisible=useRef(registration.visible)
  const onVisibilityChange=useEffectEvent(()=>{setPageHidden(document.hidden);if(document.hidden)pauseScanner();else if(shown.current&&dialog.current?.open)void startCamera(undefined,true,true)})
  const onPageHide=useEffectEvent(()=>{setPageHidden(true);pauseScanner()})
  const onPageShow=useEffectEvent(()=>{setPageHidden(document.hidden);if(shown.current&&!document.hidden&&dialog.current?.open)void startCamera(undefined,true,true)})
  const startInitialCamera=useEffectEvent(()=>{
    if(!initialCameraPending.current)return
    initialCameraPending.current=false
    if(!shown.current||document.hidden||!dialog.current?.open||hasPendingAppOperation()){clearCamera();return}
    void startCamera(undefined,true,true)
  })
  const startSession=useEffectEvent(()=>{sessionDiagnostic.current=beginDiagnostic('scanner','session',trace,{mode:smart?'smart':'barcode'})})
  const releaseOnUnmount=useEffectEvent(()=>{finishQr('cancelled');stopMedia('cancelled',exitReason.current);sessionDiagnostic.current?.(exitReason.current==='actionSelected'?'success':'cancelled',exitReason.current==='actionSelected'?undefined:'aborted',{reason:exitReason.current});sessionDiagnostic.current=undefined})
  useEffect(()=>{
    document.addEventListener('visibilitychange',onVisibilityChange)
    window.addEventListener('pagehide',onPageHide)
    window.addEventListener('pageshow',onPageShow)
    return ()=>{
      document.removeEventListener('visibilitychange',onVisibilityChange)
      window.removeEventListener('pagehide',onPageHide)
      window.removeEventListener('pageshow',onPageShow)
    }
  },[])
  useEffect(() => {
    const element = dialog.current
    startSession()
    const operationRef = generation
    shown.current=initialVisible.current
    if (element && !element.open && initialVisible.current) element.showModal()
    const frame=window.requestAnimationFrame(startInitialCamera)
    return () => {
      window.cancelAnimationFrame(frame)
      shown.current=false
      operationRef.current++
      offController.current?.abort(exitReason.current)
      offController.current = null
      releaseOnUnmount()
      if (element?.open) element.close()
    }
  }, [])

  const unknownActions=smart?.onUnknownAction&&candidate&&!candidate.product?<div className={styles.controls} aria-label="Действия с товаром">
          <Button icon="add" disabled={offLoading} onClick={()=>openUnknownAction('create')}>Создать товар</Button>
          <Button icon="check" variant="tonal" disabled={offLoading} onClick={()=>openUnknownAction('buy')}>Купить</Button>
          <Button icon="meal-plan" variant="secondary" disabled={offLoading} onClick={()=>openUnknownAction('eat')}>{consumptionAction(undefined,'Употребить')} сейчас</Button>
          {offResult?.status==='found'&&<Button variant="text" onClick={()=>openDraft(candidate.gtin)}>Без данных OFF</Button>}
        </div>:null

  function closeScannerPopover(){
    // Close the disclosure first, not its containing modal or camera session.
    const element=dialog.current
    const popover=element?.querySelector<HTMLElement>('[popover]:popover-open')
    if(!element||!popover)return false
    popover.hidePopover()
    Array.from(element.querySelectorAll<HTMLButtonElement>('button[popovertarget]')).find(button=>button.getAttribute('popovertarget')===popover.id)?.focus({preventScroll:true})
    return true
  }

  return <dialog ref={dialog} className={styles.dialog} data-glass-exempt aria-label={smart?'Сканер':'Сканировать товар'} onKeyDown={event=>{
    // Capture keyboard Escape before the browser's native close watcher can
    // blur the mobile input. Native cancel remains the path for system Back.
    if(!cropOpen.current&&event.key==='Escape'&&!event.nativeEvent.isComposing&&!event.defaultPrevented){event.preventDefault();event.stopPropagation();if(closeScannerPopover())return;if(foodVision.popupOpen){closeFoodPopup();return}void close()}
  }} onCancel={event => { event.preventDefault();event.stopPropagation(); if(cropOpen.current)return;if(closeScannerPopover())return;if(foodVision.popupOpen){closeFoodPopup();return} void close() }}>
    <header className={styles.header}><h2>{smart?'Сканер':'Сканер товара'}</h2><div className={styles.headerActions}>{registration.managed&&<IconButton icon="minimize" label="Свернуть" onClick={registration.minimize}/>}<IconButton className={styles.iconAction} icon="close" label="Закрыть сканер" onClick={close}/></div></header>
    <Card variant="outlined" className={styles.capture} >
    {smart&&<div className={styles.capabilityHeader} data-scanner-capabilities data-motion-active={registration.visible&&!pageHidden&&!cropFile}>
      <div className={styles.capabilityVisual}>
        <span className={styles.srStatus}>Сканируйте: чеки, еду, штрих-код и QR-код.</span>
        <span aria-hidden="true" className={styles.capabilityTitle}>Сканируйте</span>
        <div aria-hidden="true" className={styles.capabilityWindow} data-testid="scanner-capability-window">
          <div className={styles.capabilityTrack} data-testid="scanner-capability-track">
            {(['Чеки','Еду','Штрих-код','QR-код','Чеки'] as const).map((word,index)=>
              <span key={index} className={styles.capabilityWord} data-capability={(['receipt','food','barcode','qr','receipt'] as const)[index]} data-repeat={index===4||undefined}>{word}</span>)}
          </div>
        </div>
      </div>
      {smart.onUnknownAction&&<InfoBadgePopover variant="question" label="Приватность сканера">В Open Food Facts отправляем только штрихкод, если товара нет. Фото и маркировка не передаются.</InfoBadgePopover>}
    </div>}
    <div className={styles.previewFrame} hidden={camera==='off'} data-testid="scanner-preview" data-zoomable={Boolean(zoom)} onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={pointerEnd} onPointerCancel={pointerEnd} onLostPointerCapture={pointerEnd} data-scanning={camera==='active'&&recognizing}>
      <video ref={video} className={styles.video} playsInline muted autoPlay aria-label="Изображение с камеры" />
      {camera==='active'&&<div ref={reticle} className={styles.reticle} aria-hidden="true" data-testid="scanner-reticle">{recognizing&&<span className={styles.scanLine} data-testid="scanner-scan-line"/>}</div>}
      {camera==='active'&&torch!==undefined&&<IconButton className={styles.torch} icon="flash" label={torch?'Выключить фонарь':'Включить фонарь'} variant={torch?'primary':'tonal'} aria-pressed={torch} disabled={torchBusy} onClick={()=>void changeTrack({torch:!torch})}/>}
      {camera==='requesting'&&<div role="status" className={styles.cameraPending}> {cameraChoices.length?'Переключение камеры…':'Ожидание разрешения камеры…'}</div>}
      {smart&&camera==='active'&&recognizing&&Boolean(foodVision.result?.candidates.length)&&<div className={styles.foodOverlay}><FoodCandidateTrigger vision={foodVision} popupId={foodPopupId} onClick={foodVision.popupOpen?closeFoodPopup:openFoodPopup}/></div>}
    </div>
    <div className={styles.captureToolbar}>
      {camera==='active'&&recognizing&&<span role="status" className={styles.srStatus}>Поиск кода</span>}
      {camera==='off'&&!pageHidden&&registration.visible&&<Button icon="camera" variant="tonal" disabled={busy} onClick={()=>void startCamera(undefined,true,true)}>Включить камеру</Button>}
      {camera==='active'&&!recognizing&&!busy&&!candidate&&!receipt&&!shareEnvelope&&!results.length&&!foodIngredient&&<Button icon="repeat" variant="tonal" onClick={scanAgain}>Сканировать ещё</Button>}
      {smart&&<><input ref={photoInput} data-testid="scanner-code-photo-input" type="file" accept="image/jpeg,image/png,image/webp" hidden disabled={busy||camera==='requesting'} onChange={event=>{
        const file=event.currentTarget.files?.[0];event.currentTarget.value=''
        if(file){cropOpen.current=true;pauseFrames();foodVision.pauseForCrop();foodPopupFocus.current=null;setCropFile(file)}
      }}/><Button className={styles.uploadPhoto} icon="upload" data-testid="food-photo-trigger" variant="tonal" disabled={busy||camera==='requesting'} onClick={()=>photoInput.current?.click()}>Загрузить фото</Button></>}
    </div>
    {cameraWarning&&<p className={styles.error} data-testid="scanner-camera-warning">{cameraWarning}</p>}
    {unknownCode&&<p className={styles.hint} role="status">Этот код не поддерживается. Наведите камеру на другой код.</p>}
    {camera!=='off'&&(cameraChoices.length>1||zoom)&&<ExpansionItem heading="Настройки камеры">
      <div className={styles.cameraSwitcher}>
       {cameraChoices.length>0&&<div role="group" aria-label="Камера / объектив" className={styles.cameraChoices}>
        {cameraChoiceLabels(cameraChoices).map((label,index)=>{
          const choice=cameraChoices[index]!,selected=camera==='active'&&choice.deviceId===activeCameraId
          return <Button key={choice.deviceId} className={styles.cameraChoice} variant={selected?'primary':'tonal'} icon={selected?'check':undefined}
            aria-pressed={selected} aria-disabled={camera==='requesting'||undefined} onClick={()=>{if(camera==='active'&&choice.deviceId!==activeCameraId)void startCamera(choice.deviceId)}}>{label}</Button>
        })}
       </div>}
       {camera==='active'&&!cameraChoices.some(choice=>choice.deviceId===activeCameraId)&&<p className={styles.hint}>Текущая камера выбрана браузером.</p>}
       {camera==='active'&&zoom&&<label className={styles.file}>Приближение
        <input type="range" min={zoom.min} max={zoom.max} step={zoom.step} value={zoom.value} onChange={event=>{const value=Number(event.currentTarget.value);setZoom({...zoom,value});void changeTrack({zoom:value})}}/></label>}
      </div>
    </ExpansionItem>}
    {smart&&!foodIngredient&&!candidate&&!receipt&&!shareProgress&&!shareEnvelope&&!results.length&&<FoodVisionPanel vision={foodVision} popupId={foodPopupId} cameraActive={camera==='active'&&recognizing} onCancelPhoto={cancelFoodPhoto} onProduct={selectFoodProduct} onIngredient={actOnFoodIngredient} onOpenPopup={openFoodPopup} onClosePopup={closeFoodPopup}/>}
    {!smart&&(onCreateManual||onCreateLabel)&&<ExpansionItem heading="Другие способы">
      <div className={styles.manual}>
      {onCreateManual&&<Button icon="edit" variant="tonal" onClick={openManual}>Без штрихкода</Button>}
      {onCreateLabel&&<Button icon="camera" variant="text" onClick={()=>openLabel()}>Фото этикетки без штрихкода</Button>}
      </div>
    </ExpansionItem>}
    </Card>
    {smart&&foodIngredient&&<Card variant="outlined" className={styles.result} aria-label="Выбранный ингредиент"><strong>{foodIngredient.name}</strong><div className={styles.controls}><Button onClick={()=>actOnFoodIngredient(foodIngredient,'eat')}>{consumptionAction(foodIngredient.baseUnit)}</Button><Button variant="secondary" onClick={()=>actOnFoodIngredient(foodIngredient,'buy')}>Купить</Button><Button variant="text" onClick={scanAgain}>Выбрать другую еду</Button></div></Card>}
    {shareProgress&&<Card variant="outlined" className={styles.result} aria-label="Части передачи MoreFood"><h3>Получено {shareProgress.received} из {shareProgress.total}</h3><p className={styles.hint}>Покажите остальные части. Порядок не важен; повтор не добавит часть.</p><Button variant="tonal" onClick={()=>void cancelPartialShare()}>Отменить передачу</Button></Card>}
    {busy && <p role="status">Распознавание или поиск…</p>}
    {error && <p id={errorId} className={styles.error} data-testid="scanner-error" role={announcedError ? undefined : "alert"}>{error}</p>}
    {candidate && <Card variant="outlined" className={styles.result} aria-label="Результат сканирования">
      <h3>{onBarcode?'Штрихкод распознан':candidate.product ? 'Товар найден' : smart?.onUnknownAction&&offResult?.status==='found'?'Товар найден в Open Food Facts':'Товар не найден в каталоге'}</h3>
      {candidate.gtin&&<Badge data-selectable-text tone={candidate.product ? "success" : "info"}>GTIN: {displayGTIN(candidate.gtin)}</Badge>}
      {onBarcode?<Button icon="check" onClick={()=>{cancelOperation();onBarcode(candidate.gtin)}}>Использовать штрихкод</Button>:candidate.product ? <>
        <strong>{candidate.product.name}{candidate.product.brand ? ` · ${candidate.product.brand}` : ''}</strong>
        <p>{candidate.product.packageQty ? `${candidate.product.packageQty / 1000} ${unitLabels[candidate.product.packageUnit]}` : 'На развес / поштучно'}</p>
        <NutritionPreview nutrition={candidate.product.nutrition} />
        <p className={styles.detailText}>Состав: {candidate.product.composition ?? 'не указан'}</p>
        <SourcePreview provenance={candidate.product} />
        {smart?<div className={styles.controls}>
          <Button icon="check" onClick={()=>{exitReason.current='actionSelected';cancelOperation(false,'actionSelected');smart.onBuy(candidate.product!)}}>Купил</Button>
          <Button icon="meal-plan" variant="secondary" onClick={()=>{exitReason.current='actionSelected';cancelOperation(false,'actionSelected');smart.onEat(candidate.product!)}}>{consumptionAction(smart.ingredientUnit?.(candidate.product),'Употребить')} сейчас</Button>
        </div>:<Button icon="check" onClick={() => { cancelOperation(); onSelect(candidate.product!) }}>Выбрать найденный товар</Button>}
        {onSupplementLabel && needsLabel(candidate.product) && <Button icon="camera" variant="tonal" onClick={() => {
          cancelOperation()
          onSupplementLabel(candidate.product!)
        }}>Дополнить по фото этикетки</Button>}
      </> : <>
        {onCreate && <Card variant="outlined" className={styles.offPanel} aria-label="Онлайн-поиск Open Food Facts">
          {!smart?.onUnknownAction&&<p className={styles.hint}>По нажатию отправим в Open Food Facts только штрихкод {displayGTIN(candidate.gtin)}. Фото, полный код маркировки и данные каталога не отправляются.</p>}
          {offLoading ? <>
            <p role="status">Поиск в Open Food Facts…</p>
            <Button icon="close" variant="tonal" onClick={()=>{cancelOff();setOffResult({status:'cancelled',reason:'Поиск отменён. Можно продолжить вручную.'})}}>Отменить онлайн-поиск</Button>
          </> : offResult?.status !== 'found' && <Button icon="search" variant="secondary" onClick={()=>void searchOff(candidate.gtin,generation.current)}>Найти в Open Food Facts</Button>}
          {offResult && offResult.status !== 'found' && <p data-testid="scanner-off-outcome" className={offResult.status==='not_found'||offResult.status==='cancelled'?styles.hint:styles.error}>
            {offResult.reason}
            {offResult.retryAfterSeconds !== undefined && <> Повторите не ранее чем через {offResult.retryAfterSeconds} сек.</>}
          </p>}
          {offResult?.status === 'found' && <div className={styles.offDraft} aria-label="Черновик Open Food Facts" role="region">
            <Badge tone="info">Данные сообщества · проверьте этикетку</Badge>
            <strong>{offResult.draft.name ?? 'Название не указано'}</strong>
            {smart?.onUnknownAction&&unknownActions}
            <p>Бренд: {offResult.draft.brand ?? 'не указан'}</p>
            <p>Масса / объём: {offResult.draft.packageQty !== undefined && offResult.draft.packageUnit ? `${offResult.draft.packageQty/1000} ${unitLabels[offResult.draft.packageUnit]}` : 'не указаны'}</p>
            <NutritionPreview nutrition={offResult.draft.nutrition} unconfirmedNutrition={offResult.draft.unconfirmedNutrition} />
            <p className={styles.detailText}>Состав: {offResult.draft.composition ?? 'не указан'}</p>
            <SourcePreview provenance={offResult.draft.provenance} />
            {offResult.draft.missing.length>0 && <div className={styles.missing}><strong>Не заполнено</strong><ul>{offResult.draft.missing.map((field,index)=><li key={index}>{field}</li>)}</ul></div>}
            {offResult.draft.ambiguous.length>0 && <div className={styles.missing}><strong>Требует уточнения</strong><ul>{offResult.draft.ambiguous.map((field,index)=><li key={index}>{field}</li>)}</ul></div>}
            {smart?.onUnknownAction?<p className={styles.hint}>Проверьте карточку перед сохранением.</p>:<>
              <p className={styles.hint}>Карточка останется редактируемой. Неизвестные данные не заменяются догадками; товар ещё не сохранён.</p>
              <label className={styles.confirm}><input type="checkbox" required checked={offConfirmed} onChange={event=>setOffConfirmed(event.target.checked)} /><RequiredText>Хочу перенести эти данные в черновик и проверить их по упаковке.</RequiredText></label>
              <Button icon="check" disabled={!offConfirmed} onClick={()=>{if(offConfirmed) openDraft(candidate.gtin,offResult.draft)}}>Открыть черновик с данными OFF</Button>
            </>}
          </div>}
        </Card>}
        {smart?.onUnknownAction?offResult?.status!=='found'&&unknownActions:onCreate&&<Button icon="add" onClick={() => openDraft(candidate.gtin)}>Создать карточку товара</Button>}
        {onCreateLabel && <Button icon="camera" variant="tonal" onClick={() => {
          const draft = (smart?.onUnknownAction||offConfirmed) && offResult?.status === 'found' ? offResult.draft : undefined
          openLabel(candidate.gtin,draft)
        }}>Распознать фото этикетки</Button>}
      </>}
      <p className={styles.hint}>Сканирование не проверяет подлинность маркировки и не добавляет товар в запасы автоматически.</p>
      <Button icon="repeat" variant="tonal" onClick={scanAgain}>{smart?'Сканировать ещё':'Сканировать другой код'}</Button>
    </Card>}
    {!!results.length&&<Card variant="outlined" className={styles.result} aria-label="Результат сканирования">
      <h3>В кадре несколько кодов</h3>
      <p className={styles.hint}>Выберите нужный код или наведите камеру заново.</p>
      {results.map(result=><Button key={scannerResultKey(result)} variant="tonal" onClick={()=>void acceptScan(result,begin())}>
        {result.kind==='share'?'Передача MoreFood':result.kind==='product'?'Товар · '+displayGTIN(result.gtin):'Чек · '+result.fiscal.timestamp.replace('T',' ')+' · '+receiptAmount(result.fiscal.totalMinor)}
      </Button>)}
      <Button icon="repeat" variant="tonal" onClick={scanAgain}>Сканировать ещё</Button>
    </Card>}
    {shareEnvelope&&smart&&<><ShareReceivePanel key={shareEnvelope.transferId} envelope={shareEnvelope} onDone={()=>setBusy(false)} onBusyChange={setBusy}/><Button icon="repeat" variant="tonal" disabled={busy} onClick={scanAgain}>Сканировать ещё</Button></>}
    {receipt&&smart&&<Card variant="outlined" className={styles.result} aria-label="Результат сканирования">
      <h3>QR кассового чека</h3>
      <strong>{receiptAmount(receipt.totalMinor)}</strong>
      <p>{receipt.timestamp.replace('T',' ')}</p>
      <p className={styles.hint}>{receipt.operation==='sale'?'Реквизиты прочитаны. Добавьте товарные позиции из чека.':'Этот тип расчёта нельзя добавить как покупку.'}</p>
      {receipt.operation==='sale'&&<Button onClick={()=>{exitReason.current='actionSelected';cancelOperation(false,'actionSelected');smart.onReceipt(receipt)}}>Добавить позиции чека</Button>}
      <Button icon="repeat" variant="tonal" onClick={scanAgain}>Сканировать ещё</Button>
    </Card>}
    {cropFile&&<ImageCropDialog file={cropFile} onCancel={()=>{cropOpen.current=false;foodVision.resumeAfterCrop();setCropFile(undefined);if(!pausedPreview.current)resumeFrames(generation.current)}} onSelect={file=>{cropOpen.current=false;foodVision.resumeAfterCrop();setCropFile(undefined);const token=generation.current;requestAnimationFrame(()=>{if(token===generation.current&&shown.current&&!document.hidden&&dialog.current?.open)void (hasPartial.current?decodePhoto(file):decodeFoodPhoto(file))})}}/>}
  </dialog>
}

function receiptAmount(minor: number) {
  return new Intl.NumberFormat('ru-RU',{style:'currency',currency:'RUB'}).format(minor/100)
}
