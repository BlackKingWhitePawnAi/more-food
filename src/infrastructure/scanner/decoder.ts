import { prepareZXingModule, purgeZXingModule, readBarcodes } from 'zxing-wasm/reader'
import readerWasmUrl from 'zxing-wasm/reader/zxing_reader.wasm?url'
import { uniqueDetectedGTIN } from './gtin'

// The official reader defaults to a CDN. Set its module override before the
// very first decode, using Vite's locally emitted asset (including subpaths).
function prepareLocalModule() {
  prepareZXingModule({
    overrides: {
      locateFile(path, prefix) {
        return path.endsWith('.wasm') ? readerWasmUrl : prefix + path
      },
    },
  })
}
prepareLocalModule()

/** This module itself is imported dynamically only when photo/camera decoding
 * is requested. No raw payload leaves the decoder; only a validated GTIN. */
export async function decodeImage(input: Blob | ImageData): Promise<string | undefined> {
  try {
    const values = await readBarcodes(input, {
      formats: ['EANUPC', 'DataMatrix'],
      textMode: 'Plain',
      tryHarder: true,
      tryRotate: true,
      maxNumberOfSymbols: 8,
    })
    return uniqueDetectedGTIN(values)
  } catch (error) {
    // The decoder caches a rejected initialization promise. Reset it so an
    // offline first attempt can be retried in the same tab after reconnecting.
    // Reapply the local override immediately; never fall back to a CDN.
    purgeZXingModule()
    prepareLocalModule()
    throw error
  }
}
