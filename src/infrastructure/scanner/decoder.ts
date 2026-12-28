import { prepareZXingModule, purgeZXingModule, readBarcodes } from 'zxing-wasm/reader'
import readerWasmUrl from 'zxing-wasm/reader/zxing_reader.wasm?url'
import { classifyBarcodes } from './classification'
import { uniqueDetectedGTIN } from './gtin'

// Override the official reader's CDN before loading the WASM.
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

async function read(input: Blob | ImageData, smart: boolean) {
  try {
    return await readBarcodes(input, {
      formats:smart ? ['EANUPC','DataMatrix','QRCode'] : ['EANUPC','DataMatrix'],
      textMode:'Plain',
      tryHarder:true,
      tryRotate:true,
      tryInvert:true,
      maxNumberOfSymbols:8,
    })
  } catch (error) {
    purgeZXingModule()
    prepareLocalModule()
    throw error
  }
}

export async function decodeImage(input: Blob | ImageData): Promise<string | undefined> {
  return uniqueDetectedGTIN(await read(input, false))
}

export async function decodeScannerFrame(image: ImageData, smart: boolean) {
  return classifyBarcodes(await read(image, smart), smart)
}
