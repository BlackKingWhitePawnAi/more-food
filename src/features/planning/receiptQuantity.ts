import type {Ingredient,Product} from '../../domain/catalogue/types'
import {convertQuantity} from '../../domain/quantities'

/** One configured package in the same base units as actual stock.
 * Unknown/loose products are not guessed; home stock is always entered explicitly. */
export function onePurchaseUnit(product:Product|undefined,ingredient:Ingredient|undefined):string{
  if(!product||!ingredient||product.ingredientId!==ingredient.id||product.purchaseMode!=='packaged'||!product.packageQty)return ''
  const result=convertQuantity({milli:product.packageQty,unit:product.packageUnit},ingredient.baseUnit,{densityGPerMl:ingredient.densityGPerMl,pieceWeightG:ingredient.pieceWeightG})
  return result.ok&&result.value.milli>0?String(result.value.milli/1000):''
}
