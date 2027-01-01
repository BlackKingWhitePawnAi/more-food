import {assetNames,bergamotManifest,checkAbort,decompressAsset,loadAsset,packBytes} from './assets'
import type {TranslationEngine,VerifiedPack} from '../prepare'

const pair={from:'en',to:'uk'}
export const bergamotExperimentIdentity={locale:'uk',modelVersion:bergamotManifest.model.version,tokenizerVersion:'4dd6a91feff71e745395dcc0d52f885848ca0d843d5f70628ca51b3be1b70b45',assetDigest:'cc095f3ff0e0acaa5fd61a381e748e2af9d022919d28b8fc128854127461d16e'} as const
const file=(name:string)=>{if(!assetNames.some(x=>x===name))throw new Error('Invalid pinned file');return name as typeof assetNames[number]}
// Exact, documented MPL adaptation of two path expressions only. The input
// script is verified before this function; the resulting worker and glue run
// from private Blob URLs, never from an unverified refetch or remote registry.
export function createCheckedWorkerSource(source:string,wasmUrl:string,glueUrl:string){
 if(!wasmUrl.startsWith('blob:')||!glueUrl.startsWith('blob:'))throw new Error('Only checked Blob assets allowed')
 const substitutions=[['new URL(\'./bergamot-translator-worker.wasm\', self.location)',JSON.stringify(wasmUrl)],['self.importScripts(\'bergamot-translator-worker.js\')','self.importScripts('+JSON.stringify(glueUrl)+')']] as const
 for(const [from,to] of substitutions){if(source.split(from).length!==2)throw new Error('Unexpected pinned worker source');source=source.replace(from,to)}return source
}
export type BergamotProgress={phase:'download'|'initialize'|'ready';bytes:number;totalBytes:number}
export interface BergamotExperiment extends TranslationEngine{close():void}
/** Private capability only. This does NOT install/advertise a locale or mark
 * a machine pack verified. An explicitly launched test harness may use it. */
export async function openBergamotUkExperiment(signal:AbortSignal,onProgress?:(progress:BergamotProgress)=>void):Promise<BergamotExperiment>{
 const loaded=new Map<string,Uint8Array<ArrayBuffer>>();let completed=0,reported=0
 for(const name of assetNames){checkAbort(signal);const bytes=await loadAsset(name,signal,n=>{reported=Math.max(reported,completed+n);onProgress?.({phase:'download',bytes:reported,totalBytes:packBytes})});loaded.set(name,bytes);completed+=bytes.byteLength}
 const get=(name:string)=>{const data=loaded.get(file(name));if(!data)throw new Error('Missing checked asset');return data}
 onProgress?.({phase:'initialize',bytes:packBytes,totalBytes:packBytes})
 const model=await decompressAsset('model.enuk.intgemm.alphas.bin.gz',get('model.enuk.intgemm.alphas.bin.gz'),signal)
 const shortlist=await decompressAsset('lex.50.50.enuk.s2t.bin.gz',get('lex.50.50.enuk.s2t.bin.gz'),signal)
 const vocab=await decompressAsset('vocab.enuk.spm.gz',get('vocab.enuk.spm.gz'),signal)
 const urls:string[]=[];const blob=(data:BlobPart,type:string)=>{const url=URL.createObjectURL(new Blob([data],{type}));urls.push(url);return url}
 let worker:Worker|undefined,closed=false,serial=0
 type Pending={resolve:(result:unknown)=>void;reject:(error:unknown)=>void;timer:ReturnType<typeof setTimeout>}
 const pending=new Map<number,Pending>()
 function revoke(){for(const url of urls.splice(0))URL.revokeObjectURL(url)}
 function close(error:unknown=new DOMException('Cancelled','AbortError')){if(closed)return;closed=true;worker?.terminate();worker=undefined;revoke();for(const p of pending.values()){clearTimeout(p.timer);p.reject(error)}pending.clear();signal.removeEventListener('abort',abort)}
 const abort=()=>close(signal.reason??new DOMException('Cancelled','AbortError'))
 signal.addEventListener('abort',abort,{once:true})
 function call(name:'initialize'|'loadTranslationModel'|'translate',args:unknown[],transfer:Transferable[]=[]){return new Promise<unknown>((resolve,reject)=>{
  if(closed||!worker){reject(new DOMException('Cancelled','AbortError'));return}
  const id=++serial,timer=setTimeout(()=>close(new Error('Translation worker timed out')),30000);pending.set(id,{resolve,reject,timer});try{worker.postMessage({id,name,args},transfer)}catch(error){close(error)}
 })}
 try{
  checkAbort(signal);const wasm=blob(get('bergamot-translator-worker.wasm'),'application/wasm'),glue=blob(get('bergamot-translator-worker.js'),'text/javascript')
  const source=createCheckedWorkerSource(new TextDecoder('utf-8',{fatal:true}).decode(get('translator-worker.js')),wasm,glue)
  worker=new Worker(blob(source,'text/javascript'));worker.onmessage=({data})=>{const p=pending.get(data?.id);if(!p)return;pending.delete(data.id);clearTimeout(p.timer);if(data.error)p.reject(new Error('Translation worker rejected the operation'));else p.resolve(data.result)};worker.onerror=()=>close(new Error('Translation worker failed'));worker.onmessageerror=()=>close(new Error('Invalid worker response'))
  loaded.clear();await call('initialize',[{useNativeIntGemm:false,cacheSize:0}]);revoke();checkAbort(signal)
  await call('loadTranslationModel',[pair,{model:model.buffer,shortlist:shortlist.buffer,vocabs:[vocab.buffer],config:{'gemm-precision':'int8shiftAlphaAll'}}],[model.buffer,shortlist.buffer,vocab.buffer]);checkAbort(signal)
  onProgress?.({phase:'ready',bytes:packBytes,totalBytes:packBytes})
 }catch(error){close(error);throw error}
 let busy=false
 return {close:()=>close(),async translate(source:string,pack:VerifiedPack,callSignal:AbortSignal){
  // Only an explicit experimental harness may provide this descriptor; this
  // branch does not publish one to the app's VerifiedPack registry.
  if(!pack.verified||pack.locale!==bergamotExperimentIdentity.locale||pack.modelVersion!==bergamotExperimentIdentity.modelVersion||pack.tokenizerVersion!==bergamotExperimentIdentity.tokenizerVersion||pack.assetDigest!==bergamotExperimentIdentity.assetDigest||!source.trim()||source.length>8000||busy)throw new Error('Invalid experimental translation request')
  checkAbort(callSignal);checkAbort(signal);busy=true
  const cancel=()=>close(callSignal.reason??new DOMException('Cancelled','AbortError'));callSignal.addEventListener('abort',cancel,{once:true})
  try{const raw=await call('translate',[{models:[pair],texts:[{text:source,html:false,qualityScores:false}]}]);checkAbort(callSignal);checkAbort(signal);const output=Array.isArray(raw)&&raw.length===1?raw[0]?.target?.text:undefined;if(typeof output!=='string'||!output.trim()||output.length>16000)throw new Error('Invalid translation response');return output}
  finally{busy=false;callSignal.removeEventListener('abort',cancel)}
 }}
}
