import { RequiredText } from '../../ui/RequiredText'
import { useEffect, useId, useRef, useState, type ChangeEvent, type ComponentProps } from 'react'
import { displayGTIN } from '../../domain/catalogue/validation'
import type { Nutrition, Product, Provenance } from '../../domain/catalogue/types'
import type { OffDraft, OffLookupResult } from '../../infrastructure/scanner/off'
import { cameraChoiceLabels, listCameras, preferredRearCamera, requestOneX, type CameraChoice } from '../../infrastructure/scanner/camera'
import { manualGTIN, ScannerError } from '../../infrastructure/scanner/gtin'
import styles from './ScannerDialog.module.css'
import { Badge, Button as M3Button, Card, Field, IconButton } from '../../ui/components'
import { useNotify } from '../../ui/notify'

function Button({ variant = 'primary', className = '', ...props }: ComponentProps<typeof M3Button>) {
  return <M3Button {...props} variant={variant} className={`${styles.action} ${styles['action_'+variant]} ${className}`} />
}

interface Candidate {
  gtin: string
  product?: Product
}

interface ScannerDialogProps {
  lookup: (gtin: string) => Promise<Product | undefined>
  onSelect: (product: Product) => void
  onCreate?: (gtin: string, offDraft?: OffDraft) => void
  onCreateManual?: () => void
  onCreateLabel?: (gtin?: string) => void
  onClose: () => void
}

type CameraState = 'off' | 'requesting' | 'active'

const unitLabels = { g: 'г', ml: 'мл', pcs: 'шт.' } as const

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

