import type {Ingredient,Product} from './types'

export const genericIngredientProductId=(ingredientId:string)=>'generic-ingredient:'+ingredientId
const allowed=new Set(['id','ingredientId','name','purchaseMode','packageUnit','source','updatedAt'])
/** A reserved ID may have been edited into a branded SKU. Do not assume that
 * an arbitrary catalogue product, or even an edited reserved ID, is generic. */
export function isGenericIngredientProduct(product:Product,ingredient:Ingredient){
 return product.id===genericIngredientProductId(ingredient.id)&&product.ingredientId===ingredient.id&&
  product.packageUnit===ingredient.baseUnit&&product.source==='manual'&&product.purchaseMode==='loose'&&
  product.name===ingredient.name+' · Без марки'&&Object.keys(product).every(key=>allowed.has(key))
}
