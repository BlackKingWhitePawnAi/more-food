import {beginDiagnostic,type DiagnosticContext,type DiagnosticTrace} from '../diagnostics/journal'
import type { Photo } from '../../domain/catalogue/types'
import { isSafeOffImageUrl, normalizeGTIN, OFF_PHOTO_LICENSE } from '../../domain/catalogue/validation'
import type { OffDraft } from './off'

const MAX_PHOTO_BYTES=10*1024*1024
const MIME_TYPES=['image/jpeg','image/png','image/webp'] as const
type MimeType=typeof MIME_TYPES[number]
type DownloadedPhoto=Omit<Photo,'id'>&{
  source:'off'
  sourceId:string
  sourceUrl:string
  productSourceUrl:string
  retrievedAt:string
  license:typeof OFF_PHOTO_LICENSE
  attribution:string
}
export type OffImageFailureCode='cancelled'|'invalidResponse'|'unavailable'|'invalidUrl'|'active'
export type OffImageResult={status:'downloaded';photo:DownloadedPhoto}
  |{status:'unavailable'|'cancelled'|'invalid_response'|'invalid_url';reason:string;reasonCode:OffImageFailureCode}

const cancelled=():OffImageResult=>({status:'cancelled',reasonCode:'cancelled',reason:'Загрузка фото отменена.'})
const invalidResponse=():OffImageResult=>({status:'invalid_response',reasonCode:'invalidResponse',reason:'Не удалось подтвердить формат или размер фотографии Open Food Facts. Выберите фото вручную.'})
const unavailable=():OffImageResult=>({status:'unavailable',reasonCode:'unavailable',reason:'Фото Open Food Facts недоступно. Можно добавить своё фото.'})

function matchingSource(draft:OffDraft):draft is OffDraft&{imageUrl:string}{
  try{
    const {source,sourceId,sourceUrl}=draft.provenance
    return source==='off'&&/^\d{8,14}$/.test(sourceId)&&normalizeGTIN(sourceId)===draft.gtin14
      &&sourceUrl==='https://world.openfoodfacts.org/product/'+sourceId
      &&isSafeOffImageUrl(draft.imageUrl,sourceId)
  }catch{return false}
}

function mimeType(response:Response):MimeType|undefined{
  const mime=response.headers.get('Content-Type')?.split(';')[0]?.trim().toLowerCase()
  return MIME_TYPES.find(t=>t===mime)
}
function matchAt(bytes:Uint8Array,offset:number,expected:readonly number[]):boolean{
  return expected.every((b,i)=>bytes[offset+i]===b)
}
/** Header signature and basic framing, not a complete image decoder. */
function hasImageSignature(bytes:Uint8Array,mime:MimeType):boolean{
  if(mime==='image/jpeg')return bytes.length>=4&&matchAt(bytes,0,[0xff,0xd8,0xff])&&matchAt(bytes,bytes.length-2,[0xff,0xd9])
  if(mime==='image/png')return bytes.length>=33&&matchAt(bytes,0,[137,80,78,71,13,10,26,10])
    &&matchAt(bytes,8,[0,0,0,13,73,72,68,82])
  if(bytes.length<16||!matchAt(bytes,0,[82,73,70,70])||!matchAt(bytes,8,[87,69,66,80]))return false
  const declared=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength).getUint32(4,true)
  return declared+8===bytes.length
    &&(matchAt(bytes,12,[86,80,56,32])||matchAt(bytes,12,[86,80,56,76])||matchAt(bytes,12,[86,80,56,88]))
}
async function readBounded(response:Response,signal:AbortSignal):Promise<Uint8Array<ArrayBuffer>>{
  const length=response.headers.get('Content-Length')
  if(length!==null&&(!/^\d+$/.test(length)||Number(length)<=0||Number(length)>MAX_PHOTO_BYTES))throw new Error('Bad image length')
  if(!response.body)throw new Error('Missing body')
  const reader=response.body.getReader(),chunks:Uint8Array[]=[]
  const cancelRead=()=>{void reader.cancel().catch(()=>undefined)}
  signal.addEventListener('abort',cancelRead,{once:true})
  let received=0
  try{
    for(;;){
      if(signal.aborted)throw new Error('Aborted')
      const {done,value}=await reader.read()
      if(done)break
      received+=value.length
      if(received>MAX_PHOTO_BYTES)throw new Error('Image too large')
      chunks.push(value)
    }
    if(signal.aborted)throw new Error('Aborted')
    if(!received)throw new Error('Empty image')
    const bytes=new Uint8Array(received)
    let cursor=0
    for(const chunk of chunks){bytes.set(chunk,cursor);cursor+=chunk.length}
    return bytes
  }finally{
    signal.removeEventListener('abort',cancelRead)
    await reader.cancel().catch(()=>undefined)
    reader.releaseLock()
  }
}

