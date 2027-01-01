import {RecognitionFailure,RecognitionAbort} from './recognitionFailure'
import type {OcrBlock,RecognitionMessage,RecognizedImage} from './recognition-types'
import manifest from './paddle-manifest.json'

type Progress=Extract<RecognitionMessage,{kind:'progress'}>
type WorkerResponse={kind:'worker-transport-response';requestId:number;status:'success';payload:unknown}|{kind:'worker-transport-response';requestId:number;status:'error';error:unknown}
interface PaddleResult {items:{text:string;poly?:[number,number][];score?:number}[];runtime?:{detProvider?:string;recProvider?:string}}
const cancelled=()=>new RecognitionAbort('cancelled','Распознавание отменено.','AbortError')
const failed=()=>new RecognitionFailure('paddleFailed','PaddleOCR не смог распознать текст. Проверьте подключение или выберите Tesseract вручную.')
function block(item:PaddleResult['items'][number],index:number):OcrBlock{
  const polygon=Array.isArray(item.poly)&&item.poly.length>=3&&item.poly.every(point=>Array.isArray(point)&&point.length===2&&point.every(Number.isFinite))
    ?item.poly.map(([x,y])=>({x,y})):undefined
  const score=typeof item.score==='number'&&Number.isFinite(item.score)&&item.score>=0&&item.score<=1?item.score:undefined
  return {id:'paddle-line-'+index,text:item.text.trim(),...(polygon?{polygon}:{}),...(score===undefined?{}:{score})}
}
/** Use the pinned official worker protocol directly. Do not import the SDK's
 * main-thread OpenCV/ORT modules; no second engine or automatic fallback. */
