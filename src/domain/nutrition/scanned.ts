import {createTranslator} from '../../i18n/translate'
import {DomainValidationError} from '../validationError'
import {normalizeGTIN} from '../catalogue/validation'
import type {Nutrition} from '../catalogue/types'
import type {DomainError} from '../quantities/result'
import {calculateNutrition} from './index'

/** A directly consumed barcode item is not a catalogue ingredient or stock lot. */
export interface ScannedConsumption {
  gtin14:string
  name:string
  quantity:number
  unit:'g'|'ml'
  nutrition:Nutrition
  source:'off'|'manual'
}
export class ScannedConsumptionError extends DomainValidationError {
  constructor(message:string,readonly domain?:DomainError){super(message)}
}
export function scannedConsumptionSnapshot(input:ScannedConsumption){
  if(!input.name.trim()||input.name.length>300||normalizeGTIN(input.gtin14)!==input.gtin14||
    !Number.isSafeInteger(input.quantity)||input.quantity<=0||!['g','ml'].includes(input.unit)||
    !['off','manual'].includes(input.source)||input.nutrition.basis!==(input.unit==='g'?'per100g':'per100ml')||
    [input.nutrition.kcal,input.nutrition.proteinG,input.nutrition.fatG,input.nutrition.carbsG].some(n=>n!==null&&(!Number.isFinite(n)||n<0)))throw new ScannedConsumptionError(createTranslator('ru')('recipeIntegration.scanNutrition'))
  const result=calculateNutrition({servings:1,items:[{id:input.gtin14,normalizedQty:{milli:input.quantity,unit:input.unit},nutritionSources:{product:input.nutrition}}]})
  if(!result.ok)throw new ScannedConsumptionError(result.error.message,result.error)
  return {title:input.name.trim(),servings:1,items:[],perServing:result.value.perServing}
}
