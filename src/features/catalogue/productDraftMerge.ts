import type { BaseUnit, Nutrition, Product, ProductField, FieldSource } from '../../domain/catalogue/types'
import { displayGTIN, normalizeGTIN } from '../../domain/catalogue/validation'
import type { OffDraft } from '../../infrastructure/scanner/off'
import type { LabelReviewDraft } from '../label-ocr/LabelOcrDialog'

export const productNutrientKeys = ['kcal','proteinG','fatG','carbsG'] as const
export type ProductNutrient = typeof productNutrientKeys[number]
export type ProductFieldSource = FieldSource
export type ProductFieldSources = NonNullable<Product['fieldSources']>
export type ProductValues = Record<'name'|'brand'|'composition'|'qty'|'gtin'|'step'|'shelfLife'|ProductNutrient,string> & {
  unit:BaseUnit
  basis:Nutrition['basis']
}
export interface ProductDraftState { values:ProductValues; sources:ProductFieldSources }

export const fieldLabels:Record<ProductField,string> = {
  name:'Название',brand:'Бренд',package:'Фасовка',composition:'Состав',basis:'База КБЖУ',
  kcal:'ккал',proteinG:'Белки, г',fatG:'Жиры, г',carbsG:'Углеводы, г',
}
export const fieldSourceLabels:Record<ProductFieldSource,string> = {
  off:'Open Food Facts',label:'Этикетка',manual:'Введено вручную',
}
const text=(value:unknown)=>value===undefined||value===null?'':String(value)

export function initialProductState(initial?:Product,off?:OffDraft,label?:LabelReviewDraft,gtin='',unit:BaseUnit='g'):ProductDraftState {
  const source=off?'off':label?'label':'manual'
  const nutrition=initial?.nutrition??off?.nutrition??label?.nutrition
  const packageQty=initial?.packageQty??off?.packageQty
  const barcode=initial?.gtin14??off?.gtin14??gtin
  const values:ProductValues={
    name:initial?.name??off?.name??label?.name??'',brand:initial?.brand??off?.brand??label?.brand??'',
    composition:initial?.composition??off?.composition??label?.composition??'',
    qty:packageQty!==undefined?String(packageQty/1000):text(label?.net.value),
    unit:initial?.packageUnit??off?.packageUnit??label?.net.unit??unit,
    gtin:barcode?displayGTIN(barcode):'',step:initial?.purchaseStep!==undefined?String(initial.purchaseStep/1000):'',
    shelfLife:text(initial?.shelfLifeDays),basis:nutrition?.basis??'per100g',
    kcal:text(nutrition?.kcal),proteinG:text(nutrition?.proteinG),fatG:text(nutrition?.fatG),carbsG:text(nutrition?.carbsG),
  }
  // Existing rows may predate per-field tracking; never infer an individual
  // source from a row-level import origin after possible historical edits.
  if(initial)return {values,sources:{...initial.fieldSources}}
  const sources:ProductFieldSources={}
  for(const field of ['name','brand','composition',...productNutrientKeys] as const)if(values[field].trim())sources[field]=source
  if(values.qty.trim())sources.package=source
  if(productNutrientKeys.some(key=>values[key].trim()))sources.basis=source
  return {values,sources}
}
/** Unconfirmed OFF numbers are never part of the form by default. Explicit
 * basis verification can fill blank values, or replace the whole set only
 * after the user chooses to do so. Never mix different bases. */