export function ScannerDialog({ lookup, onSelect, onCreate, onCreateManual, onCreateLabel, onClose }: ScannerDialogProps) {
  const notify = useNotify()
  const dialog = useRef<HTMLDialogElement>(null)
  const video = useRef<HTMLVideoElement>(null)
  const media = useRef<MediaStream | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const generation = useRef(0)
  const accepted = useRef<number | null>(null)
  const offController = useRef<AbortController | null>(null)
  const [offResult, setOffResult] = useState<OffLookupResult | null>(null)
  const [offLoading, setOffLoading] = useState(false)
  const [offConfirmed, setOffConfirmed] = useState(false)
  const [camera, setCamera] = useState<CameraState>('off')
  const [cameraChoices, setCameraChoices] = useState<CameraChoice[]>([])
  const [activeCameraId, setActiveCameraId] = useState('')
  const [cameraWarning, setCameraWarning] = useState('')
  const [busy, setBusy] = useState(false)
  const [manual, setManual] = useState('')
  const [manualError,setManualError]=useState('')
  const manualInput=useRef<HTMLInputElement>(null)
  const [fileError,setFileError]=useState('')
  const fileErrorId=useId()
  const [mode, setMode] = useState<'gtin' | 'upce'>('gtin')
  const [candidate, setCandidate] = useState<Candidate | null>(null)
  const [error, setErrorState] = useState('')
  const [announcedError, setAnnouncedError] = useState(false)
  function setError(message: string) { setAnnouncedError(false); setErrorState(message) }
  function reportAsyncError(message: string) { setAnnouncedError(true); setErrorState(message); notify(message, 'error') }

  function stopMedia() {
    if (timer.current !== null) clearTimeout(timer.current)
    timer.current = null
    const stream = media.current
    media.current = null
    if (stream) for (const track of stream.getTracks()) track.stop()
    if (video.current) video.current.srcObject = null
  }

  useEffect(() => {
    const element = dialog.current
    const operationRef = generation
    if (element && !element.open) element.showModal()
    return () => {
      operationRef.current++
      offController.current?.abort()
      offController.current = null
      // Invalidate pending getUserMedia/decode/lookup; stop every track.
      if (timer.current !== null) clearTimeout(timer.current)
      timer.current = null
      if (media.current) for (const track of media.current.getTracks()) track.stop()
      media.current = null
      if (element?.open) element.close()
    }
  }, [])

  function cancelOff() {
    offController.current?.abort()
    offController.current = null
    setOffLoading(false)
    setOffResult(null)
    setOffConfirmed(false)
  }

  function cancelOperation() {
    generation.current++
    cancelOff()
    accepted.current = null
    stopMedia()
    setCamera('off')
    setCameraChoices([])
    setActiveCameraId('')
    setCameraWarning('')
    setBusy(false)
  }

  function begin(): number {
    cancelOperation()
    setError('')
    setManualError('');setFileError('')
    setCandidate(null)
    return generation.current
  }

  async function accept(gtin: string, token: number) {
    if (token !== generation.current || accepted.current === token) return
    accepted.current = token
    setError('')
    stopMedia()
    setCamera('off')
    setCameraChoices([])
    setActiveCameraId('')
    setCameraWarning('')
    setBusy(true)
    try {
      const product = await lookup(gtin)
      if (token !== generation.current) return
      setCandidate({ gtin, ...(product ? { product } : {}) })
      notify(product ? 'Товар найден в каталоге.' : 'Код распознан. Добавьте карточку товара.', product ? 'success' : 'info')
    } catch {
      if (token === generation.current) reportAsyncError('Не удалось открыть каталог. Повторите попытку или введите товар вручную.')
    } finally { if (token === generation.current) setBusy(false) }
  }

  async function searchOff() {
    // The only entry point for an external lookup is the explicitly labelled
    // button on a validated local miss. No camera image or raw GS1 payload
    // enters this function; only its normalized GTIN is sent.
    if (!candidate || candidate.product || !onCreate || offController.current) return
    const gtin = candidate.gtin
    const token = generation.current
    const controller = new AbortController()
    offController.current = controller
    setOffLoading(true)
    setOffConfirmed(false)
    setOffResult(null)
    try {
      const { lookupOffProduct } = await import('../../infrastructure/scanner/off')
      if (controller.signal.aborted || token !== generation.current) return
      const result = await lookupOffProduct(gtin,{signal:controller.signal})
      if (controller.signal.aborted || token !== generation.current || offController.current !== controller) return
      // Defend the UI handoff as well as relying on the response validator.
      const checked:OffLookupResult = result.status === 'found' && result.draft.gtin14 !== gtin
        ? {status:'invalid_response',reason:'Ответ относится к другому товару.'}
        : result
      setOffResult(checked)
      if (checked.status === 'found') notify('Данные Open Food Facts получены. Сверьте их с этикеткой.')
      else if (checked.status === 'not_found') notify('В Open Food Facts товар не найден.', 'info')
      else if (checked.status !== 'cancelled') notify(checked.reason, 'error')
    } catch {
      if (controller.signal.aborted || token !== generation.current || offController.current !== controller) return
      const reason = 'Не удалось выполнить онлайн-поиск. Используйте ручной ввод или фото этикетки.'
      setOffResult({status:'unavailable',reason})
      notify(reason,'error')
    } finally {
      if (offController.current === controller) {
        offController.current = null
        setOffLoading(false)
      }
    }
  }

  function openDraft(gtin: string, draft?: OffDraft) {
    cancelOperation()
    onCreate?.(gtin,draft)
  }
  function openLabel(gtin?: string) {
    cancelOperation()
    onCreateLabel?.(gtin)
  }
  function openManual() {
    cancelOperation()
    onCreateManual?.()
  }

  function close() {
    cancelOperation()
    onClose()
  }

  async function submitManual() {
    const token = begin()
    try {
      const code = manualGTIN(manual, mode)
      // Do not retain an uploaded/pasted GS1 marking or its serial after parsing.
      setManual('')
      await accept(code, token)
    } catch (e) {
      const message=e instanceof ScannerError?e.message:'Не удалось прочитать код.'
      setManualError(message);manualInput.current?.focus({preventScroll:true});manualInput.current?.scrollIntoView({block:'center'})
      notify(message,'error')
    }
  }

  async function readPhoto(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0]
    event.currentTarget.value = ''
    if (!file) return
    const token = begin()
    if (file.size === 0 || file.size > 15 * 1024 * 1024 || (file.type && !file.type.startsWith('image/'))) {
      const message='Выберите непустое изображение размером до 15 МБ.'
      setFileError(message);notify(message,'error');return
    }
    setBusy(true)
    try {
      const decoder = await import('../../infrastructure/scanner/decoder')
      if (token !== generation.current) return
      const code = await decoder.decodeImage(file)
      if (token !== generation.current) return
      if (!code) reportAsyncError('На фото не найден корректный товарный штрихкод. Попробуйте JPEG/PNG с одним хорошо различимым кодом или ручной ввод.')
      else await accept(code, token)
    } catch (e) {
      if (token === generation.current) reportAsyncError(e instanceof ScannerError ? e.message : 'Не удалось прочитать фото. Попробуйте JPEG/PNG или ручной ввод.')
    } finally { if (token === generation.current) setBusy(false) }
  }

  async function startCamera(requestedId?: string) {
    if (requestedId && requestedId === activeCameraId) return
    const previousId = activeCameraId
    const previousChoices = cameraChoices
    const token = begin()
    if (!navigator.mediaDevices?.getUserMedia) {
      setError('Камера недоступна. Требуется защищённое соединение HTTPS и разрешение браузера. Используйте фото или ручной ввод.')
      return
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
          video: deviceId ? {deviceId:{exact:deviceId}} : {facingMode:{ideal:'environment'}}, audio:false,
        })
        if (token !== generation.current) {
          for (const track of stream.getTracks()) track.stop()
          return undefined
        }
        media.current = stream
        for (const track of stream.getVideoTracks()) {
          track.addEventListener('ended', () => {
            if (token !== generation.current || accepted.current === token || media.current !== stream) return
            cancelOperation()
            reportAsyncError('Камера отключена. Попробуйте фото или ручной ввод.')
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
        stopMedia()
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
      if (track.readyState !== 'live') throw new Error('Camera track unavailable')
      setCameraChoices(choices)
      setActiveCameraId(track.getSettings?.().deviceId ?? '')
      const element = video.current
      if (!element) throw new Error('Video element unavailable')
      element.srcObject = stream
      await element.play()
      if (token !== generation.current) return
      setCamera('active')
      if (failedSwitch) {
        const message = 'Выбранная камера недоступна. Открыта доступная камера; можно выбрать другую или использовать фото.'
        setCameraWarning(message)
        notify(message, 'error')
      }
      const decoder = await import('../../infrastructure/scanner/decoder')
      if (token !== generation.current) return
      const canvas = document.createElement('canvas')
      const context = canvas.getContext('2d', { willReadFrequently: true })
      if (!context) throw new Error('Canvas unavailable')
      async function frame() {
        if (token !== generation.current || accepted.current === token) return
        try {
          if (element && context && element.readyState >= 2 && element.videoWidth > 0) {
            const scale = Math.min(1, 1280 / Math.max(element.videoWidth, element.videoHeight))
            const width = Math.max(1, Math.round(element.videoWidth * scale))
            const height = Math.max(1, Math.round(element.videoHeight * scale))
            if (canvas.width !== width || canvas.height !== height) {
              canvas.width = width; canvas.height = height
            }
            context.drawImage(element, 0, 0, width, height)
            const code = await decoder.decodeImage(context.getImageData(0, 0, width, height))
            if (token !== generation.current) return
            if (code) { await accept(code, token); return }
          }
        } catch (e) {
          if (token !== generation.current) return
          if (e instanceof ScannerError) {
            setError(e.message)
          } else {
            cancelOperation()
            reportAsyncError('Не удалось распознать кадр камеры. Попробуйте фото или ручной ввод.')
            return
          }
        }
        if (token === generation.current && accepted.current !== token) timer.current = setTimeout(() => { void frame() }, 300)
      }
      void frame()
    } catch {
      if (token === generation.current) {
        cancelOperation()
        reportAsyncError('Камера недоступна или разрешение не выдано. Проверьте настройки браузера, выберите фото или введите код.')
      }
    }
  }

  return <dialog ref={dialog} className={styles.dialog} aria-label="Сканировать товар" onCancel={event => { event.preventDefault(); close() }}>
    <header className={styles.header}><h2>Сканер товара</h2><IconButton className={styles.iconAction} icon="close" label="Закрыть сканер" onClick={close}/></header>
    <p className={styles.hint}>Фото и полный код маркировки не сохраняются и не отправляются.</p>
    <Card className={styles.capture}><div className={styles.controls}>
      {camera === 'off'
        ? <Button icon="camera" disabled={busy} onClick={() => void startCamera()}>Включить камеру</Button>
        : <Button icon="close" variant="tonal" onClick={cancelOperation}>Остановить камеру</Button>}
      <label className={styles.file}>Фото штрихкода<input type="file" accept="image/*" aria-invalid={Boolean(fileError)} aria-describedby={fileError?fileErrorId:undefined} onChange={event => void readPhoto(event)} />{fileError&&<small id={fileErrorId} aria-hidden="true" className="mf-field-error">{fileError}</small>}</label>
    </div>
    <div className={styles.previewFrame} hidden={camera === 'off'}>
      <video ref={video} className={styles.video} playsInline muted autoPlay aria-label="Изображение с камеры" />
      {camera === 'active' && <div className={styles.reticle} aria-hidden="true" data-testid="scanner-reticle" />}
    </div>
    {camera === 'requesting' && <p role="status">{cameraChoices.length?'Переключение камеры…':'Ожидание разрешения камеры…'}</p>}
    {camera !== 'off' && cameraChoices.length > 0 && <div className={styles.cameraSwitcher}>
      <p className={styles.cameraTitle}>Камера / объектив</p>
      <div role="group" aria-label="Камера / объектив" className={styles.cameraChoices}>
        {cameraChoiceLabels(cameraChoices).map((label,index)=>{
          const choice=cameraChoices[index]!
          const selected=camera==='active'&&choice.deviceId===activeCameraId
          return <Button key={choice.deviceId} className={styles.cameraChoice}
            variant={selected?'primary':'tonal'} icon={selected?'check':undefined}
            aria-pressed={selected} aria-disabled={camera==='requesting'||undefined}
            onClick={()=>{if(camera==='active'&&choice.deviceId!==activeCameraId)void startCamera(choice.deviceId)}}>{label}</Button>
        })}
      </div>
      {camera==='active'&&!cameraChoices.some(choice=>choice.deviceId===activeCameraId)&&<p className={styles.hint}>Текущая камера выбрана браузером.</p>}
      <p className={styles.hint}>Выберите заднюю камеру с подходящим изображением. По номеру камеры нельзя надёжно определить объектив. Не все браузеры показывают объективы отдельно.</p>
    </div>}
    {camera === 'active' && <>
      {!cameraChoices.length && <p className={styles.hint}>Не все браузеры показывают объективы отдельно. Если открыт неподходящий объектив, используйте фото или ручной ввод.</p>}
      {cameraWarning && <p className={styles.error} data-testid="scanner-camera-warning">{cameraWarning}</p>}
      <Badge tone="success" icon="scanner" role="status">Наведите камеру на один товарный код.</Badge><p className={styles.hint}>Рамка помогает навести камеру; распознаётся весь кадр.</p>
    </>}</Card>
    <Card className={styles.manual}><h3>Ввод вручную</h3>
      <Field label="Формат ручного ввода"><select value={mode} onChange={event => { begin(); setMode(event.target.value === 'upce' ? 'upce' : 'gtin') }}>
        <option value="gtin">GTIN / GS1</option><option value="upce">UPC-E (8 цифр)</option>
      </select></Field>
      <Field label="Штрихкод" error={manualError||undefined} hint="Введите штрихкод или код маркировки (GS1)."><input ref={manualInput} required value={manual} maxLength={4096} autoComplete="off" placeholder="Например, 4006381333931" onChange={event => { if(candidate) begin(); setManualError('');setManual(event.target.value) }} onKeyDown={event => {
        if (event.key === 'Enter') { event.preventDefault(); event.stopPropagation(); if(!busy)void submitManual() }
      }} /></Field>
      <Button icon="search" variant="secondary" disabled={busy} onClick={() => void submitManual()}>Искать в каталоге</Button>
      {onCreateManual && <Button icon="edit" variant="tonal" onClick={openManual}>Без штрихкода</Button>}
      {onCreateLabel && <Button icon="camera" variant="text" onClick={()=>openLabel()}>Фото этикетки без штрихкода</Button>}
    </Card>
    {busy && <p role="status">Распознавание или поиск…</p>}
    <p className={styles.hint}>При первом запуске или после обновления сканеру может понадобиться интернет. Если он недоступен, введите код вручную.</p>
    {error && <p className={styles.error} data-testid="scanner-error" role={announcedError ? undefined : "alert"}>{error}</p>}
    {candidate && <Card className={styles.result} aria-label="Результат сканирования">
      <h3>{candidate.product ? 'Товар найден' : 'Товар не найден в каталоге'}</h3>
      <Badge tone={candidate.product ? "success" : "info"}>GTIN: {displayGTIN(candidate.gtin)}</Badge>
      {candidate.product ? <>
        <strong>{candidate.product.name}{candidate.product.brand ? ` · ${candidate.product.brand}` : ''}</strong>
        <p>{candidate.product.packageQty ? `${candidate.product.packageQty / 1000} ${unitLabels[candidate.product.packageUnit]}` : 'На развес / поштучно'}</p>
        <NutritionPreview nutrition={candidate.product.nutrition} />
        <p className={styles.detailText}>Состав: {candidate.product.composition ?? 'не указан'}</p>
        <SourcePreview provenance={candidate.product} />
        <Button icon="check" onClick={() => { cancelOperation(); onSelect(candidate.product!) }}>Выбрать найденный товар</Button>
      </> : <>
        {onCreate && <Card className={styles.offPanel} aria-label="Онлайн-поиск Open Food Facts">
          <p className={styles.hint}>По нажатию отправим в Open Food Facts только штрихкод {displayGTIN(candidate.gtin)}. Фото, полный код маркировки и данные каталога не отправляются.</p>
          {offLoading ? <>
            <p role="status">Поиск в Open Food Facts…</p>
            <Button icon="close" variant="tonal" onClick={()=>{cancelOff();setOffResult({status:'cancelled',reason:'Поиск отменён. Можно продолжить вручную.'})}}>Отменить онлайн-поиск</Button>
          </> : offResult?.status !== 'found' && <Button icon="search" variant="secondary" onClick={()=>void searchOff()}>Найти в Open Food Facts</Button>}
          {offResult && offResult.status !== 'found' && <p data-testid="scanner-off-outcome" className={offResult.status==='not_found'||offResult.status==='cancelled'?styles.hint:styles.error}>
            {offResult.reason}
            {offResult.retryAfterSeconds !== undefined && <> Повторите не ранее чем через {offResult.retryAfterSeconds} сек.</>}
          </p>}
          {offResult?.status === 'found' && <div className={styles.offDraft} aria-label="Черновик Open Food Facts" role="region">
            <Badge tone="info">Данные сообщества · проверьте этикетку</Badge>
            <strong>{offResult.draft.name ?? 'Название не указано'}</strong>
            <p>Бренд: {offResult.draft.brand ?? 'не указан'}</p>
            <p>Масса / объём: {offResult.draft.packageQty !== undefined && offResult.draft.packageUnit ? `${offResult.draft.packageQty/1000} ${unitLabels[offResult.draft.packageUnit]}` : 'не указаны'}</p>
            <NutritionPreview nutrition={offResult.draft.nutrition} unconfirmedNutrition={offResult.draft.unconfirmedNutrition} />
            <p className={styles.detailText}>Состав: {offResult.draft.composition ?? 'не указан'}</p>
            <SourcePreview provenance={offResult.draft.provenance} />
            {offResult.draft.missing.length>0 && <div className={styles.missing}><strong>Не заполнено</strong><ul>{offResult.draft.missing.map((field,index)=><li key={index}>{field}</li>)}</ul></div>}
            {offResult.draft.ambiguous.length>0 && <div className={styles.missing}><strong>Требует уточнения</strong><ul>{offResult.draft.ambiguous.map((field,index)=><li key={index}>{field}</li>)}</ul></div>}
            <p className={styles.hint}>Карточка останется редактируемой. Неизвестные данные не заменяются догадками; товар ещё не сохранён.</p>
            <label className={styles.confirm}><input type="checkbox" required checked={offConfirmed} onChange={event=>setOffConfirmed(event.target.checked)} /><RequiredText>Хочу перенести эти данные в черновик и проверить их по упаковке.</RequiredText></label>
            <Button icon="check" disabled={!offConfirmed} onClick={()=>{if(offConfirmed) openDraft(candidate.gtin,offResult.draft)}}>Открыть черновик с данными OFF</Button>
          </div>}
        </Card>}
        {onCreate && <Button icon="add" onClick={() => openDraft(candidate.gtin)}>Создать карточку товара</Button>}
        {onCreateLabel && <Button icon="camera" variant="tonal" onClick={()=>openLabel(candidate.gtin)}>Распознать фото этикетки</Button>}
      </>}
      <p className={styles.hint}>Сканирование не проверяет подлинность маркировки и не добавляет товар в запасы автоматически.</p>
      <Button icon="repeat" variant="tonal" onClick={() => { begin(); setManual('') }}>Сканировать другой код</Button>
    </Card>}
  </dialog>
}
