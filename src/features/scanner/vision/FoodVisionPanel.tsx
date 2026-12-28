import {consumptionAction} from '../../planning/consumptionLabels'
import { FloatingLabel } from '../../../ui/FloatingLabel'
import {useEffect,useId,useRef,useState} from 'react'
import {catalogue} from '../../../infrastructure/catalogue/repository'
import {recipes} from '../../../infrastructure/recipes/repository'
import {planning} from '../../../infrastructure/planning/repository'
import type {Ingredient,Product} from '../../../domain/catalogue/types'
import {normalizeSearch} from '../../../domain/catalogue/validation'
import {visionModels} from '../../../infrastructure/vision/model'
import {Badge,Button,Card,ExpansionItem} from '../../../ui/components'
import styles from '../ScannerDialog.module.css'
import type {FoodVisionController} from './useFoodVision'

type Reference={id:string;name:string;kind:'product'|'ingredient'|'recipe'|'prepared';product?:Product;ingredient?:Ingredient;names:string[]}
async function localReferences():Promise<Reference[]>{
 const [products,ingredients,storedRecipes,batches]=await Promise.all([catalogue.products(),catalogue.ingredients(),recipes.list(),planning.batches()])
 return [
  ...batches.filter(b=>b.remainingServings>0).map(b=>({id:b.id,name:b.snapshot.title,kind:'prepared' as const,names:[b.snapshot.title]})),
  ...products.map(p=>({id:p.id,name:p.name,kind:'product' as const,names:[p.name],product:p})),
  ...storedRecipes.map(r=>({id:r.id,name:r.title,kind:'recipe' as const,names:[r.title]})),
  ...ingredients.map(i=>({id:i.id,name:i.name,kind:'ingredient' as const,ingredient:i,names:[i.name,...i.aliases]})),
 ]
}
const sourceLabel={products:'Детектор продуктов',dishes:'Модель блюд'} as const
const kindLabel={product:'Товар',ingredient:'Ингредиент',recipe:'Рецепт',prepared:'Готовая партия'} as const

export function FoodCandidateTrigger({vision,popupId,onClick}:{vision:FoodVisionController;popupId:string;onClick:()=>void}){
 const count=vision.result?.candidates.length??0
 if(!count)return null
 return <Button variant="primary" className={styles.foodCandidatesTrigger} data-testid="food-candidates-trigger"
  aria-label="Варианты распознавания еды" aria-expanded={vision.popupOpen} aria-controls={popupId} onClick={onClick}>
   Еда · вариантов: {count}
 </Button>
}

export function FoodVisionPanel({vision,popupId,cameraActive,photoDisabled,onPhoto,onProduct,onIngredient,onOpenPopup,onClosePopup}:{
 vision:FoodVisionController;popupId:string;cameraActive:boolean;photoDisabled:boolean;onPhoto:(file:File)=>void
 onProduct:(product:Product)=>void;onIngredient:(ingredient:Ingredient,action:'buy'|'eat')=>void;onOpenPopup:()=>void;onClosePopup:()=>void
}){
 const input=useRef<HTMLInputElement>(null)
 const failed=vision.status?Object.entries(vision.status).filter(([,value])=>value.state==='error'):[]
 const ready=vision.status?Object.values(vision.status).some(s=>s.state==='ready'):false
 return <Card variant="outlined" className={styles.result} aria-label="Распознавание еды">
  <div className={styles.foodStatus}>
   <Badge tone="info">Еда · эксперимент</Badge>
   {cameraActive&&<Button variant="tonal" aria-pressed={vision.enabled} onClick={vision.enabled?vision.cancel:vision.resume}>
    {vision.enabled?'Остановить распознавание еды':'Включить распознавание еды'}
   </Button>}
  </div>
  <p className={styles.hint}>Продукты и блюда распознаются вместе на устройстве. Коды проверяются первыми. Модели могут ошибаться.</p>
  {(vision.busy||vision.progress)&&<div role="status" className={styles.foodProgress}>
   <p>{vision.progress?.message??'Распознавание еды'}</p>
   {vision.progress?.total!==undefined?<progress max={vision.progress.total} value={vision.progress.done??0} aria-label="Прогресс распознавания"/>:<progress aria-label="Прогресс распознавания"/>}
   {!cameraActive&&<Button variant="tonal" onClick={vision.cancel}>Отменить распознавание еды</Button>}
  </div>}
  {ready&&!vision.busy&&<p role="status">Распознавание еды готово.</p>}
  {!!failed.length&&<div role="status" className={styles.foodUnavailable}>
   <strong>{failed.length===2?'Модели еды недоступны':'Не все модели доступны'}</strong>
   {failed.map(([mode,value])=><p key={mode}>{sourceLabel[mode as keyof typeof sourceLabel]}: {value.message??'Нет ответа модели.'}</p>)}
  </div>}
  {vision.error&&<p role="alert" className={styles.error}>{vision.error}</p>}
  {(failed.length>0||vision.error)&&<Button variant="tonal" disabled={vision.busy} onClick={vision.retry}>Повторить загрузку моделей</Button>}
  {vision.completed&&!vision.result?.candidates.length&&!vision.busy&&<p role="status">Не удалось уверенно распознать еду. Попробуйте другой кадр или выберите вручную.</p>}
  <input ref={input} data-testid="food-photo-input" type="file" accept="image/jpeg,image/png,image/webp" hidden
   disabled={photoDisabled} onChange={e=>{const f=e.currentTarget.files?.[0];e.currentTarget.value='';if(f)onPhoto(f)}}/>
  <Button variant="tonal" disabled={photoDisabled} data-testid="food-photo-trigger" onClick={()=>input.current?.click()}>Загрузить фото еды</Button>
  {!cameraActive&&!vision.popupOpen&&<FoodCandidateTrigger vision={vision} popupId={popupId} onClick={onOpenPopup}/>}
  {!vision.popupOpen&&<Button variant="text" disabled={photoDisabled} onClick={onOpenPopup}>Найти еду вручную</Button>}
  {vision.popupOpen&&<FoodCandidatesPopup id={popupId} vision={vision} onClose={onClosePopup} onProduct={onProduct} onIngredient={onIngredient}/>}
 </Card>
}

