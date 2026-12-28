import { decodeScannerFrame } from './decoder'
import type { DecoderRequest, DecoderResponse } from './live-decoder'

self.onmessage = async ({ data }: MessageEvent<DecoderRequest>) => {
  try {
    const image = new ImageData(new Uint8ClampedArray(data.pixels), data.width, data.height)
    const detection = await decodeScannerFrame(image, data.smart,data.evidence)
    self.postMessage({ id:data.id, detection } satisfies DecoderResponse)
  } catch {
    self.postMessage({ id:data.id, error:true } satisfies DecoderResponse)
  }
}
