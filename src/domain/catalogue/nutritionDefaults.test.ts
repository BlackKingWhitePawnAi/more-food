import {describe,it,expect} from 'vitest'
import {ingredientNutritionSuggestions,productNutritionDisplay,nutritionBasisHint} from './nutritionDefaults'
import type {Nutrition,Ingredient,Product} from './types'
import {calculateProductConsumption} from '../nutrition/product'
import type {NutrientKey} from '../nutrition'
const reference: Nutrition={basis:'per100ml',kcal:50,proteinG:3,fatG:0,carbsG:null}
const empty={kcal:'',proteinG:'',fatG:'',carbsG:''}
const input={actual:empty,basis:'per100g' as const,basisChosen:false,ingredient:reference,touched:new Set<NutrientKey>()}
describe('reference nutrition defaults for product fields',()=>{
 it('suggests only known values and an appropriate basis without fabricating a zero',()=>{
  expect(ingredientNutritionSuggestions(input)).toEqual({basis:'per100ml',inherited:{kcal:'50',proteinG:'3',fatG:'0'}})
  expect(ingredientNutritionSuggestions({...input,ingredient:undefined})).toEqual({basis:'per100g',inherited:{}})
 })
 it('preserves real source fields including zero, explicit clear, and chosen basis',()=>{
  expect(ingredientNutritionSuggestions({...input,basis:'per100ml',actual:{...empty,kcal:'0'},touched:new Set<NutrientKey>(['proteinG'])})).toEqual({basis:'per100ml',inherited:{fatG:'0'}})
  expect(ingredientNutritionSuggestions({...input,basisChosen:true})).toEqual({basis:'per100g',inherited:{}})
  expect(ingredientNutritionSuggestions({...input,touched:new Set<NutrientKey>(['kcal','proteinG','fatG','carbsG'])})).toEqual({basis:'per100ml',inherited:{}})
  expect(ingredientNutritionSuggestions({...input,actual:{...empty,proteinG:'12'}})).toEqual({basis:'per100g',inherited:{}})
 })
 it('keeps unconfirmed OFF separate from ingredient suggestions',()=>{
  expect(ingredientNutritionSuggestions({...input,blocked:true})).toEqual({basis:'per100g',inherited:{}})
 })
 it('defaults an empty liquid draft even without reference nutrition, preserves explicit or imported basis',()=>{
  const unknown={...input,ingredient:undefined,baseUnit:'ml' as const}
  expect(ingredientNutritionSuggestions(unknown)).toEqual({basis:'per100ml',inherited:{}})
  expect(ingredientNutritionSuggestions({...unknown,basisChosen:true})).toEqual({basis:'per100g',inherited:{}})
  expect(ingredientNutritionSuggestions({...unknown,actual:{...empty,kcal:'30'}})).toEqual({basis:'per100g',inherited:{}})
  expect(ingredientNutritionSuggestions({...unknown,baseUnit:'pcs'}).basis).toBe('per100g')
  expect(ingredientNutritionSuggestions({...input,baseUnit:'g'})).toEqual({basis:'per100g',inherited:{}})
 })
 it('warns only for missing real conversion; synthetic 450ml yields 135kcal on 100ml, not on 100g without density',()=>{
  const ingredient:Ingredient={id:'liquid',name:'Synthetic',nameNormalized:'synthetic',aliases:[],baseUnit:'ml',source:'manual'}
  const product:Product={id:'drink',ingredientId:'liquid',name:'Synthetic drink',source:'manual',purchaseMode:'packaged',packageQty:450000,packageUnit:'ml',updatedAt:'2026-12-28T12:00:00.000Z',nutrition:{basis:'per100ml',kcal:30,proteinG:0,fatG:0,carbsG:7.5}}
  expect(nutritionBasisHint('per100g',ingredient)).toContain('100 мл')
  expect(nutritionBasisHint('per100ml',ingredient)).toBeUndefined()
  expect(nutritionBasisHint('per100g',{...ingredient,densityGPerMl:1.03})).toBeUndefined()
  const good=calculateProductConsumption(product,ingredient,450000,'ml')
  expect(good).toMatchObject({ok:true,value:{perServing:{kcal:{known:135,status:'complete'},proteinG:{known:0,status:'complete'}}}})
  const mismatch=calculateProductConsumption({...product,nutrition:{...product.nutrition!,basis:'per100g'}},ingredient,450000,'ml')
  expect(mismatch).toMatchObject({ok:true,value:{perServing:{kcal:{known:0,status:'unknown'}}}})
 })
 it('card estimates fill only missing values and separate other basis',()=>{
  expect(productNutritionDisplay(undefined,reference)).toEqual({nutrition:reference,inherited:['kcal','proteinG','fatG']})
  const actual: Nutrition={basis:'per100ml',kcal:null,proteinG:0,fatG:null,carbsG:5}
  expect(productNutritionDisplay(actual,reference)).toEqual({nutrition:{...actual,kcal:50,fatG:0},inherited:['kcal','fatG']})
  const mismatch={...actual,basis:'per100g' as const}
  expect(productNutritionDisplay(mismatch,reference)).toEqual({nutrition:mismatch,inherited:[],alternate:{basis:'per100ml',kcal:50,proteinG:null,fatG:0,carbsG:null}})
 })
})
