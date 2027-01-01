import {isActualConsumption,isVoidedConsumption} from '../../domain/forecast'
import {recipeCategoryLabels} from '../../domain/recipes'
import type {MealPlanRecord} from '../../infrastructure/planning/types'
import type {BuiltInLocale} from '../../i18n/locale'
import {createTranslator,formatNumber} from '../../i18n/translate'

export const mealConsumptionUnit=(meal:MealPlanRecord)=>meal.scannedConsumption?.unit??meal.directProduct?.unit??(meal.fromOutsideStock?meal.snapshot.items[0]?.normalizedUnit:meal.snapshot.restaurant?.portion?.unit)

function eatingSummary(meal:MealPlanRecord,locale:BuiltInLocale,omitStatus=false):string {
  const t=createTranslator(locale),unit=mealConsumptionUnit(meal)
  const label=t(isVoidedConsumption(meal)?'meal.cancelled':isActualConsumption(meal)?(unit==='ml'?'meal.drunk':'meal.eaten'):(unit==='ml'?'scanner.drink':'meal.eat'))
  const quantityText=(qty:number,unit:string)=>t('shopping.quantity',{quantity:formatNumber(locale,qty/1000,{maximumFractionDigits:3}),unit:unit==='g'?t('recipe.unit.g'):unit==='ml'?t('recipe.unit.ml'):unit==='pcs'?t('recipe.unit.pcs'):unit})
  let amount:string
  if(meal.scannedConsumption)amount=t('mealSummary.outside',{quantity:quantityText(meal.scannedConsumption.quantity,meal.scannedConsumption.unit)})
  else if(meal.fromOutsideStock){
    const item=meal.snapshot.items[0]
    const quantity=item?.normalizedQty!==undefined&&item.normalizedUnit!==undefined
      ?quantityText(item.normalizedQty,item.normalizedUnit):t('mealSummary.unknownQuantity')
    amount=t('mealSummary.outside',{quantity})
  }else amount=meal.directProduct?t('mealSummary.stock',{quantity:quantityText(meal.directProduct.quantity,meal.directProduct.unit)}):t('mealSummary.portions',{count:meal.eatServings})
  return omitStatus?amount:t('mealSummary.statusAmount',{status:label,amount})
}

/** The same status-dependent summary for active and skipped ration cards.
 * Confirmed legacy cooking can include actual eaten portions; new cook-only
 * events have zero eaten portions and never imply consumption of their batch. */
export function mealSummary(meal:MealPlanRecord,locale:BuiltInLocale='ru'):string {
  const t=createTranslator(locale),parts:string[]=[]
  if(meal.slot)parts.push(meal.slot)
  if(meal.cookServings>0){
    parts.push(t(meal.status==='cooked'?'mealSummary.cooked':'mealSummary.cook',{count:meal.cookServings}))
    if(isActualConsumption(meal)||isVoidedConsumption(meal))parts.push(eatingSummary(meal,locale))
  }else parts.push(eatingSummary(meal,locale))
  return parts.join(' · ')
}

/** Compact card metadata accompanies the status badge. Do not repeat its
 * past-tense label; a confirmed combined cooking record still needs the
 * separate actual eaten amount. No amount or date is reconstructed. */
export function mealCardMetadata(meal:MealPlanRecord,locale:BuiltInLocale='ru'):string{
  const t=createTranslator(locale),parts:string[]=[]
  const category=meal.snapshot.category
  if(category)parts.push(t(`recipe.category.${category}`))
  // Preserve the original free-text slot and historical category dedup rule.
  if(meal.slot&&(!category||meal.slot!==recipeCategoryLabels[category]))parts.push(meal.slot)
  if(meal.cookServings>0){
    parts.push(t(meal.status==='cooked'?'mealSummary.portions':'mealSummary.planCooking',{count:meal.cookServings}))
    if(isActualConsumption(meal)||isVoidedConsumption(meal))parts.push(eatingSummary(meal,locale))
  }else parts.push(eatingSummary(meal,locale,meal.status==='cooked'))
  if(meal.snapshot.restaurant)parts.push(t('mealSummary.venue',{name:meal.snapshot.restaurant.venueName}))
  return parts.join(' · ')
}
