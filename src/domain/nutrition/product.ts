import type {Ingredient,Product} from '../catalogue/types'
import type {BaseUnit} from '../quantities'
import {calculateNutrition} from './index'

/** One real product quantity in the ingredient base unit. No assumed density
 * or portion, and missing fields retain ingredient fallback as an estimate. */
export function calculateProductConsumption(product:Product,ingredient:Ingredient,quantity:number,unit:BaseUnit){
  return calculateNutrition({servings:1,items:[{id:product.id,normalizedQty:{milli:quantity,unit},
    conversionFactors:{densityGPerMl:ingredient.densityGPerMl,pieceWeightG:ingredient.pieceWeightG},
    nutritionSources:{...(product.nutrition?{[product.source==='label'?'label':'product']:product.nutrition}:{}),
      ...(ingredient.defaultNutrition?{ingredient:ingredient.defaultNutrition}:{})}}]})
}
