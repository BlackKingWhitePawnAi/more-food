import {describe,expect,it,vi} from 'vitest'
import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'
import {createHash,webcrypto} from 'node:crypto'

const template=readFileSync(new URL('../../../scripts/service-worker.template.js',import.meta.url),'utf8')
const scope='https://more-food.test/more-food/'
const model=scope+'ocr/lang/ukr.traineddata.gz'
const wasm=scope+'assets/decoder.wasm'
const index=scope+'index.html'
const bytes='pinned model bytes'
const sha=(text:string)=>createHash('sha256').update(text).digest('hex')
const build={version:'test',core:{'index.html':sha('index')},lazy:{'ocr/lang/ukr.traineddata.gz':[sha(bytes)],'assets/decoder.wasm':[sha('wasm')]}}
function environment(){
  const handlers=new Map<string,(event:{request:Request;respondWith:(response:Promise<Response>|Response)=>void})=>void>()
  const data=new Map<string,Response>([[model,new Response('corrupt model')],[wasm,new Response('cached wasm')],[index,new Response('index')]])
  const storage={
    match:vi.fn(async(request:Request|string)=>data.get(typeof request==='string'?request:request.url)?.clone()),
    put:vi.fn(async(request:Request|string,response:Response)=>{data.set(typeof request==='string'?request:request.url,response.clone())}),
  }
  const fetch=vi.fn<(request:Request)=>Promise<Response>>(async()=>{
    const response=new Response(bytes)
    Object.defineProperty(response,'type',{value:'basic'})
    return response
  })
  const self={registration:{scope},location:new URL(scope+'sw.js'),addEventListener:(name:string,callback:typeof handlers extends Map<string,infer T>?T:never)=>handlers.set(name,callback)}
  runInNewContext('const BUILD = '+JSON.stringify(build)+';\n'+template,{
    self,URL,Request,Response,Uint8Array,crypto:webcrypto,fetch,caches:{open:vi.fn(async()=>storage)}
  })
  async function request(url:string,cache:RequestCache){
    let result:Promise<Response>|Response|undefined
    handlers.get('fetch')!({request:new Request(url,{cache}),respondWith:response=>{result=response}})
    return await result
  }
  return {request,storage,data,fetch}
}
describe('optional service-worker cache model recovery',()=>{
  it('only a reload of the exact allowlisted OCR model bypasses stored bytes, and verified bytes replace them',async()=>{
    const env=environment()
    expect(await (await env.request(model,'no-store'))?.text()).toBe('corrupt model')
    expect(env.fetch).not.toHaveBeenCalled()
    expect(await (await env.request(model,'reload'))?.text()).toBe(bytes)
    expect(env.fetch).toHaveBeenCalledTimes(1)
    expect(env.fetch.mock.calls[0]?.[0].url).toBe(model)
    expect(env.fetch.mock.calls[0]?.[0].cache).toBe('reload')
    expect(await env.data.get(model)?.clone().text()).toBe(bytes)
    env.fetch.mockRejectedValue(new Error('offline'))
    expect(await (await env.request(model,'no-store'))?.text()).toBe(bytes)
    expect(await (await env.request(wasm,'reload'))?.text()).toBe('cached wasm')
    expect(await (await env.request(index,'reload'))?.text()).toBe('index')
    expect(await env.request(model+'?unlisted=1','reload')).toBeUndefined()
    expect(await env.request(scope+'ocr/lang/rus.traineddata.gz','reload')).toBeUndefined()
    expect(await env.request('https://example.com/ocr/lang/ukr.traineddata.gz','reload')).toBeUndefined()
    expect(env.fetch).toHaveBeenCalledTimes(1)
  })
  it('rejects wrong fresh network bytes without replacing the stored response',async()=>{
    const env=environment()
    env.fetch.mockImplementation(async()=>{
      const response=new Response('wrong')
      Object.defineProperty(response,'type',{value:'basic'})
      return response
    })
    expect((await env.request(model,'reload'))?.status).toBe(503)
    expect(env.storage.put).not.toHaveBeenCalled()
    expect(await env.data.get(model)?.clone().text()).toBe('corrupt model')
    expect(env.fetch).toHaveBeenCalledTimes(1)
    env.fetch.mockRejectedValue(new Error('offline'))
    expect((await env.request(model,'reload'))?.status).toBe(503)
    expect(env.storage.put).not.toHaveBeenCalled()
  })
})
