import {afterEach,describe,expect,it,vi} from 'vitest'
import type {RecognitionInput,RecognitionMessage} from './recognition-types'
import type {OcrLanguage} from './languages'
import {recognizeLabelImages} from './recognition'

afterEach(()=>vi.unstubAllGlobals())
function setup(){
  const sent:RecognitionInput[]=[],terminate=vi.fn(),construct=vi.fn()
  class FakeWorker {
    onmessage:((event:MessageEvent<RecognitionMessage>)=>void)|null=null
    constructor(){construct()}
    postMessage(input:RecognitionInput){
      sent.push(input)
      queueMicrotask(()=>this.onmessage?.({data:{kind:'complete',texts:['recognized']}} as MessageEvent<RecognitionMessage>))
    }
    terminate(){terminate()}
  }
  vi.stubGlobal('document',{baseURI:'https://more-food.test/more-food/'})
  vi.stubGlobal('window',{setTimeout})
  vi.stubGlobal('navigator',{languages:['uk-UA']})
  vi.stubGlobal('Worker',FakeWorker)
  return {sent,terminate,construct}
}
describe('OCR worker language message',()=>{
  it('posts the exact user-selected models, no automatic English or locale model',async()=>{
    const env=setup()
    const images=[new Blob(['synthetic'])],progress=vi.fn()
    expect(await recognizeLabelImages(images,progress,undefined,['kaz','rus'])).toEqual(['recognized'])
    expect(env.sent).toEqual([{images,assetBase:new URL(import.meta.env.BASE_URL+'ocr/',document.baseURI).href,languages:['kaz','rus']}])
    expect(env.terminate).toHaveBeenCalledTimes(1)
  })
  it('uses the mapped locale only when no explicit selection is passed',async()=>{
    const env=setup()
    await recognizeLabelImages([new Blob(['synthetic'])],vi.fn())
    expect(env.sent[0]?.languages).toEqual(['ukr'])
  })
  it('rejects malformed explicit selection and already aborted request before worker creation',async()=>{
    const env=setup(),images=[new Blob(['synthetic'])],progress=vi.fn()
    await expect(recognizeLabelImages(images,progress,undefined,['rus+eng'] as unknown as OcrLanguage[])).rejects.toThrow()
    const controller=new AbortController();controller.abort()
    await expect(recognizeLabelImages(images,progress,controller.signal,['eng'])).rejects.toThrow()
    expect(env.construct).not.toHaveBeenCalled()
  })
})