function FoodCandidatesPopup({id,vision,onClose,onProduct,onIngredient}:{id:string;vision:FoodVisionController;onClose:()=>void;onProduct:(p:Product)=>void;onIngredient:(i:Ingredient,action:'buy'|'eat')=>void}){
 const title=useRef<HTMLHeadingElement>(null)
 const [refs,setRefs]=useState<Reference[]>([]),[search,setSearch]=useState(''),[selected,setSelected]=useState<Reference>(),[error,setError]=useState('')
 const titleId=useId()
 // Snapshot is frozen by the parent while this region is open. Load only
 // local catalogue references, never query external services for classes.
 const candidates=vision.result?.candidates??[]
 useEffect(()=>{
  let active=true;title.current?.focus({preventScroll:true});title.current?.scrollIntoView({block:'nearest',behavior:'instant'})
  void localReferences().then(list=>{if(active)setRefs(list)},()=>{if(active)setError('Каталог недоступен.')})
  return ()=>{active=false}
 },[])
 const query=normalizeSearch(search)
 const options=refs.filter(r=>query?r.names.some(n=>normalizeSearch(n).includes(query)):candidates.some(c=>r.names.some(n=>[normalizeSearch(c.id),normalizeSearch(c.label)].includes(normalizeSearch(n))))).slice(0,12)
 function choose(text:string){setSearch(text);setSelected(undefined)}
 return <section className={styles.foodPopup} id={id} aria-labelledby={titleId} data-testid="food-candidates-popup">
  <header className={styles.foodPopupHeader}>
   <h3 id={titleId} ref={title} tabIndex={-1}>Варианты распознавания еды</h3>
   <Button variant="text" onClick={onClose}>Закрыть варианты</Button>
  </header>
  <p className={styles.hint}>Это предположения моделей, не подтверждение состава или КБЖУ. Выберите подходящий вариант.</p>
  {candidates.map(c=><div className={styles.foodCandidate} key={c.id} data-testid="food-candidate" data-candidate-id={c.id}>
   <Button variant="tonal" onClick={()=>choose(c.label)}>{c.label}</Button>
   <div className={styles.badges}>{c.sources.map(mode=><Badge key={mode}>{sourceLabel[mode]}</Badge>)}</div>
  </div>)}
  {!candidates.length&&<p>Нет уверенных вариантов. Найдите еду в своём каталоге.</p>}
  <FloatingLabel className={styles.file} caption={<>Поиск в своём каталоге</>}><input value={search} onChange={e=>choose(e.target.value)}/></FloatingLabel>
  {options.map(r=><Button key={r.kind+':'+r.id} variant={selected?.id===r.id&&selected.kind===r.kind?'primary':'tonal'} onClick={()=>setSelected(r)}>{kindLabel[r.kind]}: {r.name}</Button>)}
  {Boolean(search.trim()&&!options.length)&&<p>В каталоге нет совпадений.</p>}
  {selected&&<div>
   <p>Выбрано: {selected.name}</p>
   {selected.product?<Button variant="primary" onClick={()=>onProduct(selected.product!)}>Продолжить с выбранным товаром</Button>:selected.ingredient?<div className={styles.controls}><Button variant="primary" onClick={()=>onIngredient(selected.ingredient!,'eat')}>{consumptionAction(selected.ingredient.baseUnit)}</Button><Button variant="secondary" onClick={()=>onIngredient(selected.ingredient!,'buy')}>Купить</Button></div>:<p className={styles.hint}>Для блюда используйте обычный раздел питания. Эта оценка не создаёт запись.</p>}
  </div>}
  {error&&<p role="alert" className={styles.error}>{error}</p>}
  <ExpansionItem heading="Модели и лицензии"><p><a href={visionModels.products.source} target="_blank" rel="noopener noreferrer">Детектор продуктов</a></p><p><a href={visionModels.dishes.source} target="_blank" rel="noopener noreferrer">Модель блюд</a></p></ExpansionItem>
 </section>
}
