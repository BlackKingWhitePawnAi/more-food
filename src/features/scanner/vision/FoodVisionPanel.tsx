import { FloatingLabel } from '../../../ui/FloatingLabel'
import {useEffect,useEffectEvent,useRef,useState,type RefObject} from 'react'
import {catalogue} from '../../../infrastructure/catalogue/repository'
import {recipes} from '../../../infrastructure/recipes/repository'
import {planning} from '../../../infrastructure/planning/repository'
import type {Product} from '../../../domain/catalogue/types'
import {normalizeSearch} from '../../../domain/catalogue/validation'
import {downloadModel,visionModels,type VisionProgress,type VisionMode} from '../../../infrastructure/vision/model'
import {createVisionClient} from '../../../infrastructure/vision/client'
import {candidatesFromLogits,candidatesFromDetections,type FoodCandidate} from '../../../infrastructure/vision/labels'
import {Badge,Button,Card} from '../../../ui/components'
import styles from '../ScannerDialog.module.css'

type Reference={id:string;name:string;kind:'product'|'ingredient'|'recipe'|'prepared';product?:Product;names:string[]}
async function localReferences():Promise<Reference[]>{
 const [products,ingredients,storedRecipes,batches]=await Promise.all([catalogue.products(),catalogue.ingredients(),recipes.list(),planning.batches()])
 return [
   ...batches.filter(b=>b.remainingServings>0).map(b=>({id:b.id,name:b.snapshot.title,kind:'prepared' as const,names:[b.snapshot.title]})),
   ...products.map(p=>({id:p.id,name:p.name,kind:'product' as const,names:[p.name],product:p})),
   ...storedRecipes.map(r=>({id:r.id,name:r.title,kind:'recipe' as const,names:[r.title]})),
   ...ingredients.map(i=>({id:i.id,name:i.name,kind:'ingredient' as const,names:[i.name,...i.aliases]})),
 ]
}
const kindLabel={product:'Товар',ingredient:'Ингредиент',recipe:'Рецепт',prepared:'Готовая партия'} as const
export function FoodVisionPanel({cameraActive,prepare,cancelRef,onProduct}:{
 cameraActive:boolean
 prepare:(file:File|undefined,signal:AbortSignal,mode:VisionMode)=>Promise<ImageData|undefined>
 cancelRef:RefObject<(()=>void)|null>
 onProduct:(product:Product)=>void
}){
 const input=useRef<HTMLInputElement>(null),controller=useRef<AbortController|null>(null),model=useRef<ArrayBuffer|undefined>(undefined)
 const [mode,setMode]=useState<VisionMode>('products'),[completed,setCompleted]=useState(false)
 const [ready,setReady]=useState(false),[busy,setBusy]=useState(false),[progress,setProgress]=useState<VisionProgress>(),[error,setError]=useState('')
 const [candidates,setCandidates]=useState<FoodCandidate[]>([]),[refs,setRefs]=useState<Reference[]>([]),[search,setSearch]=useState(''),[selected,setSelected]=useState<Reference>()
 function cancel(){
  controller.current?.abort();controller.current=null
  setBusy(false);setProgress(undefined)
 }
 const startModel=useEffectEvent(()=>{void chooseModel()})
 useEffect(()=>{
  cancelRef.current=cancel
  const start=window.setTimeout(startModel,0)
  return ()=>{window.clearTimeout(start);controller.current?.abort();controller.current=null;cancelRef.current=null;model.current=undefined}
  // cancelRef is a stable parent-owned ref; cancel only uses stable state setters.
 },[cancelRef,mode])
 function begin(message:string){
  if(controller.current)return
  const next=new AbortController();controller.current=next
  setBusy(true);setProgress({message});setError('');setCandidates([]);setSelected(undefined);setSearch('');setCompleted(false)
  return next
 }
 function finish(next:AbortController){if(controller.current===next){controller.current=null;setBusy(false);setProgress(undefined)}}
 async function chooseModel(){
  const next=begin('Загрузка модели еды');if(!next)return
  try{
   const bytes=await downloadModel(next.signal,p=>{if(controller.current===next)setProgress(p)},mode)
   if(next.signal.aborted)return
   model.current=bytes;setReady(true)
  }catch(e){if(!next.signal.aborted)setError(e instanceof Error?e.message:'Не удалось открыть модель.')}
  finally{finish(next)}
 }
 async function infer(file?:File){
  if(!model.current){setError('Дождитесь загрузки модели еды.');return}
  const next=begin('Проверка кадра на коды');if(!next)return
  let worker:Awaited<ReturnType<typeof createVisionClient>>|undefined
  try{
   const pixels=await prepare(file,next.signal,mode)
   if(!pixels||next.signal.aborted)return
   worker=await createVisionClient(next.signal,p=>{if(controller.current===next)setProgress(p)})
   await worker.init(model.current.slice(0))
   if(next.signal.aborted)return
   const raw=await worker.run(pixels.data.buffer as ArrayBuffer)
   const result=mode==='products'?candidatesFromDetections(raw):candidatesFromLogits(raw)
   const entries=await localReferences()
   if(next.signal.aborted)return
   setCandidates(result);setRefs(entries);setCompleted(true)
  }catch(e){if(!next.signal.aborted)setError(e instanceof Error?e.message:'Не удалось распознать еду.')}
  finally{worker?.close();finish(next)}
 }
 async function manualSearch(text:string){
  setSearch(text);setSelected(undefined)
  if(!refs.length&&text.trim())try{setRefs(await localReferences())}catch{setError('Каталог недоступен.')}
 }
 function switchMode(next:VisionMode){
  if(next===mode)return
  cancel();model.current=undefined;setReady(false);setCompleted(false);setCandidates([]);setSelected(undefined);setSearch('');setError('');setMode(next)
 }
 const visionModel=visionModels[mode]
 const query=normalizeSearch(search)
 const options=refs.filter(r=>query?r.names.some(n=>normalizeSearch(n).includes(query)):candidates.some(c=>r.names.some(n=>[normalizeSearch(c.id),normalizeSearch(c.label)].includes(normalizeSearch(n))))).slice(0,12)
 return <Card variant="outlined" className={styles.result} aria-label="Распознавание еды">
   <div role="group" aria-label="Тип еды" className={styles.cameraChoices}>
     <Button variant={mode==='products'?'primary':'tonal'} aria-pressed={mode==='products'} onClick={()=>switchMode('products')}>Продукты</Button>
     <Button variant={mode==='dishes'?'primary':'tonal'} aria-pressed={mode==='dishes'} onClick={()=>switchMode('dishes')}>Блюда</Button>
   </div>
   <Badge tone="info">{mode==='products'?'Эксперимент · детектор продуктов':'Эксперимент · Food-101'}</Badge>
   <p className={styles.hint}>{mode==='products'?'Яблоки, бананы, апельсины, морковь, брокколи и несколько видов готовой еды. Другие продукты могут быть не распознаны.':'Некоторые готовые блюда. Модель может ошибаться.'} Фото обрабатывается на устройстве.</p>
   <a href={visionModel.source} target="_blank" rel="noopener noreferrer">Источник модели и лицензия</a>
   {!ready&&!busy&&<Button variant="tonal" onClick={()=>void chooseModel()}>Загрузить модель (около 10 МБ)</Button>}
   {ready&&<p role="status">Модель готова.</p>}
   <input ref={input} type="file" accept="image/jpeg,image/png,image/webp" hidden disabled={!ready||busy} onChange={e=>{const f=e.currentTarget.files?.[0];e.currentTarget.value='';if(f)void infer(f)}}/>
   <Button variant="tonal" disabled={!ready||busy} onClick={()=>input.current?.click()}>Выбрать фото еды</Button>
   {cameraActive&&<Button disabled={!ready||busy} onClick={()=>void infer()}>Распознать кадр камеры</Button>}
   {busy&&<div role="status" aria-live="polite"><p>{progress?.message}</p>
    {progress?.total!==undefined?<progress max={progress.total} value={progress.done??0} aria-label="Прогресс распознавания"/>:<progress aria-label="Прогресс распознавания"/>}
    <Button variant="tonal" onClick={cancel}>Отменить распознавание</Button>
   </div>}
   {error&&<p role="alert" className={styles.error}>{error}</p>}
   {completed&&!candidates.length&&<p role="status">Не удалось уверенно распознать еду. Выберите вручную или попробуйте другой кадр.</p>}
   {Boolean(candidates.length)&&<>
    <h3>Возможные варианты</h3>
    <p className={styles.hint}>Это предположения, не подтверждение состава или КБЖУ.</p>
    {candidates.map(c=><Button key={c.id} variant="tonal" disabled={busy} onClick={()=>void manualSearch(c.label)}>{c.label}</Button>)}
    <Button variant="text" disabled={busy} onClick={()=>void manualSearch('')}>Неизвестная еда / выбрать вручную</Button>
   </>}
   <FloatingLabel className={styles.file} caption={<> Поиск в своём каталоге </>}><input value={search} disabled={busy} onChange={e=>void manualSearch(e.target.value)}/></FloatingLabel>
   {options.map(r=><Button key={r.kind+':'+r.id} variant={selected?.id===r.id&&selected.kind===r.kind?'primary':'tonal'} disabled={busy} onClick={()=>setSelected(r)}>{kindLabel[r.kind]}: {r.name}</Button>)}
   {Boolean(search.trim()&&!options.length)&&<p>В каталоге нет совпадений.</p>}
   {selected&&<div>
    <p>Выбрано: {selected.name}</p>
    {selected.product?<Button variant="primary" disabled={busy} onClick={()=>onProduct(selected.product!)}>Продолжить с выбранным товаром</Button>:<p className={styles.hint}>Для блюда или ингредиента используйте обычный раздел питания. Эта оценка не создаёт запись.</p>}
   </div>}
 </Card>
}
