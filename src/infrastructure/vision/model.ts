import {VisionFailure,VisionAbort,visionResource,type VisionFailureCode} from './failures'
import type {DiagnosticTrace} from '../diagnostics/journal'
import {verifiedResourceResponse} from '../diagnostics/resourceFetch'
import manifest from './manifest.json'

export type VisionProgress = {message:string;reason?:VisionFailureCode;done?:number;total?:number}
export const visionModel = manifest.model
export type VisionMode='products'|'dishes'
export const visionModels={products:manifest.products,dishes:manifest.model}
const base=new URL(import.meta.env.BASE_URL,document.baseURI)
function assertActive(signal:AbortSignal){if(signal.aborted)throw new VisionAbort('cancelled','Отменено','AbortError')}
export async function verifyModel(bytes:ArrayBuffer,signal:AbortSignal,mode:VisionMode='dishes'){
  const visionModel=visionModels[mode]
  assertActive(signal)
  if(bytes.byteLength!==visionModel.bytes)throw new VisionFailure('modelSizeMismatch','Размер ONNX-файла не соответствует модели.')
  const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),x=>x.toString(16).padStart(2,'0')).join('')
  assertActive(signal)
  if(hash!==visionModel.sha256)throw new VisionFailure('modelChecksum','Контрольная сумма модели не совпала.')
  return bytes
}
/** The exact repository model is fetched only on entrance to Food mode.
 * The existing scoped optional SW cache supplies it offline when warmed. */
export async function downloadModel(signal:AbortSignal,report:(p:VisionProgress)=>void,mode:VisionMode='dishes',reload=false,trace?:DiagnosticTrace):Promise<ArrayBuffer>{
  assertActive(signal)
  const visionModel=visionModels[mode]
  const url=new URL('food-vision/'+(mode==='products'?'products.onnx':'model.onnx'),base).href
  const response=await visionResource(verifiedResourceResponse('scanner','modelLoad','vision-model',()=>fetch(url,{signal,credentials:'omit',redirect:'error',cache:reload?'reload':'default'}),'Модель недоступна. Для первой загрузки нужен интернет.',{model:mode,backend:'wasm'},trace),'modelInternet')
  const data=new Uint8Array(visionModel.bytes),reader=response.body!.getReader()
  let offset=0
  try{
    for(;;){
      assertActive(signal)
      const {done,value}=await reader.read()
      if(done)break
      if(offset+value.length>data.length)throw new VisionFailure('modelInvalidSize','Некорректный размер модели.')
      data.set(value,offset);offset+=value.length
      report({message:'Загрузка модели еды',reason:'downloadingModel',done:offset,total:data.length})
    }
  }finally{await reader.cancel().catch(()=>{});reader.releaseLock()}
  report({message:'Проверка модели',reason:'verifyingModel'})
  try{return await verifyModel(offset===data.length?data.buffer:data.buffer.slice(0,offset),signal,mode)}
  catch(error){if(!reload&&!signal.aborted)return downloadModel(signal,report,mode,true,trace);throw error}
}
export function visionWorkerURL(){return new URL('food-vision/worker.js',base).href}
