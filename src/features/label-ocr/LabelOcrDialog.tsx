import {beginDiagnostic,errorCode,type DiagnosticTrace} from '../../infrastructure/diagnostics/journal'
import { FloatingLabel } from '../../ui/FloatingLabel'
import { useEffect, useId, useRef, useState, type FormEvent, type ComponentProps } from 'react'
import { parseLabel, parseLabelFrames, validateReviewedLabel, type LabelDraft, type LabelFrame, type LabelUnit, type ReviewedLabel } from '../../domain/label/parser'
import type { ProductField } from '../../domain/catalogue/types'
import {
  initialTransform, inspectLabelPhoto, mapFramePointToSource, prepareLabelFrame,
  type PictureTransform,
} from '../../infrastructure/ocr/image-preparation'
import type { OcrBlock, OcrPoint, RecognizedImage } from '../../infrastructure/ocr/recognition-types'
import styles from './LabelOcrDialog.module.css'
import { Button as M3Button, Card, ExpansionItem } from '../../ui/components'
import { nextRecognitionProgress, preparingPhotos, type RecognitionProgress } from './recognitionProgress'
import { clearFieldError, markFieldError, focusField } from '../../ui/formValidation'
import { RequiredText, RequiredMark } from '../../ui/RequiredText'
import { readReviewForm, reviewText, type ReviewErrors } from './reviewForm'
import { ChoiceGroup } from '../../ui/ChoiceGroup'
import { OcrLanguagePicker } from './OcrLanguagePicker'
import { readOcrLanguagePreference, saveOcrLanguagePreference } from './ocrLanguagePreference'
import { LabelPhotoCapture } from './LabelPhotoCapture'
import { useOperationReport, useOperationVisibilityCheck } from '../../app/operations'
import { useNotify } from '../../ui/notify'
import {discardDraftQuestion,useQuestion} from '../../ui/QuestionDialog'
import {
  groupForControl, manualProductFields, nutritionValues, packageValues, readGroup, reviewValues,
  type Evidence, type ReviewControl, type ReviewGroup, type ReviewSelections, type ReviewValues,
} from './labelReviewState'

function Button({ variant = 'primary', className = '', ...props }: ComponentProps<typeof M3Button>) {
  return <M3Button {...props} variant={variant} className={`${styles.action} ${styles['action_'+variant]} ${className}`} />
}

export interface LabelReviewDraft extends ReviewedLabel {
  rawFront: string
  rawBack: string
  manualFields?: ProductField[]
  nutritionPreparation?: 'dry' | 'prepared'
  /** Only the original individually selected for persistence. */
  primaryPhoto?: File
}

interface Picture { file: File; url: string; transform: PictureTransform }
type PreparedFrame = Awaited<ReturnType<typeof prepareLabelFrame>>
type FrameDiagnostics = Pick<PreparedFrame, 'geometry' | 'quality'> & { preparationMs: number }
interface Frame {
  id: string
  label: string
  textLabel: string
  kind: LabelFrame['kind']
  picture?: Picture
  raw: string
  rawManual?: boolean
  parsed: string
  result?: RecognizedImage
  diagnostics?: FrameDiagnostics
}
function populatedFrame(frame:Frame):boolean {
  return Boolean(frame.picture||frame.raw.trim()||frame.parsed.trim()||frame.result)
}
const initialFrames = (): Frame[] => [
  { id: 'front', label: 'Лицевая сторона', textLabel: 'Текст лицевой стороны', kind: 'front', raw: '', parsed: '' },
  { id: 'back', label: 'Оборотная сторона', textLabel: 'Текст оборотной стороны', kind: 'other', raw: '', parsed: '' },
]
const frameKinds = [
  { value: 'front', label: 'Лицевая сторона' }, { value: 'nutrition', label: 'КБЖУ' },
  { value: 'composition', label: 'Состав' }, { value: 'other', label: 'Другое' },
] as const
const nutrientLabels = { kcal:'Энергия, ккал', proteinG:'Белки, г', fatG:'Жиры, г', carbsG:'Углеводы, г' } as const
const nutrientKeys = Object.keys(nutrientLabels) as Array<keyof typeof nutrientLabels>
const unitText = { g:'г', ml:'мл', pcs:'шт.' }
const basisText = { per100g:'На 100 г', per100ml:'На 100 мл', perServing:'На порцию' }
const fieldLabels = { name:'Название', brand:'Бренд', package:'Нетто', composition:'Состав' }
const candidateGroups = Object.keys(fieldLabels) as Array<keyof typeof fieldLabels>
const maxFrames = 6

interface ReviewOption {
  label: string
  values: Partial<ReviewValues>
  evidence: Evidence
  id?: string
  preparation?: 'dry' | 'prepared'
}
interface Highlight { frameId: string; polygon: OcrPoint[] }

async function preparePicture(picture: Picture) {
  const started = performance.now()
  const { blob, geometry, quality } = await prepareLabelFrame(picture.file, picture.transform, picture.url)
  return { blob, diagnostics:{ geometry, quality, preparationMs:performance.now() - started } }
}

