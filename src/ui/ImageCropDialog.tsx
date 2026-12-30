import {useEffect,useRef,useState,type PointerEvent} from 'react'
import {EntityDialogShell} from './EntityDialogShell'
import {Button} from './components'
import {prepareLabelFrame,prepareLabelPreview,type PictureTransform} from '../infrastructure/ocr/image-preparation'
import {cropEdge,cropFromCorners,cropTransform,fullCrop,moveCrop,scaleCrop,type CropPoint,type CropRect} from './cropGeometry'
import styles from './ImageCropDialog.module.css'

const distance=(a:CropPoint,b:CropPoint)=>Math.hypot(a.x-b.x,a.y-b.y)
const edges=[['left','Слева'],['right','Справа'],['top','Сверху'],['bottom','Снизу']] as const
type Props={file:File;onSelect:(file:File)=>void;onCancel:()=>void;onTransformSelect?:(file:File,transform:PictureTransform)=>void}

export function ImageCropDialog({file,onSelect,onCancel,onTransformSelect}:Props){
 const [rect,setRectValue]=useState(fullCrop),rectRef=useRef(rect)
 const [rotation,setRotation]=useState<PictureTransform['rotate']>(0)
 const [preview,setPreview]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false)
 const sourceUrl=useRef(''),live=useRef(false),processing=useRef(false)
 const pointers=useRef(new Map<number,CropPoint>())
 const gesture=useRef<{start:CropPoint;original:CropRect;move:boolean;pinchDistance?:number}|undefined>(undefined)
 function setRect(next:CropRect){rectRef.current=next;setRectValue(next)}
 useEffect(()=>{
  live.current=true
  const controller=new AbortController(),url=URL.createObjectURL(file)
  sourceUrl.current=url
  let ownedPreview=''
  void prepareLabelPreview(file,url,controller.signal).then(result=>{
   if(controller.signal.aborted){if(result.url!==url)URL.revokeObjectURL(result.url);return}
   ownedPreview=result.url!==url?result.url:''
   setPreview(result.url)
  },reason=>{if(!controller.signal.aborted)setError(reason instanceof Error?reason.message:'Не удалось открыть фото.')})
  return ()=>{live.current=false;controller.abort();URL.revokeObjectURL(url);if(ownedPreview)URL.revokeObjectURL(ownedPreview);sourceUrl.current=''}
 },[file])
 function point(event:PointerEvent<HTMLDivElement>):CropPoint{
  const b=event.currentTarget.getBoundingClientRect()
  return {x:Math.max(0,Math.min(1,(event.clientX-b.left)/Math.max(1,b.width))),y:Math.max(0,Math.min(1,(event.clientY-b.top)/Math.max(1,b.height)))}
 }
 function down(event:PointerEvent<HTMLDivElement>){
  if(busy||event.button!==0)return
  event.preventDefault();event.currentTarget.setPointerCapture(event.pointerId)
  const at=point(event),r=rectRef.current
  pointers.current.set(event.pointerId,at)
  if(pointers.current.size===1){
   const inside=at.x>=r.x&&at.x<=r.x+r.width&&at.y>=r.y&&at.y<=r.y+r.height
   gesture.current={start:at,original:r,move:inside&&(r.width<1||r.height<1)}
  }else if(pointers.current.size===2){
   const [a,b]=[...pointers.current.values()]
   gesture.current={start:at,original:r,move:false,pinchDistance:Math.max(.01,distance(a!,b!))}
  }
 }
 function move(event:PointerEvent<HTMLDivElement>){
  if(!pointers.current.has(event.pointerId)||!gesture.current)return
  const at=point(event),g=gesture.current
  pointers.current.set(event.pointerId,at)
  if(g.pinchDistance!==undefined){
   if(pointers.current.size!==2)return
   const [a,b]=[...pointers.current.values()]
   setRect(scaleCrop(g.original,distance(a!,b!)/g.pinchDistance));return
  }
  if(pointers.current.size!==1)return
  if(g.move)setRect(moveCrop(g.original,at.x-g.start.x,at.y-g.start.y))
  else if(distance(at,g.start)>.025)setRect(cropFromCorners(g.start,at))
 }
 function up(event:PointerEvent<HTMLDivElement>,cancel=false){
  if(!pointers.current.has(event.pointerId))return
  const g=gesture.current
  pointers.current.delete(event.pointerId)
  if(cancel&&g){setRect(g.original);pointers.current.clear();gesture.current=undefined;return}
  if(!pointers.current.size)gesture.current=undefined
 }
 function cancel(){live.current=false;onCancel()}
 async function apply(){
  if(processing.current||!live.current)return
  if(onTransformSelect){onTransformSelect(file,cropTransform(rectRef.current,rotation));return}
  processing.current=true;setBusy(true);setError('')
  try{
   const frame=await prepareLabelFrame(file,cropTransform(rectRef.current,rotation),sourceUrl.current)
   if(!live.current)return
   const cropped=new File([frame.blob],file.name.replace(/\.[^.]+$/u,'')+(frame.blob.type==='image/jpeg'?'.jpg':'.png'),{type:frame.blob.type})
   onSelect(cropped)
  }catch(reason){if(live.current)setError(reason instanceof Error?reason.message:'Не удалось обрезать фото.')}
  finally{processing.current=false;if(live.current)setBusy(false)}
 }
 const selected=cropTransform(rect,rotation).crop
 return <EntityDialogShell title="Обрезать фото" onCancel={cancel} dirtyOnClose={false} operation={{enabled:false}}>
  <div className={styles.body} aria-busy={busy}>
   {preview?<div className={styles.preview}><div className={styles.area} data-testid="image-crop-area" onPointerDown={down} onPointerMove={move} onPointerUp={e=>up(e)} onPointerCancel={e=>up(e,true)} onLostPointerCapture={e=>up(e,true)}>
     <img src={preview} alt="Фото для обрезки" draggable={false}/>
     <div className={styles.rectangle} aria-hidden="true" style={{insetInlineStart:rect.x*100+'%',insetBlockStart:rect.y*100+'%',inlineSize:rect.width*100+'%',blockSize:rect.height*100+'%'}}/>
   </div></div>:!error?<p role="status">Подготовка фото…</p>:null}
   {preview&&<><p className={styles.hint}>Выделите область перетаскиванием. Можно переместить рамку или изменить её двумя пальцами.</p>
   <div className={styles.edges}>{edges.map(([key,label])=><label key={key}>{label} <input type="range" aria-label={label+' обрезка, %'} min={0} max={90} step={1} value={Math.round(selected[key]*100)} disabled={busy} onChange={e=>setRect(cropEdge(rectRef.current,key,Number(e.target.value)/100))}/></label>)}</div>
   <div className={styles.actions}><Button variant="text" disabled={busy} onClick={()=>setRotation(previous=>((previous+90)%360) as PictureTransform['rotate'])}>Повернуть результат 90°</Button><Button variant="text" disabled={busy} onClick={()=>{setRect(fullCrop());setRotation(0)}}>Сбросить</Button></div>
   {rotation!==0&&<p role="status" className={styles.hint}>Поворот результата: {rotation}°</p>}</>}
   {error&&<p role="alert" className={styles.error}>{error}</p>}
   {busy&&<progress aria-label="Подготовка обрезанного фото"/>}
   <div className={styles.actions}><Button disabled={!preview||busy} onClick={()=>void apply()} >{onTransformSelect?'Применить':'Распознать'}</Button><Button variant="outlined" disabled={busy} onClick={()=>onSelect(file)}>Без обрезки</Button><Button variant="text" onClick={cancel}>Отмена</Button></div>
  </div>
 </EntityDialogShell>
}
