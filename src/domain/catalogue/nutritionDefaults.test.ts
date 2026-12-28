import {describe,it,expect} from 'vitest'
import {ingredientNutritionSuggestions,productNutritionDisplay} from './nutritionDefaults'
import type {Nutrition} from './types'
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
 it('card estimates fill only missing values and separate other basis',()=>{
  expect(productNutritionDisplay(undefined,reference)).toEqual({nutrition:reference,inherited:['kcal','proteinG','fatG']})
  const actual: Nutrition={basis:'per100ml',kcal:null,proteinG:0,fatG:null,carbsG:5}
  expect(productNutritionDisplay(actual,reference)).toEqual({nutrition:{...actual,kcal:50,fatG:0},inherited:['kcal','fatG']})
  const mismatch={...actual,basis:'per100g' as const}
  expect(productNutritionDisplay(mismatch,reference)).toEqual({nutrition:mismatch,inherited:[],alternate:{basis:'per100ml',kcal:50,proteinG:null,fatG:0,carbsG:null}})
 })
})
