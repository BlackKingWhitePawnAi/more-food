import { useEffect, useRef, useState, type FormEvent, type ComponentProps } from 'react'
import { parseLabel, validateReviewedLabel, type LabelDraft, type ReviewedLabel } from '../../domain/label/parser'
import { initialTransform, prepareLabelImage, validateLabelPhoto, type PictureTransform } from '../../infrastructure/ocr/image-preparation'
import styles from './LabelOcrDialog.module.css'
import { Badge, Button as M3Button, Card } from '../../ui/components'
import { nextRecognitionProgress, preparingPhotos, type RecognitionProgress } from './recognitionProgress'
import { clearFieldError, markFieldError, focusField } from '../../ui/formValidation'
import { RequiredText, RequiredMark } from '../../ui/RequiredText'
import { readReviewForm, reviewRequirements, reviewText, type ReviewErrors } from './reviewForm'
import { ChoiceGroup } from '../../ui/ChoiceGroup'
import { OcrLanguagePicker } from './OcrLanguagePicker'
import { readOcrLanguagePreference, saveOcrLanguagePreference } from './ocrLanguagePreference'
import { PhotoInput } from '../../ui/PhotoInput'
import { useOperationReport, useOperationVisibilityCheck } from '../../app/operations'
import { useNotify } from '../../ui/notify'
import {discardDraftQuestion,useQuestion} from '../../ui/QuestionDialog'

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
const nutrientLabels = { kcal:'Энергия, ккал', proteinG:'Белки, г', fatG:'Жиры, г', carbsG:'Углеводы, г' } as const
const nutrientKeys = Object.keys(nutrientLabels) as Array<keyof typeof nutrientLabels>

