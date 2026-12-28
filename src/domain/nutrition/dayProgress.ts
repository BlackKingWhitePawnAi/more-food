/** A selected civil day's actual consumption, using only frozen fact evidence. */
import {isVoidedRestaurantMeal} from '../forecast'
import {calculateConsumption,NUTRIENT_KEYS,type NutrientTotal,type NutritionTotals,type NutrientKey} from './index'
import {effectiveActualNutrition,type CorrectableMeal} from './actualCorrection'

/** No events is a genuine empty ration. An event with unknown nutrition is not zero. */
export function actualNutritionForDay(meals:readonly CorrectableMeal[],day:string):NutritionTotals|undefined {
  const actual=meals.filter(meal=>meal.status==='cooked'&&!isVoidedRestaurantMeal(meal)&&(meal.actualDate??meal.date)===day&&meal.eatServings>0)
  if(!actual.length)return Object.fromEntries(NUTRIENT_KEYS.map(key=>[key,{known:0,status:'complete',estimated:false,knownItems:0,missingItems:0}])) as NutritionTotals
  const result=calculateConsumption(actual.map(meal=>({perServing:effectiveActualNutrition(meal),consumedServings:meal.eatServings})))
  return result.ok?result.value:undefined
}

export interface DayNutrientProgress {
  actual:number|null
  target:number|null
  ratio:number|null
  /** Remaining/excess are exact only if all actual contributions are known. */
  difference:number|null
  over:boolean
  incomplete:boolean
  estimated:boolean
}
export function dayNutrientProgress(total:NutrientTotal|undefined,target:number|undefined):DayNutrientProgress {
  const actual=total?.status!=='unknown'&&typeof total?.known==='number'&&Number.isFinite(total.known)&&total.known>=0?total.known:null
  const validTarget=typeof target==='number'&&Number.isFinite(target)&&target>=0?target:null
  const positiveTarget=validTarget!==null&&validTarget>0
  const incomplete=total!==undefined&&total.status!=='complete'
  const difference=actual!==null&&positiveTarget&&!incomplete?validTarget-actual:null
  return {actual,target:validTarget,ratio:actual!==null&&positiveTarget?Math.min(1,Math.max(0,actual/validTarget)):null,
    difference,over:actual!==null&&validTarget!==null&&actual>validTarget,incomplete,estimated:Boolean(total?.estimated)}
}
export function progressForDay(totals:NutritionTotals|undefined,targets:Partial<Record<NutrientKey,number>>|undefined){
  return Object.fromEntries(NUTRIENT_KEYS.map(key=>[key,dayNutrientProgress(totals?.[key],targets?.[key])])) as Record<NutrientKey,DayNutrientProgress>
}
