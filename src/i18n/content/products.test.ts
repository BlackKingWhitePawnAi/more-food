import {describe,expect,it} from 'vitest'
import {expandedStarterIngredients} from '../../infrastructure/catalogue/seed-v2'
import {genericIngredientProductId} from '../../domain/catalogue/genericProduct'
import {searchProducts} from '../../domain/catalogue/search'
import type {Product} from '../../domain/catalogue/types'
import {productPresentation} from './products'

describe('generated unbranded product display only',()=>{
 it('projects strict pristine generated identities and never changes original or edited products',()=>{
  const ingredient=expandedStarterIngredients().find(row=>row.id==='seed:buckwheat-dry')!
  const product:Product={id:genericIngredientProductId(ingredient.id),ingredientId:ingredient.id,name:ingredient.name+' · Без марки',purchaseMode:'loose',packageUnit:ingredient.baseUnit,source:'manual',updatedAt:'2027-01-01T00:00:00.000Z'}
  const before=structuredClone(product)
  const presentation=productPresentation(product,ingredient,'en')
  expect(presentation.name).toContain('Dry buckwheat groats')
  expect(presentation.name).not.toMatch(/\p{Script=Cyrillic}/u)
  expect(productPresentation(product,ingredient,'ru').name).toBe(product.name)
  expect(searchProducts([product],[ingredient],'Dry buckwheat',(p,i)=>productPresentation(p,i,'en'),'en')[0]).toBe(product)
  expect(searchProducts([product],[ingredient],'Без марки',(p,i)=>productPresentation(p,i,'en'),'en')[0]).toBe(product)
  expect(product).toEqual(before)
  for(const edited of [{...product,name:'Мой товар'},{...product,brand:'My brand'},{...product,id:'ordinary'}])expect(productPresentation(edited,ingredient,'en').name).toBe(edited.name)
 })
})
