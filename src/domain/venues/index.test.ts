import {createTranslator} from '../../i18n/translate'
import {renderMessage} from '../../i18n/message'
import {describe,it,expect} from 'vitest'
import type {Ingredient} from '../catalogue/types'
import {calculateRestaurantNutrition,resolveRestaurantItem,validateRestaurantItem,validateRestaurantDraft,validateVenueDraft,VenueValidationError,menuIdentity,matchMenuNutrition,type RestaurantRecipeDraft} from './index'
const ingredient=(id:string,kcal:number,proteinG:number,fatG:number,carbsG:number):Ingredient=>({id,name:id,nameNormalized:id,aliases:[],baseUnit:'g',source:'manual',preferredProductId:'never-use',defaultNutrition:{basis:'per100g',kcal,proteinG,fatG,carbsG}})
const fixtures=[[ingredient('курица',165,31,3.6,0),100000],[ingredient('рис',130,2.7,.3,28),120000],[ingredient('овощи',20,1,.2,4),65000],[ingredient('масло',900,0,100,0),15000]] as const
const items=fixtures.map(([i,milli])=>resolveRestaurantItem({id:i.id,ingredientId:i.id,ingredientName:i.name,amount:{milli,unit:'g'},ingredientSource:'printed',amountSource:'estimated'},i))
const draft:RestaurantRecipeDraft={id:'r',sourceKind:'restaurant',venueId:'v',title:'Боул',servings:1,compositionReviewed:true,items:[],portion:{milli:300000,unit:'g'}}
describe('restaurant domain',()=>{
 it('exact example and estimated status, no SKU',()=>{
  const result=calculateRestaurantNutrition({...draft,items})
  expect(result.perServing.kcal).toMatchObject({known:469,status:'complete',estimated:true})
  expect(result.perServing.proteinG.known).toBeCloseTo(34.89)
  expect(result.perServing.fatG.known).toBeCloseTo(19.09)
  expect(result.perServing.carbsG.known).toBeCloseTo(36.2)
  expect(items.every(i=>!Object.hasOwn(i,'productId'))).toBe(true)
 })
 it('unreviewed and unresolved components preserve partial subtotal and unknowns',()=>{
  const row=resolveRestaurantItem({id:'unknown',ingredientName:'соус',amount:null,ingredientSource:'printed',amountSource:'unknown'})
  expect(calculateRestaurantNutrition({...draft,items:[...items,row],compositionReviewed:false}).perServing.kcal).toMatchObject({known:469,status:'partial',missingItems:2})
  expect(calculateRestaurantNutrition({...draft,items:[],compositionReviewed:false}).perServing.kcal.status).toBe('unknown')
 })
 it('printed compatible basis, manual zero and null override',()=>{
  const menuNutrition={basis:'per100g' as const,source:'printed' as const,kcal:100,proteinG:null,fatG:0,carbsG:null}
  const result=calculateRestaurantNutrition({...draft,items,menuNutrition,nutritionOverrides:{proteinG:0,carbsG:null}})
  expect(result.perServing.kcal.known).toBe(300);expect(result.perServing.proteinG.known).toBe(0);expect(result.perServing.carbsG.status).toBe('unknown')
  expect(calculateRestaurantNutrition({...draft,items:[],compositionReviewed:false,portion:{milli:300000,unit:'ml'},menuNutrition}).perServing.kcal.status).toBe('unknown')
 })
 it('joint thresholds apply to one complete dish and incomplete/estimated only-menu remain unknown',()=>{
  const complete=calculateRestaurantNutrition({...draft,items})
  expect(matchMenuNutrition(complete,{maxKcal:500,minProteinG:25})).toBe('match')
  expect(matchMenuNutrition(complete,{maxKcal:400,minProteinG:25})).toBe('no-match')
  expect(matchMenuNutrition(complete,{maxKcal:500,onlyMenu:true})).toBe('unknown')
  expect(matchMenuNutrition(calculateRestaurantNutrition({...draft,items,compositionReviewed:false}),{maxKcal:500})).toBe('unknown')
 })
 it('strict malformed data and no fabricated quantities',()=>{
  expect(()=>validateRestaurantDraft(draft)).toThrow()
  expect(()=>validateRestaurantItem({...items[0]!,normalizedQty:{milli:1,unit:'g'}})).toThrow()
  expect(()=>validateRestaurantItem({...items[0]!,productId:'sku'} as never)).toThrow()
  expect(menuIdentity({...draft,title:' БОУЛ '})).toBe(menuIdentity(draft))
  expect(()=>validateVenueDraft({id:'v',name:'Кафе',kind:'cafe',source:'manual',favorite:false,lat:NaN,lng:0})).toThrow()
 })
})

it('keeps validation stable and provides a typed translated explanation',()=>{
 try{validateVenueDraft({id:'v',name:'',kind:'cafe',source:'manual',favorite:false,lat:0,lng:0});throw new Error('expected refusal')}catch(error){
  expect(error).toBeInstanceOf(VenueValidationError)
  expect(error).toMatchObject({name:'ValidationError',message:'Название: некорректный текст.'})
  expect(renderMessage(createTranslator('en'),(error as VenueValidationError).description)).toBe('Name: invalid text.')
 }
})
