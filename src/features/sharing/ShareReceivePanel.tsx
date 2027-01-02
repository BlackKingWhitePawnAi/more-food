import { useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { trackAppOperation } from '../../app/updateGuard'
import type { ShareEnvelopeV1 } from '../../domain/sharing/schema'
import { calculateNutrition, NUTRIENT_KEYS, type NutritionTotals } from '../../domain/nutrition'
import type { ShareMatchChoices } from '../../infrastructure/sharing/matching'
import { type ShareRepository } from '../../infrastructure/sharing/repository'
import { Button, Card, ExpansionItem } from '../../ui/components'
import { useNotify } from '../../ui/notify'
import { useCurrentLocalDate } from '../planning/common'
import { useLocale } from '../../i18n/react'
import {shareFailureMessage} from '../../i18n/shareFailure'
import { message, renderMessage, type MessageInput } from '../../i18n/message'
import { formatCivilDate, formatNumber } from '../../i18n/translate'
import { sharing } from './ShareDialog'
import styles from './ShareDialog.module.css'
const labels={kcal:'common.nutrient.kcal',proteinG:'common.nutrient.proteinG',fatG:'common.nutrient.fatG',carbsG:'common.nutrient.carbsG'} as const
function useSharePresentation(){
  const {locale,t}=useLocale()
  const displayDate=(date:string)=>formatCivilDate(locale,date,{weekday:'short',day:'numeric',month:'short'})
  const fmt=(value:number)=>formatNumber(locale,value,{maximumFractionDigits:3})
  const unitLabel=(unit:'g'|'ml'|'pcs')=>unit==='g'?t('common.unit.g'):unit==='ml'?t('common.unit.ml'):t('common.unit.pcs')
  const quantityText=(qty:number,unit:'g'|'ml'|'pcs')=>fmt(qty/1000)+' '+unitLabel(unit)
  const expires=(date:string|undefined)=>date?t('qr.expiry',{date:displayDate(date)}):t('qr.expiryUnknown')
  const nutrientValue=(key:typeof NUTRIENT_KEYS[number],value:number)=>fmt(value)+' '+(key==='kcal'?t('common.kcal'):t('common.unit.g'))
  return {t,displayDate,fmt,quantityText,expires,nutrientValue}
}
function FrozenNutrition({totals}:{totals:NutritionTotals}){
  const {t,nutrientValue}=useSharePresentation()
  return <dl className={styles.metrics}>{NUTRIENT_KEYS.map(key=><div key={key}><dt>{t(labels[key])}</dt><dd>{totals[key].status==='unknown'?t('recipe.nutrition.unknown'):(totals[key].estimated?'≈ ':'')+nutrientValue(key,totals[key].known)+(totals[key].status==='partial'?' + ?':'')}</dd></div>)}</dl>
}
export function SharePayloadPreview({envelope}:{envelope:ShareEnvelopeV1}){
  const today=useCurrentLocalDate(),{t,displayDate,fmt,quantityText,expires,nutrientValue}=useSharePresentation()
  const ingredients=new Map(envelope.payload.ingredients.map(row=>[row.ref,row])),products=new Map(envelope.payload.products.map(row=>[row.ref,row]))
  if(envelope.kind==='recipe'){
    const recipe=envelope.payload.recipe,nutrition=calculateNutrition({servings:recipe.servings,items:recipe.items.map((item,i)=>({id:String(i),normalizedQty:item.normalizedQty,conversionFactors:item.conversionFactors,nutritionSources:item.nutritionSources})),cookedYield:recipe.cookedYield,ingredientIntents:recipe.ingredientIntents?.map(({itemIndex,...intent})=>({...intent,id:String(itemIndex),status:'resolved' as const}))})
    return <div className={styles.body}><h3>{recipe.title}</h3><p>{t('qr.recipeCopy',{servings:fmt(recipe.servings)})}</p>{recipe.recipeOrigin&&<p>{t('qr.adaptedCopy',{attribution:recipe.recipeOrigin.attribution,license:recipe.recipeOrigin.license})}</p>}<ul>{recipe.items.map((row,i)=><li key={i}>{ingredients.get(row.ingredientRef)?.name}{row.productRef?' · '+products.get(row.productRef)?.name:''} · {quantityText(row.normalizedQty.milli,row.normalizedQty.unit)}{recipe.ingredientIntents?.find(intent=>intent.itemIndex===i)&&<small> · {recipe.ingredientIntents.find(intent=>intent.itemIndex===i)!.rawText}</small>}</li>)}</ul>
      {recipe.instructions&&<ExpansionItem data-testid="sharing.shareReceivePanel.instructions" heading={t('qr.instructions')}><p style={{whiteSpace:'pre-wrap'}}>{recipe.instructions}</p></ExpansionItem>}
      {nutrition.ok&&<><strong>{t('qr.nutritionServing')}</strong><FrozenNutrition totals={nutrition.value.perServing}/></>}
    </div>
  }
  if(envelope.kind==='cooked_batch')return <div className={styles.body}><h3>{envelope.payload.lots[0]?.snapshot.title}</h3><p>{t('qr.totalServings',{count:envelope.payload.lots.reduce((sum,row)=>sum+row.portions,0)})}</p>{envelope.payload.lots.map((lot,i)=><div key={i} className={styles.preview}><strong>{lot.snapshot.title} · {fmt(lot.portions)} {t('qr.servingShort')}</strong><p>{t('qr.cookedDate',{date:displayDate(lot.cookedDate),expiry:expires(lot.expiresOn)})}</p>{lot.expiresOn&&lot.expiresOn<today&&<p role="status">{t('qr.expiredCooked')}</p>}{lot.snapshot.recipeOrigin?<p>{t('qr.snapshotOrigin',{attribution:lot.snapshot.recipeOrigin.attribution,license:lot.snapshot.recipeOrigin.license})}</p>:<small>{t('qr.noSnapshotOrigin')}</small>}<strong>{t('qr.frozenNutrition')}</strong><FrozenNutrition totals={lot.snapshot.perServing}/></div>)}</div>
  const product=products.get(envelope.payload.productRef)!,ingredient=ingredients.get(product.ingredientRef)!
  return <div className={styles.body}><h3>{product.name}</h3>{product.brand&&<p>{product.brand}</p>}{product.gtin14&&<small>{t('qr.gtin',{gtin:product.gtin14})}</small>}
    <p>{t('qr.totalProduct',{quantity:(envelope.payload.lots.every(row=>row.units!==undefined)?fmt(envelope.payload.lots.reduce((sum,row)=>sum+(row.units??0),0))+' '+(product.purchaseMode==='packaged'?t('shopping.pack'):t('common.unit.pcs'))+' · ':'')+quantityText(envelope.payload.lots.reduce((sum,row)=>sum+row.quantity,0),ingredient.baseUnit)})}</p>
    {product.nutrition?<><strong>{t('qr.nutritionBasis',{unit:product.nutrition.basis==='per100g'?t('common.unit.g'):t('common.unit.ml')})}</strong><dl className={styles.metrics}>{NUTRIENT_KEYS.map(key=><div key={key}><dt>{t(labels[key])}</dt><dd>{product.nutrition![key]===null?t('recipe.nutrition.unknown'):nutrientValue(key,product.nutrition![key]!)}</dd></div>)}</dl></>:<p>{t('qr.noNutrition')}</p>}
    {envelope.payload.lots.map((lot,i)=><div key={i} className={styles.preview}><strong>{quantityText(lot.quantity,ingredient.baseUnit)}</strong><p>{t('qr.originalPurchase',{date:displayDate(lot.purchasedOn),expiry:expires(lot.expiresOn)})}</p>{lot.expiresOn&&lot.expiresOn<today&&<p role="status">{t('qr.expiredStock')}</p>}</div>)}
  </div>
}
/** For embedding in the existing Smart Scanner result surface. Preview/read
 * never writes; only an explicit single action commits. */
export function ShareReceivePanel({envelope,onDone,onBusyChange,repository=sharing}:{envelope:ShareEnvelopeV1;onDone:(alreadyImported:boolean)=>void;onBusyChange?:(busy:boolean)=>void;repository?:ShareRepository}){
  const [choices,setChoices]=useState<ShareMatchChoices>({}),[busy,setBusy]=useState(false),[error,setError]=useState<MessageInput>('')
  const lock=useRef(false),notify=useNotify(),{t}=useLocale()
  const data=useLiveQuery(async()=>{try{return {preview:await repository.previewIncoming(envelope,choices)}}catch(cause){return {error:shareFailureMessage(cause)??message('qr.checkFailed')}}},[envelope,choices,repository])
  const local=useLiveQuery(async()=>({ingredients:await repository.db.ingredients.toArray(),products:await repository.db.products.toArray()}),[repository])
  const preview=data?.preview
  function choice(ref:string,value:string|{createSeparate:true}){
    const key=ref.startsWith('i')?'ingredients':'products'
    setChoices(previous=>({...previous,[key]:{...previous[key],[ref]:value}}));setError('')
  }
  async function save(){
    if(lock.current||preview?.status!=='ready')return
    lock.current=true;setBusy(true);onBusyChange?.(true);setError('')
    try{const result=await trackAppOperation(()=>repository.import(envelope,choices));notify(result.alreadyImported?message('qr.alreadyNotice'):envelope.kind==='recipe'?message('qr.recipeSaved'):message('qr.stockAdded'),'success');onDone(result.alreadyImported)}
    catch(cause){const description=shareFailureMessage(cause)??message('qr.importFailed');setError(description);notify(description,'error')}
    finally{lock.current=false;setBusy(false);onBusyChange?.(false)}
  }
  return <Card variant="outlined" aria-label={t('qr.transferTitle')} className={styles.body}>
    <h2>{t('qr.transferTitle')}</h2><p>{t('qr.receivedPrivacy')}</p>
    <SharePayloadPreview envelope={envelope}/>
    {!data&&<p role="status">{t('qr.checkingCatalog')}</p>}
    {data?.error&&<p role="alert">{renderMessage(t,data.error)}</p>}
    {preview?.status==='own'&&<p role="alert">{t('qr.own')}</p>}
    {preview?.status==='idConflict'&&<p role="alert">{t('qr.idConflict')}</p>}
    {preview?.status==='alreadyImported'&&<p role="status">{t('qr.alreadyImported')}</p>}
    {preview?.status==='catalogConflict'&&<section className={styles.preview} aria-label={t('qr.catalogConflict')}>
      <h3>{t('qr.catalogConflict')}</h3><p>{renderMessage(t,shareFailureMessage(preview.conflict)??message('share.failure.raw.catalogueConflict'))} {t('qr.catalogPreserved')}</p>
      {preview.conflict.compatible.map(id=>{
        const row=local?.ingredients.find(item=>item.id===id)??local?.products.find(item=>item.id===id)
        return <Button data-testid="sharing.shareReceivePanel.compatibleCard" key={id} variant="tonal" onClick={()=>choice(preview.conflict.ref,id)}>{t('qr.useCard',{name:row?.name??t('qr.compatibleCard')})}</Button>
      })}
      {preview.conflict.canCreateSeparate&&<Button data-testid="sharing.shareReceivePanel.separateCard" variant="tonal" onClick={()=>choice(preview.conflict.ref,{createSeparate:true})}>{preview.conflict.ref.startsWith('p')?t('qr.separateProduct'):t('qr.separateCard')}</Button>}
      {preview.conflict.ref.startsWith('p')&&<p>{t('qr.barcodeConflict')}</p>}
    </section>}
    {error&&<p role="alert">{renderMessage(t,error)}</p>}
    {preview?.status==='ready'&&<Button data-testid="sharing.shareReceivePanel.addStock" icon="check" disabled={busy} onClick={()=>void save()}>{busy?t('qr.saving'):envelope.kind==='recipe'?t('qr.saveRecipe'):t('qr.addStock')}</Button>}
  </Card>
}
