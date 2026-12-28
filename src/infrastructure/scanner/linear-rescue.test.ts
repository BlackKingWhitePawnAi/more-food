import {readFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import {beforeAll,describe,expect,it,vi} from 'vitest'
import {prepareZXingModule,readBarcodes} from 'zxing-wasm/reader'
import {linearLabel} from '../../../tests/fixtures/scanner/linear-label'
import {classifyBarcodes} from './classification'
import {linearRescuePixels} from './linear-rescue'
import {decodeScannerFrame} from './decoder'

const require=createRequire(import.meta.url)
const options={formats:['EANUPC','DataMatrix'] as ('EANUPC'|'DataMatrix')[],textMode:'Plain' as const,tryHarder:true,tryRotate:true,tryInvert:true,maxNumberOfSymbols:8}
const expected={kind:'product',gtin:'04670167514250'}
const image=(input:ReturnType<typeof linearLabel>):ImageData=>({...input,colorSpace:'srgb'})

beforeAll(()=>prepareZXingModule({overrides:{wasmBinary:new Uint8Array(readFileSync(require.resolve('zxing-wasm/reader/zxing_reader.wasm'))).buffer}}))

async function primary(input:ImageData){return classifyBarcodes(await readBarcodes(input,options),false)}
async function enhanced(input:ImageData){
 const rescue=linearRescuePixels(input)
 if(!rescue)return []
 return classifyBarcodes(await readBarcodes(image(rescue),{...options,formats:['EANUPC'],tryDownscale:false,minLineCount:2*rescue.scale}),false).results
}

describe('genuine ZXing WASM linear rescues',()=>{
 it.each([1.7,3])('recovers faint cylindrical EAN13 where normal decoder fails, %s pixels/module',async module=>{
  const input=image(linearLabel({module}))
  expect((await primary(input)).results).toEqual([])
  expect(await enhanced(input)).toEqual([expected])
 })
 it('recognizes a moderately rotated degraded label exactly or on bounded rescue',async()=>{
  const params={angle:8,module:2.5,contrast:80}
  const input=image(linearLabel(params)),first=await primary(input)
  expect(first.results.length?first.results:await enhanced(input)).toEqual([expected])
 })
 it('leaves a heavily distorted inverted/rotated label unresolved rather than guessing',async()=>{
  const input=image(linearLabel({angle:14,module:3,contrast:80,invert:true}))
  expect((await primary(input)).results).toEqual([])
  expect(await enhanced(input)).toEqual([])
 })
 it('does not accept invalid checksum or invent a code in blank/noisy frames',async()=>{
  const invalid=image(linearLabel({digits:'4670167514251'}))
  expect((await primary(invalid)).results).toEqual([])
  expect(await enhanced(invalid)).toEqual([])
  const blank=image(linearLabel({contrast:0}))
  expect(linearRescuePixels(blank)).toBeUndefined()
  // deterministic weak random noise, no valid barcode drawn.
  const noise=image(linearLabel({contrast:0}))
  let state=7
  for(let i=0;i<noise.data.length;i+=4){
   state=(Math.imul(state,1664525)+1013904223)>>>0
   const luma=110+(state>>>26)
   noise.data[i]=noise.data[i+1]=noise.data[i+2]=luma
  }
  expect((await primary(noise)).results).toEqual([])
  expect(await enhanced(noise)).toEqual([])
 })
 it('preserves checksum-error evidence found only on the enhanced pass before food inference',async()=>{
  const invalid=image(linearLabel({digits:'4670167514251'}))
  // Fixture must actually need rescue; merely checking an invalid symbol
  // found by the first pass would not exercise the regression.
  expect(classifyBarcodes(await readBarcodes(invalid,{...options,returnErrors:true}),true,true)).toEqual({results:[],unsupported:false})
  const rescue=linearRescuePixels(invalid)!
  expect(classifyBarcodes(await readBarcodes(image(rescue),{...options,formats:['EANUPC'],tryDownscale:false,minLineCount:2*rescue.scale,returnErrors:true}),false,true)).toEqual({results:[],unsupported:true})
  // Vitest runs in Node: the production constructor is the browser's ImageData.
  vi.stubGlobal('ImageData',class {constructor(public data:Uint8ClampedArray,public width:number,public height:number){} })
  try {
   expect(await decodeScannerFrame(invalid,true,true)).toEqual({results:[],unsupported:true})
   expect(await decodeScannerFrame(invalid,true)).toEqual({results:[],unsupported:false})
  }finally{vi.unstubAllGlobals()}
 })
 it('bounds enhancement and never upscales a large input',()=>{
  const input=image(linearLabel({width:1200,height:600}))
  const rescue=linearRescuePixels(input)
  expect(rescue?.scale).toBe(1)
  expect(rescue?.data.length).toBe(input.data.length)
  expect(linearRescuePixels(image(linearLabel({contrast:0})))).toBeUndefined()
 })
})
