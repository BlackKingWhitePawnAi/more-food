import { useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { trackAppOperation } from '../../app/updateGuard'
import type { ShareEnvelopeV1 } from '../../domain/sharing/schema'
import { calculateNutrition, NUTRIENT_KEYS, type NutritionTotals } from '../../domain/nutrition'
import type { ShareMatchChoices } from '../../infrastructure/sharing/matching'
import { type ShareRepository } from '../../infrastructure/sharing/repository'
import { Button, Card, ExpansionItem } from '../../ui/components'
import { useNotify } from '../../ui/notify'
import { displayDate, quantityText, fmt, useCurrentLocalDate } from '../planning/common'
import { sharing } from './ShareDialog'
import styles from './ShareDialog.module.css'
const labels={kcal:'Калории',proteinG:'Белки',fatG:'Жиры',carbsG:'Углеводы'} as const
function FrozenNutrition({totals}:{totals:NutritionTotals}){
  return <dl className={styles.metrics}>{NUTRIENT_KEYS.map(key=><div key={key}><dt>{labels[key]}</dt><dd>{totals[key].status==='unknown'?'Неизвестно':(totals[key].estimated?'≈ ':'')+fmt(totals[key].known)+(key==='kcal'?' ккал':' г')+(totals[key].status==='partial'?' + ?':'')}</dd></div>)}</dl>
}
export function SharePayloadPreview({envelope}:{envelope:ShareEnvelopeV1}){
  const today=useCurrentLocalDate()
  const ingredients=new Map(envelope.payload.ingredients.map(row=>[row.ref,row])),products=new Map(envelope.payload.products.map(row=>[row.ref,row]))
  if(envelope.kind==='recipe'){
    const recipe=envelope.payload.recipe,nutrition=calculateNutrition({servings:recipe.servings,items:recipe.items.map((item,i)=>({id:String(i),normalizedQty:item.normalizedQty,conversionFactors:item.conversionFactors,nutritionSources:item.nutritionSources})),cookedYield:recipe.cookedYield,ingredientIntents:recipe.ingredientIntents?.map(({itemIndex,...intent})=>({...intent,id:String(itemIndex),status:'resolved' as const}))})
    return <div className={styles.body}><h3>{recipe.title}</h3><p>{fmt(recipe.servings)} порц. · копия рецепта</p>{recipe.recipeOrigin&&<p>Адаптированная копия: {recipe.recipeOrigin.attribution} · {recipe.recipeOrigin.license}. Оценка из источника может отличаться от КБЖУ по выбранным продуктам.</p>}<ul>{recipe.items.map((row,i)=><li key={i}>{ingredients.get(row.ingredientRef)?.name}{row.productRef?' · '+products.get(row.productRef)?.name:''} · {quantityText(row.normalizedQty.milli,row.normalizedQty.unit)}{recipe.ingredientIntents?.find(intent=>intent.itemIndex===i)&&<small> · {recipe.ingredientIntents.find(intent=>intent.itemIndex===i)!.rawText}</small>}</li>)}</ul>
      {recipe.instructions&&<ExpansionItem heading={<>Приготовление</>}><p style={{whiteSpace:'pre-wrap'}}>{recipe.instructions}</p></ExpansionItem>}
      {nutrition.ok&&<><strong>КБЖУ на порцию</strong><FrozenNutrition totals={nutrition.value.perServing}/></>}
    </div>
  }
  if(envelope.kind==='cooked_batch')return <div className={styles.body}><h3>{envelope.payload.lots[0]?.snapshot.title}</h3><p>Всего {envelope.payload.lots.reduce((sum,row)=>sum+row.portions,0)} порц. готового блюда</p>{envelope.payload.lots.map((lot,i)=><div key={i} className={styles.preview}><strong>{lot.snapshot.title} · {lot.portions} порц.</strong><p>Приготовлено {displayDate(lot.cookedDate)} · {lot.expiresOn?'годен до '+displayDate(lot.expiresOn):'срок не указан'}</p>{lot.expiresOn&&lot.expiresOn<today&&<p role="status">Срок истёк. Эта партия не будет доступна для употребления.</p>}{lot.snapshot.recipeOrigin?<p>Источник снимка: {lot.snapshot.recipeOrigin.attribution} · {lot.snapshot.recipeOrigin.license}</p>:<small>Источник рецепта не указан в историческом снимке.</small>}<strong>КБЖУ на порцию при приготовлении</strong><FrozenNutrition totals={lot.snapshot.perServing}/></div>)}</div>
  const product=products.get(envelope.payload.productRef)!,ingredient=ingredients.get(product.ingredientRef)!
  return <div className={styles.body}><h3>{product.name}</h3>{product.brand&&<p>{product.brand}</p>}{product.gtin14&&<small>GTIN: {product.gtin14}</small>}
    <p>Всего {envelope.payload.lots.every(row=>row.units!==undefined)?envelope.payload.lots.reduce((sum,row)=>sum+(row.units??0),0)+' '+(product.purchaseMode==='packaged'?'уп.':'шт.')+' · ':''}{quantityText(envelope.payload.lots.reduce((sum,row)=>sum+row.quantity,0),ingredient.baseUnit)}</p>
    {product.nutrition?<><strong>КБЖУ на 100 {product.nutrition.basis==='per100g'?'г':'мл'}</strong><dl className={styles.metrics}>{NUTRIENT_KEYS.map(key=><div key={key}><dt>{labels[key]}</dt><dd>{product.nutrition![key]===null?'Неизвестно':fmt(product.nutrition![key]!) +(key==='kcal'?' ккал':' г')}</dd></div>)}</dl></>:<p>КБЖУ не указаны.</p>}
    {envelope.payload.lots.map((lot,i)=><div key={i} className={styles.preview}><strong>{quantityText(lot.quantity,ingredient.baseUnit)}</strong><p>Исходная покупка {displayDate(lot.purchasedOn)} · {lot.expiresOn?'годен до '+displayDate(lot.expiresOn):'срок не указан'}</p>{lot.expiresOn&&lot.expiresOn<today&&<p role="status">Срок истёк. Партия будет исключена из доступного запаса.</p>}</div>)}
  </div>
}
/** For embedding in the existing Smart Scanner result surface. Preview/read
 * never writes; only an explicit single action commits. */
export function ShareReceivePanel({envelope,onDone,onBusyChange,repository=sharing}:{envelope:ShareEnvelopeV1;onDone:(alreadyImported:boolean)=>void;onBusyChange?:(busy:boolean)=>void;repository?:ShareRepository}){
  const [choices,setChoices]=useState<ShareMatchChoices>({}),[busy,setBusy]=useState(false),[error,setError]=useState('')
  const lock=useRef(false),notify=useNotify()
  const data=useLiveQuery(async()=>{try{return {preview:await repository.previewIncoming(envelope,choices)}}catch(cause){return {error:cause instanceof Error?cause.message:'Не удалось проверить QR.'}}},[envelope,choices,repository])
  const local=useLiveQuery(async()=>({ingredients:await repository.db.ingredients.toArray(),products:await repository.db.products.toArray()}),[repository])
  const preview=data?.preview
  function choice(ref:string,value:string|{createSeparate:true}){
    const key=ref.startsWith('i')?'ingredients':'products'
    setChoices(previous=>({...previous,[key]:{...previous[key],[ref]:value}}));setError('')
  }
  async function save(){
    if(lock.current||preview?.status!=='ready')return
    lock.current=true;setBusy(true);onBusyChange?.(true);setError('')
    try{const result=await trackAppOperation(()=>repository.import(envelope,choices));notify(result.alreadyImported?'Уже добавлено.':envelope.kind==='recipe'?'Рецепт сохранён.':'Добавлено в запасы.','success');onDone(result.alreadyImported)}
    catch(cause){const message=cause instanceof Error?cause.message:'Не удалось импортировать передачу.';setError(message);notify(message,'error')}
    finally{lock.current=false;setBusy(false);onBusyChange?.(false)}
  }
  return <Card variant="outlined" aria-label="Передача MoreFood" className={styles.body}>
    <h2>Передача MoreFood</h2><p>Данные переданы другим пользователем. QR не подтверждает подлинность или пищевую безопасность. Нет автоматической записи по кадру.</p>
    <SharePayloadPreview envelope={envelope}/>
    {!data&&<p role="status">Проверяем локальный каталог…</p>}
    {data?.error&&<p role="alert">{data.error}</p>}
    {preview?.status==='own'&&<p role="alert">Нельзя импортировать собственный QR.</p>}
    {preview?.status==='idConflict'&&<p role="alert">Идентификатор уже использован с другими данными.</p>}
    {preview?.status==='alreadyImported'&&<p role="status">Уже добавлено</p>}
    {preview?.status==='catalogConflict'&&<section className={styles.preview} aria-label="Конфликт каталога">
      <h3>Конфликт каталога</h3><p>{preview.conflict.message} Существующие карточки не будут перезаписаны.</p>
      {preview.conflict.compatible.map(id=>{
        const row=local?.ingredients.find(item=>item.id===id)??local?.products.find(item=>item.id===id)
        return <Button key={id} variant="tonal" onClick={()=>choice(preview.conflict.ref,id)}>Использовать: {row?.name??'Совместимая карточка'}</Button>
      })}
      {preview.conflict.canCreateSeparate&&<Button variant="tonal" onClick={()=>choice(preview.conflict.ref,{createSeparate:true})}>Создать отдельную карточку{preview.conflict.ref.startsWith('p')?' (при конфликте GTIN — без локального штрихкода)':''}</Button>}
      {preview.conflict.ref.startsWith('p')&&<p>При конфликте GTIN исходный штрихкод останется в записи передачи; отдельная локальная карточка не перехватит существующий штрихкод.</p>}
    </section>}
    {error&&<p role="alert">{error}</p>}
    {preview?.status==='ready'&&<Button icon="check" disabled={busy} onClick={()=>void save()}>{busy?'Сохранение…':envelope.kind==='recipe'?'Сохранить рецепт':'Добавить в запасы'}</Button>}
  </Card>
}
