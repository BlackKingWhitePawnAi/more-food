import {RecognitionFailure,RecognitionRejection,RecognitionAbort} from './recognitionFailure'
import {diagnose,journal,type DiagnosticTrace} from '../diagnostics/journal'
import type { RecognitionInput, RecognitionMessage, RecognizedImage, OcrEngine } from './recognition-types'
import { defaultOcrLanguage,validateOcrLanguages,type OcrLanguage } from './languages'

export const MAX_LABEL_FRAMES = 6

let taskInProgress = false

/** Separate catalogue and recipe dialogs can coexist as suspended operations. */
export async function runLabelRecognitionTask<T>(task: () => Promise<T>,options:{trace?:DiagnosticTrace;signal?:AbortSignal;engine?:OcrEngine}={}): Promise<T> {
  if (taskInProgress) {journal.record('ocr','recognize','rejected',undefined,'CONFLICT',{trace:options.trace});throw new RecognitionRejection('busy','CONFLICT','Распознавание уже выполняется. Дождитесь окончания или отмените его.')}
  taskInProgress = true
  try { return await diagnose('ocr','recognize',async setContext=>{
    setContext({model:options.engine??'tesseract',backend:'wasm'})
    const result=await task()
    if(options.signal?.aborted)throw new RecognitionAbort('cancelled','Распознавание отменено.','AbortError')
    if(Array.isArray(result)&&result.every(v=>typeof v==='string'))setContext({model:options.engine??'tesseract',backend:'wasm',outcome:result.some(v=>v.trim())?'detected':'noResult'})
    return result
  },options.trace) }
  finally { taskInProgress = false }
}

export function recognizeLabelImages(
  images: Blob[], onProgress: (progress: Extract<RecognitionMessage, { kind:'progress' }>) => void,
  signal?: AbortSignal,
  languages?: readonly OcrLanguage[],
  options?: { onImage?: (image: RecognizedImage) => void; regions?: boolean[]; engine?:OcrEngine },
): Promise<string[]> {
  if (images.length < 1 || images.length > MAX_LABEL_FRAMES || images.some(image => image.size <= 0 || image.size > 10 * 1024 * 1024)) {
    return Promise.reject(new RecognitionRejection('imageCount','invalid','Выберите от одного до шести изображений размером до 10 МБ.'))
  }
  if(options?.engine==='paddle')return import('./paddleRecognition').then(({recognizePaddleImages})=>recognizePaddleImages(images,onProgress,signal,options.onImage))
  const chosen=validateOcrLanguages(languages??[defaultOcrLanguage()])
  if(!chosen)return Promise.reject(new RecognitionRejection('languageCount','invalid','Выберите один или два разных языка распознавания.'))
  if (signal?.aborted) return Promise.reject(new RecognitionAbort('cancelled','Распознавание отменено.','AbortError'))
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
    const abort = () => finish(new RecognitionAbort('cancelled','Распознавание отменено.','AbortError'))
    const timer = window.setTimeout(() => finish(new RecognitionAbort('timeout','Время ожидания распознавания истекло. Попробуйте меньший кадр или ручной ввод.','TimeoutError')), 120000)
    signal?.addEventListener('abort', abort, { once: true })
    worker.onmessage = (event: MessageEvent<RecognitionMessage>) => {
      const result = event.data
      if (result.kind === 'progress') onProgress(result)
      else if (result.kind === 'image') {
        try { options?.onImage?.(result.image) }
        catch { finish(new RecognitionFailure('processResult','Не удалось обработать результат распознавания.')) }
      }
      else if (result.kind === 'complete') finish(undefined, result.texts)
      else if (result.kind === 'error') finish(new RecognitionFailure(result.reason??'read',result.message))
    }
    worker.onerror = () => finish(new RecognitionFailure('unavailable','Распознавание недоступно. Введите текст вручную.'))
    worker.onmessageerror = () => finish(new RecognitionFailure('getText','Не удалось получить распознанный текст.'))
    const input: RecognitionInput = { images, assetBase: assets.href, languages: chosen,
      ...(options?.regions ? { regions: options.regions } : {}) }
    try { worker.postMessage(input) } catch { finish(new RecognitionFailure('prepareFrame','Не удалось подготовить кадр к распознаванию.')) }
  })
}
