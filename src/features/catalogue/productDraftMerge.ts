import type { BaseUnit, Ingredient, Nutrition, Product, ProductField, FieldSource, Provenance } from '../../domain/catalogue/types'
import { canConvertUnit, displayGTIN, hasValidOffFieldProvenance, normalizeGTIN } from '../../domain/catalogue/validation'
import type { OffDraft } from '../../infrastructure/scanner/off'
import type { LabelReviewDraft } from '../label-ocr/LabelOcrDialog'
import { createTranslator } from '../../i18n/translate'
import { message, renderMessage, type MessageDescriptor } from '../../i18n/message'
import type { Translate } from '../../i18n/types'

export const productNutrientKeys = ['kcal','proteinG','fatG','carbsG'] as const
export type ProductNutrient = typeof productNutrientKeys[number]
export type ProductFieldSource = FieldSource
export type ProductFieldSources = NonNullable<Product['fieldSources']>
export type ProductValues = Record<'name'|'brand'|'composition'|'qty'|'gtin'|'step'|'shelfLife'|ProductNutrient,string> & {
  unit:BaseUnit
  basis:Nutrition['basis']
}
export interface ProductDraftState { values:ProductValues; sources:ProductFieldSources }

// Compatibility text for legacy consumers, derived from the same catalogue
// as the localized conflict presentation below.
const legacyRu=createTranslator('ru')
export const fieldLabels:Record<ProductField,string> = {
  name:legacyRu('catalogue.name'),brand:legacyRu('catalogue.brand'),package:legacyRu('catalogue.packageField'),
  composition:legacyRu('catalogue.composition'),basis:legacyRu('catalogue.basisField'),
  kcal:legacyRu('catalogue.metric.kcal'),proteinG:legacyRu('recipe.nutrition.proteinG'),fatG:legacyRu('recipe.nutrition.fatG'),carbsG:legacyRu('recipe.nutrition.carbsG'),
}
export const fieldSourceLabels:Record<ProductFieldSource,string> = {
  off:'Open Food Facts',label:legacyRu('catalogue.label'),manual:legacyRu('catalogue.manualField'),
}
const text=(value:unknown)=>value===undefined||value===null?'':String(value)
const reviewedSource = (label: LabelReviewDraft, field: ProductField): FieldSource =>
  label.manualFields?.includes(field) ? 'manual' : 'label'

export function initialProductState(initial?:Product,off?:OffDraft,label?:LabelReviewDraft,gtin='',unit:BaseUnit='g'):ProductDraftState {
  const source=off?'off':label?'label':'manual'
  const nutrition=initial?.nutrition??off?.nutrition??label?.nutrition
  const packageQty=initial?.packageQty??off?.packageQty
  const barcode=initial?.gtin14??off?.gtin14??gtin
  const values:ProductValues={
    name:initial?.name??off?.name??label?.name??'',brand:initial?.brand??off?.brand??label?.brand??'',
    composition:initial?.composition??off?.composition??label?.composition??'',
    qty:packageQty!==undefined?String(packageQty/1000):text(label?.net?.value),
    unit:initial?.packageUnit??off?.packageUnit??label?.net?.unit??unit,
    gtin:barcode?displayGTIN(barcode):'',step:initial?.purchaseStep!==undefined?String(initial.purchaseStep/1000):'',
    shelfLife:text(initial?.shelfLifeDays),basis:nutrition?.basis??'per100g',
    kcal:text(nutrition?.kcal),proteinG:text(nutrition?.proteinG),fatG:text(nutrition?.fatG),carbsG:text(nutrition?.carbsG),
  }
  // Existing rows may predate per-field tracking; never infer an individual
  // source from a row-level import origin after possible historical edits.
  if(initial)return {values,sources:{...initial.fieldSources}}
  const sources:ProductFieldSources={}
  const sourceFor = (field: ProductField) => label && !off ? reviewedSource(label, field) : source
  for(const field of ['name','brand','composition',...productNutrientKeys] as const)if(values[field].trim())sources[field]=sourceFor(field)
  if(values.qty.trim())sources.package=sourceFor('package')
  if(productNutrientKeys.some(key=>values[key].trim()))sources.basis=sourceFor('basis')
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
  /** Typed presentation snapshots; the previous strings remain Russian compatibility text. */
  currentValue:ConflictValue
  proposedValue:ConflictValue
  /** OFF choices are tied to the barcode of the completed lookup. */
  source?:'off'
  expectedGtin14?:string
  /** Entire coupled package/KBJU pair must switch together when basis differs. */
  apply:(state:ProductDraftState)=>ProductDraftState
}
type ConflictValue=string
  |{kind:'package';qty:string;unit:BaseUnit}
  |({kind:'nutrition';preparation?:LabelReviewDraft['nutritionPreparation']}&Pick<ProductValues,'basis'|ProductNutrient>)
