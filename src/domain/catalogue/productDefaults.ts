import type {Ingredient,Product} from './types'
import {convertQuantity,normalizeQuantity,type BaseUnit,type InputUnit} from '../quantities'
import {addDays,isLocalDate} from '../forecast'

/** One configured package in the linked ingredient's canonical base unit.
 * Reuse the same fixed-point conversion as recipes and stock; never guess. */
export function onePackageBaseAmount(product:Product|undefined,ingredient:Ingredient|undefined):string{
  if(!product||!ingredient||product.ingredientId!==ingredient.id||product.purchaseMode!=='packaged'||!product.packageQty)return ''
  const result=convertQuantity({milli:product.packageQty,unit:product.packageUnit},ingredient.baseUnit,{densityGPerMl:ingredient.densityGPerMl,pieceWeightG:ingredient.pieceWeightG})
  return result.ok&&result.value.milli>0?String(result.value.milli/1000):''
}

/** Inclusive shelf life: both legacy zero and one mean same-day. A proposal
 * is not the printed expiration date; missing/overflow stays unknown. */
export function estimatedPurchaseExpiry(date:string,product:Product|undefined):string{
  const days=product?.shelfLifeDays
  if(days===undefined||!Number.isSafeInteger(days)||days<0||!isLocalDate(date))return ''
  try{return addDays(date,Math.max(1,days)-1)}catch{return ''}
}

/** An undefined quantity is automatic. Explicit edits (including clearing)
 * survive a compatible or first selection; incompatible base units reset. */
export function purchaseQuantityAfterSelection(override:string|undefined,previous:BaseUnit|undefined,next:BaseUnit|undefined):string|undefined{
  return previous!==undefined&&next!==undefined&&previous!==next?undefined:override
}

/** Test the unit, not the validity of a user's partially typed amount. Do
 * not reinterpret a quantity in a different ingredient base unit. */
export function canRetainRecipeUnit(unit:InputUnit,previous:BaseUnit|undefined,next:Ingredient|undefined,product?:Product):boolean{
  if(!next||previous!==undefined&&previous!==next.baseUnit)return false
  const packageBasis=product?.ingredientId===next.id&&product.purchaseMode==='packaged'&&product.packageQty
    ?{productId:product.id,quantity:{milli:product.packageQty,unit:product.packageUnit}}:undefined
  return normalizeQuantity({amount:'1',unit},{baseUnit:next.baseUnit,densityGPerMl:next.densityGPerMl,pieceWeightG:next.pieceWeightG,packageBasis}).ok
}
