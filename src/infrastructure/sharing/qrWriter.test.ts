import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { prepareZXingModule as prepareWriter, writeBarcode, ZXING_WASM_SHA256 } from 'zxing-wasm/writer'
import { prepareZXingModule as prepareReader, readBarcodes } from 'zxing-wasm/reader'
import { checkQrText, withQrQuietZone } from './qrMatrix'
const data = (relative: string) => Uint8Array.from(readFileSync(new URL('../../../node_modules/zxing-wasm/dist/' + relative, import.meta.url))).buffer
describe('pinned local QR writer', () => {
  it('uses actual ZXing writer with M, scans 1200 ASCII-byte frame exactly, and adds four clean modules at integer scale', async () => {
    prepareWriter({ overrides: { wasmBinary: data('writer/zxing_writer.wasm') } })
    prepareReader({ overrides: { wasmBinary: data('reader/zxing_reader.wasm') } })
    expect(ZXING_WASM_SHA256).toBe('360244f0ae18bbdb285f89f76e93ae4cc9c1983c1accec73e2b2bbea59a4486c')
    const frame = 'MF1:J:' + 'Abcd0123_-'.repeat(120).slice(0,1194)
    expect(frame.length).toBe(1200); checkQrText(frame)
    const result = await writeBarcode(frame, { format: 'QRCode', options: 'ecLevel=M', scale: 1, addQuietZones: false, addHRT:false })
    expect(result.error).toBe('');expect(result.symbol.width).toBeGreaterThan(21)
    const rendered = withQrQuietZone(result.symbol, 320), scale = rendered.width/(result.symbol.width+8)
    expect(Number.isInteger(scale)).toBe(true)
    expect(rendered.data.slice(0, rendered.width*scale*4).every(value=>value===255)).toBe(true)
    for(let y=0;y<rendered.height;y++) {
      expect(rendered.data.slice(y*rendered.width,y*rendered.width+4*scale).every(value=>value===255)).toBe(true)
      expect(rendered.data.slice((y+1)*rendered.width-4*scale,(y+1)*rendered.width).every(value=>value===255)).toBe(true)
    }
    // The real reader accepts the writer's PNG independently. Browser tests
    // will scan the own responsive canvas, not this fixture path.
    const png = await writeBarcode(frame,{format:'QRCode',options:'ecLevel=M',scale:3,addQuietZones:true})
    expect(png.image).toBeTruthy()
    const decoded=await readBarcodes(png.image!,{formats:['QRCode'],textMode:'Plain'})
    expect(decoded[0]?.text).toBe(frame)
  })
  it('rejects invalid or oversized text and invalid matrix',()=>{
    expect(()=>checkQrText('https://example.com')).toThrow()
    expect(()=>checkQrText('MF1:J:'+'A'.repeat(1200))).toThrow()
    expect(()=>withQrQuietZone({width:21,height:21,data:new Uint8ClampedArray(12)},320)).toThrow()
  })
})
