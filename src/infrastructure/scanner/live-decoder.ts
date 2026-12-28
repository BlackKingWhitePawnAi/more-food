import type { ScannerDetection } from './classification'

export interface DecoderRequest {
  id: number
  pixels: ArrayBuffer
  width: number
  height: number
  smart: boolean
  evidence?: boolean
}

export type DecoderResponse = { id:number; detection:ScannerDetection } | { id:number; error:true }

export interface ScannerDecoder {
  decode(image: ImageData): Promise<ScannerDetection>
  close(): void
}

function cancelled() {
  return new DOMException('Распознавание остановлено.', 'AbortError')
}

export function createScannerDecoder(smart: boolean, evidence=false): ScannerDecoder {
  let worker: Worker | undefined
  try {
    if (typeof Worker !== 'undefined') worker = new Worker(new URL('./decoder.worker.ts', import.meta.url), { type:'module' })
  } catch { /* Browsers that cannot start module workers use the same reader directly. */ }

  if (!worker) {
    let closed = false
    let running = false
    let reader: Promise<typeof import('./decoder')> | undefined
    return {
      async decode(image) {
        if (closed) throw cancelled()
        if (running) throw new Error('Decoder is busy')
        running = true
        try {
          reader ??= import('./decoder')
          const { decodeScannerFrame } = await reader
          if (closed) throw cancelled()
          return await decodeScannerFrame(image, smart, evidence)
        } finally {
          running = false
        }
      },
      close() { closed = true },
    }
  }

  const activeWorker = worker
  let closed = false
  let id = 0
  let pending: { resolve(detection: ScannerDetection):void; reject(error: Error):void; timeout:number } | undefined

  function fail(error: Error) {
    if (!pending) return
    window.clearTimeout(pending.timeout)
    pending.reject(error)
    pending = undefined
  }
  activeWorker.onmessage = ({ data }: MessageEvent<DecoderResponse>) => {
    if (!pending || data.id !== id) return
    if ('error' in data) { fail(new Error('Frame decoding failed')); return }
    window.clearTimeout(pending.timeout)
    pending.resolve(data.detection)
    pending = undefined
  }
  activeWorker.onerror = activeWorker.onmessageerror = () => fail(new Error('Scanner worker unavailable'))

  return {
    decode(image) {
      if (closed) return Promise.reject(cancelled())
      if (pending) return Promise.reject(new Error('Decoder is busy'))
      return new Promise((resolve, reject) => {
        const timeout = window.setTimeout(() => fail(new Error('Scanner frame timed out')), 12000)
        pending = { resolve, reject, timeout }
        const pixels = image.data.buffer as ArrayBuffer
        const request: DecoderRequest = { id:++id, pixels, width:image.width, height:image.height, smart,evidence }
        try { activeWorker.postMessage(request, [pixels]) }
        catch { fail(new Error('Could not prepare scanner frame')) }
      })
    },
    close() {
      closed = true
      activeWorker.terminate()
      fail(cancelled())
    },
  }
}