const packageValue=(qty:string,unit:BaseUnit):ConflictValue=>({kind:'package',qty,unit})
const nutritionValue=(values:ProductValues,preparation?:LabelReviewDraft['nutritionPreparation']):ConflictValue=>({
  kind:'nutrition',basis:values.basis,kcal:values.kcal,proteinG:values.proteinG,fatG:values.fatG,carbsG:values.carbsG,preparation,
})
function renderConflictSnapshot(t:Translate,value:ConflictValue):string{
  if(typeof value==='string')return value
  if(value.kind==='package')return t('catalogue.merge.packageValue',{
    quantity:value.qty||t('catalogue.merge.notSpecified'),unit:t(`recipe.unit.${value.unit}`),
  })
  const params={
    basis:value.basis==='per100g'?t('catalogue.merge.per100g'):t('catalogue.merge.per100ml'),
    kcal:value.kcal||t('catalogue.merge.unknown'),proteinG:value.proteinG||t('catalogue.merge.unknown'),
    fatG:value.fatG||t('catalogue.merge.unknown'),carbsG:value.carbsG||t('catalogue.merge.unknown'),
  }
  return t(value.preparation==='dry'?'catalogue.merge.nutritionDry':value.preparation==='prepared'?'catalogue.merge.nutritionPrepared':'catalogue.merge.nutrition',params)
}
export function renderConflictValue(t:Translate,conflict:LabelConflict,side:'current'|'proposed'):string{
  return renderConflictSnapshot(t,side==='current'?conflict.currentValue:conflict.proposedValue)
}
function conflictValues(currentValue:ConflictValue,proposedValue:ConflictValue){
  return {current:renderConflictSnapshot(legacyRu,currentValue),proposed:renderConflictSnapshot(legacyRu,proposedValue),currentValue,proposedValue}
}
const equals=(a:string,b:string)=>a.trim()===b.trim()
export function mergeLabel(state:ProductDraftState,label:LabelReviewDraft,mode:Product['purchaseMode'],unitChosen:boolean,basisChosen:boolean):{state:ProductDraftState;conflicts:LabelConflict[]} {
  let next={values:{...state.values},sources:{...state.sources}}
  const conflicts:LabelConflict[]=[]
  function scalar(field:'name'|'brand'|'composition'|ProductNutrient,proposed:string) {
    if(!proposed.trim())return
    const current=next.values[field]
    const source=reviewedSource(label,field)
    if(!current.trim()){next.values[field]=proposed;next.sources[field]=source}
    else if(!equals(current,proposed))conflicts.push({field,...conflictValues(current,proposed),apply:old=>({
      values:{...old.values,[field]:proposed},sources:{...old.sources,[field]:source},
    })})
  }
  scalar('name',label.name);scalar('brand',label.brand??'');scalar('composition',label.composition??'')
  if(mode==='packaged'&&label.net){
    const proposedQty=String(label.net.value),proposedUnit=label.net.unit
    const apply=(old:ProductDraftState):ProductDraftState=>({values:{...old.values,qty:proposedQty,unit:proposedUnit},sources:{...old.sources,package:reviewedSource(label,'package')}})
    if(!next.values.qty.trim()&&(!unitChosen||next.values.unit===proposedUnit))next=apply(next)
    else if(!equals(next.values.qty,proposedQty)||next.values.unit!==proposedUnit)conflicts.push({
      field:'package',...conflictValues(packageValue(next.values.qty,next.values.unit),packageValue(proposedQty,proposedUnit)),apply,
    })
  }
  if(label.nutrition){
    const nutrition=label.nutrition
    const nutrientValues=Object.fromEntries(productNutrientKeys.map(key=>[key,text(nutrition[key])])) as Record<ProductNutrient,string>
    const hasCurrent=productNutrientKeys.some(key=>next.values[key].trim())
    if((next.values.basis!==nutrition.basis&&(hasCurrent||basisChosen))||(hasCurrent&&label.nutritionPreparation)){
      const apply=(old:ProductDraftState):ProductDraftState=>{
        const sources={...old.sources,basis:reviewedSource(label,'basis')}
        for(const key of productNutrientKeys){if(nutrientValues[key])sources[key]=reviewedSource(label,key);else delete sources[key]}
        return {values:{...old.values,basis:nutrition.basis,...nutrientValues},sources}
      }
      conflicts.push({field:'basis',...conflictValues(nutritionValue(next.values),nutritionValue({...next.values,basis:nutrition.basis,...nutrientValues},label.nutritionPreparation)),apply})
    }else{
      if(!hasCurrent){next.values.basis=nutrition.basis;next.sources.basis=reviewedSource(label,'basis')}
      for(const key of productNutrientKeys)scalar(key,nutrientValues[key])
    }
  }
  return {state:next,conflicts}
}

