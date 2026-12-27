import { useEffect, useRef, useState, type FormEvent, type ComponentProps } from 'react'
import { parseLabel, validateReviewedLabel, type LabelDraft, type LabelUnit, type LabelNutritionBasis, type ReviewedLabel } from '../../domain/label/parser'
import { initialTransform, prepareLabelImage, validateLabelPhoto, type PictureTransform } from '../../infrastructure/ocr/image-preparation'
import styles from './LabelOcrDialog.module.css'
import { Badge, Button as M3Button, Card } from '../../ui/components'
import { useNotify } from '../../ui/notify'

function Button({ variant = 'primary', className = '', ...props }: ComponentProps<typeof M3Button>) {
  return <M3Button {...props} variant={variant} className={`${styles.action} ${styles['action_'+variant]} ${className}`} />
}

export interface LabelReviewDraft extends ReviewedLabel {
  rawFront: string
  rawBack: string
  /** Original photo selected for persistence by the user. Other images remain review-only. */
  primaryPhoto?: File
}
interface Picture { file: File; url: string; transform: PictureTransform }
type Side = 'front' | 'back'
type Pictures = Record<Side, Picture | null>
const sides: Side[] = ['front','back']
const sideNames: Record<Side,string> = { front:'Лицевая сторона', back:'Оборотная сторона' }
const cropNames = {left:'Слева',right:'Справа',top:'Сверху',bottom:'Снизу'}
const progressLabels: Record<string,string> = {
  'loading tesseract core':'Подготовка OCR', 'initializing tesseract':'Запуск OCR',
  'loading language traineddata':'Загрузка языковых моделей', 'initializing api':'Инициализация',
  'recognizing text':'Распознавание текста',
}
const nutrientLabels = { kcal:'Энергия, ккал', proteinG:'Белки, г', fatG:'Жиры, г', carbsG:'Углеводы, г' } as const
const nutrientKeys = Object.keys(nutrientLabels) as Array<keyof typeof nutrientLabels>

function readNumber(data: FormData, key: string): number | null {
  const raw = String(data.get(key) ?? '').trim().replace(',', '.')
  if (!raw) return null
  if (!/^-?\d+(?:\.\d+)?$/.test(raw)) throw new Error('Проверьте числовое поле «' + key + '».')
  const n = Number(raw)
  if (!Number.isFinite(n)) throw new Error('Проверьте числовые поля.')
  return n
}
function text(data: FormData, key: string): string { return String(data.get(key) ?? '').trim() }

