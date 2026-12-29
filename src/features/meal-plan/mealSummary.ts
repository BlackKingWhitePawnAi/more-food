import {isActualConsumption,isVoidedRestaurantMeal} from '../../domain/forecast'
import type {MealPlanRecord} from '../../infrastructure/planning/types'
import {consumptionAction,consumptionPast} from '../planning/consumptionLabels'
import {fmt,quantityText} from '../planning/common'

export const mealConsumptionUnit=(meal:MealPlanRecord)=>meal.scannedConsumption?.unit??meal.directProduct?.unit??(meal.fromOutsideStock?meal.snapshot.items[0]?.normalizedUnit:meal.snapshot.restaurant?.portion?.unit)

function eatingSummary(meal:MealPlanRecord):string {
  const unit=mealConsumptionUnit(meal)
  const label=isVoidedRestaurantMeal(meal)?'Отменено':isActualConsumption(meal)?consumptionPast(unit):consumptionAction(unit)
  if(meal.scannedConsumption)return label+': '+quantityText(meal.scannedConsumption.quantity,meal.scannedConsumption.unit)+' · вне запасов'
  if(meal.fromOutsideStock){
    const item=meal.snapshot.items[0]
    const amount=item?.normalizedQty!==undefined&&item.normalizedUnit!==undefined
      ?quantityText(item.normalizedQty,item.normalizedUnit):'количество неизвестно'
    return label+': '+amount+' · вне запасов'
  }
  return meal.directProduct?label+': '+quantityText(meal.directProduct.quantity,meal.directProduct.unit)+' · товар из запасов':label+': '+fmt(meal.eatServings)+' порц.'
}

/** The same status-dependent summary for active and skipped ration cards.
 * Confirmed legacy cooking can include actual eaten portions; new cook-only
 * events have zero eaten portions and never imply consumption of their batch. */
export function mealSummary(meal:MealPlanRecord):string {
  const parts:string[]=[]
  if(meal.slot)parts.push(meal.slot)
  if(meal.cookServings>0){
    parts.push((meal.status==='cooked'?'Приготовлено: ':'Приготовить: ')+fmt(meal.cookServings))
    if(isActualConsumption(meal))parts.push(eatingSummary(meal))
  }else parts.push(eatingSummary(meal))
  return parts.join(' · ')
}