export interface OffDraftMergeOptions {
  requestedGtin:string
  mode:Product['purchaseMode']
  unitChosen:boolean
  basisChosen:boolean
  ingredient?:Ingredient
  priorOffProvenance?:Provenance
}
export type OffDraftMergeResult={
  ok:true
  state:ProductDraftState
  conflicts:LabelConflict[]
  provenance:OffDraft['provenance']
  warnings:string[]
  warningMessages:MessageDescriptor[]
  unconfirmedNutrition?:OffDraft['unconfirmedNutrition']
}|{ok:false;reason:string;reasonMessage:MessageDescriptor}
function rejected(reasonMessage:MessageDescriptor):OffDraftMergeResult{
  return {ok:false,reason:renderMessage(legacyRu,reasonMessage),reasonMessage}
}

const sameNumber=(a:string,b:string):boolean=>{
  if(!a.trim()||!b.trim())return false
  const x=Number(a.replace(',','.')),y=Number(b.replace(',','.'))
  return Number.isFinite(x)&&x>=0&&Number.isFinite(y)&&y>=0&&x===y
}
const knownNumber=(value:unknown):value is number=>typeof value==='number'&&Number.isFinite(value)&&value>=0
const gtinOf=(value:string):string|undefined=>{try{return normalizeGTIN(value)}catch{return undefined}}

/** Merge a reviewed OFF lookup into an *existing* unsaved product form, not
 * a new form. Only the matching GTIN may supply fields; a late response or
 * deferred choice after the barcode changed cannot alter the draft. The
 * caller owns request generations, ingredient selection, file/photo state
 * and the final explicit save. */
