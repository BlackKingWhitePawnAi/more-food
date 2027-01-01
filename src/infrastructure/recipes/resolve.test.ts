import 'fake-indexeddb/auto'
import {expect,it} from 'vitest'
import {prepareCatalogueItem,previewCatalogueItem,resolveCatalogueRecipe} from './resolve'
import type {Ingredient,Product} from '../../domain/catalogue/types'
import type {RecipeDraft,RecipeItemDraft} from '../../domain/recipes'
import {recipeDomainMessage} from '../../features/recipes/recipeMessages'
import {createTranslator} from '../../i18n/translate'
import {renderMessage} from '../../i18n/message'

const row:RecipeItemDraft={id:'row',ingredientId:'',inputAmount:100,inputUnit:'g'}
const draft=(item:RecipeItemDraft):RecipeDraft=>({id:'recipe',title:'Test',servings:1,items:[item]})
const ingredient:Ingredient={id:'ingredient',name:'Original ingredient',nameNormalized:'original ingredient',baseUnit:'g',aliases:[],source:'manual'}
const unrelatedProduct:Product={id:'product',ingredientId:'different',name:'Original product',purchaseMode:'loose',packageUnit:'g',source:'manual',updatedAt:''}

it('preserves the exact typed missing-ingredient refusal through preview and full resolution; both locales remain specific',()=>{
 for(const result of [prepareCatalogueItem(row,[],[]),previewCatalogueItem(row,[],[]),resolveCatalogueRecipe(draft(row),[],[])]){
  expect(result.ok).toBe(false)
  if(result.ok)throw Error('Expected missing ingredient refusal')
  expect(result.error).toMatchObject({code:'INVALID_RECIPE',recipeReason:'chooseIngredient'})
  expect(renderMessage(createTranslator('ru'),recipeDomainMessage(result.error))).toBe('Выберите ингредиент из каталога.')
  expect(renderMessage(createTranslator('en'),recipeDomainMessage(result.error))).toBe('Choose an ingredient from the catalogue.')
 }
 const full=resolveCatalogueRecipe(draft(row),[],[])
 expect(full).toMatchObject({ok:false,error:{message:'Позиция 1: Выберите ингредиент из каталога.',recipeReason:'chooseIngredient'}})
})

it('keeps product lookup and relationship refusals distinct and preserves other typed quantity failures',()=>{
 const item={...row,ingredientId:ingredient.id,productId:'product'}
 expect(resolveCatalogueRecipe(draft(item),[ingredient],[])).toMatchObject({ok:false,error:{recipeReason:'missingProduct'}})
 expect(resolveCatalogueRecipe(draft(item),[ingredient],[unrelatedProduct])).toMatchObject({ok:false,error:{recipeReason:'productMismatch'}})
 const invalid={...row,ingredientId:ingredient.id,inputAmount:'not-a-quantity'}
 const preview=previewCatalogueItem(invalid,[ingredient],[]),complete=resolveCatalogueRecipe(draft(invalid),[ingredient],[])
 if(preview.ok||complete.ok)throw Error('Expected invalid amount refusal')
 expect(preview.error.quantityReason).toBeDefined()
 expect(complete.error.quantityReason).toBe(preview.error.quantityReason)
 expect(complete.error.recipeReason).toBeUndefined()
})
