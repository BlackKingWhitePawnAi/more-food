import {message,renderMessage,type MessageInput} from '../../i18n/message'
import {ocrFailureMessage} from '../../i18n/ocrMessage'
import {useLocale} from '../../i18n/react'
import { FloatingLabel } from '../../ui/FloatingLabel'
import { useCallback, useEffect, useEffectEvent, useRef, useState, type CSSProperties } from 'react'
import { useOperationVisibility } from '../../app/operations'
import { Button, ExpansionItem } from '../../ui/components'
import {ImageCropDialog} from '../../ui/ImageCropDialog'
import { PhotoInput } from '../../ui/PhotoInput'
import {
  labelFrameGeometry, mapLabelSourcePointToFrame, maxLabelCropFraction, prepareLabelPreview,
  type LabelFrameGeometry, type LabelPoint, type LabelPreview, type PictureTransform,
} from '../../infrastructure/ocr/image-preparation'
import { sampleLabelQuality, type LabelQuality } from '../../infrastructure/ocr/image-quality'
import {
  labelCameraConstraints, labelTorchAvailable, requestLabelContinuousFocus, setLabelTorch, takeLabelPhoto,
} from '../../infrastructure/ocr/label-camera'
import {
  cameraChoiceLabels, listCameras, preferredRearCamera, requestOneX, type CameraChoice,
} from '../../infrastructure/scanner/camera'
import styles from './LabelPhotoCapture.module.css'

export interface LabelPicture {
  file: File
  url: string
  transform: PictureTransform
}

interface CaptureProps {
  picture?: LabelPicture | null
  label: string
  disabled?: boolean
  onSelect(file: File, transform?: PictureTransform): void
  onTransform(transform: PictureTransform): void
  onRemove(): void
  cameraOpen: boolean
  onCameraOpenChange(open: boolean): void
  highlight?: readonly LabelPoint[]
}

const cropEdges = ['top', 'right', 'bottom', 'left'] as const
const cameraPreferenceKey = 'more-food.label-camera'

function readCameraPreference(): string | undefined {
  try {
    return localStorage.getItem(cameraPreferenceKey) || undefined
  } catch {
    return undefined
  }
}

function saveCameraPreference(deviceId: string): void {
  try {
    localStorage.setItem(cameraPreferenceKey, deviceId)
  } catch {
    // Optional preference on browsers with restricted local storage.
  }
}

function PhotoWarnings({ quality }: { quality?: LabelQuality }) {
  const {t}=useLocale()
  const advice={dark:t('ocr.quality.dark'),overexposed:t('ocr.quality.overexposed'),glare:t('ocr.quality.glare'),blur:t('ocr.quality.blur'),'small-detail':t('ocr.quality.detail')}
  if (!quality?.warnings.length) return null
  return <ul className={styles.warnings} aria-label={t('ocr.quality.hints')}>
    {quality.warnings.map(warning => <li key={warning}>{advice[warning]}</li>)}
  </ul>
}

