import {isActualConsumption,isVoidedConsumption} from '../../domain/forecast'
import {recipeCategoryLabels} from '../../domain/recipes'
import type {MealPlanRecord} from '../../infrastructure/planning/types'
import {consumptionAction,consumptionPast} from '../planning/consumptionLabels'
import {fmt,quantityText} from '../planning/common'

export const mealConsumptionUnit=(meal:MealPlanRecord)=>meal.scannedConsumption?.unit??meal.directProduct?.unit??(meal.fromOutsideStock?meal.snapshot.items[0]?.normalizedUnit:meal.snapshot.restaurant?.portion?.unit)

function eatingSummary(meal:MealPlanRecord,omitStatus=false):string {
  const unit=mealConsumptionUnit(meal)
  const label=isVoidedConsumption(meal)?'Отменено':isActualConsumption(meal)?consumptionPast(unit):consumptionAction(unit)
  const prefix=omitStatus?'':label+': '
  if(meal.scannedConsumption)return prefix+quantityText(meal.scannedConsumption.quantity,meal.scannedConsumption.unit)+' · вне запасов'
  if(meal.fromOutsideStock){
    const item=meal.snapshot.items[0]
    const amount=item?.normalizedQty!==undefined&&item.normalizedUnit!==undefined
      ?quantityText(item.normalizedQty,item.normalizedUnit):'количество неизвестно'
    return prefix+amount+' · вне запасов'
  }
  return meal.directProduct?prefix+quantityText(meal.directProduct.quantity,meal.directProduct.unit)+' · товар из запасов':prefix+fmt(meal.eatServings)+' порц.'
}

/** The same status-dependent summary for active and skipped ration cards.
 * Confirmed legacy cooking can include actual eaten portions; new cook-only
 * events have zero eaten portions and never imply consumption of their batch. */
export function mealSummary(meal:MealPlanRecord):string {
  const parts:string[]=[]
  if(meal.slot)parts.push(meal.slot)
  if(meal.cookServings>0){
    parts.push((meal.status==='cooked'?'Приготовлено: ':'Приготовить: ')+fmt(meal.cookServings))
    if(isActualConsumption(meal)||isVoidedConsumption(meal))parts.push(eatingSummary(meal))
  }else parts.push(eatingSummary(meal))
  return parts.join(' · ')
}


 /** Compact card metadata accompanies the status badge. Do not repeat its
  * past-tense label; a confirmed combined cooking record still needs the
  * separate actual eaten amount. No amount or date is reconstructed. */
export function mealCardMetadata(meal:MealPlanRecord):string{
  const parts:string[]=[]
  const category=meal.snapshot.category?recipeCategoryLabels[meal.snapshot.category]:undefined
  if(category)parts.push(category)
  if(meal.slot&&meal.slot!==category)parts.push(meal.slot)
  if(meal.cookServings>0){
    parts.push((meal.status==='cooked'?'':'Приготовить: ')+fmt(meal.cookServings)+' порц.')
    if(isActualConsumption(meal)||isVoidedConsumption(meal))parts.push(eatingSummary(meal))
  }else parts.push(eatingSummary(meal,meal.status==='cooked'))
  if(meal.snapshot.restaurant)parts.push('Ресторан · '+meal.snapshot.restaurant.venueName)
  return parts.join(' · ')
}
