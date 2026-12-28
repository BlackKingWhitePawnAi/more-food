import {describe,it,expect} from 'vitest'
import type {Ingredient,Product} from './types'
import {canRetainRecipeUnit,estimatedPurchaseExpiry,onePackageBaseAmount,purchaseQuantityAfterSelection,convertPurchaseAmountMode} from './productDefaults'
const ingredient:Ingredient={id:'i',name:'Тест',nameNormalized:'тест',aliases:[],baseUnit:'g',source:'manual'}
const product:Product={id:'p',ingredientId:'i',name:'Тест',packageQty:500000,packageUnit:'g',purchaseMode:'packaged',source:'manual',updatedAt:'2026-01-01T00:00:00Z'}
describe('product form defaults',()=>{
 it('uses identical exact conversion, never invents a missing coefficient or loose amount',()=>{
  expect(onePackageBaseAmount(product,ingredient)).toBe('500')
  expect(onePackageBaseAmount({...product,packageQty:1000000,packageUnit:'ml'},{...ingredient,densityGPerMl:.92})).toBe('920')
  expect(onePackageBaseAmount({...product,packageUnit:'ml'},ingredient)).toBe('')
  expect(onePackageBaseAmount({...product,purchaseMode:'loose',packageQty:undefined},ingredient)).toBe('')
 })
 it('uses inclusive civil dates, unknown and overflow stay blank',()=>{
  for(const days of [0,1])expect(estimatedPurchaseExpiry('2028-02-29',{...product,shelfLifeDays:days})).toBe('2028-02-29')
  expect(estimatedPurchaseExpiry('2028-02-28',{...product,shelfLifeDays:3})).toBe('2028-03-01')
  expect(estimatedPurchaseExpiry('2026-12-31',{...product,shelfLifeDays:2})).toBe('2027-01-01')
  for(const days of [undefined,-1,1.5,Infinity,Number.MAX_SAFE_INTEGER])expect(estimatedPurchaseExpiry('2026-01-01',{...product,shelfLifeDays:days})).toBe('')
  expect(estimatedPurchaseExpiry('2026-02-30',{...product,shelfLifeDays:2})).toBe('')
  expect(estimatedPurchaseExpiry('',product)).toBe('')
 })
 it('preserves explicit initial/edited/cleared quantity when units match, resets incompatible',()=>{
  for(const value of [undefined,'180',''])expect(purchaseQuantityAfterSelection(value,'g','g')).toBe(value)
  expect(purchaseQuantityAfterSelection('125',undefined,'ml')).toBe('125')
  expect(purchaseQuantityAfterSelection('180','g','ml')).toBeUndefined()
 })
 it('converts exact fixed package/base overrides and preserves explicit clear',()=>{
  expect(convertPurchaseAmountMode('1000','base','package',product,ingredient)).toBe('2')
  expect(convertPurchaseAmountMode('2','package','base',product,ingredient)).toBe('1000')
  expect(convertPurchaseAmountMode('125','base','package',product,ingredient)).toBeNull()
  expect(convertPurchaseAmountMode('1.5','package','base',product,ingredient)).toBeNull()
  expect(convertPurchaseAmountMode('','base','package',product,ingredient)).toBe('')
 })
 it('compatible recipe units require actual conversion and same established base',()=>{
  expect(canRetainRecipeUnit('kg','g',ingredient,product)).toBe(true)
  expect(canRetainRecipeUnit('g',undefined,ingredient,product)).toBe(true)
  expect(canRetainRecipeUnit('ml','g',ingredient,product)).toBe(false)
  expect(canRetainRecipeUnit('ml','g',{...ingredient,densityGPerMl:.92},product)).toBe(true)
  expect(canRetainRecipeUnit('g','g',{...ingredient,baseUnit:'ml',densityGPerMl:.92},product)).toBe(false)
  expect(canRetainRecipeUnit('package','g',ingredient,product)).toBe(true)
  expect(canRetainRecipeUnit('percent','g',ingredient,{...product,purchaseMode:'loose',packageQty:undefined})).toBe(false)
 })
})