type DownloadOptions={fetcher?:typeof fetch;isOnline?:()=>boolean;now?:()=>number;timeoutMs?:number}
export function createOffImageDownloader({
  fetcher=(...args)=>fetch(...args),isOnline=()=>typeof navigator==='undefined'||navigator.onLine!==false,
  now=Date.now,timeoutMs=10000,
}:DownloadOptions={}){
  let active=false
  async function download(draft:OffDraft,{signal}: {signal?:AbortSignal}={},report:(context:DiagnosticContext)=>void):Promise<OffImageResult>{
    if(!matchingSource(draft))return {status:'invalid_url',reasonCode:'invalidUrl',reason:'Безопасная ссылка на фото этого товара отсутствует.'}
    // Freeze the validated pointer and attribution before the async request.
    const {imageUrl,provenance:{sourceId,sourceUrl:productSourceUrl}}=draft
    if(signal?.aborted)return cancelled()
    if(!isOnline()){report({network:'offline'});return unavailable()}
    if(active)return {status:'unavailable',reasonCode:'active',reason:'Фото уже загружается. Дождитесь результата.'}
    active=true
    const controller=new AbortController(),abort=()=>controller.abort()
    signal?.addEventListener('abort',abort,{once:true})
    const timer=setTimeout(abort,timeoutMs)
    try{
      report({method:'GET',endpoint:'off-image'})
      const response=await fetcher(imageUrl,{
        method:'GET',mode:'cors',credentials:'omit',cache:'no-store',redirect:'error',
        referrerPolicy:'no-referrer',headers:{Accept:'image/jpeg,image/png,image/webp'},signal:controller.signal,
      })
      report({method:'GET',endpoint:'off-image',httpStatus:response.status,network:'online'})
      if(signal?.aborted)return cancelled()
      if(controller.signal.aborted){report({network:'timeout'});return unavailable()}
      if(response.redirected||['opaque','opaqueredirect'].includes(response.type)
        ||(response.url&&response.url!==imageUrl))return invalidResponse()
      if(!response.ok)return unavailable()
      const mime=mimeType(response)
      if(response.status!==200||!mime)return invalidResponse()
      let bytes:Uint8Array<ArrayBuffer>
      try{bytes=await readBounded(response,controller.signal)}catch{
        if(signal?.aborted)return cancelled()
        if(controller.signal.aborted){report({network:'timeout'});return unavailable()}
        return invalidResponse()
      }
      if(signal?.aborted)return cancelled()
      if(controller.signal.aborted){report({network:'timeout'});return unavailable()}
      if(!hasImageSignature(bytes,mime))return invalidResponse()
      return {status:'downloaded',photo:{blob:new Blob([bytes],{type:mime}),mimeType:mime,
        source:'off',sourceId,sourceUrl:imageUrl,productSourceUrl,retrievedAt:new Date(now()).toISOString(),
        license:OFF_PHOTO_LICENSE,attribution:'Open Food Facts contributors'}}
    }catch{
      report({network:controller.signal.aborted&&!signal?.aborted?'timeout':'error'})
      return signal?.aborted?cancelled():unavailable()
    }finally{
      // Failed MIME/size/header checks must not leave an unread download open.
      controller.abort()
      clearTimeout(timer);signal?.removeEventListener('abort',abort);active=false
    }
  }
  return async(draft:OffDraft,options:{signal?:AbortSignal;diagnosticTrace?:DiagnosticTrace}={}):Promise<OffImageResult>=>{
    const finish=beginDiagnostic('scanner','offImage',options.diagnosticTrace)
    let context:DiagnosticContext={}
    try{
      const result=await download(draft,options,next=>{context={...context,...next}})
      if(result.status==='downloaded')finish('success',undefined,{...context,outcome:'complete'})
      else if(result.status==='cancelled')finish('cancelled','aborted',context)
      else finish(result.status==='invalid_url'?'rejected':'error',context.network==='timeout'?'timeout':context.network==='error'?'network':result.status==='unavailable'||result.status==='invalid_response'?'unavailable':'invalid',context)
      return result
    }catch(error){finish('error','unknown');throw error}
  }
}
/** Invoke only after the user requests a local image. No automatic fetch or save. */
export const downloadOffImage=createOffImageDownloader()
