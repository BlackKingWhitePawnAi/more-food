import { useEffect, useMemo, useRef, useState } from 'react'
import { useLocale } from '../../i18n/react'
import { message, renderMessage, type MessageInput } from '../../i18n/message'
import { withQrQuietZone, type QrMatrix } from '../../infrastructure/sharing/qrMatrix'

/** One CSS pixel per canvas pixel; integer module size with explicit quiet
 * zone. No downscaling of dense codes, no SVG/HTML injection. */
export function QrCanvas({ frame, label, onReady }: { frame: string; label: string; onReady: (ready: boolean) => void }) {
  const {t}=useLocale()
  const host = useRef<HTMLDivElement>(null), canvas = useRef<HTMLCanvasElement>(null)
  const [matrix, setMatrix] = useState<{ frame: string; value: QrMatrix }>(), [error, setError] = useState<MessageInput>('')
  const [width, setWidth] = useState(0)
  useEffect(() => {
    const element = host.current
    if (!element) return
    const dialog = element.closest('dialog')
    const measure = () => {
      let available = element.clientWidth
      // A notification band may reduce the modal viewport. Re-render at an
      // integer module size rather than cropping or scaling the QR pixels.
      if (dialog?.hasAttribute('data-notice-reserved')) {
        const style = getComputedStyle(dialog)
        const inner = dialog.clientHeight - (parseFloat(style.paddingTop) || 0) - (parseFloat(style.paddingBottom) || 0)
        available = Math.min(available, inner)
      }
      setWidth(Math.max(0, Math.floor(available)))
    }
    measure()
    const observer = new ResizeObserver(measure); observer.observe(element)
    if (dialog) observer.observe(dialog)
    const reservation = new MutationObserver(measure)
    if (dialog) reservation.observe(dialog, { attributes: true, attributeFilter: ['data-notice-reserved'] })
    return () => { observer.disconnect(); reservation.disconnect() }
  }, [])
  useEffect(() => {
    let active = true
    void import('../../infrastructure/sharing/qrWriter').then(module => module.writeShareQr(frame)).then(value => { if (active) { setMatrix({ frame, value }); setError('') } }).catch(() => {
      if (active) setError(message('qr.offlineFailed'))
    })
    return () => { active = false }
  }, [frame])
  const rendered = useMemo(() => {
    if (!matrix || matrix.frame !== frame || !width) return
    try { return withQrQuietZone(matrix.value, Math.min(width, 480)) } catch { return null }
  }, [matrix, width, frame])
  useEffect(() => {
    onReady(false)
    if (!canvas.current || !rendered) return
    const element = canvas.current, context = element.getContext('2d')
    if (!context) return
    const pixels = new ImageData(rendered.width, rendered.height)
    for (let i = 0; i < rendered.data.length; i++) {
      const value = rendered.data[i]!, index = i * 4
      pixels.data[index] = value; pixels.data[index + 1] = value; pixels.data[index + 2] = value; pixels.data[index + 3] = 255
    }
    context.putImageData(pixels, 0, 0); onReady(true)
  }, [rendered,onReady])
  return <div ref={host} style={{ minWidth: 0, width: '100%', display: 'grid', justifyItems: 'center' }}>
    {error || rendered === null ? <p role="alert">{error?renderMessage(t,error):t('qr.noSpace')}</p> : !rendered ? <p role="status">{t('qr.rendering')}</p> :
      <canvas ref={canvas} width={rendered.width} height={rendered.height} role="img" aria-label={label} style={{ display: 'block', imageRendering: 'pixelated', background: 'var(--qr-paper)' }}/>}
  </div>
}
