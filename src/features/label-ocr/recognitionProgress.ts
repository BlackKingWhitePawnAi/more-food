import type { RecognitionMessage } from '../../infrastructure/ocr/recognition-types'

export interface RecognitionProgress {
  label: string
  /** Overall recognized image fraction, not an estimate of network/model load. */
  fraction?: number
}
export const preparingPhotos = (): RecognitionProgress => ({label:'Подготовка фото'})

export function nextRecognitionProgress(previous: RecognitionProgress, message: Extract<RecognitionMessage,{kind:'progress'}>, imageCount: number): RecognitionProgress {
  if(message.status==='paddle-loading')return {label:'Загружаем модели PaddleOCR'}
  if(message.status==='paddle-recognizing')return {label:'Распознаёт PaddleOCR · '+(message.imageIndex+1)+' из '+imageCount}
  if(message.status==='paddle-image-done')return {label:'Кадр распознан · '+(message.imageIndex+1)+' из '+imageCount,fraction:(message.imageIndex+1)/imageCount}
  if (message.status === 'recognizing text' && Number.isFinite(message.progress) &&
      Number.isInteger(message.imageIndex) && message.imageCount === imageCount &&
      imageCount > 0 && message.imageIndex >= 0 && message.imageIndex < imageCount) {
    const fraction = (message.imageIndex + Math.max(0, Math.min(1, message.progress))) / imageCount
    // A delayed or regressing callback must not move the overall display backwards.
    if (previous.fraction !== undefined && fraction < previous.fraction) return previous
    return { label: 'Распознаём текст · '+(message.imageIndex+1)+' из '+imageCount, fraction }
  }
  if (previous.fraction !== undefined) return previous
  return {label: message.status === 'loading language traineddata' ? 'Загружаем данные для распознавания' : 'Подготовка к распознаванию'}
}