function LiveLabelCamera({ onClose, onPhoto }: { onClose(): void; onPhoto(file: File): void }) {
  const {t}=useLocale()
  const video = useRef<HTMLVideoElement>(null)
  const stream = useRef<MediaStream | undefined>(undefined)
  const generation = useRef(0)
  const capturePending = useRef(false)
  const [ready, setReady] = useState(false)
  const [error, setError] = useState<MessageInput>('')
  const [choices, setChoices] = useState<CameraChoice[]>([])
  const [active, setActive] = useState('')
  const [capture, setCapture] = useState(false)
  const [torchAvailable, setTorchAvailable] = useState(false)
  const [torch, setTorch] = useState(false)
  const [quality, setQuality] = useState<LabelQuality>()
  const [resolution, setResolution] = useState<{ width: number; height: number }>()
  const visible = useOperationVisibility()

  function stopMedia() {
    const element = video.current
    if (element) element.srcObject = null
    stream.current?.getTracks().forEach(track => track.stop())
    stream.current = undefined
  }
  const stop = useCallback(() => {
    generation.current++
    capturePending.current = false
    stopMedia()
  }, [])

  async function start(requestedId?: string, manual = false) {
    stop()
    const token = generation.current
    setReady(false)
    setCapture(false)
    setTorchAvailable(false)
    setTorch(false)
    setError('')
    setQuality(undefined)
    setResolution(undefined)
    const current = () => generation.current === token
    const devices = navigator.mediaDevices
    if (!devices?.getUserMedia) {
      setError(message('ocr.camera.unavailable'))
      return
    }

    async function open(deviceId?: string): Promise<MediaStream | undefined> {
      const candidate = await devices.getUserMedia(labelCameraConstraints(deviceId))
      if (!current()) {
        candidate.getTracks().forEach(track => track.stop())
        return undefined
      }
      stream.current = candidate
      const track = candidate.getVideoTracks()[0]
      track?.addEventListener('ended', () => {
        if (!current() || stream.current !== candidate) return
        stop()
        setReady(false)
        setCapture(false)
        setError(message('ocr.camera.disconnected'))
      }, { once: true })
      return candidate
    }

    try {
      let selected: MediaStream | undefined
      let fallback = false
      if (requestedId) {
        try {
          selected = await open(requestedId)
        } catch {
          if (!current()) return
          fallback = true
          selected = await open()
        }
      } else {
        selected = await open()
      }
      if (!selected || !current()) return
      let cameras = await listCameras(devices)
      if (!current()) return
      let track = selected.getVideoTracks()[0]
      if (!track) throw new Error(t('ocr.camera.noImage'))
      const currentId = track.getSettings?.().deviceId ?? ''
      const preferred = requestedId && !fallback ? undefined : preferredRearCamera(cameras, currentId, track.label)
      if (preferred) {
        stopMedia()
        try {
          selected = await open(preferred)
        } catch {
          if (!current()) return
          fallback = true
          selected = await open()
        }
        if (!selected || !current()) return
        track = selected.getVideoTracks()[0]
        if (!track) throw new Error(t('ocr.camera.noImage'))
        cameras = await listCameras(devices)
        if (!current()) return
      }
      await requestOneX(track)
      if (!current()) return
      await requestLabelContinuousFocus(track)
      if (!current()) return
      const element = video.current
      if (!element || track.readyState !== 'live') throw new Error(t('ocr.camera.noImage'))
      element.srcObject = selected
      await element.play()
      if (!current()) return
      const deviceId = track.getSettings?.().deviceId ?? ''
      if (manual && deviceId && deviceId === requestedId && !fallback) saveCameraPreference(deviceId)
      setChoices(cameras)
      setActive(deviceId)
      setTorchAvailable(labelTorchAvailable(track))
      setReady(true)
      if (fallback) setError(message('ocr.camera.fallback'))
    } catch (reason) {
      if (!current()) return
      stop()
      setReady(false)
      const denied = reason instanceof DOMException && (reason.name === 'NotAllowedError' || reason.name === 'SecurityError')
      setError(denied
        ? message('ocr.camera.denied')
        : message('ocr.camera.failed'))
    }
  }
  const startInitial = useEffectEvent(() => { void start(readCameraPreference()) })
  const closeFromEffect = useEffectEvent(() => onClose())

  useEffect(() => {
    if (!visible || document.hidden) {
      stop()
      const scheduled = window.setTimeout(closeFromEffect, 0)
      return () => window.clearTimeout(scheduled)
    }
    const timer = window.setTimeout(startInitial, 0)
    function hide() {
      if (!document.hidden) return
      stop()
      closeFromEffect()
    }
    document.addEventListener('visibilitychange', hide)
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', hide)
      stop()
    }
  }, [stop, visible])

  useEffect(() => {
    const element = video.current
    if (!ready || !element) return
    const canvas = document.createElement('canvas')
    function measure() {
      if (!element || element.readyState < 2 || !element.videoWidth || !element.videoHeight) return
      const width = element.videoWidth, height = element.videoHeight
      setResolution(previous => previous?.width === width && previous.height === height ? previous : { width, height })
      setQuality(sampleLabelQuality(element, { x: 0, y: 0, width, height }, canvas))
    }
    const timer = window.setInterval(measure, 400)
    element.addEventListener('resize', measure)
    measure()
    return () => {
      window.clearInterval(timer)
      element.removeEventListener('resize', measure)
      canvas.width = canvas.height = 0
    }
  }, [ready])

  async function takePhoto() {
    const track = stream.current?.getVideoTracks()[0], element = video.current
    if (!track || !element || !ready || capturePending.current) return
    const token = generation.current
    const current = () => generation.current === token
    capturePending.current = true
    setCapture(true)
    setError('')
    try {
      const file = await takeLabelPhoto(track, element, current)
      if (!file || !current()) return
      stop()
      onPhoto(file)
    } catch (reason) {
      if (current()) setError(ocrFailureMessage(reason,message('ocr.camera.captureFailed')))
    } finally {
      if (current()) {
        capturePending.current = false
        setCapture(false)
      }
    }
  }

  async function toggleTorch() {
    const track = stream.current?.getVideoTracks()[0]
    if (!track) return
    try {
      await setLabelTorch(track, !torch)
      if (track === stream.current?.getVideoTracks()[0]) setTorch(!torch)
    } catch {
      if (track === stream.current?.getVideoTracks()[0]) setError(message('ocr.camera.torchFailed'))
    }
  }

  const aspectRatio = resolution ? resolution.width / resolution.height : 4 / 3
  const videoStyle = { aspectRatio, maxWidth: 'min(100%, ' + 45 * aspectRatio + 'vh, ' + 23 * aspectRatio + 'rem)' }
  return <div className={styles.group}>
    <video ref={video} className={styles.video} style={videoStyle} aria-label={t('ocr.camera.labelAria')} muted playsInline />
    {!ready && !error && <p role="status">{t('ocr.camera.opening')}</p>}
    {error && <p role="status">{renderMessage(t,error)}</p>}
    {resolution && <p>{t('ocr.camera.resolution',resolution)}</p>}
    {choices.length > 1 && <FloatingLabel caption={<>{t('ocr.camera.label')}</>}><select data-testid="labelOcr.labelPhotoCapture.current" value={active} disabled={!ready || capture} onChange={event => {
        const requested = event.currentTarget.value
        if (requested && requested !== active) void start(requested, true)
      }}>
        {!choices.some(choice => choice.deviceId === active) && <option value="">{t('ocr.camera.current')}</option>}
        {cameraChoiceLabels(choices,t).map((label, index) => <option key={choices[index]!.deviceId} value={choices[index]!.deviceId}>{label}</option>)}
      </select>
    </FloatingLabel>}
    <PhotoWarnings quality={quality} />
    <div className={styles.actions}>
      {error && !ready
        ? <Button data-testid="labelOcr.labelPhotoCapture.retry" type="button" icon="repeat" variant="tonal" onClick={() => { void start() }}>{t('ocr.camera.retry')}</Button>
        : <Button data-testid="labelOcr.labelPhotoCapture.capture" type="button" icon="camera" disabled={!ready || capture} onClick={() => { void takePhoto() }}>{t('ocr.camera.capture')}</Button>}
      {torchAvailable && <Button data-testid="labelOcr.labelPhotoCapture.torchOn" type="button" aria-pressed={torch} variant="tonal" disabled={capture} onClick={() => { void toggleTorch() }}>{torch ? t('ocr.camera.torchOff') : t('ocr.camera.torchOn')}</Button>}
      <Button data-testid="labelOcr.labelPhotoCapture.close" type="button" variant="text" onClick={() => { stop(); onClose() }}>{t('ocr.camera.close')}</Button>
    </div>
  </div>
}

