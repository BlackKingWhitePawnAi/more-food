import {PhotoFailure} from './photoFailure'
import { sampleLabelQuality, type LabelQuality } from './image-quality'

export interface PictureTransform {
  rotate: 0 | 90 | 180 | 270
  crop: { left: number; right: number; top: number; bottom: number }
}
export const initialTransform = (): PictureTransform => ({ rotate: 0, crop: { left: 0, right: 0, top: 0, bottom: 0 } })

export interface LabelPoint { x: number; y: number }

export interface LabelFrameGeometry {
  /** Dimensions of the upright source. Browser decoding applies EXIF once. */
  sourceWidth: number
  sourceHeight: number
  roi: { x: number; y: number; width: number; height: number }
  frameWidth: number
  frameHeight: number
  rotate: PictureTransform['rotate']
}

const maxFileBytes = 10 * 1024 * 1024
const maxSourcePixels = 32 * 1024 * 1024
const maxSourceEdge = 8192
const maxOcrEdge = 2400
const maxPreviewEdge = 1600
export const maxLabelCropFraction = .9
let previewQueue = Promise.resolve()

export function validateLabelPhoto(file: File): void {
  if (!['image/jpeg','image/png','image/webp'].includes(file.type) || file.size === 0 || file.size > maxFileBytes) {
    throw new PhotoFailure('invalidPhoto','Выберите непустое фото JPEG, PNG или WebP размером до 10 МБ.')
  }
}

export function validateLabelDimensions(width: number, height: number): void {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    throw new PhotoFailure('imageRead','Не удалось прочитать изображение.')
  }
  if (width > maxSourceEdge || height > maxSourceEdge || width * height > maxSourcePixels) {
    throw new PhotoFailure('largePhoto','Слишком большое разрешение фото. Снимите этикетку заново или уменьшите размер файла.')
  }
}

/** Read dimensions from supported file headers before allocating decoded pixels. */
export async function inspectLabelPhoto(file: File): Promise<{ width: number; height: number }> {
  validateLabelPhoto(file)
  const header = new DataView(await file.arrayBuffer())
  const dimensions = imageHeaderDimensions(header)
  if (!dimensions) throw new PhotoFailure('invalidDimensions','Не удалось прочитать фото. Выберите другой файл JPEG, PNG или WebP.')
  validateLabelDimensions(dimensions.width, dimensions.height)
  return dimensions
}

function imageHeaderDimensions(header: DataView): { width: number; height: number } | undefined {
  if (header.byteLength >= 24 && header.getUint32(0) === 0x89504e47 && header.getUint32(4) === 0x0d0a1a0a && header.getUint32(12) === 0x49484452) {
    return { width: header.getUint32(16), height: header.getUint32(20) }
  }
  if (header.byteLength >= 4 && header.getUint16(0) === 0xffd8) {
    let offset = 2
    while (offset + 4 <= header.byteLength && header.getUint8(offset++) === 0xff) {
      // JPEG allows fill bytes before a marker.
      while (offset < header.byteLength && header.getUint8(offset) === 0xff) offset++
      if (offset + 3 > header.byteLength) break
      const marker = header.getUint8(offset++)
      if (marker === 0xda || marker === 0xd9) break
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue
      const size = header.getUint16(offset)
      if (size < 2 || offset + size > header.byteLength) break
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc && size >= 8) {
        return { width: header.getUint16(offset + 5), height: header.getUint16(offset + 3) }
      }
      offset += size
    }
  }
  if (header.byteLength >= 25 && header.getUint32(0) === 0x52494646 && header.getUint32(8) === 0x57454250) {
    const type = header.getUint32(12)
    if (type === 0x5650384c && header.getUint8(20) === 0x2f) {
      const bits = header.getUint32(21, true)
      return { width: 1 + (bits & 0x3fff), height: 1 + ((bits >> 14) & 0x3fff) }
    }
    if (header.byteLength < 30) return undefined
    if (type === 0x56503858) {
      const read24 = (offset: number) => header.getUint16(offset, true) + (header.getUint8(offset + 2) << 16)
      return { width: 1 + read24(24), height: 1 + read24(27) }
    }
    if (type === 0x56503820 && header.getUint16(23) === 0x9d01 && header.getUint8(25) === 0x2a) {
      return { width: header.getUint16(26, true) & 0x3fff, height: header.getUint16(28, true) & 0x3fff }
    }
  }
  return undefined
}

export function labelFrameGeometry(
  sourceWidth: number, sourceHeight: number, transform: PictureTransform, maxEdge = maxOcrEdge,
): LabelFrameGeometry {
  validateLabelDimensions(sourceWidth, sourceHeight)
  const { left, right, top, bottom } = transform.crop
  const beyondLimit = (amount: number) => !Number.isFinite(amount) || amount > maxLabelCropFraction + 1e-10
  if ([left, right, top, bottom].some(n => n < 0 || beyondLimit(n)) ||
    beyondLimit(left + right) || beyondLimit(top + bottom)) {
    throw new PhotoFailure('largeCrop','Слишком большое кадрирование.')
  }
  const roi = { x: sourceWidth * left, y: sourceHeight * top, width: sourceWidth * (1 - left - right), height: sourceHeight * (1 - top - bottom) }
  const scale = Math.min(1, maxEdge / Math.max(roi.width, roi.height))
  const width = Math.max(1, Math.round(roi.width * scale)), height = Math.max(1, Math.round(roi.height * scale))
  const quarterTurn = transform.rotate === 90 || transform.rotate === 270
  return {
    sourceWidth, sourceHeight, roi, rotate: transform.rotate,
    frameWidth: quarterTurn ? height : width, frameHeight: quarterTurn ? width : height,
  }
}

