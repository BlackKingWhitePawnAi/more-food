import { useEffect, useRef, useState, type ChangeEvent, type ComponentProps } from 'react'
import type { Product } from '../../domain/catalogue/types'
import { listCameras, preferredRearCamera, requestOneX, type CameraChoice } from '../../infrastructure/scanner/camera'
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
  onCreate?: (gtin: string) => void
  onClose: () => void
}

type CameraState = 'off' | 'requesting' | 'active'

const unitLabels = { g: 'г', ml: 'мл', pcs: 'шт.' } as const

export function ScannerDialog({ lookup, onSelect, onCreate, onClose }: ScannerDialogProps) {
  const notify = useNotify()
  const dialog = useRef<HTMLDialogElement>(null)
  const video = useRef<HTMLVideoElement>(null)
  const media = useRef<MediaStream | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const generation = useRef(0)
  const accepted = useRef<number | null>(null)
  const [camera, setCamera] = useState<CameraState>('off')
  const [cameraChoices, setCameraChoices] = useState<CameraChoice[]>([])
  const [activeCameraId, setActiveCameraId] = useState('')
  const [cameraWarning, setCameraWarning] = useState('')
  const [busy, setBusy] = useState(false)
  const [manual, setManual] = useState('')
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
      // Invalidate pending getUserMedia/decode/lookup; stop every track.
      if (timer.current !== null) clearTimeout(timer.current)
      timer.current = null
      if (media.current) for (const track of media.current.getTracks()) track.stop()
      media.current = null
      if (element?.open) element.close()
    }
  }, [])

  function cancelOperation() {
    generation.current++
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
      if (token === generation.current) reportAsyncError('Не удалось открыть локальный каталог. Повторите попытку или введите товар вручную.')
    } finally { if (token === generation.current) setBusy(false) }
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
    } catch (e) { setError(e instanceof ScannerError ? e.message : 'Не удалось прочитать код.') }
  }

  async function readPhoto(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0]
    event.currentTarget.value = ''
    if (!file) return
    const token = begin()
    if (file.size === 0 || file.size > 15 * 1024 * 1024 || (file.type && !file.type.startsWith('image/'))) {
      setError('Выберите непустое изображение размером до 15 МБ.'); return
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
    const token = begin()
    if (!navigator.mediaDevices?.getUserMedia) {
      setError('Камера недоступна. Требуется защищённое соединение HTTPS и разрешение браузера. Используйте фото или ручной ввод.')
      return
    }
    setCamera('requesting')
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
    <header className={styles.header}><h2>Сканировать товар</h2><IconButton className={styles.iconAction} icon="close" label="Закрыть сканер" onClick={close}/></header>
    <div className={styles.badges}><Badge icon="offline" tone="success">Локальное сканирование</Badge><Badge tone="info">EAN/UPC · Data Matrix</Badge></div><p className={styles.hint}>Фото и полный код маркировки не сохраняются и не отправляются.</p>
    <Card className={styles.capture}><div className={styles.controls}>
      {camera === 'off'
        ? <Button icon="camera" disabled={busy} onClick={() => void startCamera()}>Включить камеру</Button>
        : <Button icon="close" variant="tonal" onClick={cancelOperation}>Остановить камеру</Button>}
      <label className={styles.file}>Фото штрихкода<input type="file" accept="image/*" onChange={event => void readPhoto(event)} /></label>
    </div>
    <video ref={video} className={styles.video} hidden={camera === 'off'} playsInline muted autoPlay aria-label="Изображение с камеры" />
    {camera === 'requesting' && <p role="status">Ожидание разрешения камеры…</p>}
    {camera === 'active' && <>
      {cameraChoices.length > 0 && <Field label="Камера / объектив" hint="Выберите основную заднюю камеру. Не все браузеры показывают объективы отдельно.">
        <select value={cameraChoices.some(choice=>choice.deviceId===activeCameraId) ? activeCameraId : ''} onChange={event=>{ if(event.target.value) void startCamera(event.target.value) }}>
          <option value="" disabled>Автоматический выбор браузера</option>
          {cameraChoices.map((choice,index)=><option key={choice.deviceId} value={choice.deviceId}>{choice.label || 'Камера '+(index+1)}</option>)}
        </select>
      </Field>}
      {!cameraChoices.length && <p className={styles.hint}>Не все браузеры показывают объективы отдельно. Если открыт неподходящий объектив, используйте фото или ручной ввод.</p>}
      {cameraWarning && <p className={styles.error} data-testid="scanner-camera-warning">{cameraWarning}</p>}
      <Badge tone="success" icon="scanner" role="status">Наведите камеру на один товарный код.</Badge>
    </>}</Card>
    <Card className={styles.manual}><h3>Ввод вручную</h3>
      <Field label="Формат ручного ввода"><select value={mode} onChange={event => setMode(event.target.value === 'upce' ? 'upce' : 'gtin')}>
        <option value="gtin">GTIN / GS1</option><option value="upce">UPC-E (8 цифр)</option>
      </select></Field>
      <Field label="Штрихкод" hint="GTIN или GS1 с префиксом ]d2 / полем (01)."><input value={manual} maxLength={4096} autoComplete="off" placeholder="Например, 4006381333931" onChange={event => setManual(event.target.value)} onKeyDown={event => {
        if (event.key === 'Enter') { event.preventDefault(); event.stopPropagation(); if (manual.trim()) void submitManual() }
      }} /></Field>
      <Button icon="search" variant="secondary" disabled={!manual.trim() || busy} onClick={() => void submitManual()}>Найти в каталоге</Button>
    </Card>
    {busy && <p role="status">Распознавание или поиск…</p>}
    <p className={styles.hint}>При первом сканировании или после обновления могут потребоваться локальные файлы по сети. Если они ещё не сохранены для офлайн-доступа, введите код вручную.</p>
    {error && <p className={styles.error} data-testid="scanner-error" role={announcedError ? undefined : "alert"}>{error}</p>}
    {candidate && <Card className={styles.result} aria-label="Результат сканирования">
      <h3>{candidate.product ? 'Товар найден' : 'Товар не найден в локальном каталоге'}</h3>
      <Badge tone={candidate.product ? "success" : "info"}>GTIN: {candidate.gtin}</Badge>
      {candidate.product ? <>
        <strong>{candidate.product.name}{candidate.product.brand ? ` · ${candidate.product.brand}` : ''}</strong>
        <p>{candidate.product.packageQty ? `${candidate.product.packageQty / 1000} ${unitLabels[candidate.product.packageUnit]}` : 'На развес / поштучно'}</p>
        <Button icon="check" onClick={() => { stopMedia(); onSelect(candidate.product!) }}>Выбрать найденный товар</Button>
      </> : <>
        <p className={styles.hint}>Онлайн-поиск Open Food Facts пока не подключён: требуется подтверждение условий идентификации приложения. Создайте карточку товара, затем заполните её вручную или распознайте фото этикетки.</p>
        {onCreate && <Button icon="add" onClick={() => { stopMedia(); onCreate(candidate.gtin) }}>Создать карточку товара</Button>}
      </>}
      <p className={styles.hint}>Сканирование не проверяет подлинность маркировки и не добавляет товар в запасы автоматически.</p>
      <Button icon="repeat" variant="tonal" onClick={() => { begin(); setManual('') }}>Сканировать другой код</Button>
    </Card>}
  </dialog>
}