interface ImageSize { width: number; height: number; file: File }

function previewStyle(geometry: LabelFrameGeometry): CSSProperties {
  const { frameWidth, frameHeight, roi, sourceWidth, sourceHeight } = geometry
  const quarterTurn = geometry.rotate === 90 || geometry.rotate === 270
  const center = mapLabelSourcePointToFrame({ x: sourceWidth / 2, y: sourceHeight / 2 }, geometry)
  return {
    width: (sourceWidth / roi.width) * (quarterTurn ? frameHeight / frameWidth : 1) * 100 + '%',
    height: (sourceHeight / roi.height) * (quarterTurn ? frameWidth / frameHeight : 1) * 100 + '%',
    left: center.x / frameWidth * 100 + '%',
    top: center.y / frameHeight * 100 + '%',
  }
}

function FramePreview({ picture, label, disabled, onTransform, onRemove, highlight }: {
  picture: LabelPicture
  label: string
  disabled: boolean
  onTransform(transform: PictureTransform): void
  onRemove(): void
  highlight?: readonly LabelPoint[]
}) {
  const {t}=useLocale()
  const cropNames={left:t('crop.left'),right:t('crop.right'),top:t('crop.top'),bottom:t('crop.bottom')}
  const [preview, setPreview] = useState<LabelPreview>()
  const [size, setSize] = useState<ImageSize>()
  const [error, setError] = useState<MessageInput>('')
  const [quality, setQuality] = useState<LabelQuality>()
  const [zoom, setZoom] = useState(1)
  const image = useRef<HTMLImageElement>(null)
  const { file, url, transform } = picture

  useEffect(() => {
    const abort = new AbortController()
    let thumbUrl: string | undefined
    void prepareLabelPreview(file, url, abort.signal).then(
      next => {
        if (next.url !== url) thumbUrl = next.url
        if (abort.signal.aborted) {
          if (thumbUrl) URL.revokeObjectURL(thumbUrl)
          return
        }
        setPreview(next)
        setError('')
      },
      reason => {
        if (!abort.signal.aborted) setError(ocrFailureMessage(reason,message('ocr.photo.readFailed')))
      },
    )
    return () => {
      abort.abort()
      if (thumbUrl) URL.revokeObjectURL(thumbUrl)
    }
  }, [file, url])

  const geometry = size?.file === file ? labelFrameGeometry(size.width, size.height, transform, Infinity) : undefined
  useEffect(() => {
    const element = image.current
    if (!element || size?.file !== file) return
    const roi = labelFrameGeometry(size.width, size.height, transform).roi
    const timer = window.setTimeout(() => {
      if (!element.complete || !element.naturalWidth) return
      const scaleX = element.naturalWidth / size.width, scaleY = element.naturalHeight / size.height
      setQuality(sampleLabelQuality(element, {
        x: roi.x * scaleX, y: roi.y * scaleY, width: roi.width * scaleX, height: roi.height * scaleY,
      }, undefined, Math.max(roi.width, roi.height)))
    }, 120)
    return () => window.clearTimeout(timer)
  }, [file, size, transform])

  const ratio = geometry ? geometry.frameWidth / geometry.frameHeight : 1
  const highlights = geometry && highlight && highlight.length >= 3
    ? highlight.map(point => {
      const mapped = mapLabelSourcePointToFrame(point, geometry)
      return mapped.x / geometry.frameWidth * 100 + '% ' + mapped.y / geometry.frameHeight * 100 + '%'
    })
    : []
  return <div className={styles.group}>
    {preview && <div className={styles.previewScroll} tabIndex={zoom > 1 ? 0 : undefined} aria-label={zoom > 1 ? t('ocr.photo.zoomScroll') : undefined}>
      <div className={styles.preview} style={{ aspectRatio: ratio, width: zoom * 100 + '%', maxWidth: 22 * zoom * ratio + 'rem' }}>
        <div className={geometry ? styles.previewPosition : styles.previewInitial} style={geometry && previewStyle(geometry)}>
          <img ref={image} src={preview.url} alt={t('ocr.photo.alt',{label})} loading="lazy" decoding="async" style={{ transform: 'rotate(' + transform.rotate + 'deg)' }}
            onLoad={event => {
              const { naturalWidth, naturalHeight } = event.currentTarget
              const { width, height } = preview.sourceSize ?? { width: naturalWidth, height: naturalHeight }
              try {
                labelFrameGeometry(width, height, transform)
                setSize({ width, height, file }); setError('')
              } catch (reason) { setError(ocrFailureMessage(reason,message('ocr.photo.readFailed'))) }
            }}
            onError={() => setError(message('ocr.photo.readRetry'))} />
        </div>
        {highlights.length > 0 && <div aria-hidden="true" className={styles.highlight} style={{ clipPath: 'polygon(' + highlights.join(',') + ')' }} />}
      </div>
    </div>}
    {error && <p role="status">{renderMessage(t,error)}</p>}
    {preview && <PhotoWarnings quality={quality} />}
    <div className={styles.actions}>
      <Button data-testid="labelOcr.labelPhotoCapture.rotate" type="button" icon="repeat" variant="tonal" disabled={disabled || !preview} onClick={() => onTransform({
        ...transform, rotate: ((transform.rotate + 90) % 360) as PictureTransform['rotate'],
      })}>{t('ocr.photo.rotate')}</Button>
      <Button data-testid="labelOcr.labelPhotoCapture.remove" type="button" icon="delete" variant="text" disabled={disabled} onClick={onRemove}>{t('ocr.photo.remove')}</Button>
    </div>
    {preview && <ExpansionItem data-testid="labelOcr.labelPhotoCapture.cropZoom" heading={<>{t('ocr.photo.cropZoom')}</>}>
      <div className={styles.crop}>
        {cropEdges.map((edge, index) => {
          const sourceEdge = cropEdges[(index + 4 - transform.rotate / 90) % 4]!
          const oppositeEdge = cropEdges[(index + 6 - transform.rotate / 90) % 4]!
          const limit = Math.round((maxLabelCropFraction - transform.crop[oppositeEdge]) * 100)
          return <label key={edge}>{t('ocr.photo.cropPercent',{edge:cropNames[edge],percent:Math.round(transform.crop[sourceEdge]*100)})}
            <input data-testid="labelOcr.labelPhotoCapture.cropPercent" type="range" min="0" max={limit} step="1" value={Math.round(transform.crop[sourceEdge] * 100)} disabled={disabled}
              onChange={event => onTransform({
                ...transform, crop: { ...transform.crop, [sourceEdge]: Number(event.currentTarget.value) / 100 },
              })} />
          </label>
        })}
        <label>{t('ocr.photo.zoom',{zoom})}
          <input data-testid="labelOcr.labelPhotoCapture.zoom" type="range" min="1" max="3" step=".5" value={zoom} disabled={disabled} onChange={event => setZoom(Number(event.currentTarget.value))} />
        </label>
      </div>
    </ExpansionItem>}
  </div>
}

