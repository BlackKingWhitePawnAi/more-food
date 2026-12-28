import { prepareZXingModule, purgeZXingModule, readBarcodes } from 'zxing-wasm/reader'
import readerWasmUrl from 'zxing-wasm/reader/zxing_reader.wasm?url'
import { classifyBarcodes } from './classification'
import { uniqueDetectedGTIN } from './gtin'
import { linearRescuePixels } from './linear-rescue'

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

async function read(input: Blob | ImageData, smart: boolean, rescueScale?:number,evidence=false) {
  try {
    return await readBarcodes(input, {
      formats:rescueScale ? ['EANUPC'] : smart ? ['EANUPC','DataMatrix','QRCode'] : ['EANUPC','DataMatrix'],
      ...(rescueScale?{tryDownscale:false,minLineCount:2*rescueScale}:{}),
      ...(evidence?{returnErrors:true}:{}),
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

export async function decodeScannerFrame(image: ImageData, smart: boolean, evidence=false) {
  const first=classifyBarcodes(await read(image,smart,undefined,evidence),smart,evidence)
  if(first.results.length||(evidence&&first.unsupported))return first
  const rescue=linearRescuePixels(image)
  if(!rescue)return first
  const second=classifyBarcodes(await read(new ImageData(rescue.data,rescue.width,rescue.height),false,rescue.scale,evidence),false,evidence)
  return {results:second.results,unsupported:first.unsupported||second.unsupported,...(second.results.length?{enhanced:true as const}:{})}
}
