import { describe,expect,it,vi } from 'vitest'
import { type OffDraft,OFF_LICENSE } from './off'
import { createOffImageDownloader } from './offImage'

const sourceId='4607047610733',gtin14='04607047610733'
const sourceUrl='https://world.openfoodfacts.org/product/'+sourceId
const imageUrl='https://images.openfoodfacts.org/images/products/460/704/761/0733/front_ru.6.400.jpg'
const retrievedAt='2026-12-27T10:00:00.000Z'
const draft:OffDraft={gtin14,imageUrl,missing:[],ambiguous:[],provenance:{source:'off',sourceId,sourceUrl,retrievedAt,license:OFF_LICENSE}}
// Small synthetic image headers; no remotely sourced user/product pixels.
const jpeg=Uint8Array.of(255,216,255,224,0,2,255,217)
const png=Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jOe8AAAAASUVORK5CYII=','base64'))
const webp=Uint8Array.of(82,73,70,70,8,0,0,0,87,69,66,80,86,80,56,76)
const img=(bytes:Uint8Array<ArrayBuffer>,mime:string,headers:Record<string,string>={})=>new Response(bytes,{status:200,headers:{'content-type':mime,...headers}})

describe('Explicit Open Food Facts photo import',()=>{
  it.each([['image/jpeg',jpeg],['image/png',png],['image/webp',webp]] as const)('downloads local bytes and separate photo attribution for %s',async(mime,bytes)=>{
    const fetcher=vi.fn<typeof fetch>().mockResolvedValue(img(bytes,mime))
    const download=createOffImageDownloader({fetcher,now:()=>Date.parse(retrievedAt)})
    expect(fetcher).not.toHaveBeenCalled()
    const result=await download(draft)
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(fetcher.mock.calls[0]?.[0]).toBe(imageUrl)
    expect(fetcher.mock.calls[0]?.[1]).toMatchObject({method:'GET',mode:'cors',credentials:'omit',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer',headers:{Accept:'image/jpeg,image/png,image/webp'}})
    expect(result).toMatchObject({status:'downloaded',photo:{source:'off',sourceId,sourceUrl:imageUrl,productSourceUrl:sourceUrl,retrievedAt,license:'CC BY-SA 3.0',attribution:'Open Food Facts contributors',mimeType:mime}})
    if(result.status!=='downloaded')throw new Error(result.reason)
    expect(result.photo.blob.type).toBe(mime)
    expect(new Uint8Array(await result.photo.blob.arrayBuffer())).toEqual(bytes)
    expect(result.photo).not.toHaveProperty('id')
  })
  it.each([
    undefined,'http://images.openfoodfacts.org/images/products/460/704/761/0733/front_ru.6.400.jpg',
    imageUrl.replace('images.openfoodfacts.org','images.openfoodfacts.org.evil.test'),
    imageUrl.replace('images.openfoodfacts.org','attacker@images.openfoodfacts.org'),
    imageUrl.replace('images.openfoodfacts.org','images.openfoodfacts.org:443'),
    imageUrl.replace('/0733/','/0734/'),imageUrl.replace('/0733/','/0733/../0733/'),
    imageUrl+'#x',imageUrl+'?x=1',imageUrl.replace('.jpg','.svg'),imageUrl.replace('front_ru.6.400','anything'),
    'data:image/jpeg;base64,/9g=', 'blob:https://world.openfoodfacts.org/x',
  ])('rejects unsafe or wrong product image pointer without network %s',async url=>{
    const fetcher=vi.fn<typeof fetch>()
    expect((await createOffImageDownloader({fetcher})({...draft,imageUrl:url})).status).toBe('invalid_url')
    expect(fetcher).not.toHaveBeenCalled()
  })
  it('does not trust mismatched draft/provenance, canceled or offline inputs',async()=>{
    const fetcher=vi.fn<typeof fetch>(),download=createOffImageDownloader({fetcher})
    expect((await download({...draft,gtin14:'04006381333931'})).status).toBe('invalid_url')
    expect((await download({...draft,provenance:{...draft.provenance,sourceUrl:'https://evil.test/product/'+sourceId}})).status).toBe('invalid_url')
    const abort=new AbortController();abort.abort()
    expect((await download(draft,{signal:abort.signal})).status).toBe('cancelled')
    expect((await createOffImageDownloader({fetcher,isOnline:()=>false})(draft)).status).toBe('unavailable')
    expect(fetcher).not.toHaveBeenCalled()
  })
  it.each([
    ['image/svg+xml',jpeg],['text/html',jpeg],['image/png',jpeg],['image/jpeg',png],
    ['image/jpeg',Uint8Array.of(255,216,255,0)],['image/webp',jpeg],['image/png',new Uint8Array(0)],
  ] as const)('rejects unsupported or mismatched MIME/signature %s',async(mime,bytes)=>{
    const fetcher=vi.fn<typeof fetch>().mockResolvedValue(img(bytes,mime))
    expect((await createOffImageDownloader({fetcher})(draft)).status).toBe('invalid_response')
  })
  it('rejects oversized advertised and streamed bodies without accepting a photo',async()=>{
    const early=vi.fn<typeof fetch>().mockResolvedValue(img(jpeg,'image/jpeg',{'Content-Length':String(10*1024*1024+1)}))
    expect((await createOffImageDownloader({fetcher:early})(draft)).status).toBe('invalid_response')
    const stream=new ReadableStream<Uint8Array>({start(controller){
      controller.enqueue(new Uint8Array(6*1024*1024))
      controller.enqueue(new Uint8Array(5*1024*1024))
      controller.close()
    }})
    const streamed=vi.fn<typeof fetch>().mockResolvedValue(new Response(stream,{headers:{'content-type':'image/jpeg'}}))
    expect((await createOffImageDownloader({fetcher:streamed})(draft)).status).toBe('invalid_response')
  })
  it.each([404,429,503])('reports HTTP %i unavailable, never retries',async status=>{
    const fetcher=vi.fn<typeof fetch>().mockResolvedValue(new Response(null,{status}))
    expect((await createOffImageDownloader({fetcher})(draft)).status).toBe('unavailable')
    expect(fetcher).toHaveBeenCalledTimes(1)
  })
  it('refuses redirected response or opaque data even when fetch mock violates policy',async()=>{
    const response=img(jpeg,'image/jpeg');Object.defineProperty(response,'redirected',{value:true})
    const opaque=img(jpeg,'image/jpeg');Object.defineProperty(opaque,'type',{value:'opaque'})
    const fetcher=vi.fn<typeof fetch>().mockResolvedValueOnce(response).mockResolvedValueOnce(opaque)
    const download=createOffImageDownloader({fetcher})
    expect((await download(draft)).status).toBe('invalid_response');expect((await download(draft)).status).toBe('invalid_response')
  })
  it('times out during a stalled image body and cancels its reader',async()=>{
    const cancelled=vi.fn()
    const stream=new ReadableStream<Uint8Array>({cancel:cancelled})
    const fetcher=vi.fn<typeof fetch>().mockResolvedValue(new Response(stream,{headers:{'content-type':'image/jpeg'}}))
    expect((await createOffImageDownloader({fetcher,timeoutMs:10})(draft)).status).toBe('unavailable')
    expect(cancelled).toHaveBeenCalledTimes(1)
  })
  it('supports cancellation, timeout, duplicate guard, and later explicit success',async()=>{
    const fetcher=vi.fn<typeof fetch>().mockImplementation((_url,init)=>new Promise((_r,reject)=>init?.signal?.addEventListener('abort',()=>reject(new Error('aborted')),{once:true})))
    const download=createOffImageDownloader({fetcher,timeoutMs:10})
    const cancel=new AbortController(),pending=download(draft,{signal:cancel.signal})
    expect((await download(draft)).status).toBe('unavailable')
    expect(fetcher).toHaveBeenCalledTimes(1)
    cancel.abort();expect((await pending).status).toBe('cancelled')
    expect((await download(draft)).status).toBe('unavailable')
    fetcher.mockResolvedValueOnce(img(jpeg,'image/jpeg'))
    expect((await download(draft)).status).toBe('downloaded')
    expect(fetcher).toHaveBeenCalledTimes(3)
  })
})
