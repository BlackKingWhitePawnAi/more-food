import { createWorker, OEM, PSM, type Bbox, type Worker } from 'tesseract.js'
import type { OcrBlock, RecognitionInput, RecognitionMessage } from './recognition-types'
import { validateOcrLanguages } from './languages'
import manifest from './model-manifest.json'

function send(message: RecognitionMessage): void { self.postMessage(message) }

self.addEventListener('message', (event: MessageEvent<RecognitionInput>) => {
  void run(event.data)
}, { once: true })

function block(id: string, value: { text: string; confidence: number; bbox: Bbox }): OcrBlock {
  const { x0, y0, x1, y1 } = value.bbox
  const polygon = [x0, y0, x1, y1].every(Number.isFinite) && x1 > x0 && y1 > y0
    ? [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }]
    : undefined
  const score = Number.isFinite(value.confidence) && value.confidence >= 0 && value.confidence <= 100
    ? value.confidence / 100
    : undefined
  return { id, text: value.text.trim(), polygon, score }
}

async function run(input: RecognitionInput): Promise<void> {
  const started = performance.now()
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
      errorHandler: () => send({ kind: 'error', reason:'start',message: 'Не удалось запустить распознавание. Проверьте подключение для загрузки языковых данных или введите текст вручную.' }),
    })
    await worker.setParameters({ tessedit_pageseg_mode: PSM.AUTO, preserve_interword_spaces: '1' })
    const initializationMs = performance.now() - started
    const texts: string[] = []
    for (const image of input.images) {
      const recognitionStarted = performance.now()
      // Blob stays in browser memory and is passed through local workers only.
      const regional = input.regions?.[imageIndex] === true
      await worker.setParameters({ tessedit_pageseg_mode: regional ? PSM.SINGLE_BLOCK : PSM.AUTO })
      const { data } = await worker.recognize(image, {}, { text: true, blocks: true })
      const entries = data.blocks?.flatMap(group => group.paragraphs.flatMap(paragraph => paragraph.lines)) ?? []
      const lines = entries.map((line, index) => block('line-' + index, line)).filter(line => line.text)
      const words = entries.flatMap((line, index) => line.words.map((word, wordIndex) =>
        block('word-' + index + '-' + wordIndex, word))).filter(word => word.text)
      texts.push(data.text)
      send({
        kind: 'image',
        image: {
          imageIndex, text: data.text, lines, words, elapsedMs: performance.now() - recognitionStarted,
          initializationMs, modelVersion: manifest.cacheVersion, engineVersion: data.version,
        },
      })
      imageIndex++
    }
    await worker.terminate()
    worker = undefined
    send({ kind: 'complete', texts })
  } catch {
    send({ kind: 'error', reason:'read',message: 'Не удалось распознать текст. Введите текст вручную.' })
  } finally {
    if (worker) await worker.terminate().catch(() => undefined)
  }
}