export function LabelOcrDialog({ onApply, onCancel }: {
  onApply: (draft: LabelReviewDraft) => void; onCancel: () => void
}) {
  const notify = useNotify()
  const [pictures, setPictures] = useState<Pictures>({front:null,back:null})
  const [rawFront, setRawFront] = useState('')
  const [rawBack, setRawBack] = useState('')
  const [rawDirty,setRawDirty] = useState(false)
  const [draft, setDraft] = useState<LabelDraft>(() => parseLabel(''))
  const [revision, setRevision] = useState(0)
  const [error, setErrorState] = useState('')
  const [announcedError, setAnnouncedError] = useState(false)
  function setError(message: string) { setAnnouncedError(false); setErrorState(message) }
  function reportAsyncError(message: string) { setAnnouncedError(true); setErrorState(message); notify(message, 'error') }
  const [validationWarnings, setValidationWarnings] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState('')
  const controller = useRef<AbortController | null>(null)
  const reviewFormRef = useRef<HTMLFormElement>(null)
  const frontUrl = pictures.front?.url
  const backUrl = pictures.back?.url
  useEffect(() => () => { if (frontUrl) URL.revokeObjectURL(frontUrl) }, [frontUrl])
  useEffect(() => () => { if (backUrl) URL.revokeObjectURL(backUrl) }, [backUrl])
  useEffect(() => () => controller.current?.abort(), [])

  function choosePhoto(side: Side, file?: File) {
    if (!file) return
    try {
      validateLabelPhoto(file)
      const picture: Picture = { file, url: URL.createObjectURL(file), transform: initialTransform() }
      setPictures(prev => ({...prev,[side]:picture}))
      clearSideRecognition(side)
    } catch (e) { setError(e instanceof Error ? e.message : 'Фото не удалось прочитать.') }
  }

  function clearSideRecognition(side:Side) {
    // Replacing, removing, rotating or cropping a source invalidates that side's OCR.
    // Keep the other side, regenerate the combined draft; no source/data mismatch.
    const front = side === 'front' ? '' : rawFront
    const back = side === 'back' ? '' : rawBack
    setRawFront(front);setRawBack(back)
    extract(front,back)
    if ((side==='front'?rawFront:rawBack).trim()) setError('Кадр изменён. Распознайте его заново или заполните поля вручную.')
  }
  function removePicture(side:Side) {
    setPictures(previous=>({...previous,[side]:null}))
    clearSideRecognition(side)
  }
  function adjustPicture(side:Side, transform:(previous:PictureTransform)=>PictureTransform) {
    setPictures(previous => previous[side] ? {
      ...previous,[side]:{ ...previous[side], transform: transform(previous[side].transform) },
    }:previous)
    clearSideRecognition(side)
  }
  function extract(front:string, back:string) {
    setDraft(parseLabel(front,back))
    setRawDirty(false)
    setRevision(old=>old+1)
    setValidationWarnings([])
    setError('')
  }

  async function recognize() {
    if (busy) return
    const chosen = sides.filter(side => pictures[side])
    if (!chosen.length) return
    const abort = new AbortController()
    controller.current = abort
    setBusy(true);setError('');setProgress('Подготовка выбранных фото…')
    try {
      const images: Blob[] = []
      for (const side of chosen) {
        const picture = pictures[side]!
        images.push(await prepareLabelImage(picture.file,picture.transform))
        if (abort.signal.aborted) throw new DOMException('Отменено','AbortError')
      }
      const { recognizeLabelImages } = await import('../../infrastructure/ocr/recognition')
      const texts = await recognizeLabelImages(images,message => {
        const stage = progressLabels[message.status] ?? 'Обработка'
        setProgress(stage + ' · кадр ' + Math.min(message.imageCount,message.imageIndex+1) + '/' + message.imageCount + ' · ' + Math.round(Math.max(0,Math.min(1,message.progress))*100) + '%')
      },abort.signal)
      const next = { front: rawFront, back: rawBack }
      chosen.forEach((side,index)=>{next[side] = texts[index] ?? ''})
      setRawFront(next.front);setRawBack(next.back)
      extract(next.front,next.back)
      if (!texts.some(value=>value.trim())) reportAsyncError('Текст не распознан. Проверьте освещение/кадрирование или введите текст.')
      else notify('Текст распознан. Проверьте черновик по этикетке.')
    } catch(e) {
      if (!abort.signal.aborted) reportAsyncError(e instanceof Error ? e.message : 'OCR недоступен. Введите текст вручную.')
    } finally {
      if (controller.current === abort) controller.current = null
      if (!abort.signal.aborted) {setBusy(false);setProgress('')}
    }
  }

  function stopRecognition() {
    controller.current?.abort()
    controller.current = null
    setBusy(false);setProgress('');setError('Распознавание отменено. Можно заполнить поля вручную.')
  }
  function changeRawText(side:Side,text:string) {
    if(side==='front')setRawFront(text);else setRawBack(text)
    setRawDirty(true)
    const form=reviewFormRef.current
    if(form){
      for(const key of ['confirmed','acceptWarnings']){
        const control=form.elements.namedItem(key)
        if(control instanceof HTMLInputElement)control.checked=false
      }
    }
    setValidationWarnings([])
    setError('')
  }
  function cancel() {
    controller.current?.abort()
    onCancel()
  }
  function confirm(event:FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    try {
      if (!data.has('confirmed')) throw new Error('Сначала подтвердите значения по этикетке.')
      const netValue = readNumber(data,'нетто')
      const servingValue = readNumber(data,'размер порции')
      const basis = text(data,'basis') || null
      const updated:LabelDraft = {
        ...draft,rawFront,rawBack,name:text(data,'name')||null,brand:text(data,'brand')||null,
        composition:text(data,'composition')||null,
        net:netValue===null?null:{value:netValue,unit:text(data,'netUnit') as LabelUnit},
        serving:servingValue===null?null:{value:servingValue,unit:text(data,'servingUnit') as LabelUnit},
        basis:basis as LabelNutritionBasis|null,
        nutrients:{
          kcal:readNumber(data,'kcal'),proteinG:readNumber(data,'proteinG'),
          fatG:readNumber(data,'fatG'),carbsG:readNumber(data,'carbsG'),
        },
      }
      const reviewed = validateReviewedLabel(updated)
      const warnings = reviewed.warnings
      if (warnings.length && !data.has('acceptWarnings')) {
        setValidationWarnings(warnings)
        throw new Error('Проверьте необычные значения и отдельно подтвердите предупреждения.')
      }
      const primary = text(data,'primary')
      const primaryPhoto = primary==='front'||primary==='back'?pictures[primary]?.file:undefined
      onApply({...reviewed,rawFront,rawBack,...(primaryPhoto ? {primaryPhoto} : {})})
    } catch(e) {setError(e instanceof Error?e.message:'Проверьте черновик.')}
  }

  return <section className={styles.dialog} aria-label="Распознавание этикетки" data-no-swipe>
    <header className={styles.header}><div><h3>Распознавание этикетки</h3><p>Фото → текст → проверка → карточка товара.</p></div><Badge tone="success" icon="offline">Локально</Badge></header>
    <Card className={styles.step}><div className={styles.stepTitle}><Badge tone="info">1 · Фото</Badge><h3>Фото этикетки</h3></div>
    <p>Выберите одну или обе стороны упаковки. Фото и текст не отправляются. При первом OCR могут понадобиться локальные модели по сети.</p>
    <div className={styles.pictures}>
      {sides.map(side => {
        const picture = pictures[side]
        return <fieldset key={side} disabled={busy}>
          <legend>{sideNames[side]}</legend>
          <label>Выбрать фото <input type="file" accept="image/jpeg,image/png,image/webp" onChange={event=>choosePhoto(side,event.currentTarget.files?.[0])} /></label>
          <label>Снять фото камерой <input type="file" accept="image/jpeg,image/png,image/webp" capture="environment" onChange={event=>choosePhoto(side,event.currentTarget.files?.[0])} /></label>
          {picture && <>
            <div className={styles.preview}><img src={picture.url} alt={'Фото: '+sideNames[side]} style={{transform:'rotate('+picture.transform.rotate+'deg)'}} /></div>
            <div className={styles.actions}><Button icon="repeat" variant="tonal" onClick={()=>adjustPicture(side,previous=>({...previous,rotate:((previous.rotate+90)%360) as PictureTransform['rotate']}))}>Повернуть 90°</Button><Button icon="delete" variant="text" onClick={()=>removePicture(side)}>Убрать кадр</Button></div>
            <details><summary>Кадрирование для OCR</summary>
              <div className={styles.grid}>{(Object.keys(cropNames) as Array<keyof typeof cropNames>).map(edge=><label key={edge}>{cropNames[edge]}: {Math.round(picture.transform.crop[edge]*100)}%
                <input type="range" min="0" max="35" step="5" value={picture.transform.crop[edge]*100} onChange={event=>{const amount=Number(event.currentTarget.value)/100;adjustPicture(side,previous=>({...previous,crop:{...previous.crop,[edge]:amount}}))}} />
              </label>)}</div>
            </details>
          </>}
        </fieldset>
      })}
    </div>
    <div className={styles.actions}>
      <Button icon="scanner" disabled={busy || !pictures.front&&!pictures.back} onClick={()=>{void recognize()}}>Распознать текст локально</Button>
      {busy&&<Button icon="close" variant="tonal" onClick={stopRecognition}>Отменить OCR</Button>}
    </div>
    {progress&&<Badge tone="info" role="status">{progress}</Badge>}</Card>
    <Card className={styles.step}><div className={styles.stepTitle}><Badge tone="info">2 · Текст</Badge><h3>Распознанный текст / ручной ввод</h3></div><fieldset disabled={busy} className={styles.plainFields}><legend className={styles.srOnly}>Распознанный текст / ручной ввод</legend>
      <label>Текст лицевой стороны<textarea rows={4} value={rawFront} onChange={e=>changeRawText('front',e.currentTarget.value)} /></label>
      <label>Текст оборотной стороны<textarea rows={5} value={rawBack} onChange={e=>changeRawText('back',e.currentTarget.value)} /></label>
      <Button icon="edit" variant="secondary" onClick={()=>extract(rawFront,rawBack)}>Извлечь поля из текста</Button>
      {rawDirty&&<p role="status">Текст изменён. Проверьте поля вручную или извлеките их заново — это заменит предложенные значения.</p>}
      {draft.issues.length>0&&<ul className={styles.warnings}>{draft.issues.map((issue,index)=><li key={index}>{issue}</li>)}</ul>}
    </fieldset></Card>
    <Card className={styles.step}><div className={styles.stepTitle}><Badge tone="info">3 · Проверка</Badge><h3>Данные товара</h3></div><form ref={reviewFormRef} key={revision} noValidate onSubmit={confirm} className={styles.form} onChange={event=>{
      const target = event.target
      if (target instanceof HTMLInputElement && ['confirmed','acceptWarnings'].includes(target.name)) return
      const checked = event.currentTarget.elements.namedItem('confirmed')
      const warned = event.currentTarget.elements.namedItem('acceptWarnings')
      if (checked instanceof HTMLInputElement) checked.checked = false
      if (warned instanceof HTMLInputElement) warned.checked = false
      setValidationWarnings([])
    }}>
      <fieldset disabled={busy} className={styles.plainFields}><legend>Проверьте черновик по этикетке</legend>
        <div className={styles.grid}>
          <label>Название товара<input name="name" required defaultValue={draft.name??''} /></label>
          <label>Бренд<input name="brand" defaultValue={draft.brand??''} /></label>
          <label>Нетто<input name="нетто" inputMode="decimal" required defaultValue={draft.net?.value??''} /></label>
          <label>Единица нетто<select name="netUnit" defaultValue={draft.net?.unit??'g'}><option value="g">г</option><option value="ml">мл</option><option value="pcs">шт.</option></select></label>
        </div>
        <label>Состав<textarea name="composition" rows={3} defaultValue={draft.composition??''} /></label>
        <label>База КБЖУ<select name="basis" defaultValue={draft.basis??''}><option value="">Не определена</option><option value="per100g">На 100 г</option><option value="per100ml">На 100 мл</option><option value="perServing">На порцию</option></select></label>
        <div className={styles.grid}>{nutrientKeys.map(key=><label key={key}>{nutrientLabels[key]}<input name={key} inputMode="decimal" defaultValue={draft.nutrients[key]??''} /></label>)}</div>
        <div className={styles.grid}>
          <label>Если на порцию: размер порции<input name="размер порции" inputMode="decimal" defaultValue={draft.serving?.value??''} /></label>
          <label>Единица порции<select name="servingUnit" defaultValue={draft.serving?.unit==='ml'?'ml':'g'}><option value="g">г</option><option value="ml">мл</option></select></label>
        </div>
        <label>Фото для сохранения (одно, оригинал)<select name="primary" key={String(Boolean(pictures.front))+String(Boolean(pictures.back))} defaultValue={pictures.front?'front':pictures.back?'back':'none'}>
          <option value="none">Не сохранять фото</option>{pictures.front&&<option value="front">Лицевая сторона</option>}{pictures.back&&<option value="back">Оборотная сторона</option>}
        </select></label>
        <label className={styles.check}><input name="confirmed" type="checkbox" required /> Я проверил название, нетто, базу и значения. Неизвестные поля оставлены пустыми.</label>
        {validationWarnings.length>0&&<><ul className={styles.warnings}>{validationWarnings.map(warning=><li key={warning}>{warning}</li>)}</ul>
          <label className={styles.check}><input name="acceptWarnings" type="checkbox" /> Подтверждаю необычные значения по этикетке.</label></>}
      </fieldset>
      {error&&<p data-testid="ocr-error" role={announcedError ? undefined : "alert"} className={styles.error}>{error}</p>}
      <div className={styles.actions}><Button icon="check" type="submit" disabled={busy}>Подтвердить и открыть карточку товара</Button><Button variant="text" onClick={cancel}>Отмена</Button></div>
      <p>На этом шаге ничего не сохраняется. В карточке товара можно изменить данные и выбрать ингредиент.</p>
    </form></Card>
  </section>
}
