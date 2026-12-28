export type LabelQualityWarning = 'dark' | 'overexposed' | 'glare' | 'blur' | 'small-detail'

export interface LabelQuality {
  meanBrightness: number
  darkFraction: number
  brightFraction: number
  sharpness: number
  warnings: LabelQualityWarning[]
}

export const qualityAdvice: Record<LabelQualityWarning, string> = {
  dark: 'Добавьте света и снимите этикетку ещё раз.',
  overexposed: 'Уменьшите освещение или выключите фонарь.',
  glare: 'Поверните упаковку, чтобы убрать блик.',
  blur: 'Дождитесь фокуса и держите телефон неподвижно.',
  'small-detail': 'Поднесите камеру ближе или снимите этикетку частями.',
}

// Heuristics for a sample at a fixed scale. Keep these separate from
// acceptance targets so they can be calibrated on consented label samples.
const sampleSize = 256
const tileSize = 16
const smallRegionEdge = 640
const darkLevel = 38
const brightLevel = 248

export function analyzeLabelQuality(image: ImageData, sourceLongEdge: number): LabelQuality {
  const { data, width, height } = image
  const luminance = new Float32Array(width * height)
  let sum = 0, dark = 0, bright = 0
  for (let i = 0; i < luminance.length; i++) {
    const j = i * 4
    const gray = .2126 * data[j]! + .7152 * data[j + 1]! + .0722 * data[j + 2]!
    luminance[i] = gray
    sum += gray
    if (gray <= darkLevel) dark++
    if (gray >= brightLevel) bright++
  }
  let edgeSquares = 0, detailSquares = 0
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x
      const center = luminance[i]!
      const horizontal = luminance[i + 1]! - luminance[i - 1]!
      const vertical = luminance[i + width]! - luminance[i - width]!
      const laplacian = 4 * center - luminance[i - 1]! - luminance[i + 1]! - luminance[i - width]! - luminance[i + width]!
      edgeSquares += horizontal ** 2 + vertical ** 2
      detailSquares += laplacian ** 2
    }
  }
  const pixels = luminance.length
  const meanBrightness = sum / pixels
  const darkFraction = dark / pixels, brightFraction = bright / pixels
  const sharpness = detailSquares / Math.max(1, (width - 2) * (height - 2))
  const warnings: LabelQualityWarning[] = []
  if (meanBrightness < 55 && darkFraction > .52 && sharpness < 45) warnings.push('dark')
  if (meanBrightness > 216 && brightFraction > .6 && sharpness < 45) warnings.push('overexposed')
  if (brightFraction >= .035 && brightFraction <= .48 && hasBrightPatch(luminance, width, height)) warnings.push('glare')
  if (meanBrightness >= 55 && meanBrightness <= 216 && (sharpness < 16 || detailSquares < .1 * edgeSquares)) warnings.push('blur')
  if (sourceLongEdge < smallRegionEdge) warnings.push('small-detail')
  return { meanBrightness, darkFraction, brightFraction, sharpness, warnings }
}

function hasBrightPatch(luminance: Float32Array, width: number, height: number): boolean {
  let brightTiles = 0
  for (let top = 0; top + tileSize <= height; top += tileSize) {
    for (let left = 0; left + tileSize <= width; left += tileSize) {
      let bright = 0
      for (let y = top; y < top + tileSize; y++) {
        for (let x = left; x < left + tileSize; x++) {
          if (luminance[y * width + x]! >= brightLevel) bright++
        }
      }
      if (bright >= .95 * tileSize ** 2 && ++brightTiles >= 2) return true
    }
  }
  return false
}

export function sampleLabelQuality(
  source: CanvasImageSource,
  area: { x: number; y: number; width: number; height: number },
  canvas = document.createElement('canvas'),
  sourceLongEdge = Math.max(area.width, area.height),
): LabelQuality | undefined {
  const longEdge = Math.max(area.width, area.height)
  if (longEdge <= 0 || area.width <= 0 || area.height <= 0) return undefined
  const scale = Math.min(1, sampleSize / longEdge)
  const width = Math.max(1, Math.round(area.width * scale))
  const height = Math.max(1, Math.round(area.height * scale))
  if (canvas.width !== width) canvas.width = width
  if (canvas.height !== height) canvas.height = height
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context) return undefined
  context.fillStyle = '#fff'
  context.fillRect(0, 0, width, height)
  context.drawImage(source, area.x, area.y, area.width, area.height, 0, 0, width, height)
  return analyzeLabelQuality(context.getImageData(0, 0, width, height), sourceLongEdge)
}
