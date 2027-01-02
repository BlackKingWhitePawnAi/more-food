import {savedStarterPresentation} from '../../../i18n/content/savedStarter'
import {productPresentation} from '../../../i18n/content/products'
import {useLocale} from '../../../i18n/react'
import {ingredientPresentation} from '../../../i18n/content/ingredients'
import {visionCandidateName} from '../../../i18n/content/vision'
import {message,renderMessage,type MessageInput} from '../../../i18n/message'
import {SearchField} from '../../../ui/SearchField'
import {useEffect,useId,useRef,useState} from 'react'
import {catalogue} from '../../../infrastructure/catalogue/repository'
import {recipes} from '../../../infrastructure/recipes/repository'
import {planning} from '../../../infrastructure/planning/repository'
import type {Ingredient,Product} from '../../../domain/catalogue/types'
import {normalizeSearch} from '../../../domain/catalogue/validation'
import {visionModels} from '../../../infrastructure/vision/model'
import {Badge,Button,ExpansionItem} from '../../../ui/components'
import styles from '../ScannerDialog.module.css'
import {visionStatusMessage,visionSourceKey,type FoodVisionController} from './useFoodVision'

type Reference={id:string;name:string;kind:'product'|'ingredient'|'recipe'|'prepared';product?:Product;ingredient?:Ingredient;linkedIngredient?:Ingredient;translatedName?:string;names:readonly string[]}
async function localReferences():Promise<Reference[]>{
 const [products,ingredients,storedRecipes,batches]=await Promise.all([catalogue.products(),catalogue.ingredients(),recipes.list(),planning.batches()])
 const ingredientById=new Map(ingredients.map(ingredient=>[ingredient.id,ingredient]))
 const recipeReferences=await Promise.all(storedRecipes.map(async r=>{
  const presentation=await savedStarterPresentation(r)
  return {id:r.id,name:r.title,kind:'recipe' as const,translatedName:presentation?.title,names:presentation?.searchFields??[r.title]}
 }))
 return [
  ...batches.filter(b=>b.remainingServings>0).map(b=>({id:b.id,name:b.snapshot.title,kind:'prepared' as const,names:[b.snapshot.title]})),
  ...products.map(p=>({id:p.id,name:p.name,kind:'product' as const,names:productPresentation(p,ingredientById.get(p.ingredientId),'en').searchFields,product:p,linkedIngredient:ingredientById.get(p.ingredientId)})),
  ...recipeReferences,
  ...ingredients.map(i=>({id:i.id,name:i.name,kind:'ingredient' as const,ingredient:i,names:[...ingredientPresentation(i,'en').searchFields]})),
 ]
}
const kindLabel={product:'vision.kind.product',ingredient:'catalogue.ingredient',recipe:'vision.kind.recipe',prepared:'vision.kind.prepared'} as const

export function FoodCandidateTrigger({vision,popupId,onClick}:{vision:FoodVisionController;popupId:string;onClick:()=>void}){
 const {t}=useLocale()
 const count=vision.result?.candidates.length??0
 if(!count)return null
 return <Button variant="primary" className={styles.foodCandidatesTrigger} data-testid="food-candidates-trigger"
  aria-label={t('vision.candidates')} aria-expanded={vision.popupOpen} aria-controls={popupId} onClick={onClick}>
   {t('vision.candidateCount',{count})}
 </Button>
}

export function FoodVisionPanel({vision,popupId,cameraActive,onCancelPhoto,onProduct,onIngredient,onOpenPopup,onClosePopup}:{
 vision:FoodVisionController;popupId:string;cameraActive:boolean;onCancelPhoto:()=>void
 onProduct:(product:Product)=>void;onIngredient:(ingredient:Ingredient,action:'buy'|'eat')=>void;onOpenPopup:()=>void;onClosePopup:()=>void
}){
 const {t}=useLocale()
 const progress=vision.progress
 const progressText=progress?renderMessage(t,progress.message):t('vision.recognizing')
 const failed=vision.status?Object.entries(vision.status).filter(([,value])=>value.state==='error'):[]
 const ready=vision.status?Object.values(vision.status).some(s=>s.state==='ready'):false
 return <section className={styles.visionCompact} role="region" aria-label={t('vision.recognizing')}>
  {(vision.busy||vision.progress)&&<div role="status" className={styles.foodProgress}>
   <p>{progress?.mode?t('vision.sourceProgress',{source:t(visionSourceKey[progress.mode]),progress:progressText}):progressText}</p>
   {vision.progress?.total!==undefined?<progress max={vision.progress.total} value={vision.progress.done??0} aria-label={t('vision.progress')}/>:<progress aria-label={t('vision.progress')}/>}
   {!cameraActive&&<Button data-testid="scanner.foodVisionPanel.cancel" variant="tonal" onClick={onCancelPhoto}>{t('vision.cancel')}</Button>}
  </div>}
  {ready&&!vision.busy&&<span className={styles.hint} role="status">{t('vision.ready')}</span>}
  {!!failed.length&&<div role="status" className={styles.foodUnavailable}>
   <strong>{t(failed.length===2?'vision.noModels':'vision.someUnavailable')}</strong>
   {failed.map(([mode,value])=><p key={mode}>{t('vision.statusDetail',{source:t(visionSourceKey[mode as keyof typeof visionSourceKey]),detail:renderMessage(t,value.message===undefined?message('vision.noResponse'):visionStatusMessage(value.message,value.reason))})}</p>)}
  </div>}
  {vision.error&&<p role="alert" className={styles.error}>{renderMessage(t,vision.error)}</p>}
  {(failed.length>0||vision.error)&&<Button data-testid="scanner.foodVisionPanel.retry" variant="tonal" disabled={vision.busy} onClick={vision.retry}>{t('vision.retry')}</Button>}
  {vision.completed&&!vision.result?.candidates.length&&!vision.busy&&<p role="status">{t('vision.notConfident')}</p>}
  {!cameraActive&&!vision.popupOpen&&<FoodCandidateTrigger vision={vision} popupId={popupId} onClick={onOpenPopup}/>}
  {vision.popupOpen&&<FoodCandidatesPopup id={popupId} vision={vision} onClose={onClosePopup} onProduct={onProduct} onIngredient={onIngredient}/>}
 </section>
}

