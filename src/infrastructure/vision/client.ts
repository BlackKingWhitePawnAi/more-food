import {VisionFailure,VisionAbort,visionResource} from './failures'
import type {DiagnosticTrace} from '../diagnostics/journal'
import {verifiedResourceResponse} from '../diagnostics/resourceFetch'
import {visionWorkerURL,type VisionProgress} from './model'
import manifest from './manifest.json'
/** One in-flight session; terminating the worker is cancellation, not just hiding a result. */
export async function createVisionClient(signal:AbortSignal,report:(p:VisionProgress)=>void,trace?:DiagnosticTrace){
  const workerURL=visionWorkerURL()
  report({message:'Проверка среды распознавания',reason:'verifyingRuntime'})
  const verified=async(reload=false):Promise<Uint8Array<ArrayBuffer>>=>{
    const response=await visionResource(verifiedResourceResponse('scanner','modelLoad','vision-worker',()=>fetch(workerURL,{signal,credentials:'omit',redirect:'error',cache:reload?'reload':'default'}),'Среда распознавания недоступна.',{backend:'wasm'},trace),'runtimeUnavailable')
    const reader=response.body!.getReader(),bytes=new Uint8Array(manifest.worker.bytes);let offset=0
    try{for(;;){const {done,value}=await reader.read();if(done)break;if(offset+value.length>bytes.length)throw new VisionFailure('workerInvalid','Некорректный worker.');bytes.set(value,offset);offset+=value.length}}
    finally{await reader.cancel().catch(()=>{});reader.releaseLock()}
    const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),x=>x.toString(16).padStart(2,'0')).join('')
    if(offset!==bytes.length||hash!==manifest.worker.sha256){if(!reload)return verified(true);throw new VisionFailure('workerChecksum','Контрольная сумма worker не совпала.')}
    return bytes
  }
  const source=await verified()
  if(signal.aborted)throw new VisionAbort('cancelled','Отменено','AbortError')
  const url=URL.createObjectURL(new Blob(['const VISION_BASE='+JSON.stringify(new URL('./',workerURL).href)+';\n',source],{type:'text/javascript'}))
  let worker:Worker
  try{worker=new Worker(url,{type:'module'})}catch(e){URL.revokeObjectURL(url);throw e}
  let pending:{id:number;resolve:(r:unknown)=>void;reject:(e:Error)=>void;timer:number}|undefined
  let id=0,closed=false
  function close(){
    if(closed)return
    closed=true
    signal.removeEventListener('abort',close)
    worker.terminate();URL.revokeObjectURL(url)
    if(pending){clearTimeout(pending.timer);pending.reject(new VisionAbort('cancelled','Отменено','AbortError'));pending=undefined}
  }
  signal.addEventListener('abort',close,{once:true})
  if(signal.aborted)close()
  worker.onmessage=({data})=>{
    if(!pending||data?.id!==pending.id)return
    if(data.progress){report(data.progress);return}
    const item=pending;pending=undefined;clearTimeout(item.timer)
    if(typeof data.error==='string')item.reject(Error(data.error))
    else item.resolve(data.result)
  }
  worker.onerror=()=>{const item=pending;pending=undefined;if(item){clearTimeout(item.timer);item.reject(new VisionFailure('runtimeUnavailable','Среда распознавания недоступна.'))}close()}
  function request(type:'init'|'run',buffer:ArrayBuffer){
    if(closed||pending)return Promise.reject(new VisionFailure('unavailableOrBusy','Распознавание недоступно или уже выполняется.'))
    return new Promise<unknown>((resolve,reject)=>{
      const current=++id,timer=window.setTimeout(()=>{if(pending?.id===current){pending=undefined;reject(new VisionAbort('timeout','Превышено время распознавания.','TimeoutError'));close()}},90000)
      pending={id:current,resolve,reject,timer}
      worker.postMessage({id:current,type,[type==='init'?'model':'pixels']:buffer},[buffer])
    })
  }
  return {init:(buffer:ArrayBuffer)=>request('init',buffer),run:(buffer:ArrayBuffer)=>request('run',buffer),close}
}
