import { createWorker, OEM, PSM, type Worker } from 'tesseract.js'
import type { RecognitionInput, RecognitionMessage } from './recognition-types'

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
    if (base.origin !== self.location.origin) throw new Error('OCR requires same-origin assets.')
    worker = await createWorker('rus+eng', OEM.LSTM_ONLY, {
      workerPath: new URL('worker.min.js', base).href,
      corePath: new URL('core/', base).href,
      langPath: new URL('lang/', base).href,
      workerBlobURL: false, legacyCore: false, legacyLang: false, gzip: true,
      // Model cache is browser-local and contains only models, not package photos.
      cacheMethod: 'write',
      logger: message => send({
        kind: 'progress', status: message.status,
        progress: Number.isFinite(message.progress) ? message.progress : 0,
        imageIndex, imageCount: input.images.length,
      }),
      // Tesseract.js can leave initialization awaiting forever after a language error.
      // Inform outer worker immediately so it can terminate this entire worker tree.
      errorHandler: () => send({ kind: 'error', message: 'Не удалось запустить локальное распознавание.' }),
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
    send({ kind: 'error', message: 'Локальное распознавание не удалось. Введите текст вручную.' })
  } finally {
    if (worker) await worker.terminate().catch(() => undefined)
  }
}
