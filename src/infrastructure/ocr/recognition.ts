import type { RecognitionInput, RecognitionMessage } from './recognition-types'
import { defaultOcrLanguage,validateOcrLanguages,type OcrLanguage } from './languages'

export function recognizeLabelImages(
  images: Blob[], onProgress: (progress: Extract<RecognitionMessage, { kind:'progress' }>) => void,
  signal?: AbortSignal,
  languages?: readonly OcrLanguage[],
): Promise<string[]> {
  if (images.length < 1 || images.length > 2 || images.some(image => image.size <= 0 || image.size > 10 * 1024 * 1024)) {
    return Promise.reject(new Error('Выберите один или два изображения размером до 10 МБ.'))
  }
  const chosen=validateOcrLanguages(languages??[defaultOcrLanguage()])
  if(!chosen)return Promise.reject(new Error('Выберите один или два разных языка распознавания.'))
  if (signal?.aborted) return Promise.reject(new DOMException('Распознавание отменено.', 'AbortError'))
  const assets = new URL(import.meta.env.BASE_URL + 'ocr/', document.baseURI)
  const worker = new Worker(new URL('./recognition.worker.ts', import.meta.url), { type: 'module' })
  return new Promise((resolve, reject) => {
    let settled = false
    const finish = (error?: Error, texts?: string[]) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      signal?.removeEventListener('abort', abort)
      worker.terminate()
      if (error) reject(error)
      else resolve(texts ?? [])
    }
    const abort = () => finish(new DOMException('Распознавание отменено.', 'AbortError'))
    const timer = window.setTimeout(() => finish(new Error('Время ожидания распознавания истекло. Попробуйте меньший кадр или ручной ввод.')), 120000)
    signal?.addEventListener('abort', abort, { once: true })
    worker.onmessage = (event: MessageEvent<RecognitionMessage>) => {
      const result = event.data
      if (result.kind === 'progress') onProgress(result)
      else if (result.kind === 'complete') finish(undefined, result.texts)
      else if (result.kind === 'error') finish(new Error(result.message))
    }
    worker.onerror = () => finish(new Error('Распознавание недоступно. Введите текст вручную.'))
    worker.onmessageerror = () => finish(new Error('Не удалось получить распознанный текст.'))
    const input: RecognitionInput = { images, assetBase: assets.href, languages: chosen }
    try { worker.postMessage(input) } catch { finish(new Error('Не удалось подготовить кадр к распознаванию.')) }
  })
}
