import { ShareError, SHARE_LIMITS } from '../../domain/sharing/codec'

export interface QrMatrix { width: number; height: number; data: Uint8ClampedArray }
export function checkQrText(text: string): void {
  if (text.length > SHARE_LIMITS.symbol || !/^MF1:[A-Za-z0-9:_-]+$/.test(text)) throw new ShareError('Некорректный текст QR.',{reason:'qrTextInvalid'})
}
/** The upstream writer runs at scale 1 and without quiet zones. Verify
 * its matrix and add exactly four white modules on every edge locally. */
export function withQrQuietZone(matrix: QrMatrix, availableWidth: number): QrMatrix {
  const { width, height, data } = matrix
  if (width !== height || width < 21 || width > 177 || (width - 21) % 4 !== 0 || data.length !== width * height || data.some(value => value !== 0 && value !== 255)) throw new ShareError('Некорректный символ QR.',{reason:'qrSymbolInvalid'})
  const full = width + 8
  const scale = Math.floor(availableWidth / full)
  if (!Number.isFinite(scale) || scale < 1 || scale > 32) throw new ShareError('Недостаточно места для QR.',{reason:'qrSpace'})
  const size = full * scale, output = new Uint8ClampedArray(size * size)
  output.fill(255)
  for (let y = 0; y < width; y++) for (let x = 0; x < width; x++) {
    if (data[y * width + x] !== 0) continue
    for (let dy = 0; dy < scale; dy++) {
      const start = ((y + 4) * scale + dy) * size + (x + 4) * scale
      output.fill(0, start, start + scale)
    }
  }
  return { width: size, height: size, data: output }
}