export function mergeOffDraft(state:ProductDraftState,off:OffDraft,options:OffDraftMergeOptions):OffDraftMergeResult{
  const expected=gtinOf(options.requestedGtin)
  if(!expected||gtinOf(state.values.gtin)!==expected||off.gtin14!==expected||
     !hasValidOffFieldProvenance(off.provenance)||gtinOf(off.provenance.sourceId)!==expected){
    return rejected(message('catalogue.merge.barcodeMismatch'))
  }
  // Existing OFF-sourced fields can share only one historical product link.
  // Never give values from a different prior GTIN the new lookup's origin.
  if(Object.values(state.sources).includes('off')&&(!options.priorOffProvenance||
      !hasValidOffFieldProvenance(options.priorOffProvenance)||
      gtinOf(options.priorOffProvenance.sourceId??'')!==expected)){
    return rejected(message('catalogue.merge.priorBarcode'))
  }

  const next:ProductDraftState={values:{...state.values},sources:{...state.sources}}
  const conflicts:LabelConflict[]=[],warningMessages:MessageDescriptor[]=[]
  function offer(field:ProductField,current:ConflictValue,proposed:ConflictValue,apply:(old:ProductDraftState)=>ProductDraftState){
    conflicts.push({field,...conflictValues(current,proposed),source:'off',expectedGtin14:expected,
      apply:old=>gtinOf(old.values.gtin)===expected?apply(old):old})
  }
  function scalar(field:'name'|'brand'|'composition'|ProductNutrient,proposed:string,requiredBasis?:Nutrition['basis']){
    if(!proposed.trim())return
    const current=next.values[field]
    const same=requiredBasis?sameNumber(current,proposed):equals(current,proposed)
    if(!current.trim()){
      next.values[field]=proposed;next.sources[field]='off'
    }else if(!same){
      offer(field,current,proposed,old=>{
        if(requiredBasis&&old.values.basis!==requiredBasis)return old
        return {values:{...old.values,[field]:proposed},sources:{...old.sources,[field]:'off'}}
      })
    }
  }
  scalar('name',off.name??'')
  scalar('brand',off.brand??'')
  scalar('composition',off.composition??'')

  if(off.packageQty!==undefined||off.packageUnit!==undefined){
    const unit=off.packageUnit,qty=off.packageQty
    if(options.mode==='loose'){
      warningMessages.push(message('catalogue.merge.loosePackage'))
    }else if(!Number.isSafeInteger(qty)||qty===undefined||qty<=0||(unit!=='g'&&unit!=='ml')){
      warningMessages.push(message('catalogue.merge.checkPackage'))
    }else if(options.ingredient&&!canConvertUnit(unit,options.ingredient.baseUnit,options.ingredient)){
      warningMessages.push(message('catalogue.merge.incompatiblePackage'))
    }else{
      const proposedQty=String(qty/1000)
      const apply=(old:ProductDraftState):ProductDraftState=>({
        values:{...old.values,qty:proposedQty,unit},sources:{...old.sources,package:'off'},
      })
      if(!next.values.qty.trim()&&(!options.unitChosen||next.values.unit===unit)){
        next.values.qty=proposedQty;next.values.unit=unit;next.sources.package='off'
      }else if(!sameNumber(next.values.qty,proposedQty)||next.values.unit!==unit){
        offer('package',packageValue(next.values.qty,next.values.unit),packageValue(proposedQty,unit),apply)
      }
    }
  }

  const nutrition=off.nutrition
  if(nutrition&&(nutrition.basis==='per100g'||nutrition.basis==='per100ml')){
    const nutrientValues=Object.fromEntries(productNutrientKeys.map(key=>[key,knownNumber(nutrition[key])?String(nutrition[key]):''])) as Record<ProductNutrient,string>
    if(productNutrientKeys.some(key=>nutrientValues[key])){
      const hasCurrent=productNutrientKeys.some(key=>next.values[key].trim())
      if(next.values.basis!==nutrition.basis&&(hasCurrent||options.basisChosen)){
        // Different bases cannot be mixed; only explicit whole-set replacement
        // clears old values whose equivalents are not known in the new set.
        const apply=(old:ProductDraftState):ProductDraftState=>{
          const sources:ProductFieldSources={...old.sources,basis:'off'}
          for(const key of productNutrientKeys){if(nutrientValues[key])sources[key]='off';else delete sources[key]}
          return {values:{...old.values,basis:nutrition.basis,...nutrientValues},sources}
        }
        offer('basis',nutritionValue(next.values),nutritionValue({...next.values,basis:nutrition.basis,...nutrientValues}),apply)
      }else{
        if(!hasCurrent&&!options.basisChosen){next.values.basis=nutrition.basis;next.sources.basis='off'}
        // A pre-existing, equal explicitly chosen basis keeps its origin.
        for(const key of productNutrientKeys)scalar(key,nutrientValues[key],nutrition.basis)
      }
    }
  }
  // An unconfirmed legacy candidate has no reference basis. It is separate
  // from the form until the user's existing explicit basis-review flow.
  const candidate=!nutrition&&off.unconfirmedNutrition?Object.fromEntries(
    productNutrientKeys.map(key=>[key,knownNumber(off.unconfirmedNutrition?.[key])?off.unconfirmedNutrition![key]:null]),
  ) as NonNullable<OffDraft['unconfirmedNutrition']>:undefined
  return {ok:true,state:next,conflicts,provenance:{...off.provenance},warnings:warningMessages.map(item=>renderMessage(legacyRu,item)),warningMessages,
    ...(candidate&&productNutrientKeys.some(key=>candidate[key]!==null)?{unconfirmedNutrition:candidate}:{})}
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
