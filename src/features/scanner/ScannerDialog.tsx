import { useEffect, useRef, useState, type ChangeEvent } from 'react'
import type { Product } from '../../domain/catalogue/types'
import { manualGTIN, ScannerError } from '../../infrastructure/scanner/gtin'
import styles from './ScannerDialog.module.css'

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
  const dialog = useRef<HTMLDialogElement>(null)
  const video = useRef<HTMLVideoElement>(null)
  const media = useRef<MediaStream | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const generation = useRef(0)
  const accepted = useRef<number | null>(null)
  const [camera, setCamera] = useState<CameraState>('off')
  const [busy, setBusy] = useState(false)
  const [manual, setManual] = useState('')
  const [mode, setMode] = useState<'gtin' | 'upce'>('gtin')
  const [candidate, setCandidate] = useState<Candidate | null>(null)
  const [error, setError] = useState('')

  function stopMedia() {
    if (timer.current !== null) clearTimeout(timer.current)
    timer.current = null
    if (media.current) {
      for (const track of media.current.getTracks()) track.stop()
      media.current = null
    }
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
    setBusy(true)
    try {
      const product = await lookup(gtin)
      if (token !== generation.current) return
      setCandidate({ gtin, ...(product ? { product } : {}) })
    } catch {
      if (token === generation.current) setError('Не удалось открыть локальный каталог. Повторите попытку или введите товар вручную.')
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
      if (!code) setError('На фото не найден корректный товарный штрихкод. Попробуйте JPEG/PNG с одним хорошо различимым кодом или ручной ввод.')
      else await accept(code, token)
    } catch (e) {
      if (token === generation.current) setError(e instanceof ScannerError ? e.message : 'Не удалось прочитать фото. Попробуйте JPEG/PNG или ручной ввод.')
    } finally { if (token === generation.current) setBusy(false) }
  }

  async function startCamera() {
    const token = begin()
    if (!navigator.mediaDevices?.getUserMedia) {
      setError('Камера недоступна. Требуется защищённое соединение HTTPS и разрешение браузера. Используйте фото или ручной ввод.')
      return
    }
    setCamera('requesting')
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' } }, audio: false,
      })
      if (token !== generation.current) {
        for (const track of stream.getTracks()) track.stop()
        return
      }
      media.current = stream
      for (const track of stream.getVideoTracks()) {
        track.addEventListener('ended', () => {
          if (token !== generation.current || accepted.current === token) return
          cancelOperation()
          setError('Камера отключена. Попробуйте фото или ручной ввод.')
        }, { once: true })
      }
      const element = video.current
      if (!element) throw new Error('Video element unavailable')
      element.srcObject = stream
      await element.play()
      if (token !== generation.current) return
      setCamera('active')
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
            stopMedia(); setCamera('off')
            setError('Не удалось распознать кадр камеры. Попробуйте фото или ручной ввод.')
            return
          }
        }
        if (token === generation.current && accepted.current !== token) timer.current = setTimeout(() => { void frame() }, 300)
      }
      void frame()
    } catch {
      if (token === generation.current) {
        stopMedia(); setCamera('off')
        setError('Камера недоступна или разрешение не выдано. Проверьте настройки браузера, выберите фото или введите код.')
      }
    }
  }

  return <dialog ref={dialog} className={styles.dialog} aria-label="Сканировать товар" onCancel={event => { event.preventDefault(); close() }}>
    <header className={styles.header}><h2>Сканировать товар</h2><button type="button" className={styles.secondary} onClick={close}>Закрыть сканер</button></header>
    <p className={styles.hint}>EAN/UPC и GS1 Data Matrix. Распознавание выполняется на устройстве; изображение и полный код маркировки не сохраняются и не отправляются.</p>
    <div className={styles.controls}>
      {camera === 'off'
        ? <button className={styles.primary} type="button" disabled={busy} onClick={() => void startCamera()}>Включить камеру</button>
        : <button className={styles.secondary} type="button" onClick={cancelOperation}>Остановить камеру</button>}
      <label className={styles.file}>Фото штрихкода<input type="file" accept="image/*" onChange={event => void readPhoto(event)} /></label>
    </div>
    <video ref={video} className={styles.video} hidden={camera === 'off'} playsInline muted autoPlay aria-label="Изображение с камеры" />
    {camera === 'requesting' && <p role="status">Ожидание разрешения камеры…</p>}
    {camera === 'active' && <p role="status">Наведите камеру на один товарный код.</p>}
    <div className={styles.manual}>
      <label>Формат ручного ввода<select value={mode} onChange={event => setMode(event.target.value === 'upce' ? 'upce' : 'gtin')}>
        <option value="gtin">GTIN / GS1</option><option value="upce">UPC-E (8 цифр)</option>
      </select></label>
      <p className={styles.hint}>Введите цифры GTIN или GS1 с явным префиксом ]d2 / полем (01).</p>
      <label>Штрихкод<input value={manual} maxLength={4096} autoComplete="off" placeholder="Например, 4006381333931" onChange={event => setManual(event.target.value)} onKeyDown={event => {
        if (event.key === 'Enter') { event.preventDefault(); event.stopPropagation(); if (manual.trim()) void submitManual() }
      }} /></label>
      <button type="button" className={styles.secondary} disabled={!manual.trim() || busy} onClick={() => void submitManual()}>Найти в каталоге</button>
    </div>
    {busy && <p role="status">Распознавание или поиск…</p>}
    <p className={styles.hint}>При первом сканировании или после обновления могут потребоваться локальные файлы по сети. Если они ещё не сохранены для офлайн-доступа, введите код вручную.</p>
    {error && <p className={styles.error} role="alert">{error}</p>}
    {candidate && <section className={styles.result} aria-label="Результат сканирования">
      <h3>{candidate.product ? 'Товар найден' : 'Товар не найден в локальном каталоге'}</h3>
      <p>GTIN: {candidate.gtin}</p>
      {candidate.product ? <>
        <strong>{candidate.product.name}{candidate.product.brand ? ` · ${candidate.product.brand}` : ''}</strong>
        <p>{candidate.product.packageQty ? `${candidate.product.packageQty / 1000} ${unitLabels[candidate.product.packageUnit]}` : 'На развес / поштучно'}</p>
        <button type="button" className={styles.primary} onClick={() => { stopMedia(); onSelect(candidate.product!) }}>Выбрать найденный товар</button>
      </> : <>
        <p className={styles.hint}>Онлайн-поиск Open Food Facts пока не подключён: требуется подтверждение условий идентификации приложения. Добавьте карточку вручную или распознайте этикетку, когда эта функция доступна.</p>
        {onCreate && <button type="button" className={styles.primary} onClick={() => { stopMedia(); onCreate(candidate.gtin) }}>Создать карточку товара</button>}
      </>}
      <p className={styles.hint}>Сканирование не проверяет подлинность маркировки и не добавляет товар в запасы автоматически.</p>
      <button type="button" className={styles.secondary} onClick={() => { begin(); setManual('') }}>Сканировать другой код</button>
    </section>}
  </dialog>
}
