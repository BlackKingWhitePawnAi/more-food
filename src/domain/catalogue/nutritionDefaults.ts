import {quantityInUnit} from '../quantities'
import type {Nutrition,BaseUnit,Ingredient} from './types'
import {NUTRIENT_KEYS,type NutrientKey} from '../nutrition'
const known=(value:unknown):value is number=>typeof value==='number'&&Number.isFinite(value)&&value>=0

/** Reference-only display overlay. Actual draft values and provenance stay
 * separate; an explicit edit/clear is authoritative for this dialog. */
export function ingredientNutritionSuggestions(input:{actual:Readonly<Record<NutrientKey,string>>;basis:Nutrition['basis'];basisChosen:boolean;ingredient?:Nutrition;touched:ReadonlySet<NutrientKey>;blocked?:boolean;baseUnit?:BaseUnit}):{basis:Nutrition['basis'];inherited:Partial<Record<NutrientKey,string>>}{
  const {actual,basis,basisChosen,ingredient,touched,blocked,baseUnit}=input
  const hasReference=ingredient&&NUTRIENT_KEYS.some(key=>known(ingredient[key]))
  const displayBasis=basisChosen||NUTRIENT_KEYS.some(key=>Boolean(actual[key].trim()))?basis:
    baseUnit==='ml'?'per100ml':baseUnit==='g'?'per100g':!blocked&&hasReference?ingredient.basis:basis
  if(blocked||!ingredient||!hasReference)return {basis:displayBasis,inherited:{}}
  const inherited:Partial<Record<NutrientKey,string>>={}
  if(displayBasis===ingredient.basis)for(const key of NUTRIENT_KEYS){
    if(!actual[key].trim()&&!touched.has(key)&&known(ingredient[key]))inherited[key]=String(ingredient[key])
  }
  return {basis:displayBasis,inherited}
}

/** Card presentation, never a persisted Product nutrition value. Different
 * bases remain separate: no numbers from 100 ml are displayed as 100 g. */
export function productNutritionDisplay(actual: Nutrition|undefined,reference: Nutrition|undefined):{nutrition?:Nutrition;inherited:readonly NutrientKey[];alternate?:Nutrition}{
  const hasActual=actual&&NUTRIENT_KEYS.some(key=>known(actual[key]))
  if(!hasActual){
    const inherited=reference?NUTRIENT_KEYS.filter(key=>known(reference[key])):[]
    return inherited.length?{nutrition:reference,inherited}:{nutrition:actual,inherited:[]}
  }
  const missing=NUTRIENT_KEYS.filter(key=>!known(actual[key])&&known(reference?.[key]))
  if(!reference||!missing.length)return {nutrition:actual,inherited:[]}
  if(actual.basis!==reference.basis){
    const alternate={basis:reference.basis,kcal:null,proteinG:null,fatG:null,carbsG:null} as Nutrition
    for(const key of missing)alternate[key]=reference[key]
    return {nutrition:actual,inherited:[],alternate}
  }
  const nutrition={...actual}
  for(const key of missing)nutrition[key]=reference[key]
  return {nutrition,inherited:missing}
}

/** A mismatch alone does not invalidate a source; warn only when the
 * actual consumption unit cannot be converted with known coefficients. */
const nutritionBasisHintText={
  ml:'Для расчёта в мл укажите КБЖУ на 100 мл или подтверждённую плотность.',
  g:'Для расчёта в г укажите КБЖУ на 100 г или подтверждённую плотность.',
} as const
export type NutritionBasisHintCode=keyof typeof nutritionBasisHintText|'pcsWeight'|'pcsDensity'
export function nutritionBasisHintCode(basis:Nutrition['basis'],ingredient:Ingredient|undefined):NutritionBasisHintCode|undefined{
  if(!ingredient)return undefined
  const unit=ingredient.baseUnit,target=basis==='per100g'?'g':'ml'
  if(quantityInUnit({milli:1000,unit},target,{densityGPerMl:ingredient.densityGPerMl,pieceWeightG:ingredient.pieceWeightG}).ok)return undefined
  if(unit==='ml')return 'ml'
  if(unit==='g')return 'g'
  return target==='ml'?'pcsDensity':'pcsWeight'
}
export function nutritionBasisHint(basis:Nutrition['basis'],ingredient:Ingredient|undefined):string|undefined{
  const code=nutritionBasisHintCode(basis,ingredient)
  if(code===undefined)return undefined
  if(code==='pcsWeight'||code==='pcsDensity')return 'Для расчёта в штуках укажите подтверждённый вес штуки'+(code==='pcsDensity'?' и плотность.':'.')
  return nutritionBasisHintText[code]
}
