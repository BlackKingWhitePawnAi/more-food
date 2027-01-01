import {createTranslator} from '../../i18n/translate'
const canonicalMessage=createTranslator('ru')
import type {Ingredient,Product,SourceKind,FieldSource} from '../catalogue/types'
import {isVoidedConsumption,isLocalDate,type ForecastMeal} from '../forecast'
import {NUTRIENT_KEYS,type NutrientKey,type NutritionTotals} from './index'

export interface CorrectionContext {
  productId:string
  ingredientId:string
  quantity:number
  unit:'g'|'ml'
  actualDate:string
}
export interface CorrectionEvidence {
  nutrient:NutrientKey
  source:'product'|'ingredient'
  sourceKind:SourceKind
  fieldSource?:FieldSource
  basis:'per100g'|'per100ml'
  valuePer100:number
}
export type AppliedCorrection=CorrectionEvidence&{at:string}
export interface ActualNutritionCorrection {
  context:CorrectionContext
  entries:AppliedCorrection[]
}
export type CorrectableMeal=ForecastMeal&{
  actualDate?:string
  snapshot:ForecastMeal['snapshot']&{perServing:NutritionTotals}
  actualNutritionCorrection?:ActualNutritionCorrection
}
export interface CorrectionPreview {
  context:CorrectionContext
  entries:CorrectionEvidence[]
  before:NutritionTotals
  after:NutritionTotals
  fingerprint:string
}
function exactObject(value:unknown,keys:readonly string[]):value is Record<string,unknown>{
  return typeof value==='object'&&value!==null&&!Array.isArray(value)&&Object.keys(value).every(key=>keys.includes(key))
}
function canonical(value:unknown):string{
  return JSON.stringify(value,(_key,v:unknown)=>typeof v==='object'&&v!==null&&!Array.isArray(v)?Object.fromEntries(Object.entries(v).sort(([a],[b])=>a<b?-1:a>b?1:0)):v)
}
function correctionContext(meal:CorrectableMeal):CorrectionContext|undefined{
  if(meal.status!=='cooked'||meal.cookServings!==0||meal.eatServings!==1||meal.snapshot.servings!==1||meal.snapshot.items.length!==1||
      (!meal.directProduct&&!meal.fromOutsideStock)||meal.restaurant||!meal.actualDate||!isLocalDate(meal.actualDate))return
  const item=meal.snapshot.items[0]!
  const {productId,ingredientId,normalizedQty:quantity,normalizedUnit:unit}=item
  if(!productId||!ingredientId||quantity===undefined||!Number.isSafeInteger(quantity)||quantity<=0||(unit!=='g'&&unit!=='ml'))return
  const d=meal.directProduct
  if(d&&(d.productId!==productId||d.ingredientId!==ingredientId||d.quantity!==quantity||d.unit!==unit))return
  return {productId,ingredientId,quantity,unit,actualDate:meal.actualDate}
}
const missing=(meal:CorrectableMeal,key:NutrientKey)=>{const n=meal.snapshot.perServing[key];return n.status==='unknown'&&n.known===0&&!n.estimated&&n.knownItems===0&&n.missingItems===1}
const basis=(context:CorrectionContext)=>context.unit==='g'?'per100g':'per100ml'
const contribution=(context:CorrectionContext,valuePer100:number)=>valuePer100*(context.quantity/100_000)
function total(context:CorrectionContext,entry:CorrectionEvidence):NutritionTotals[NutrientKey]{
  return {known:contribution(context,entry.valuePer100),status:'complete',estimated:entry.source==='ingredient',knownItems:1,missingItems:0}
}
const withoutTime=({at,...entry}:AppliedCorrection)=>{void at;return entry}
export function validateActualNutritionCorrection(meal:CorrectableMeal,input:unknown):ActualNutritionCorrection{
  const context=correctionContext(meal)
  if(!context||!exactObject(input,['context','entries'])||canonical(input.context)!==canonical(context)||!Array.isArray(input.entries)||input.entries.length<1||input.entries.length>4)throw new Error(canonicalMessage('nutrition.correction.invalid'))
  const entries:AppliedCorrection[]=[],seen=new Set<NutrientKey>()
  for(const raw of input.entries){
    if(!exactObject(raw,['nutrient','source','sourceKind','fieldSource','basis','valuePer100','at']))throw new Error(canonicalMessage('nutrition.correction.source'))
    const e=raw as unknown as AppliedCorrection
    if(!NUTRIENT_KEYS.includes(e.nutrient)||seen.has(e.nutrient)||!missing(meal,e.nutrient)||
      (e.source!=='product'&&e.source!=='ingredient')||!['seed','manual','label','off'].includes(e.sourceKind)||
      (e.fieldSource!==undefined&&(e.source!=='product'||!['manual','label','off'].includes(e.fieldSource)))||
      e.basis!==basis(context)||typeof e.valuePer100!=='number'||!Number.isFinite(e.valuePer100)||e.valuePer100<0||
      !Number.isFinite(contribution(context,e.valuePer100))||typeof e.at!=='string'||!Number.isFinite(Date.parse(e.at))||new Date(e.at).toISOString()!==e.at)
      throw new Error(canonicalMessage('nutrition.correction.data'))
    seen.add(e.nutrient);entries.push({...e})
  }
  return {context,entries}
}
export function effectiveActualNutrition(meal:CorrectableMeal):NutritionTotals{
  if(meal.status!=='cooked'||!meal.actualNutritionCorrection)return meal.snapshot.perServing
  const correction=validateActualNutritionCorrection(meal,meal.actualNutritionCorrection)
  const result={...meal.snapshot.perServing}
  for(const entry of correction.entries)result[entry.nutrient]=total(correction.context,entry)
  return result
}
export function canCorrectActualNutrition(meal:CorrectableMeal):boolean{
  return Boolean(!isVoidedConsumption(meal)&&correctionContext(meal)&&NUTRIENT_KEYS.some(key=>missing(meal,key)&&!meal.actualNutritionCorrection?.entries.some(e=>e.nutrient===key)))
}
export function previewActualNutritionCorrection(meal:CorrectableMeal,product:Product|undefined,ingredient:Ingredient|undefined):CorrectionPreview|undefined{
  if(isVoidedConsumption(meal))return
  const context=correctionContext(meal)
  if(!context||!product||!ingredient||product.id!==context.productId||product.ingredientId!==context.ingredientId||ingredient.id!==context.ingredientId||ingredient.baseUnit!==context.unit)return
  const before=effectiveActualNutrition(meal),after={...before},entries:CorrectionEvidence[]=[]
  for(const nutrient of NUTRIENT_KEYS){
    if(!missing(meal,nutrient)||before[nutrient].status!=='unknown')continue
    for(const source of ['product','ingredient'] as const){
      const nutrition=source==='product'?product.nutrition:ingredient.defaultNutrition,value=nutrition?.[nutrient]
      if(nutrition?.basis!==basis(context)||typeof value!=='number'||!Number.isFinite(value)||value<0||!Number.isFinite(contribution(context,value)))continue
      const fieldSource=source==='product'?product.fieldSources?.[nutrient]:undefined
      const entry:CorrectionEvidence={nutrient,source,sourceKind:source==='product'?product.source:ingredient.source,basis:nutrition.basis,valuePer100:value,...(fieldSource===undefined?{}:{fieldSource})}
      entries.push(entry);after[nutrient]=total(context,entry);break
    }
  }
  return {context,entries,before,after,fingerprint:canonical({mealId:meal.id,context,entries,before,original:meal.snapshot.perServing})}
}
/** Only previously confirmed identical evidence can be reapplied as a no-op. */
export function isAppliedCorrection(meal:CorrectableMeal,preview:CorrectionPreview):boolean{
  const applied=meal.actualNutritionCorrection
  return Boolean(applied&&preview.entries.length>0&&canonical(applied.context)===canonical(preview.context)&&preview.entries.every(entry=>applied.entries.some(e=>canonical(withoutTime(e))===canonical(entry))))
}
export function mergeActualNutritionCorrection(meal:CorrectableMeal,preview:CorrectionPreview,at:string):ActualNutritionCorrection{
  return validateActualNutritionCorrection(meal,{context:preview.context,entries:[...(meal.actualNutritionCorrection?.entries??[]),...preview.entries.map(entry=>({...entry,at}))]})
}