export function LabelOcrDialog({ onApply, onCancel }: {
  onApply: (draft: LabelReviewDraft) => void; onCancel: () => void
}) {
  const notify = useNotify(),ask=useQuestion()
  const [manualChanged,setManualChanged]=useState(false)
  const closing=useRef(false)
  const visible=useOperationVisibilityCheck()
  const [languages,setLanguages]=useState(()=>readOcrLanguagePreference())
  const [pictures, setPictures] = useState<Pictures>({front:null,back:null})
  const [rawFront, setRawFront] = useState('')
  const [rawBack, setRawBack] = useState('')
  const [rawDirty,setRawDirty] = useState(false)
  const [draft, setDraft] = useState<LabelDraft>(() => parseLabel(''))
  const [revision, setRevision] = useState(0)
  const [error, setErrorState] = useState('')
  const [announcedError, setAnnouncedError] = useState(false)
  function setError(message: string) { setAnnouncedError(false); setErrorState(message) }
  function reportAsyncError(message: string) { const announce=visible()&&!document.hidden;setAnnouncedError(announce);setErrorState(message);if(announce)notify(message,'error') }
  const [requirements,setRequirements]=useState({hasNutrition:false,needsServing:false})
  const [validationWarnings, setValidationWarnings] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState<RecognitionProgress>()
  useOperationReport({label:'Распознавание этикетки',status:busy?'running':error?'error':rawFront.trim()||rawBack.trim()?'ready':'draft',progress:busy?progress?.fraction:undefined,dirty:true})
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
    } catch (e) { reportAsyncError(e instanceof Error ? e.message : 'Фото не удалось прочитать.') }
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
    const parsed=parseLabel(front,back)
    setDraft(parsed)
    const hasNutrition=Object.values(parsed.nutrients).some(value=>value!==null)
    setRequirements({hasNutrition,needsServing:hasNutrition&&parsed.basis==='perServing'})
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
    setBusy(true);setError('');setProgress(preparingPhotos())
    try {
      const images: Blob[] = []
      for (const side of chosen) {
        const picture = pictures[side]!
        images.push(await prepareLabelImage(picture.file,picture.transform))
        if (abort.signal.aborted) throw new DOMException('Отменено','AbortError')
      }
      const { recognizeLabelImages } = await import('../../infrastructure/ocr/recognition')
      const texts = await recognizeLabelImages(images,message => {
        if (controller.current === abort && !abort.signal.aborted) {
          setProgress(previous => nextRecognitionProgress(previous ?? preparingPhotos(), message, chosen.length))
        }
      },abort.signal,languages)
      if (abort.signal.aborted || controller.current !== abort) return
      const next = { front: rawFront, back: rawBack }
      chosen.forEach((side,index)=>{next[side] = texts[index] ?? ''})
      setRawFront(next.front);setRawBack(next.back)
      extract(next.front,next.back)
      if (!texts.some(value=>value.trim())) reportAsyncError('Текст не распознан. Проверьте освещение/кадрирование или введите текст.')
      else if(visible()&&!document.hidden)notify('Текст распознан. Проверьте черновик по этикетке.')
    } catch(e) {
      if (!abort.signal.aborted) reportAsyncError(e instanceof Error ? e.message : 'Распознавание недоступно. Введите текст вручную.')
    } finally {
      if (controller.current === abort) {controller.current = null;setBusy(false);setProgress(undefined)}
    }
  }

  function stopRecognition() {
    controller.current?.abort()
    controller.current = null
    setBusy(false);setProgress(undefined);setError('Распознавание отменено. Можно заполнить поля вручную.')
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
      clearFieldError(form)
    }
    setValidationWarnings([])
  }
  const dirty=Boolean(pictures.front||pictures.back||rawFront.trim()||rawBack.trim()||draft.rawFront.trim()||draft.rawBack.trim()||manualChanged||busy)
  async function cancel() {
    if(closing.current)return
    closing.current=true
    try{if(dirty&&!await ask(discardDraftQuestion))return;onCancel()}
    finally{closing.current=false}
  }
  function showErrors(form:HTMLFormElement,errors:ReviewErrors) {
    let first:HTMLElement|undefined
    for(const [key,message] of Object.entries(errors)){
      const group=form.querySelector<HTMLElement>(`[data-choice-name="${CSS.escape(key)}"]`)
      const control=form.elements.namedItem(key)
      const target=group??(control instanceof HTMLElement?control:undefined)
      if(!target)continue
      markFieldError(form,target,message,{focus:false})
      first??=target
    }
    if(first)focusField(first)
    notify(Object.values(errors)[0]??'Проверьте выделенные поля.','error')
  }

  function confirm(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();event.stopPropagation()
    const form=event.currentTarget
    clearFieldError(form)
    setError('')
    const data=new FormData(form)
    try {
      const {updated,errors}=readReviewForm(data,{...draft,rawFront,rawBack})
      if(Object.keys(errors).length){showErrors(form,errors);return}
      const reviewed=validateReviewedLabel(updated)
      const warnings=reviewed.warnings
      if(warnings.length&&!data.has('acceptWarnings')){
        setValidationWarnings(warnings)
        // Newly rendered conditional confirmation must be present before marking.
        requestAnimationFrame(()=>{if(form.isConnected)showErrors(form,{acceptWarnings:'Подтвердите необычные значения по этикетке.'})})
        return
      }
      const primary=reviewText(data,'primary')
      const primaryPhoto=primary==='front'||primary==='back'?pictures[primary]?.file:undefined
      onApply({...reviewed,rawFront,rawBack,...(primaryPhoto?{primaryPhoto}:{})})
    } catch(e) {notify(e instanceof Error?e.message:'Проверьте черновик.','error')}
  }

  return <section className={styles.dialog} aria-label="Распознавание этикетки" data-no-swipe data-draft-ignore data-ocr-draft data-draft-dirty={dirty||undefined}>
    <header className={styles.header}><div><h3>Распознавание этикетки</h3><p>Фото → текст → проверка → карточка товара.</p></div></header>
    <Card className={styles.step}><div className={styles.stepTitle}><Badge tone="info">1 · Фото</Badge><h3>Фото этикетки</h3></div>
    <p>Выберите одну или обе стороны упаковки. Фото и текст не отправляются.</p>
    <div className={styles.pictures}>
      {sides.map(side => {
        const picture = pictures[side]
        return <fieldset key={side} disabled={busy}>
          <legend>{sideNames[side]}</legend>
          <PhotoInput file={picture?.file} disabled={busy} onSelect={file=>choosePhoto(side,file)} />
          {picture && <>
            <div className={styles.preview}><img src={picture.url} alt={'Фото: '+sideNames[side]} style={{transform:'rotate('+picture.transform.rotate+'deg)'}} /></div>
            <div className={styles.actions}><Button icon="repeat" variant="tonal" onClick={()=>adjustPicture(side,previous=>({...previous,rotate:((previous.rotate+90)%360) as PictureTransform['rotate']}))}>Повернуть 90°</Button><Button icon="delete" variant="text" onClick={()=>removePicture(side)}>Убрать кадр</Button></div>
            <details><summary>Кадрирование</summary>
              <div className={styles.grid}>{(Object.keys(cropNames) as Array<keyof typeof cropNames>).map(edge=><label key={edge}>{cropNames[edge]}: {Math.round(picture.transform.crop[edge]*100)}%
                <input type="range" min="0" max="35" step="5" value={picture.transform.crop[edge]*100} onChange={event=>{const amount=Number(event.currentTarget.value)/100;adjustPicture(side,previous=>({...previous,crop:{...previous.crop,[edge]:amount}}))}} />
              </label>)}</div>
            </details>
          </>}
        </fieldset>
      })}
    </div>
    <OcrLanguagePicker languages={languages} disabled={busy} onChange={next=>{
      setLanguages(next);saveOcrLanguagePreference(next)
    }} />
    <div className={styles.actions}>
      <Button icon="scanner" disabled={busy || !pictures.front&&!pictures.back} onClick={()=>{void recognize()}}>Распознать текст</Button>
      {busy&&<Button icon="close" variant="tonal" aria-label="Отменить распознавание" onClick={stopRecognition}>Отменить</Button>}
    </div>
    {progress&&<div className={styles.progressPanel}>
      <div className={styles.progressHeading}><span role="status">{progress.label}</span>{progress.fraction!==undefined&&<span aria-hidden="true">{Math.floor(progress.fraction*100)}%</span>}</div>
      <progress aria-label="Ход распознавания" max={1} value={progress.fraction} />
    </div>}
    {error&&<p data-testid="ocr-error" role={announcedError?undefined:"status"} className={styles.photoMessage}>{error}</p>}</Card>
    <Card className={styles.step}><div className={styles.stepTitle}><Badge tone="info">2 · Текст</Badge><h3>Распознанный текст / ручной ввод</h3></div><fieldset disabled={busy} className={styles.plainFields}><legend className={styles.srOnly}>Распознанный текст / ручной ввод</legend>
      <label>Текст лицевой стороны<textarea rows={4} value={rawFront} onChange={e=>changeRawText('front',e.currentTarget.value)} /></label>
      <label>Текст оборотной стороны<textarea rows={5} value={rawBack} onChange={e=>changeRawText('back',e.currentTarget.value)} /></label>
      <Button icon="edit" variant="secondary" onClick={()=>extract(rawFront,rawBack)}>Извлечь поля из текста</Button>
      {rawDirty&&<p role="status">Текст изменён. Проверьте поля вручную или извлеките их заново — это заменит предложенные значения.</p>}
      {draft.issues.length>0&&<ul className={styles.warnings}>{draft.issues.map((issue,index)=><li key={index}>{issue}</li>)}</ul>}
    </fieldset></Card>
    <Card className={styles.step}><div className={styles.stepTitle}><Badge tone="info">3 · Проверка</Badge><h3>Данные товара</h3></div><form ref={reviewFormRef} key={revision} noValidate onSubmit={confirm} className={styles.form} onChange={event=>{
      setManualChanged(true)
      const form=event.currentTarget
      const target=event.target
      if (!(target instanceof HTMLInputElement && ['confirmed','acceptWarnings'].includes(target.name))) {
        const checked=form.elements.namedItem('confirmed'),warned=form.elements.namedItem('acceptWarnings')
        if(checked instanceof HTMLInputElement)checked.checked=false
        if(warned instanceof HTMLInputElement)warned.checked=false
        setValidationWarnings([])
      }
      const data=new FormData(form)
      setRequirements(reviewRequirements(data))
      const {errors}=readReviewForm(data,draft)
      for(const marked of form.querySelectorAll<HTMLElement>('[data-mf-invalid]')){
        const key=marked.dataset.choiceName??marked.getAttribute('name')??''
        if(key==='acceptWarnings'&&target instanceof HTMLInputElement&&target.name==='acceptWarnings'&&!target.checked)continue
        if(errors[key])markFieldError(form,marked,errors[key]!,{focus:false})
        else clearFieldError(form,marked)
      }
    }}>
      <fieldset disabled={busy} className={styles.plainFields}><legend>Проверьте черновик по этикетке</legend>
        <div className={styles.grid}>
          <label><RequiredText>Название товара</RequiredText><input name="name" required defaultValue={draft.name??''} /></label>
          <label>Бренд<input name="brand" defaultValue={draft.brand??''} /></label>
          <label><RequiredText>Нетто</RequiredText><input name="нетто" inputMode="decimal" required defaultValue={draft.net?.value??''} /></label>
          <ChoiceGroup className={styles.choiceGroup} label="Единица нетто" name="netUnit" required defaultValue={draft.net?.unit??'g'} options={[{value:'g',label:'г'},{value:'ml',label:'мл'},{value:'pcs',label:'шт.'}]} />
        </div>
        <label>Состав<textarea name="composition" rows={3} defaultValue={draft.composition??''} /></label>
        <ChoiceGroup className={styles.choiceGroup} label="База КБЖУ" name="basis" required={requirements.hasNutrition} defaultValue={draft.basis??''} options={[{value:'',label:'Не определена'},{value:'per100g',label:'На 100 г'},{value:'per100ml',label:'На 100 мл'},{value:'perServing',label:'На порцию'}]} />
        <div className={styles.grid}>{nutrientKeys.map(key=><label key={key}>{nutrientLabels[key]}<input name={key} inputMode="decimal" defaultValue={draft.nutrients[key]??''} /></label>)}</div>
        <div className={styles.grid}>
          <label>{requirements.needsServing?<RequiredText>Если на порцию: размер порции</RequiredText>:"Если на порцию: размер порции"}<input name="размер порции" required={requirements.needsServing} inputMode="decimal" defaultValue={draft.serving?.value??''} /></label>
          <ChoiceGroup className={styles.choiceGroup} label="Единица порции" name="servingUnit" required={requirements.needsServing} defaultValue={draft.serving?.unit==='ml'?'ml':'g'} options={[{value:'g',label:'г'},{value:'ml',label:'мл'}]} />
        </div>
        <ChoiceGroup className={styles.choiceGroup} label="Фото для сохранения (одно, оригинал)" name="primary" key={String(Boolean(pictures.front))+String(Boolean(pictures.back))} defaultValue={pictures.front?'front':pictures.back?'back':'none'}
          options={[{value:'none',label:'Не сохранять фото'},...sides.filter(side=>pictures[side]).map(side=>({value:side,label:sideNames[side]}))]} />
        <label className={styles.check}><input name="confirmed" type="checkbox" required /><span>Я проверил название, нетто, базу и значения. Неизвестные поля оставлены пустыми. <RequiredMark/></span></label>
        {validationWarnings.length>0&&<><ul className={styles.warnings}>{validationWarnings.map(warning=><li key={warning}>{warning}</li>)}</ul>
          <label className={styles.check}><input name="acceptWarnings" type="checkbox" required /><span>Подтверждаю необычные значения по этикетке. <RequiredMark/></span></label></>}
      </fieldset>
      <div className={styles.actions}><Button icon="check" type="submit" disabled={busy}>Подтвердить и открыть карточку товара</Button><Button variant="text" onClick={cancel}>Отмена</Button></div>
      <p>На этом шаге ничего не сохраняется. В карточке товара можно изменить данные и выбрать ингредиент.</p>
    </form></Card>
  </section>
}