export function applyUnconfirmedOffNutrition(
  state:ProductDraftState,candidate:NonNullable<OffDraft['unconfirmedNutrition']>,
  basis:Nutrition['basis'],replace=false,
):ProductDraftState|undefined {
  const hasCurrent=productNutrientKeys.some(key=>state.values[key].trim())
  if(hasCurrent&&state.values.basis!==basis&&!replace)return undefined
  const values={...state.values,basis}
  const sources={...state.sources}
  if(replace||!hasCurrent)sources.basis='manual'
  else sources.basis??='manual'
  for(const key of productNutrientKeys){
    if(!replace&&values[key].trim())continue
    const value=candidate[key]
    if(typeof value==='number'&&Number.isFinite(value)&&value>=0){
      values[key]=String(value);sources[key]='off'
    }else {values[key]='';delete sources[key]}
  }
  if(!productNutrientKeys.some(key=>values[key].trim()))delete sources.basis
  return {values,sources}
}
export interface LabelConflict {
  field:ProductField
  current:string
  proposed:string
  /** Entire coupled package/KBJU pair must switch together when basis differs. */
  apply:(state:ProductDraftState)=>ProductDraftState
}
const basisText=(basis:Nutrition['basis'])=>basis==='per100g'?'на 100 г':'на 100 мл'
const unitText=(unit:BaseUnit)=>unit==='g'?'г':unit==='ml'?'мл':'шт.'
const packageText=(qty:string,unit:BaseUnit)=>[qty,unitText(unit)].join(' ')
const nutritionText=(values:ProductValues)=>[basisText(values.basis),...productNutrientKeys.map(key=>fieldLabels[key]+': '+(values[key]||'неизвестно'))].join('; ')
const equals=(a:string,b:string)=>a.trim()===b.trim()
export function mergeLabel(state:ProductDraftState,label:LabelReviewDraft,mode:Product['purchaseMode'],unitChosen:boolean,basisChosen:boolean):{state:ProductDraftState;conflicts:LabelConflict[]} {
  let next={values:{...state.values},sources:{...state.sources}}
  const conflicts:LabelConflict[]=[]
  function scalar(field:'name'|'brand'|'composition'|ProductNutrient,proposed:string) {
    if(!proposed.trim())return
    const current=next.values[field]
    if(!current.trim()){next.values[field]=proposed;next.sources[field]='label'}
    else if(!equals(current,proposed))conflicts.push({field,current,proposed,apply:old=>({
      values:{...old.values,[field]:proposed},sources:{...old.sources,[field]:'label'},
    })})
  }
  scalar('name',label.name);scalar('brand',label.brand??'');scalar('composition',label.composition??'')
  const proposedQty=String(label.net.value),proposedUnit=label.net.unit
  if(mode==='packaged'){
    const apply=(old:ProductDraftState):ProductDraftState=>({values:{...old.values,qty:proposedQty,unit:proposedUnit},sources:{...old.sources,package:'label'}})
    if(!next.values.qty.trim()&&(!unitChosen||next.values.unit===proposedUnit))next=apply(next)
    else if(!equals(next.values.qty,proposedQty)||next.values.unit!==proposedUnit)conflicts.push({
      field:'package',current:packageText(next.values.qty||'не задано',next.values.unit),proposed:packageText(proposedQty,proposedUnit),apply,
    })
  }
  if(label.nutrition){
    const nutrition=label.nutrition
    const nutrientValues=Object.fromEntries(productNutrientKeys.map(key=>[key,text(nutrition[key])])) as Record<ProductNutrient,string>
    const hasCurrent=productNutrientKeys.some(key=>next.values[key].trim())
    if(next.values.basis!==nutrition.basis&&(hasCurrent||basisChosen)){
      const apply=(old:ProductDraftState):ProductDraftState=>{
        const sources={...old.sources,basis:'label'} as ProductFieldSources
        for(const key of productNutrientKeys){if(nutrientValues[key])sources[key]='label';else delete sources[key]}
        return {values:{...old.values,basis:nutrition.basis,...nutrientValues},sources}
      }
      conflicts.push({field:'basis',current:nutritionText(next.values),proposed:nutritionText({...next.values,basis:nutrition.basis,...nutrientValues}),apply})
    }else{
      if(!hasCurrent){next.values.basis=nutrition.basis;next.sources.basis='label'}
      for(const key of productNutrientKeys)scalar(key,nutrientValues[key])
    }
  }
  return {state:next,conflicts}
}

/** A backup can contain arbitrary URL strings; only expose validated OFF product links. */
export function safeOffProductLink(value?:string):string|undefined {
  try{
    const url=new URL(value??'')
    const match=/^\/product\/(\d{8}|\d{12}|\d{13}|\d{14})\/?$/.exec(url.pathname)
    if(url.origin==='https://world.openfoodfacts.org'&&!url.username&&!url.password&&!url.search&&!url.hash&&match){
      normalizeGTIN(match[1]!)
      return url.href
    }
  }catch{/* plain non-link attribution */}
  return undefined
}
