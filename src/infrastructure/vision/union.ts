import {beginDiagnostic,errorCode,type DiagnosticTrace} from '../diagnostics/journal'
import type {VisionMode,VisionProgress} from './model'
import {candidatesFromDetections,candidatesFromLogits,type FoodCandidate} from './labels'

export const unionModes=['products','dishes'] as const satisfies readonly VisionMode[]
export type UnionFoodCandidate={id:string;label:string;sources:VisionMode[]}
export type UnionModelStatus={state:'ready';message?:never}|{state:'error';message:string}
export type UnionVisionStatus=Record<VisionMode,UnionModelStatus>
export type UnionVisionProgress=VisionProgress&{mode:VisionMode}
export type UnionVisionResult={
  candidates:UnionFoodCandidate[]
  status:UnionVisionStatus
  unavailable:VisionMode[]
}
export type UnionVisionInputs=Record<VisionMode,ImageData>
export interface UnionVisionSession {
  readonly status:UnionVisionStatus
  run(inputs:UnionVisionInputs):Promise<UnionVisionResult>
  retryFailed():Promise<UnionVisionStatus>
  close():void
}

/** Only identical semantic classes are collapsed. A broad class (cake,
 * sandwich) is not the same evidence as a particular flavour or recipe. */
function canonical(id:string){return id==='donuts'?'donut':id}

/** Preserve each model's own rank, round-robin between sources; the two
 * model scores are not calibrated alike and are never compared or averaged. */
export function unionFoodCandidates(candidates:Partial<Record<VisionMode,readonly FoodCandidate[]>>):UnionFoodCandidate[]{
  const merged=new Map<string,UnionFoodCandidate>()
  const max=Math.max(...unionModes.map(mode=>candidates[mode]?.length??0))
  for(let i=0;i<max;i++)for(const mode of unionModes){
    const candidate=candidates[mode]?.[i]
    if(!candidate)continue
    const id=canonical(candidate.id),existing=merged.get(id)
    if(existing){
      if(!existing.sources.includes(mode))existing.sources=unionModes.filter(source=>source===mode||existing.sources.includes(source))
      if(mode==='products')existing.label=candidate.label
    }else merged.set(id,{id,label:candidate.label,sources:[mode]})
  }
  return [...merged.values()]
}

type Client={init(buffer:ArrayBuffer):Promise<unknown>;run(buffer:ArrayBuffer):Promise<unknown>;close():void}
export interface UnionVisionDependencies {
  download(signal:AbortSignal,report:(p:VisionProgress)=>void,mode:VisionMode):Promise<ArrayBuffer>
  client(signal:AbortSignal,report:(p:VisionProgress)=>void):Promise<Client>
}
// Preserve the lazy runtime and allow the deterministic engine to be tested
// without an actual document or network.
const defaults:UnionVisionDependencies={
  download:async(signal,report,mode)=>(await import('./model')).downloadModel(signal,report,mode),
  client:async(signal,report)=>(await import('./client')).createVisionClient(signal,report),
}
const cancelled=()=>new DOMException('Отменено','AbortError')
const initialStatus=():UnionVisionStatus=>({
  products:{state:'error',message:'Модель не загружена.'},
  dishes:{state:'error',message:'Модель не загружена.'},
})
const failure=(error:unknown)=>error instanceof Error?error.message:'Не удалось открыть модель.'

/** One scanner-lifetime union session. Workers are initialized and run
 * sequentially (never parallel), kept warm across frames, and terminated on
 * cancellation. No models are downloaded again each frame. */
export async function createUnionVisionSession(
  signal:AbortSignal,report:(p:UnionVisionProgress)=>void,
  dependencies:UnionVisionDependencies=defaults,diagnosticTrace?:DiagnosticTrace,
):Promise<UnionVisionSession>{
  if(signal.aborted)throw cancelled()
  const controller=new AbortController()
  const clients:Partial<Record<VisionMode,Client>>={}
  const status=initialStatus()
  let closed=false,busy=false
  function assertActive(){if(closed||signal.aborted||controller.signal.aborted)throw cancelled()}
  function snapshot():UnionVisionStatus{
    return {products:{...status.products},dishes:{...status.dishes}}
  }
  function close(){
    if(closed)return
    closed=true
    signal.removeEventListener('abort',close)
    controller.abort()
    for(const mode of unionModes){clients[mode]?.close();delete clients[mode]}
  }
  signal.addEventListener('abort',close,{once:true})
  if(signal.aborted)close()

  async function exclusive<T>(operation:()=>Promise<T>):Promise<T>{
    assertActive()
    if(busy)throw Error('Распознавание уже выполняется.')
    busy=true
    try{return await operation()}finally{busy=false}
  }
  const withMode=(mode:VisionMode)=>(progress:VisionProgress)=>{
    if(!closed)report({...progress,mode})
  }
  async function prepare(mode:VisionMode){
    assertActive()
    let client:Client|undefined
    const diagnostic=diagnosticTrace?beginDiagnostic('scanner','modelLoad',diagnosticTrace,{model:mode,backend:'wasm',cache:'unknown'}):undefined
    try{
      const bytes=await dependencies.download(controller.signal,withMode(mode),mode)
      assertActive()
      client=await dependencies.client(controller.signal,withMode(mode))
      assertActive()
      await client.init(bytes)
      assertActive()
      clients[mode]=client
      status[mode]={state:'ready'}
      diagnostic?.('success',undefined,{model:mode,backend:'wasm',cache:'unknown',modelsReady:1,modelsFailed:0})
    }catch(error){
      diagnostic?.(controller.signal.aborted?'cancelled':'error',errorCode(error),{model:mode,backend:'wasm',cache:'unknown',modelsReady:0,modelsFailed:1})
      client?.close()
      assertActive()
      status[mode]={state:'error',message:failure(error)}
    }
  }
  async function retryFailed(){
    return exclusive(async()=>{
      for(const mode of unionModes)if(status[mode].state==='error')await prepare(mode)
      assertActive()
      return snapshot()
    })
  }
  async function run(inputs:UnionVisionInputs):Promise<UnionVisionResult>{
    return exclusive(async()=>{
      const candidates:Partial<Record<VisionMode,FoodCandidate[]>>={}
      for(const mode of unionModes){
        assertActive()
        const client=clients[mode]
        if(!client)continue
        try{
          withMode(mode)({message:'Распознавание еды'})
          // Transfer a compact independent buffer so the caller may safely
          // retain both prepared images without worker detachment.
          const raw=await client.run(inputs[mode].data.slice().buffer)
          assertActive()
          candidates[mode]=mode==='products'?candidatesFromDetections(raw):candidatesFromLogits(raw)
        }catch(error){
          client.close()
          delete clients[mode]
          assertActive()
          status[mode]={state:'error',message:failure(error)}
        }
      }
      assertActive()
      return {candidates:unionFoodCandidates(candidates),status:snapshot(),unavailable:unionModes.filter(mode=>status[mode].state==='error')}
    })
  }
  try{await retryFailed();assertActive()}
  catch(error){close();throw error}
  return {get status(){return snapshot()},run,retryFailed,close}
}
