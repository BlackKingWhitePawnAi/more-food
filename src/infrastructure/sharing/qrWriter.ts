import { prepareZXingModule, purgeZXingModule, writeBarcode } from 'zxing-wasm/writer'
import writerWasmUrl from 'zxing-wasm/writer/zxing_writer.wasm?url'
import { ShareError } from '../../domain/sharing/codec'
import { checkQrText, type QrMatrix } from './qrMatrix'

function prepareLocalModule() {
  prepareZXingModule({ overrides: { locateFile(path, prefix) { return path.endsWith('.wasm') ? writerWasmUrl : prefix + path } } })
}
prepareLocalModule()
/** Only lazy-imported on explicitly requested sharing. No CDN or external
 * QR rendering. Scale/quiet zone managed by the responsive local canvas. */
export async function writeShareQr(text: string): Promise<QrMatrix> {
  checkQrText(text)
  try {
    const result = await writeBarcode(text, { format: 'QRCode', options: 'ecLevel=M', scale: 1, addQuietZones: false, addHRT: false })
    if (result.error) throw new ShareError('Не удалось сформировать QR: ' + result.error,{reason:'qrGeneration',field:String(result.error)})
    return result.symbol
  } catch (error) {
    purgeZXingModule(); prepareLocalModule()
    throw error
  }
}