export function LabelOcrDialog({ onApply, onCancel, onDraftChange, existing, requireNet = true,diagnosticTrace }: {
  diagnosticTrace?:DiagnosticTrace
  onApply: (draft: LabelReviewDraft) => void; onCancel: () => void; onDraftChange?: (dirty: boolean) => void
  existing?: { name: string; qty: string; unit: LabelUnit }
  requireNet?: boolean
}) {
  const notify = useNotify(),ask=useQuestion()
  const closing=useRef(false),mounted=useRef(true)
  const scopeId = useId()
  const visible = useOperationVisibilityCheck()
  const [languages, setLanguages] = useState(readOcrLanguagePreference)
  const [engine,setEngine]=useState<'tesseract'|'paddle'>('tesseract')
  const [frames, setFrames] = useState(initialFrames)
  const currentFrames = useRef(frames)
  const pictureUrls = useRef(new Set<string>())
  const photoRequests = useRef(new Map<string, symbol>())
  const nextFrameNumber = useRef(3)
  const nextRecognitionNumber = useRef(1)
  const [cameraFrame, setCameraFrame] = useState<string>()
  const [photoChoice, setPhotoChoice] = useState<string>()
  const [highlight, setHighlight] = useState<Highlight>()
  const [draft, setDraft] = useState<LabelDraft>(() => parseLabel(''))
  const [selections, setSelections] = useState<ReviewSelections>({})
  const [revision, setRevision] = useState(0)
  const [error, setErrorState] = useState('')
  const [announcedError, setAnnouncedError] = useState(false)
  const [validationWarnings, setValidationWarnings] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState<RecognitionProgress>()
  const [rawEdited, setRawEdited] = useState(false)
  const controller = useRef<AbortController | null>(null)
  const reviewFormRef = useRef<HTMLFormElement>(null)
  const selectedPhotos = frames.filter(frame => frame.picture)
  const rawDirty = frames.some(frame => frame.raw !== frame.parsed)
  const hasText = frames.some(frame => frame.raw.trim())
  const hasUserEdits = rawEdited || photoChoice !== undefined || busy || cameraFrame!==undefined ||
    frames.some(frame=>Boolean(frame.picture||frame.raw.trim()||frame.parsed.trim())) ||
    frames.some(frame => frame.picture && (frame.picture.transform.rotate || Object.values(frame.picture.transform.crop).some(Boolean))) ||
    Object.values(selections).some(selection => selection.manual.length || selection.optionId)
  const existingQty = Number(existing?.qty.replace(',', '.'))
  const existingNet = existing && Number.isFinite(existingQty) && existingQty > 0
    ? { value:existingQty, unit:existing.unit } : null
  const values = reviewValues({
    ...draft, name:draft.name ?? existing?.name ?? null, net:draft.net ?? existingNet,
  }, selections)
  const hasNutrition = nutrientKeys.some(key => values[key].trim())
  const needsServing = hasNutrition && values.basis === 'perServing'

  useOperationReport({
    label:'Распознавание этикетки', status:busy?'running':error?'error':hasText?'ready':'draft',
    progress:busy?progress?.fraction:undefined, dirty:true,
  })
  useEffect(() => onDraftChange?.(hasUserEdits), [hasUserEdits, onDraftChange])
  useEffect(() => {
    mounted.current=true
    const urls = pictureUrls.current
    const requests = photoRequests.current
    return () => {
      mounted.current=false
      controller.current?.abort()
      for (const url of urls) URL.revokeObjectURL(url)
      urls.clear()
      requests.clear()
    }
  }, [])

  function setError(message: string) { setAnnouncedError(false); setErrorState(message) }
  function reportAsyncError(message: string) {
    const announce = visible() && !document.hidden
    setAnnouncedError(announce)
    setErrorState(message)
    if (announce) notify(message, 'error')
  }

  function storeFrames(next: Frame[]) {
    currentFrames.current = next
    setFrames(next)
  }

  function updateFrame(id: string, update: (frame: Frame) => Frame) {
    const next = currentFrames.current.map(frame => frame.id === id ? update(frame) : frame)
    storeFrames(next)
    return next
  }

  function reparse(next: readonly Frame[]) {
    setDraft(parseLabelFrames(next.map(frame => ({
      id:frame.id, kind:frame.kind, text:frame.parsed,
      ...(frame.result?.text === frame.parsed ? { blocks:frame.result.words, lines:frame.result.lines } : {}),
    }))))
    setRevision(old => old + 1)
    setValidationWarnings([])
  }

  function releasePicture(picture?: Picture) {
    if (!picture) return
    URL.revokeObjectURL(picture.url)
    pictureUrls.current.delete(picture.url)
  }

  function invalidateFrame(id: string, picture?: Picture) {
    const previous = currentFrames.current.find(frame => frame.id === id)
    if (!previous) return
    photoRequests.current.delete(id)
    if (previous.picture?.url !== picture?.url) releasePicture(previous.picture)
    const samePhoto = previous.picture?.url === picture?.url
    const next = updateFrame(id, frame => ({
      ...frame, picture, raw:frame.rawManual ? frame.raw : '',
      parsed:samePhoto && frame.rawManual && frame.parsed !== frame.result?.text ? frame.parsed : '',
      result:undefined, diagnostics:undefined,
    }))
    setHighlight(current => current?.frameId === id ? undefined : current)
    if (previous.parsed.trim()) {
      reparse(next)
      setError(previous.rawManual ? 'Кадр изменён. Ручной текст доступен для проверки.' : 'Кадр изменён. Распознайте его заново или заполните поля вручную.')
    } else setError('')
  }

  async function choosePhoto(id: string, file: File, transform=initialTransform()) {
    const request = Symbol()
    const finish=beginDiagnostic('ocr','readPhoto',diagnosticTrace)
    photoRequests.current.set(id, request)
    try {
      // Invalid files must not ask to discard a usable frame. Validate before
      // opening the question, but do not revoke or change old data yet.
      await inspectLabelPhoto(file)
      if (photoRequests.current.get(id) !== request || controller.current) return
      const previous = currentFrames.current.find(frame => frame.id === id)
      if (!previous) return
      if (populatedFrame(previous)) {
        if (!visible() || document.hidden || !await ask({title:'Заменить кадр?',message:'Прежнее фото и распознанные данные кадра будут заменены. Ручной текст и правки полей сохранятся.',confirmLabel:'Заменить кадр',cancelLabel:'Оставить прежний'})) return
      }
      if (!mounted.current || photoRequests.current.get(id) !== request || controller.current || currentFrames.current.find(frame => frame.id === id) !== previous) return
      const url = URL.createObjectURL(file)
      pictureUrls.current.add(url)
      invalidateFrame(id, { file, url, transform });finish('success')
    } catch (e) {
      if (photoRequests.current.get(id) === request){finish('error',errorCode(e));reportAsyncError(e instanceof Error ? e.message : 'Фото не удалось прочитать.')}
    } finally {
      finish('cancelled','aborted')
      if (photoRequests.current.get(id) === request) photoRequests.current.delete(id)
    }
  }

  function removePhotoUnchecked(id: string) {
    if (photoChoice === id) setPhotoChoice('none')
    invalidateFrame(id)
  }

  async function removePhoto(id: string) {
    const previous=currentFrames.current.find(frame=>frame.id===id)
    if(!previous||controller.current)return
    if(populatedFrame(previous)&&!await ask({title:'Убрать кадр?',message:'Фото и распознанные данные кадра будут удалены. Ручной текст и правки полей останутся.',confirmLabel:'Убрать кадр',cancelLabel:'Оставить фото'}))return
    if(!mounted.current||!visible()||controller.current||currentFrames.current.find(frame=>frame.id===id)!==previous)return
    removePhotoUnchecked(id)
  }

  async function removeFrame(id: string) {
    const previous=currentFrames.current.find(frame=>frame.id===id)
    if(!previous||controller.current)return
    if(populatedFrame(previous)&&!await ask({title:'Удалить слот фото?',message:'Фото, текст и распознанные данные этого слота будут удалены. Ручные правки полей останутся.',confirmLabel:'Удалить слот',cancelLabel:'Оставить слот'}))return
    if(!mounted.current||!visible()||controller.current||currentFrames.current.find(frame=>frame.id===id)!==previous)return
    removePhotoUnchecked(id)
    storeFrames(currentFrames.current.filter(frame => frame.id !== id))
    if (cameraFrame === id) setCameraFrame(undefined)
  }

  function addFrame() {
    if (currentFrames.current.length >= maxFrames) return
    const number = nextFrameNumber.current++
    storeFrames([...currentFrames.current, {
      id:'frame-' + number, label:'Фото ' + number, textLabel:'Текст кадра ' + number, kind:'other', raw:'', parsed:'',
    }])
  }

  async function recognize(target?: string) {
    if (controller.current) return
    const chosen = currentFrames.current.flatMap(frame =>
      frame.picture && (!target || target === frame.id) ? [{ id:frame.id, picture:frame.picture }] : [])
    if (!chosen.length) return
    const abort = new AbortController()
    controller.current = abort
    const requestNumber = nextRecognitionNumber.current++
    setCameraFrame(undefined)
    setBusy(true)
    setError('')
    setProgress(preparingPhotos())
    const isCurrent = () => controller.current === abort && !abort.signal.aborted
    const startedImages: FrameDiagnostics[] = []
    const received = new Set<number>()

    function applyResult(image: RecognizedImage) {
      const job = chosen[image.imageIndex]
      const prepared = startedImages[image.imageIndex]
      if (!isCurrent() || !job || !prepared || received.has(image.imageIndex)) return
      const current = currentFrames.current.find(frame => frame.id === job.id)
      if (current?.picture !== job.picture) return
      const mapped = (blocks: OcrBlock[] | undefined) => blocks?.map(block => ({
        ...block, id:requestNumber + '-' + block.id,
      })) ?? []
      received.add(image.imageIndex)
      const result = { ...image, lines:mapped(image.lines), words:mapped(image.words) }
      const next = updateFrame(job.id, frame => ({
        ...frame,
        raw:frame.rawManual ? frame.raw : image.text,
        parsed:frame.rawManual ? frame.parsed : image.text,
        result, diagnostics:prepared,
      }))
      reparse(next)
    }

    try {
      const { recognizeLabelImages, runLabelRecognitionTask } = await import('../../infrastructure/ocr/recognition')
      if (!isCurrent()) return
      const texts = await runLabelRecognitionTask(async () => {
        const images: Blob[] = []
        for (const { picture } of chosen) {
          const { blob, diagnostics } = await preparePicture(picture)
          if (!isCurrent()) return []
          startedImages.push(diagnostics)
          images.push(blob)
        }
        return recognizeLabelImages(images, message => {
          if (isCurrent()) setProgress(previous => nextRecognitionProgress(previous ?? preparingPhotos(), message, chosen.length))
        }, abort.signal, languages, {
          onImage:applyResult,engine,
          regions:chosen.map(({ picture }) => Boolean(target && Object.values(picture.transform.crop).some(value => value > 0))),
        })
      },{trace:diagnosticTrace,signal:abort.signal,engine})
      if (!isCurrent()) return
      if (!texts.some(value => value.trim())) reportAsyncError('Текст не распознан. Измените кадрирование, переснимите фото или введите текст.')
      else if (visible() && !document.hidden) notify('Текст распознан. Проверьте черновик по этикетке.')
    } catch (e) {
      if (isCurrent()) reportAsyncError(e instanceof Error ? e.message : 'Распознавание недоступно. Введите текст вручную.')
    } finally {
      if (controller.current === abort) {
        controller.current = null
        setBusy(false)
        setProgress(undefined)
      }
    }
  }

  function stopRecognition() {
    controller.current?.abort()
    setProgress(undefined)
    setError('Распознавание отменено. Можно заполнить поля вручную.')
  }

  function resetConfirmation(form: HTMLFormElement) {
    for (const key of ['confirmed','acceptWarnings']) {
      const control = form.elements.namedItem(key)
      if (control instanceof HTMLInputElement) control.checked = false
    }
    setValidationWarnings([])
  }

  function changeRawText(id: string, text: string) {
    updateFrame(id, frame => ({ ...frame, raw:text, rawManual:Boolean(text.trim()) }))
    setRawEdited(true)
    const form = reviewFormRef.current
    if (form) {
      resetConfirmation(form)
      clearFieldError(form)
    }
  }

  function extract() {
    const next = currentFrames.current.map(frame => ({ ...frame, parsed:frame.raw }))
    storeFrames(next)
    reparse(next)
    setError('')
  }

  async function replaceRawWithRecognition(id: string, text: string) {
    const previous=currentFrames.current.find(frame=>frame.id===id)
    if(!previous||controller.current||previous.result?.text!==text)return
    if(previous.rawManual&&previous.raw!==text&&!await ask({title:'Заменить ручной текст?',message:'Ручной текст этого кадра будет заменён результатом OCR. Правки полей останутся.',confirmLabel:'Заменить текст',cancelLabel:'Оставить ручной текст'}))return
    if(!mounted.current||!visible()||controller.current||currentFrames.current.find(frame=>frame.id===id)!==previous)return
    const next = updateFrame(id, frame => ({ ...frame, raw:text, parsed:text, rawManual:false }))
    reparse(next)
  }

  async function cancel() {
    if(closing.current)return
    closing.current=true
    try {if(hasUserEdits&&!await ask(discardDraftQuestion))return;onCancel()}
    finally{closing.current=false}
  }

  function showErrors(form: HTMLFormElement, errors: ReviewErrors) {
    let first: HTMLElement | undefined
    for (const [key,message] of Object.entries(errors)) {
      const group = form.querySelector<HTMLElement>(`[data-choice-name="${CSS.escape(key)}"]`)
      const control = form.elements.namedItem(key)
      const target = group ?? (control instanceof HTMLElement ? control : undefined)
      if (!target) continue
      markFieldError(form,target,message,{ focus:false })
      first ??= target
    }
    if (first) focusField(first)
    notify(Object.values(errors)[0] ?? 'Проверьте выделенные поля.','error')
  }

  function confirm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    event.stopPropagation()
    const form = event.currentTarget
    clearFieldError(form)
    setError('')
    const data = new FormData(form)
    const rawFront = currentFrames.current[0]?.raw ?? ''
    const rawBack = currentFrames.current.slice(1).map(frame => frame.raw.trim()).filter(Boolean).join('\n\n')
    try {
      const { updated, errors } = readReviewForm(data,{ ...draft, rawFront, rawBack },requireNet)
      if (Object.keys(errors).length) { showErrors(form, errors); return }
      const reviewed = validateReviewedLabel(updated,requireNet)
      if (reviewed.warnings.length && !data.has('acceptWarnings')) {
        setValidationWarnings(reviewed.warnings)
        requestAnimationFrame(() => { if (form.isConnected) showErrors(form, { acceptWarnings:'Подтвердите необычные значения по этикетке.' }) })
        return
      }
      const primary = reviewText(data, 'primary')
      const primaryPhoto = currentFrames.current.find(frame => frame.id === primary)?.picture?.file
      const preparation = selections.nutrition?.preparation ??
        optionsFor('nutrition').find(option => optionMatches(option, readGroup(data, 'nutrition')))?.preparation
      onApply({
        ...reviewed, rawFront, rawBack, manualFields:manualProductFields(selections),
        ...(reviewed.nutrition && preparation ? { nutritionPreparation:preparation } : {}),
        ...(primaryPhoto ? { primaryPhoto } : {}),
      })
    } catch (e) { notify(e instanceof Error ? e.message : 'Проверьте черновик.','error') }
  }

  function optionsFor(group: ReviewGroup): ReviewOption[] {
    if (group === 'nutrition') return draft.nutritionOptions?.map(option => ({
      id:option.id,
      preparation:option.preparation,
      label:[
        option.basis ? basisText[option.basis] : 'База не определена',
        option.basis === 'perServing' && option.serving ? option.serving.value + ' ' + unitText[option.serving.unit] : '',
        option.preparation === 'dry' ? 'В сухом виде' : option.preparation === 'prepared' ? 'В готовом виде' : '',
        ...nutrientKeys.flatMap(key => option.nutrients[key] === null ? [] : [nutrientLabels[key] + ' ' + option.nutrients[key]]),
      ].filter(Boolean).join(' · '),
      values:nutritionValues(option.basis, option.serving, option.nutrients),
      evidence:{ ...option, derived:option.kcalDerived },
    })) ?? []
    if (group === 'package') return draft.candidates?.net?.map(option => ({
      label:option.value.value + ' ' + unitText[option.value.unit],
      values:packageValues(option.value), evidence:option,
    })) ?? []
    return draft.candidates?.[group]?.map(option => ({ label:option.value, values:{ [group]:option.value }, evidence:option })) ?? []
  }

  function chooseOption(group: ReviewGroup, option: ReviewOption) {
    setSelections(previous => ({ ...previous, [group]:{
      values:option.values, manual:[], evidence:option.evidence, optionId:option.id ?? option.label, preparation:option.preparation,
    } }))
    setValidationWarnings([])
    setRevision(previous => previous + 1)
  }

  function photoPolygon(evidence: Evidence): OcrPoint[] {
    const frame = frames.find(frame => frame.id === evidence.photoId)
    if (!frame?.result || !frame.diagnostics) return []
    const { result, diagnostics } = frame
    const ids = new Set(evidence.blockIds)
    const points = [...result.lines,...result.words].flatMap(block => ids.has(block.id)
      ? block.polygon?.map(point => mapFramePointToSource(point, diagnostics.geometry)) ?? []
      : [])
    if (points.length <= 4) return points
    const x0 = Math.min(...points.map(point => point.x)), x1 = Math.max(...points.map(point => point.x))
    const y0 = Math.min(...points.map(point => point.y)), y1 = Math.max(...points.map(point => point.y))
    return [{ x:x0,y:y0 },{ x:x1,y:y0 },{ x:x1,y:y1 },{ x:x0,y:y1 }]
  }

  function showSource(evidence: Evidence, polygon: OcrPoint[]) {
    setHighlight({ frameId:evidence.photoId, polygon })
    const photo = document.getElementById(scopeId + evidence.photoId)
    photo?.focus({ preventScroll:true })
    photo?.scrollIntoView({ block:'nearest' })
  }

  function comparableValue(value?: string) {
    return value?.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase()
  }

  function optionMatches(option: ReviewOption, current: Partial<ReviewValues>) {
    return Object.entries(option.values).every(([name, value]) =>
      comparableValue(current[name as ReviewControl]) === comparableValue(value))
  }

  function renderSources(group: ReviewGroup) {
    const options = optionsFor(group)
    const selection = selections[group]
    if (!options.length && !selection) return null
    const field = group === 'nutrition' ? 'КБЖУ' : fieldLabels[group]
    const grouped = new Map<string, ReviewOption[]>()
    for (const option of options) {
      const key = JSON.stringify([Object.values(option.values).map(comparableValue), option.preparation])
      const matching = grouped.get(key)
      if (matching) matching.push(option)
      else grouped.set(key, [option])
    }
    const offersChoice = grouped.size > 1 || options.some(option => !optionMatches(option, values))
    function renderEvidence(evidence: Evidence) {
      const frame = frames.find(item => item.id === evidence.photoId)
      const polygon = photoPolygon(evidence)
      return <>
        <p>{frame?.result ? 'Фото: ' + frame.label : frame ? 'Текст: ' + frame.label : 'Кадр удалён'}{evidence.derived ? ' · вычислено' : ''}</p>
        <p className={styles.sourceText}>{evidence.rawText}</p>
        {polygon.length > 0 && <Button variant="text" onClick={() => showSource(evidence, polygon)}>Показать на фото</Button>}
      </>
    }
    return <ExpansionItem key={group} className={styles.sources} open={offersChoice || undefined} heading={<>{group === 'nutrition' ? (offersChoice ? 'Варианты КБЖУ' : 'Источник КБЖУ') : field + (offersChoice ? ' · есть варианты' : ' · источник')}</>}>
      <div role="group" aria-label={group === 'nutrition' ? 'Варианты КБЖУ' : 'Варианты для поля ' + field}>
        {selection && <div>
          <p>Текущее значение{selection.manual.length ? ' · ручная правка' : ' · подтверждено'}</p>
          {offersChoice && <p>{group === 'nutrition'
            ? [
              basisText[values.basis as keyof typeof basisText],
              ...nutrientKeys.flatMap(key => values[key] ? [nutrientLabels[key] + ' ' + values[key]] : []),
            ].filter(Boolean).join(' · ')
            : group === 'package' ? values['нетто'] + ' ' + unitText[values.netUnit as keyof typeof unitText]
              : values[group] || 'Пусто'}</p>}
          {selection.evidence && (!frames.find(frame => frame.id === selection.evidence?.photoId)?.parsed ||
            (selection.evidence.blockIds.length > 0 && !photoPolygon(selection.evidence).length)) && <p>Исходный участок изменён или удалён.</p>}
          {selection.evidence && !options.some(option => optionMatches(option, selection.values)) && renderEvidence(selection.evidence)}
        </div>}
        {[...grouped].map(([key, matching]) => {
          const option = matching[0]!
          return <div key={key}>
            {offersChoice && <p>{option.label}</p>}
            {matching.map((item, index) => <div key={item.evidence.photoId + '-' + index}>{renderEvidence(item.evidence)}</div>)}
            {offersChoice && <Button variant="tonal" disabled={optionMatches(option, values) && option.preparation === selection?.preparation} onClick={() => chooseOption(group, option)}>
              {'Выбрать: ' + option.label}
            </Button>}
          </div>
        })}
      </div>
    </ExpansionItem>
  }

  function updateReview(event: FormEvent<HTMLFormElement>) {
    const form = event.currentTarget
    const target = event.target
    if (!(target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement)) return
    const data = new FormData(form)
    if (target.name === 'confirmed' && target instanceof HTMLInputElement && target.checked) {
      setSelections(previous => {
        const next = { ...previous }
        for (const group of [...candidateGroups, 'nutrition'] as const) {
          if (previous[group]) continue
          const groupValues = readGroup(data, group)
          const filled = group === 'package' ? groupValues['нетто'] : group === 'nutrition'
            ? nutrientKeys.some(key => groupValues[key]) : groupValues[group]
          if (!filled) continue
          const matching = optionsFor(group).find(option => optionMatches(option, groupValues))
          next[group] = { values:groupValues, manual:[], evidence:matching?.evidence, preparation:matching?.preparation }
        }
        return next
      })
    } else if (target.name !== 'confirmed' && target.name !== 'acceptWarnings') {
      resetConfirmation(form)
      const group = groupForControl(target.name)
      const name = target.name as ReviewControl
      if (group) setSelections(previous => {
        const current = previous[group] ?? optionsFor(group).find(option => optionMatches(option, values))
        const changed = name === 'basis' ? [name,...nutrientKeys] : [name]
        return { ...previous, [group]:{
          values:readGroup(data, group), manual:[...new Set([...(previous[group]?.manual ?? []), ...changed])],
          evidence:current?.evidence, preparation:current?.preparation,
        } }
      })
    }
    const { errors } = readReviewForm(data, draft, requireNet)
    for (const marked of form.querySelectorAll<HTMLElement>('[data-mf-invalid]')) {
      const key = marked.dataset.choiceName ?? marked.getAttribute('name') ?? ''
      if (key === 'acceptWarnings' && target instanceof HTMLInputElement && target.name === 'acceptWarnings' && !target.checked) continue
      if (errors[key]) markFieldError(form, marked, errors[key], { focus:false })
      else clearFieldError(form, marked)
    }
  }

  return <section className={styles.dialog} aria-label="Распознавание этикетки" data-no-swipe data-draft-ignore data-ocr-draft data-draft-dirty={hasUserEdits||undefined}>
    <Card className={styles.step}><div className={styles.stepTitle}><h3>Фото этикетки</h3></div>
      <p>Снимите или загрузите этикетку. Можно добавить несколько кадров. Фото и текст остаются на устройстве.</p>
      <div className={styles.pictures}>
        {frames.map(frame => <fieldset id={scopeId + frame.id} key={frame.id} tabIndex={-1} disabled={busy}>
          <legend>{frame.label}</legend>
          <FloatingLabel caption={<>Тип кадра</>}><select value={frame.kind} onChange={event => {
            const kind = event.currentTarget.value as Frame['kind']
            const next = updateFrame(frame.id, previous => ({ ...previous, kind }))
            if (frame.parsed.trim()) reparse(next)
          }}>{frameKinds.map(kind => <option key={kind.value} value={kind.value}>{kind.label}</option>)}</select></FloatingLabel>
          <LabelPhotoCapture picture={frame.picture} label={frame.label} disabled={busy}
            onSelect={(file,transform) => void choosePhoto(frame.id, file,transform)}
            onTransform={transform => { if (frame.picture) invalidateFrame(frame.id, { ...frame.picture, transform }) }}
            onRemove={() => removePhoto(frame.id)} cameraOpen={cameraFrame === frame.id}
            onCameraOpenChange={open => setCameraFrame(current => open ? frame.id : current === frame.id ? undefined : current)}
            highlight={highlight?.frameId === frame.id ? highlight.polygon : undefined} />
          {frame.picture && <Button variant="secondary" onClick={() => void recognize(frame.id)}>Распознать участок</Button>}
          {frame.id.startsWith('frame-') && <Button variant="text" onClick={() => removeFrame(frame.id)}>Удалить слот фото</Button>}
        </fieldset>)}
      </div>
      <ChoiceGroup className={styles.choiceGroup} label="Движок OCR" name={scopeId+'-engine'} value={engine} disabled={busy}
        options={[{value:'tesseract',label:'Tesseract (по умолчанию)'},{value:'paddle',label:'PaddleOCR (экспериментальный)'}]}
        onChange={value=>setEngine(value==='paddle'?'paddle':'tesseract')}/>
      {engine==='paddle'&&<p className={styles.hint}>Кириллица и английский. При первом запуске нужны модели и WASM (около 49 МБ). Распознавание выполняется на устройстве; результат необходимо проверить. Автоматического переключения движка нет.</p>}
      {engine==='tesseract'&&<OcrLanguagePicker languages={languages} disabled={busy} onChange={next => {
        setLanguages(next)
        saveOcrLanguagePreference(next)
      }} />}
      <div className={styles.actions}>
        <Button variant="tonal" icon="add" disabled={busy || frames.length >= maxFrames} onClick={addFrame}>Добавить фото</Button>
        <Button icon="scanner" disabled={busy || !selectedPhotos.length} onClick={() => void recognize()}>Распознать текст</Button>
        {busy && <Button icon="close" variant="tonal" aria-label="Отменить распознавание" onClick={stopRecognition}>Отменить</Button>}
      </div>
      {progress && <div className={styles.progressPanel}>
        <div className={styles.progressHeading}><span role="status">{progress.label}</span>{progress.fraction !== undefined && <span aria-hidden="true">{Math.floor(progress.fraction*100)}%</span>}</div>
        <progress aria-label="Ход распознавания" max={1} value={progress.fraction} />
      </div>}
      {error && <p data-testid="ocr-error" role={announcedError ? undefined : 'status'} className={styles.photoMessage}>{error}</p>}
      {frames.some(frame => frame.diagnostics && frame.result) && <ExpansionItem heading={<>Диагностика распознавания</>}>
        {frames.map(frame => frame.diagnostics && frame.result && <div key={frame.id} className={styles.diagnostics}>
          <p>{frame.label} · {frame.result.engine==='paddle'?'PaddleOCR':'Tesseract'} {frame.result.engineVersion} · WASM</p>
          <p>Модели {frame.result.modelVersion} · подготовка {Math.round(frame.diagnostics.preparationMs)} мс · запуск {Math.round(frame.result.initializationMs)} мс · распознавание {Math.round(frame.result.elapsedMs)} мс</p>
          <p>Исходник {frame.diagnostics.geometry.sourceWidth} × {frame.diagnostics.geometry.sourceHeight} · область {Math.round(frame.diagnostics.geometry.roi.width)} × {Math.round(frame.diagnostics.geometry.roi.height)} · вход OCR {frame.diagnostics.geometry.frameWidth} × {frame.diagnostics.geometry.frameHeight} пикс.</p>
          {frame.diagnostics.quality && <p>Яркость {Math.round(frame.diagnostics.quality.meanBrightness)} из 255 · оценка резкости {Math.round(frame.diagnostics.quality.sharpness)}</p>}
        </div>)}
      </ExpansionItem>}
    </Card>
    <Card className={styles.step}><div className={styles.stepTitle}><h3>Распознанный текст / ручной ввод</h3></div>
      <fieldset disabled={busy} className={styles.plainFields}><legend className={styles.srOnly}>Распознанный текст / ручной ввод</legend>
        {frames.map(frame => <div key={frame.id}>
          <FloatingLabel caption={<>{frame.textLabel}</>}><textarea rows={frame.id === 'back' ? 5 : 4} value={frame.raw} onChange={event => changeRawText(frame.id,event.currentTarget.value)} /></FloatingLabel>
          {frame.rawManual && frame.result?.text.trim() && frame.raw !== frame.result.text && <ExpansionItem heading={<>Текст нового распознавания</>}>
            <p className={styles.sourceText}>{frame.result.text}</p>
            <Button variant="tonal" onClick={() => replaceRawWithRecognition(frame.id, frame.result!.text)}>Заменить ручной текст результатом OCR</Button>
          </ExpansionItem>}
        </div>)}
        <Button icon="edit" variant="secondary" onClick={extract}>Извлечь поля из текста</Button>
        {rawDirty && <p role="status">Текст изменён. Проверьте поля вручную или извлеките новые варианты.</p>}
        {draft.issues.length > 0 && <ul className={styles.warnings}>{draft.issues.map((issue,index) => <li key={index}>{issue}</li>)}</ul>}
      </fieldset>
    </Card>
    <Card className={styles.step}><div className={styles.stepTitle}><h3>Данные товара</h3></div>
      <form ref={reviewFormRef} key={revision} noValidate onSubmit={confirm} className={styles.form} onChange={updateReview}>
        <fieldset disabled={busy} className={styles.plainFields}><legend>Проверьте черновик по этикетке</legend>
          <div className={styles.grid}>
            <FloatingLabel caption={<><RequiredText>Название товара</RequiredText></>}><input name="name" required defaultValue={values.name} /></FloatingLabel>
            <FloatingLabel caption={<>Бренд</>}><input name="brand" defaultValue={values.brand} /></FloatingLabel>
            <FloatingLabel caption={<>{requireNet ? <RequiredText>Нетто</RequiredText> : 'Нетто'}</>}><input name="нетто" inputMode="decimal" required={requireNet} defaultValue={values['нетто']} /></FloatingLabel>
            <ChoiceGroup className={styles.choiceGroup} label="Единица нетто" name="netUnit" required={requireNet} defaultValue={values.netUnit} options={[{value:'g',label:'г'},{value:'ml',label:'мл'},{value:'pcs',label:'шт.'}]} />
          </div>
          {(!draft.name && existing?.name && !selections.name || !draft.net && existingNet && !selections.package) &&
            <p>Поля без распознанного значения заполнены из текущей карточки.</p>}
          <FloatingLabel caption={<>Состав</>}><textarea name="composition" rows={3} defaultValue={values.composition} /></FloatingLabel>
          {candidateGroups.map(renderSources)}
          <ChoiceGroup className={styles.choiceGroup} label="База КБЖУ" name="basis" required={hasNutrition}
            defaultValue={values.basis} options={[{value:'',label:'Не определена'},{value:'per100g',label:'На 100 г'},{value:'per100ml',label:'На 100 мл'},{value:'perServing',label:'На порцию'}]} />
          <div className={styles.grid}>{nutrientKeys.map(key => <FloatingLabel key={key} caption={<>{nutrientLabels[key]}</>}><input name={key} inputMode="decimal" defaultValue={values[key]} /></FloatingLabel>)}</div>
          <div className={styles.grid}>
            <FloatingLabel caption={<>{needsServing ? <RequiredText>Если на порцию: размер порции</RequiredText> : 'Если на порцию: размер порции'}</>}><input name="размер порции" required={needsServing} inputMode="decimal" defaultValue={values['размер порции']} />
            </FloatingLabel>
            <ChoiceGroup className={styles.choiceGroup} label="Единица порции" name="servingUnit" required={needsServing} defaultValue={values.servingUnit} options={[{value:'g',label:'г'},{value:'ml',label:'мл'}]} />
          </div>
          {renderSources('nutrition')}
          <ChoiceGroup className={styles.choiceGroup} label="Фото для сохранения (одно, оригинал)" name="primary" value={photoChoice ?? selectedPhotos[0]?.id ?? 'none'} onChange={setPhotoChoice}
            options={[{ value:'none',label:'Не сохранять фото' }, ...selectedPhotos.map(frame => ({ value:frame.id,label:frame.label }))]} />
          <label className={styles.check}><input name="confirmed" type="checkbox" required /><span>Я проверил название, нетто, базу и значения. Неизвестные поля оставлены пустыми. <RequiredMark/></span></label>
          {validationWarnings.length > 0 && <><ul className={styles.warnings}>{validationWarnings.map(warning => <li key={warning}>{warning}</li>)}</ul>
            <label className={styles.check}><input name="acceptWarnings" type="checkbox" required /><span>Подтверждаю необычные значения по этикетке. <RequiredMark/></span></label></>}
        </fieldset>
        <div className={styles.actions}><Button icon="check" type="submit" disabled={busy}>Подтвердить и открыть карточку товара</Button><Button variant="text" onClick={cancel}>Отмена</Button></div>
        <p>В карточке товара можно исправить данные и выбрать ингредиент перед сохранением.</p>
      </form>
    </Card>
  </section>
}