export function LabelPhotoCapture({
  picture, label, disabled = false, onSelect, onTransform, onRemove,
  cameraOpen, onCameraOpenChange, highlight,
}: CaptureProps) {
  const {t}=useLocale()
  const [cropFile,setCropFile]=useState<File>()
  const visible=useOperationVisibility()
  function choose(file: File, transform?: PictureTransform) {
    if (cameraOpen) onCameraOpenChange(false)
    onSelect(file,transform)
  }
  return <div className={styles.group}>
    <PhotoInput file={picture?.file} disabled={disabled} onSelect={setCropFile} />
    {visible&&cropFile&&<ImageCropDialog file={cropFile} onCancel={()=>setCropFile(undefined)} onSelect={file=>{setCropFile(undefined);choose(file)}} onTransformSelect={(file,transform)=>{setCropFile(undefined);choose(file,transform)}}/>}
    {cameraOpen && !disabled
      ? <LiveLabelCamera onClose={() => onCameraOpenChange(false)} onPhoto={choose} />
      : <Button data-testid="labelOcr.labelPhotoCapture.open" type="button" icon="camera" variant="tonal" disabled={disabled} onClick={() => onCameraOpenChange(true)}>{t('ocr.camera.open')}</Button>}
    {picture && <FramePreview key={picture.url} picture={picture} label={label} disabled={disabled} onTransform={onTransform} onRemove={onRemove} highlight={highlight} />}
  </div>
}