export function mapFramePointToSource(point: LabelPoint, geometry: LabelFrameGeometry): LabelPoint {
  const { frameWidth, frameHeight, roi, rotate } = geometry
  const x = point.x / frameWidth, y = point.y / frameHeight
  const sourceFraction = rotate === 90 ? { x: y, y: 1 - x }
    : rotate === 180 ? { x: 1 - x, y: 1 - y }
    : rotate === 270 ? { x: 1 - y, y: x }
    : { x, y }
  return { x: roi.x + sourceFraction.x * roi.width, y: roi.y + sourceFraction.y * roi.height }
}

export function mapLabelSourcePointToFrame(point: LabelPoint, geometry: LabelFrameGeometry): LabelPoint {
  const { frameWidth, frameHeight, roi, rotate } = geometry
  const x = (point.x - roi.x) / roi.width, y = (point.y - roi.y) / roi.height
  const frameFraction = rotate === 90 ? { x: 1 - y, y: x }
    : rotate === 180 ? { x: 1 - x, y: 1 - y }
    : rotate === 270 ? { x: y, y: 1 - x }
    : { x, y }
  return { x: frameFraction.x * frameWidth, y: frameFraction.y * frameHeight }
}

export function canvasLabelBlob(canvas: HTMLCanvasElement, type: 'image/png' | 'image/jpeg'): Promise<Blob> {
  return new Promise((resolve, reject) => canvas.toBlob(
    blob => blob ? resolve(blob) : reject(new PhotoFailure('photoProcessing','Не удалось обработать фото.')), type, .95,
  ))
}

export interface LabelPreview {
  url: string
  sourceSize?: { width: number; height: number }
}

/** Render bounded previews sequentially so several large photos can share a session. */
export async function prepareLabelPreview(file: File, sourceUrl: string, signal: AbortSignal): Promise<LabelPreview> {
  const { width, height } = await inspectLabelPhoto(file)
  signal.throwIfAborted()
  if (Math.max(width, height) <= maxPreviewEdge) return { url: sourceUrl }
  const thumbnail = previewQueue.then(async () => {
    signal.throwIfAborted()
    const image = new Image()
    const canvas = document.createElement('canvas')
    try {
      image.src = sourceUrl
      await image.decode()
      signal.throwIfAborted()
      const sourceSize = { width: image.naturalWidth, height: image.naturalHeight }
      validateLabelDimensions(sourceSize.width, sourceSize.height)
      const scale = maxPreviewEdge / Math.max(sourceSize.width, sourceSize.height)
      canvas.width = Math.max(1, Math.round(sourceSize.width * scale))
      canvas.height = Math.max(1, Math.round(sourceSize.height * scale))
      const context = canvas.getContext('2d')
      if (!context) throw new PhotoFailure('previewUnavailable','Предпросмотр фото недоступен.')
      context.fillStyle = '#fff'
      context.fillRect(0, 0, canvas.width, canvas.height)
      context.drawImage(image, 0, 0, canvas.width, canvas.height)
      const blob = await canvasLabelBlob(canvas, 'image/jpeg')
      signal.throwIfAborted()
      return { url: URL.createObjectURL(blob), sourceSize }
    } finally {
      image.removeAttribute('src')
      canvas.width = canvas.height = 0
    }
  })
  previewQueue = thumbnail.then(() => undefined, () => undefined)
  return thumbnail
}

/** Keep the original file intact. The optional local preview URL stays owned by the caller. */
export async function prepareLabelFrame(file: File, transform: PictureTransform, sourceUrl?: string): Promise<{
  blob: Blob; geometry: LabelFrameGeometry; quality?: LabelQuality
}> {
  await inspectLabelPhoto(file)
  const sharedUrl = sourceUrl?.startsWith('blob:') ? sourceUrl : undefined
  const url = sharedUrl ?? URL.createObjectURL(file)
  const image = new Image()
  try {
    image.src = url
    await image.decode()
    const geometry = labelFrameGeometry(image.naturalWidth, image.naturalHeight, transform)
    const { roi, frameWidth, frameHeight, rotate } = geometry
    const canvas = document.createElement('canvas')
    canvas.width = frameWidth
    canvas.height = frameHeight
    const context = canvas.getContext('2d')
    if (!context) throw new PhotoFailure('processingUnavailable','Обработка изображения недоступна.')
    const quarterTurn = rotate === 90 || rotate === 270
    const width = quarterTurn ? frameHeight : frameWidth, height = quarterTurn ? frameWidth : frameHeight
    context.fillStyle = '#fff'
    context.fillRect(0, 0, frameWidth, frameHeight)
    context.translate(frameWidth / 2, frameHeight / 2)
    context.rotate(rotate * Math.PI / 180)
    context.drawImage(image, roi.x, roi.y, roi.width, roi.height, -width / 2, -height / 2, width, height)
    const quality = sampleLabelQuality(image, roi)
    try {
      const png = await canvasLabelBlob(canvas, 'image/png')
      const blob = png.size <= maxFileBytes ? png : await canvasLabelBlob(canvas, 'image/jpeg')
      if (blob.size > maxFileBytes) throw new PhotoFailure('regionLarge','Область слишком большая для распознавания. Кадрируйте фото.')
      return { blob, geometry, quality }
    } finally {
      canvas.width = canvas.height = 0
    }
  } finally {
    if (!sharedUrl) URL.revokeObjectURL(url)
  }
}

export async function prepareLabelImage(file: File, transform: PictureTransform): Promise<Blob> {
  return (await prepareLabelFrame(file, transform)).blob
}
