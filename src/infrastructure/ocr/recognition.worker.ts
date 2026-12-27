import { createWorker, OEM, PSM, type Worker } from 'tesseract.js'
import type { RecognitionInput, RecognitionMessage } from './recognition-types'
import { validateOcrLanguages } from './languages'

function send(message: RecognitionMessage): void { self.postMessage(message) }

self.addEventListener('message', (event: MessageEvent<RecognitionInput>) => {
  void run(event.data)
}, { once: true })

async function run(input: RecognitionInput): Promise<void> {
  let worker: Worker | undefined
  let imageIndex = 0
  try {
    const base = new URL(input.assetBase)
    // Refuse remote/CDN paths even if an unexpected caller passes one.
    if (base.origin !== self.location.origin||base.username||base.password||base.search||base.hash||
        !base.pathname.endsWith('/ocr/')||
        (import.meta.env.PROD&&base.href!==new URL('../ocr/',self.location.href).href))throw new Error('OCR requires same-origin scoped assets.')
    const languages=validateOcrLanguages(input.languages)
    if(!languages)throw new Error('Invalid OCR language selection.')
    worker = await createWorker(languages.join('+'), OEM.LSTM_ONLY, {
      workerPath: new URL('verified-worker.js', base).href,
      corePath: new URL('core/', base).href,
      langPath: new URL('lang/', base).href,
      workerBlobURL: false, legacyCore: false, legacyLang: false, gzip: true,
      // The same-origin worker wrapper verifies raw model bytes and owns the
      // versioned model-only cache. Never trust or reuse vendor IDB cache.
      cacheMethod: 'none',
      logger: message => send({
        kind: 'progress', status: message.status,
        progress: Number.isFinite(message.progress) ? message.progress : 0,
        imageIndex, imageCount: input.images.length,
      }),
      // Tesseract.js can leave initialization awaiting forever after a language error.
      // Inform outer worker immediately so it can terminate this entire worker tree.
      errorHandler: () => send({ kind: 'error', message: 'Не удалось запустить распознавание.' }),
    })
    await worker.setParameters({ tessedit_pageseg_mode: PSM.AUTO, preserve_interword_spaces: '1' })
    const texts: string[] = []
    for (const image of input.images) {
      // Blob stays in browser memory and is passed through local workers only.
      const result = await worker.recognize(image)
      texts.push(result.data.text)
      imageIndex++
    }
    await worker.terminate()
    worker = undefined
    send({ kind: 'complete', texts })
  } catch {
    send({ kind: 'error', message: 'Не удалось распознать текст. Введите текст вручную.' })
  } finally {
    if (worker) await worker.terminate().catch(() => undefined)
  }
}