export async function recognizePaddleImages(images:Blob[],onProgress:(progress:Progress)=>void,signal?:AbortSignal,
  onImage?:(image:RecognizedImage)=>void):Promise<string[]>{
  if(images.length<1||images.length>6||images.some(image=>image.size<=0||image.size>10*1024*1024))throw new RecognitionFailure('imageCount','Выберите от одного до шести изображений размером до 10 МБ.')
  if(signal?.aborted)throw cancelled()
  if(typeof Worker!=='function'||typeof createImageBitmap!=='function')throw failed()
  const base=new URL(import.meta.env.BASE_URL+'ocr/paddle/',document.baseURI)
  if(base.origin!==location.origin||base.username||base.password||base.search||base.hash)throw failed()
  const worker=new Worker(new URL('verified-worker.js',base),{type:'module'})
  const started=performance.now()
  let closed=false,requestId=0
  let terminalError:Error|undefined
  let pending:{id:number;resolve:(value:unknown)=>void;reject:(error:Error)=>void}|undefined
  let resolveReady!:(url:string)=>void,rejectReady!:(error:Error)=>void
  const ready=new Promise<string>((resolve,reject)=>{resolveReady=resolve;rejectReady=reject})
  function stop(error:Error){
    if(closed)return
    closed=true;terminalError=error
    worker.terminate()
    rejectReady(error)
    pending?.reject(error);pending=undefined
  }
  const abort=()=>stop(cancelled())
  const timer=window.setTimeout(()=>stop(new RecognitionAbort('paddleTimeout','Время ожидания PaddleOCR истекло. Попробуйте меньший кадр или другой движок.','TimeoutError')),120000)
  signal?.addEventListener('abort',abort,{once:true})
  worker.onerror=worker.onmessageerror=()=>stop(failed())
  worker.onmessage=({data}:MessageEvent<{kind:string;wasmModuleUrl?:string}|WorkerResponse>)=>{
    if(closed)return
    if(data?.kind==='more-food-paddle-ready'){
      const url=(data as {wasmModuleUrl?:string}).wasmModuleUrl
      try{if(!url||new URL(url).protocol!=='blob:'||new URL(url).origin!==base.origin)throw failed();resolveReady(url)}catch{stop(failed())}
      return
    }
    if(data?.kind==='more-food-paddle-error'){stop(failed());return}
    if(data?.kind!=='worker-transport-response'||!pending)return
    const response=data as WorkerResponse
    if(response.requestId!==pending.id)return
    const active=pending;pending=undefined
    if(response.status==='success')active.resolve(response.payload)
    else active.reject(failed())
  }
  function request(type:string,payload:unknown,transfer:Transferable[]=[]):Promise<unknown>{
    if(closed||signal?.aborted)return Promise.reject(terminalError??cancelled())
    if(pending)return Promise.reject(failed())
    return new Promise((resolve,reject)=>{
      const id=++requestId;pending={id,resolve,reject}
      try{worker.postMessage({kind:'worker-transport-request',type,payload,requestId:id},transfer)}
      catch{pending=undefined;reject(failed())}
    })
  }
  const progress=(status:string,imageIndex:number)=>onProgress({kind:'progress',status,progress:0,imageIndex,imageCount:images.length})
  try{
    progress('paddle-loading',0)
    const wasmModuleUrl=await ready
    const initialized=await request('init',{options:{
      pipelineConfig:{pipelineName:'OCR',raw:{},warnings:[],unsupportedFeatures:[],pipelineBatchSize:1,textDetectionBatchSize:1,textRecognitionBatchSize:1,
        modelSelection:{textDetectionModelName:manifest.models[0]!.name,textRecognitionModelName:manifest.models[1]!.name},
        assets:{det:{url:new URL('det.tar',base).href},rec:{url:new URL('rec.tar',base).href}},
        runtimeDefaults:{text_det_limit_side_len:960,text_det_limit_type:'max',text_det_max_side_limit:4000,text_det_thresh:.3,text_det_box_thresh:.6,text_det_unclip_ratio:2,text_rec_score_thresh:0}},
      ortOptions:{backend:'wasm',wasmPaths:{mjs:wasmModuleUrl,wasm:new URL('ort-wasm-simd-threaded.jsep.wasm',base).href},numThreads:1,simd:true,proxy:false,disableWasmProxy:true},
    }}) as {summary?:{detProvider?:string;recProvider?:string}}
    if(initialized?.summary?.detProvider!=='wasm'||initialized.summary.recProvider!=='wasm')throw failed()
    const initializationMs=performance.now()-started,texts:string[]=[]
    for(let imageIndex=0;imageIndex<images.length;imageIndex++){
      progress('paddle-recognizing',imageIndex)
      const at=performance.now(),bitmap=await createImageBitmap(images[imageIndex]!)
      if(closed||signal?.aborted){bitmap.close();throw terminalError??cancelled()}
      let output:unknown
      try{output=await request('predict',{sources:[{kind:'imageBitmap',imageBitmap:bitmap}],params:{}},[bitmap])}
      finally{bitmap.close()}
      if(closed||signal?.aborted)throw terminalError??cancelled()
      const result=Array.isArray(output)&&output.length===1?output[0] as PaddleResult:undefined
      if(!result||!Array.isArray(result.items)||result.runtime?.detProvider!=='wasm'||result.runtime.recProvider!=='wasm')throw failed()
      const lines=result.items.filter(item=>typeof item?.text==='string'&&item.text.trim()).map(block)
      const text=lines.map(line=>line.text).join('\n')
      texts.push(text)
      onImage?.({engine:'paddle',engineVersion:manifest.sdk.version,modelVersion:'PP-OCRv5 Cyrillic',imageIndex,text,lines,words:[],
        elapsedMs:performance.now()-at,initializationMs})
      progress('paddle-image-done',imageIndex)
    }
    // Dispose sessions on successful completion. Termination is authoritative
    // for cancellation, media replacement, worker failures and timeouts.
    let disposeTimer:number|undefined
    try{await Promise.race([request('dispose',{}).catch(()=>undefined),new Promise<void>(resolve=>{disposeTimer=window.setTimeout(resolve,1500)})])}
    finally{if(disposeTimer!==undefined)clearTimeout(disposeTimer)}
    if(signal?.aborted)throw cancelled()
    return texts
  }finally{
    signal?.removeEventListener('abort',abort);clearTimeout(timer)
    if(!closed){closed=true;worker.terminate()}
  }
}
