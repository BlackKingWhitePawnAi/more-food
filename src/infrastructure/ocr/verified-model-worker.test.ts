import {describe,expect,it,vi} from 'vitest'
import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'
import {createHash,webcrypto} from 'node:crypto'
import {gzipSync} from 'node:zlib'

const template=readFileSync(new URL('../../../scripts/verified-ocr-worker.template.js',import.meta.url),'utf8')
const base='https://more-food.test/more-food/ocr/'
const url=base+'lang/ukr.traineddata.gz'
const raw=Buffer.from('verified synthetic OCR model bytes')
const gzip=Uint8Array.from(gzipSync(raw))
const config={version:'models-test',models:{ukr:{rawBytes:raw.byteLength,sha256:createHash('sha256').update(raw).digest('hex')}}}

function environment(){
  const data=new Map<string,Response>()
  const storage={
    match:vi.fn(async(key:string)=>data.get(key)?.clone()),
    put:vi.fn(async(key:string,response:Response)=>{data.set(key,response.clone())}),
    delete:vi.fn(async(key:string)=>data.delete(key)),
  }
  const nativeFetch=vi.fn<typeof fetch>(async()=>new Response(gzip,{headers:{'Content-Type':'application/gzip'}}))
  const imports=vi.fn()
  const cacheOpen=vi.fn(async()=>storage)
  const scope={location:new URL(base+'verified-worker.js'),fetch:nativeFetch,importScripts:imports,caches:{open:cacheOpen},crypto:webcrypto}
  runInNewContext('const OCR_MODELS = '+JSON.stringify(config)+';\n'+template,{
    self:scope,URL,Request,Response,Blob,DecompressionStream,Uint8Array,AbortController,setTimeout,clearTimeout,
  })
  return {scope,nativeFetch,imports,cacheOpen,storage,data}
}
describe('verified same-origin OCR worker language fetch',()=>{
  it('verifies real bytes before passing raw model to pinned vendor and reuses only verified cached bytes offline',async()=>{
    const env=environment()
    expect(env.imports).toHaveBeenCalledWith(base+'worker.min.js')
    expect(env.nativeFetch).not.toHaveBeenCalled()
    const first=await env.scope.fetch(url)
    expect(Buffer.from(await first.arrayBuffer())).toEqual(raw)
    expect(env.nativeFetch).toHaveBeenCalledTimes(1)
    expect(env.nativeFetch).toHaveBeenCalledWith(url,expect.objectContaining({method:'GET',mode:'same-origin',credentials:'omit',redirect:'error'}))
    expect(env.cacheOpen).toHaveBeenCalledWith('more-food-verified-ocr:'+base+':models-test')
    expect(Buffer.from(await env.data.get(url)!.clone().arrayBuffer())).toEqual(Buffer.from(gzip))
    env.nativeFetch.mockRejectedValue(new Error('offline'))
    const repeat=await env.scope.fetch(url)
    expect(Buffer.from(await repeat.arrayBuffer())).toEqual(raw)
    expect(env.nativeFetch).toHaveBeenCalledTimes(1)
  })
  it('discards a wrong cached model and fetches only the selected language once again',async()=>{
    const env=environment()
    env.data.set(url,new Response(Uint8Array.from(raw,()=>0)))
    expect(Buffer.from(await (await env.scope.fetch(url)).arrayBuffer())).toEqual(raw)
    expect(env.storage.delete).toHaveBeenCalledWith(url)
    expect(env.nativeFetch).toHaveBeenCalledTimes(1)
  })
  it('recovers one corrupt optional-cache response by explicitly reloading the pinned model',async()=>{
    const env=environment()
    env.data.set(url,new Response(Uint8Array.from(raw,()=>0)))
    env.nativeFetch.mockResolvedValueOnce(new Response(Uint8Array.from(raw,()=>0)))
    expect(Buffer.from(await (await env.scope.fetch(url)).arrayBuffer())).toEqual(raw)
    expect(env.nativeFetch).toHaveBeenCalledTimes(2)
    expect(env.nativeFetch).toHaveBeenNthCalledWith(1,url,expect.objectContaining({cache:'no-store',credentials:'omit',redirect:'error'}))
    expect(env.nativeFetch).toHaveBeenNthCalledWith(2,url,expect.objectContaining({cache:'reload',credentials:'omit',redirect:'error'}))
    expect(env.storage.put).toHaveBeenCalledTimes(1)
  })
  it('never loops on wrong bytes or retries network failure, redirect, 503 or cancellation',async()=>{
    const env=environment()
    env.nativeFetch.mockImplementation(async()=>new Response(Uint8Array.from(raw,()=>0)))
    await expect(env.scope.fetch(url)).rejects.toThrow()
    expect(env.nativeFetch).toHaveBeenCalledTimes(2)
    expect(env.storage.put).not.toHaveBeenCalled()
    env.nativeFetch.mockClear()
    env.nativeFetch.mockRejectedValue(new Error('offline'))
    await expect(env.scope.fetch(url)).rejects.toThrow()
    expect(env.nativeFetch).toHaveBeenCalledTimes(1)
    env.nativeFetch.mockClear()
    env.nativeFetch.mockResolvedValue(new Response('unavailable',{status:503}))
    await expect(env.scope.fetch(url)).rejects.toThrow()
    expect(env.nativeFetch).toHaveBeenCalledTimes(1)
    env.nativeFetch.mockClear()
    const controller=new AbortController()
    env.nativeFetch.mockImplementation(async()=>{controller.abort();return new Response(Uint8Array.from(raw,()=>0))})
    await expect(env.scope.fetch(url,{signal:controller.signal})).rejects.toThrow()
    expect(env.nativeFetch).toHaveBeenCalledTimes(1)
    expect(env.storage.put).not.toHaveBeenCalled()
    env.nativeFetch.mockClear()
    env.data.set(url,new Response(gzip))
    await expect(env.scope.fetch(url,{signal:controller.signal})).rejects.toThrow()
    expect(env.nativeFetch).not.toHaveBeenCalled()
    expect(env.storage.delete).not.toHaveBeenCalled()
  })
  it('rejects wrong network hash, unexpected decoded sizes, compressed expansion, HTML and redirect',async()=>{
    const env=environment()
    const redirect=new Response(gzip);Object.defineProperty(redirect,'redirected',{value:true})
    for(const response of [
      new Response(Uint8Array.from(raw,()=>0)),
      new Response(new Uint8Array(raw.byteLength+1)),
      new Response(Uint8Array.from(gzipSync(Buffer.alloc(raw.byteLength*10)))),
      new Response(gzip,{headers:{'Content-Type':'text/html'}}),redirect,
    ]){
      env.nativeFetch.mockImplementation(async()=>{
        const copy=response.clone()
        if(response.redirected)Object.defineProperty(copy,'redirected',{value:true})
        return copy
      })
      await expect(env.scope.fetch(url)).rejects.toThrow()
    }
    expect(env.storage.put).not.toHaveBeenCalled()
  })
  it('accepts raw bytes when HTTP Content-Encoding has already decoded the gzip',async()=>{
    const env=environment()
    env.nativeFetch.mockResolvedValueOnce(new Response(Uint8Array.from(raw)))
    expect(Buffer.from(await (await env.scope.fetch(url)).arrayBuffer())).toEqual(raw)
    expect(env.storage.put).toHaveBeenCalledTimes(1)
  })
  it('blocks unlisted languages, arbitrary asset URLs, external CDN and POST without any network',async()=>{
    const env=environment()
    for(const invalid of [base+'lang/rus.traineddata.gz',url+'?v=bad','https://cdn.jsdelivr.net/model','https://more-food.test/other/model'])
      await expect(env.scope.fetch(invalid)).rejects.toThrow()
    await expect(env.scope.fetch(url,{method:'POST',body:'photo'})).rejects.toThrow()
    expect(()=>env.scope.importScripts('https://evil.test/worker.js')).toThrow()
    expect(env.nativeFetch).not.toHaveBeenCalled()
  })
})