function FoodCandidatesPopup({id,vision,onClose,onProduct,onIngredient}:{id:string;vision:FoodVisionController;onClose:()=>void;onProduct:(p:Product)=>void;onIngredient:(i:Ingredient,action:'buy'|'eat')=>void}){
 const {t,locale}=useLocale()
 const title=useRef<HTMLHeadingElement>(null)
 const [refs,setRefs]=useState<Reference[]>([]),[search,setSearch]=useState(''),[selected,setSelected]=useState<Reference>(),[error,setError]=useState<MessageInput>('')
 const titleId=useId()
 // Snapshot is frozen by the parent while this region is open. Load only
 // local catalogue references, never query external services for classes.
 const candidates=vision.result?.candidates??[]
 useEffect(()=>{
  let active=true;title.current?.focus({preventScroll:true});title.current?.scrollIntoView({block:'nearest',behavior:'instant'})
  void localReferences().then(list=>{if(active)setRefs(list)},()=>{if(active)setError(message('catalogue.unavailable'))})
  return ()=>{active=false}
 },[])
 const query=normalizeSearch(search)
 const candidateNames=(c:typeof candidates[number])=>[c.id,c.label,visionCandidateName(c,'en')].map(normalizeSearch)
 const related=search.trim()?candidates.filter(c=>candidateNames(c).includes(query)).flatMap(candidateNames):[]
 const options=refs.filter(r=>query?r.names.some(n=>[query,...related].some(term=>normalizeSearch(n).includes(term))):candidates.some(c=>r.names.some(n=>candidateNames(c).includes(normalizeSearch(n))))).slice(0,12)
 const referenceName=(r:Reference)=>r.product?productPresentation(r.product,r.linkedIngredient,locale).name:r.ingredient?ingredientPresentation(r.ingredient,locale).name:locale==='en'?r.translatedName??r.name:r.name
 function choose(text:string){setSearch(text);setSelected(undefined)}
 return <section className={styles.foodPopup} id={id} aria-labelledby={titleId} data-testid="food-candidates-popup">
  <header className={styles.foodPopupHeader}>
   <h3 id={titleId} ref={title} tabIndex={-1}>{t('vision.candidates')}</h3>
   <Button data-testid="scanner.foodVisionPanel.closeCandidates" variant="text" onClick={onClose}>{t('vision.closeCandidates')}</Button>
  </header>
  <p className={styles.hint}>{t('vision.candidateHint')}</p>
  {candidates.map(c=><div className={styles.foodCandidate} key={c.id} data-testid="food-candidate" data-candidate-id={c.id}>
   <Button data-testid="scanner.food.selectCandidate" variant="tonal" onClick={()=>choose(visionCandidateName(c,locale))}>{visionCandidateName(c,locale)}</Button>
   <div className={styles.badges}>{c.sources.map(mode=><Badge key={mode}>{t(visionSourceKey[mode])}</Badge>)}</div>
  </div>)}
  {!candidates.length&&<p>{t('vision.noConfidentCandidates')}</p>}
  <SearchField testId="scanner.foodVisionPanel.searchOwnCatalogue" label={t('vision.searchOwnCatalogue')} hint={t('vision.searchOwnCatalogueHint')} value={search} onChange={choose}/>
  {options.map(r=><Button data-testid="scanner.foodVisionPanel.reference" key={r.kind+':'+r.id} variant={selected?.id===r.id&&selected.kind===r.kind?'primary':'tonal'} onClick={()=>setSelected(r)}>{t('vision.reference',{kind:t(kindLabel[r.kind]),name:referenceName(r)})}</Button>)}
  {Boolean(search.trim()&&!options.length)&&<p>{t('vision.noCatalogueMatches')}</p>}
  {selected&&<div>
   <p>{t('vision.selected',{name:referenceName(selected)})}</p>
   {selected.product?<Button data-testid="scanner.foodVisionPanel.continueProduct" variant="primary" onClick={()=>onProduct(selected.product!)}>{t('vision.continueProduct')}</Button>:selected.ingredient?<div className={styles.controls}><Button data-testid="scanner.foodVisionPanel.eat" variant="primary" onClick={()=>onIngredient(selected.ingredient!,'eat')}>{t(selected.ingredient.baseUnit==='ml'?'scanner.drink':'meal.eat')}</Button><Button data-testid="scanner.foodVisionPanel.buy" variant="secondary" onClick={()=>onIngredient(selected.ingredient!,'buy')}>{t('scanner.buy')}</Button></div>:<p className={styles.hint}>{t('vision.mealHint')}</p>}
  </div>}
  {error&&<p role="alert" className={styles.error}>{renderMessage(t,error)}</p>}
  <ExpansionItem data-testid="scanner.foodVisionPanel.licences" heading={t('vision.licences')}><p><a data-testid="scanner.food.productModelSource" href={visionModels.products.source} target="_blank" rel="noopener noreferrer">{t(visionSourceKey.products)}</a></p><p><a data-testid="scanner.food.dishModelSource" href={visionModels.dishes.source} target="_blank" rel="noopener noreferrer">{t(visionSourceKey.dishes)}</a></p></ExpansionItem>
 </section>
}
