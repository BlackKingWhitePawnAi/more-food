import {beginDiagnostic,errorCode,journal,type DiagnosticTrace,type DiagnosticContext} from '../../../infrastructure/diagnostics/journal'
import {useEffect,useRef,useState} from 'react'
import type {VisionProgress} from '../../../infrastructure/vision/model'
import {foodPixels,productPixels} from '../../../infrastructure/vision/pixels'
import {createUnionVisionSession,type UnionVisionSession,type UnionVisionResult,type UnionVisionProgress} from '../../../infrastructure/vision/union'

type Run = {controller:AbortController;getTrace:()=>DiagnosticTrace;finish:(status:'success'|'cancelled'|'error',code?:ReturnType<typeof errorCode>,context?:DiagnosticContext)=>void;reportPrediction:(hasCandidates:boolean)=>void;restartDiagnostic:()=>void;counts:()=>{processedFrames:number;skippedFrames:number};tickProcessed:()=>void;tickSkipped:()=>void}
const intervalMs=3000

/** Code scanner owns the camera, full-frame code gate, and generation. This
 * hook only receives checked frame snapshots. Never queues or opens hardware. */
export function useFoodVision(parent:DiagnosticTrace){
 const pausedRef=useRef(false)
 const current=useRef<Run|null>(null),enabledRef=useRef(true),popupRef=useRef(false)
 const sessionRef=useRef<UnionVisionSession|undefined>(undefined),busyRef=useRef(false),blockedRef=useRef(false)
 const nextFrameAt=useRef(0),photoRef=useRef<ImageData|undefined>(undefined)
 const [enabled,setEnabled]=useState(true),[popupOpen,setPopupOpen]=useState(false)
 const [busy,setBusy]=useState(false),[progress,setProgress]=useState<VisionProgress>()
 const [status,setStatus]=useState<UnionVisionSession['status']>(),[result,setResult]=useState<UnionVisionResult>()
 const [error,setError]=useState('')
 const [completed,setCompleted]=useState(false)

 function dispose(reason:DiagnosticContext['reason']='superseded'){
  const run=current.current;current.current=null
  const session=sessionRef.current;sessionRef.current=undefined
  run?.finish('cancelled','aborted',{reason,...run.counts()});run?.controller.abort();session?.close();busyRef.current=false;blockedRef.current=false
 }
 function stop(reason:DiagnosticContext['reason']='superseded'){
  dispose(reason);photoRef.current=undefined;nextFrameAt.current=0;popupRef.current=false
  setPopupOpen(false);setBusy(false);setProgress(undefined);setStatus(undefined)
  setResult(undefined);setError('');setCompleted(false)
 }
 useEffect(()=>()=>{const run=current.current;current.current=null;const session=sessionRef.current;sessionRef.current=undefined;run?.finish('cancelled','aborted',{reason:'componentUnmount',...run.counts()});run?.controller.abort();session?.close()},[])

 function codeEvidence(){
  stop('barcodeDetected');nextFrameAt.current=performance.now()+intervalMs
 }
 function cancel(){
  enabledRef.current=false;setEnabled(false);stop('userCancelled')
 }
 function pauseForCrop(){
  pausedRef.current=true;dispose();popupRef.current=false;setPopupOpen(false);setBusy(false);setProgress(undefined)
 }
 function resumeAfterCrop(){pausedRef.current=false;nextFrameAt.current=0}
 function resume(){
  enabledRef.current=true;setEnabled(true);nextFrameAt.current=0
 }
 function wantsFrame(){
  const ready=!pausedRef.current&&enabledRef.current&&!popupRef.current&&!document.hidden&&!busyRef.current&&!blockedRef.current&&performance.now()>=nextFrameAt.current
  if(!ready&&current.current)current.current.tickSkipped();return ready
 }
 function isCurrent(run:Run){return current.current===run&&!run.controller.signal.aborted}
 function report(run:Run,p:UnionVisionProgress){if(isCurrent(run))setProgress({...p,message:(p.mode==='products'?'Детектор продуктов':'Модель блюд')+' · '+p.message})}
 function startRun():Run{
  let finish=beginDiagnostic('scanner','foodRecognition',parent),predictionReported=false,positiveReported=false,processedFrames=0,skippedFrames=0
  const run:Run={controller:new AbortController(),getTrace:()=>finish.trace,counts:()=>({processedFrames,skippedFrames}),tickProcessed:()=>{processedFrames++},tickSkipped:()=>{skippedFrames++},finish:(status,code,context)=>finish(status,code,context),
   reportPrediction:hasCandidates=>{if(!predictionReported||hasCandidates&&!positiveReported){predictionReported=true;if(hasCandidates)positiveReported=true;journal.record('scanner','foodPrediction','success',undefined,undefined,{trace:run.getTrace(),context:{outcome:hasCandidates?'detected':'noResult'}})}},
   restartDiagnostic:()=>{finish('success');finish=beginDiagnostic('scanner','foodRecognition',parent);processedFrames=skippedFrames=0;predictionReported=positiveReported=false}}
  current.current=run;return run
 }
 function inputs(raw:ImageData){
  const canvas=document.createElement('canvas');canvas.width=raw.width;canvas.height=raw.height
  const ctx=canvas.getContext('2d');if(!ctx)throw Error('Кадр недоступен.')
  try{ctx.putImageData(raw,0,0);return {products:productPixels(canvas,raw.width,raw.height),dishes:foodPixels(canvas,raw.width,raw.height)}}
  finally{canvas.width=canvas.height=0}
 }
 function openPopup(){
  if(pausedRef.current)return
  popupRef.current=true;setPopupOpen(true)
  // A clicked snapshot is frozen. Stop the bounded background request now,
  // rather than let it change while the person is choosing a candidate.
  if(busyRef.current){dispose('popupOpened');setBusy(false);setProgress(undefined)}
 }
 function closePopup(){popupRef.current=false;setPopupOpen(false);nextFrameAt.current=performance.now()+intervalMs}

 async function perform(raw:ImageData|undefined,explicitPhoto:boolean){
  if(pausedRef.current)return
  const run=current.current??startRun()
  if(busyRef.current||blockedRef.current||!isCurrent(run))return
  busyRef.current=true;setBusy(true);setError('');setProgress({message:'Подготовка распознавания еды'})
  try{
   if(!sessionRef.current){
    const load=beginDiagnostic('scanner','modelLoad',run.getTrace(),{model:'union',backend:'wasm',cache:'unknown'})
    let session:UnionVisionSession
    try{session=await createUnionVisionSession(run.controller.signal,p=>report(run,p),undefined,run.getTrace());const count=Object.values(session.status).filter(s=>s.state==='ready').length;load(count?'success':'error',count?undefined:'unavailable',{model:'union',modelsReady:count,modelsFailed:2-count,backend:'wasm',cache:'unknown'})}
    catch(cause){load(run.controller.signal.aborted?'cancelled':'error',errorCode(cause),{model:'union'});throw cause}
    if(!isCurrent(run)){session.close();return}
    sessionRef.current=session;setStatus(session.status)
    if(Object.values(session.status).every(s=>s.state==='error')){
     run.finish('error','unavailable');blockedRef.current=true;setCompleted(false);setResult(undefined);return
    }
    // Loading can take time. Live prediction waits for the next checked
    // frame instead of interpreting an old snapshot from before download.
    if(!explicitPhoto)return
   }
   if(!raw||!isCurrent(run)||(!explicitPhoto&&popupRef.current))return
   setProgress({message:'Распознавание еды'})
   const next=await sessionRef.current.run(inputs(raw))
   run.tickProcessed()
   if(!isCurrent(run)||(!explicitPhoto&&popupRef.current))return
   const allFailed=Object.values(next.status).every(s=>s.state==='error')
   setStatus(next.status);setResult(allFailed?undefined:next);setCompleted(!allFailed)
   if(allFailed){run.finish('error','unavailable');blockedRef.current=true}
   else if(explicitPhoto)run.finish('success',undefined,{...run.counts(),outcome:next.candidates.length?'detected':'noResult'})
   else run.reportPrediction(next.candidates.length>0)
   if(explicitPhoto&&!allFailed){popupRef.current=true;setPopupOpen(true)}
  }catch(e){
   if(isCurrent(run)){run.finish('error',errorCode(e),{reason:'modelError',...run.counts()});blockedRef.current=true;setError(e instanceof Error?e.message:'Не удалось распознать еду.');setResult(undefined);setCompleted(false)}
  }finally{
   if(isCurrent(run)){busyRef.current=false;setBusy(false);setProgress(undefined);nextFrameAt.current=performance.now()+intervalMs}
  }
 }
 function offerFrame(raw:ImageData){
  if(!wantsFrame())return
  // A first clear frame warms sessions only. A fresh code-free full frame
  // after preparation supplies the actual visual prediction.
  void perform(sessionRef.current?raw:undefined,false)
 }
 function runPhoto(raw:ImageData){
  stop();photoRef.current=raw;void perform(raw,true)
 }
 async function retry(){
  if(pausedRef.current||busyRef.current)return
  const photo=photoRef.current,run=current.current,session=sessionRef.current
  if(!run||!session||!isCurrent(run)){
   stop();if(photo){photoRef.current=photo;void perform(photo,true)}else resume()
   return
  }
  run.restartDiagnostic()
  busyRef.current=true;blockedRef.current=false;setBusy(true);setError('')
  setProgress({message:'Повторная загрузка недоступных моделей'})
  try{
   const next=await session.retryFailed()
   if(!isCurrent(run))return
   setStatus(next)
   blockedRef.current=Object.values(next).every(s=>s.state==='error')
   if(blockedRef.current)run.finish('error','unavailable')
   if(photo&&!blockedRef.current){
    busyRef.current=false
    await perform(photo,true)
   }
  }catch(e){if(isCurrent(run)){run.finish('error',errorCode(e),{reason:'modelError',...run.counts()});blockedRef.current=true;setError(e instanceof Error?e.message:'Не удалось загрузить модели.')}}
  finally{if(isCurrent(run)){busyRef.current=false;setBusy(false);setProgress(undefined);nextFrameAt.current=performance.now()+intervalMs}}
 }
 return {enabled,busy,progress,status,result,error,completed,popupOpen,pauseForCrop,resumeAfterCrop,stop,codeEvidence,cancel,resume,wantsFrame,offerFrame,runPhoto,retry,openPopup,closePopup}
}
export type FoodVisionController=ReturnType<typeof useFoodVision>
