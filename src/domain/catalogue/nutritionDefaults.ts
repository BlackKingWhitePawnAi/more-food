import type {Nutrition} from './types'
import {NUTRIENT_KEYS,type NutrientKey} from '../nutrition'
const known=(value:unknown):value is number=>typeof value==='number'&&Number.isFinite(value)&&value>=0

/** Reference-only display overlay. Actual draft values and provenance stay
 * separate; an explicit edit/clear is authoritative for this dialog. */
export function ingredientNutritionSuggestions(input:{actual:Readonly<Record<NutrientKey,string>>;basis:Nutrition['basis'];basisChosen:boolean;ingredient?:Nutrition;touched:ReadonlySet<NutrientKey>;blocked?:boolean}):{basis:Nutrition['basis'];inherited:Partial<Record<NutrientKey,string>>}{
  const {actual,basis,basisChosen,ingredient,touched,blocked}=input
  if(blocked||!ingredient||!NUTRIENT_KEYS.some(key=>known(ingredient[key])))return {basis,inherited:{}}
  const displayBasis=basisChosen||NUTRIENT_KEYS.some(key=>Boolean(actual[key].trim()))?basis:ingredient.basis
  const inherited:Partial<Record<NutrientKey,string>>={}
  if(displayBasis===ingredient.basis)for(const key of NUTRIENT_KEYS){
    if(!actual[key].trim()&&!touched.has(key)&&known(ingredient[key]))inherited[key]=String(ingredient[key])
  }
  return {basis:Object.keys(inherited).length?displayBasis:basis,inherited}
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
