import type {Ingredient,Product} from '../../domain/catalogue/types'
import {isGenericIngredientProduct} from '../../domain/catalogue/genericProduct'
import type {BuiltInLocale} from '../locale'
import {createTranslator} from '../translate'
import {ingredientPresentation} from './ingredients'

/** Generated unbranded cards have stable identity and a strict pristine predicate.
 * An edited or ordinary product's stored name is user data and is never relabelled. */
export function productPresentation(product:Product,ingredient:Ingredient|undefined,locale:BuiltInLocale){
 const related=ingredient?ingredientPresentation(ingredient,locale):undefined
 const canonical=[product.name,product.brand??'',product.gtin14??'',...(related?.searchFields??[])]
 if(!ingredient||!isGenericIngredientProduct(product,ingredient))return {name:product.name,searchFields:canonical,generated:false}
 const name=createTranslator(locale)('scanEat.unbranded',{name:related!.name})
 return {name,generated:true,searchFields:[...canonical,name,createTranslator('en')('scanEat.unbranded',{name:ingredientPresentation(ingredient,'en').name}),createTranslator('ru')('scanEat.unbranded',{name:ingredientPresentation(ingredient,'ru').name})]}
}
