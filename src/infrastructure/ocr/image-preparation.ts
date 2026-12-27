export interface PictureTransform {
  rotate: 0 | 90 | 180 | 270
  crop: { left: number; right: number; top: number; bottom: number }
}
export const initialTransform = (): PictureTransform => ({ rotate: 0, crop: { left: 0, right: 0, top: 0, bottom: 0 } })

export function validateLabelPhoto(file: File): void {
  if (!['image/jpeg','image/png','image/webp'].includes(file.type) || file.size === 0 || file.size > 10 * 1024 * 1024) {
    throw new Error('Выберите непустое фото JPEG, PNG или WebP размером до 10 МБ.')
  }
}

/** Preprocessing affects only OCR copy; keep original selected image for review/saving. */
export async function prepareLabelImage(file: File, transform: PictureTransform): Promise<Blob> {
  validateLabelPhoto(file)
  const url = URL.createObjectURL(file)
  const image = new Image()
  try {
    image.src = url
    await image.decode()
    if (image.naturalWidth <= 0 || image.naturalHeight <= 0) throw new Error('Не удалось прочитать изображение.')
    const { left, right, top, bottom } = transform.crop
    if ([left,right,top,bottom].some(n => !Number.isFinite(n) || n < 0 || n > .4) || left+right >= .8 || top+bottom >= .8) {
      throw new Error('Слишком большое кадрирование.')
    }
    const sx = image.naturalWidth * left, sy = image.naturalHeight * top
    const sw = image.naturalWidth * (1-left-right), sh = image.naturalHeight * (1-top-bottom)
    const scale = Math.min(1, 2000 / Math.max(sw, sh))
    const width = Math.max(1, Math.round(sw*scale)), height = Math.max(1, Math.round(sh*scale))
    const canvas = document.createElement('canvas')
    const quarterTurn = transform.rotate === 90 || transform.rotate === 270
    canvas.width = quarterTurn ? height : width
    canvas.height = quarterTurn ? width : height
    const context = canvas.getContext('2d')
    if (!context) throw new Error('Обработка изображения недоступна.')
    context.fillStyle = '#fff'
    context.fillRect(0,0,canvas.width,canvas.height)
    context.translate(canvas.width/2, canvas.height/2)
    context.rotate(transform.rotate * Math.PI/180)
    context.drawImage(image,sx,sy,sw,sh,-width/2,-height/2,width,height)
    return await new Promise<Blob>((resolve,reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('Не удалось обработать фото.')), 'image/png'))
  } finally {
    URL.revokeObjectURL(url)
  }
}
