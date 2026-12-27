import {describe,expect,it} from 'vitest'
import type {Ingredient,Product} from '../../domain/catalogue/types'
import {onePurchaseUnit} from './receiptQuantity'
const ingredient:Ingredient={id:'i',name:'Товар',nameNormalized:'товар',aliases:[],baseUnit:'g',source:'manual'}
const product:Product={id:'p',ingredientId:'i',name:'Милка',packageQty:90000,packageUnit:'g',purchaseMode:'packaged',updatedAt:'2026-12-27T00:00:00Z',source:'manual'}
describe('one actual purchase unit default',()=>{
 it('uses configured 90 g, 1000 ml and one piece',()=>{
   expect(onePurchaseUnit(product,ingredient)).toBe('90')
   expect(onePurchaseUnit({...product,packageQty:1000000,packageUnit:'ml'},{...ingredient,baseUnit:'ml'})).toBe('1000')
   expect(onePurchaseUnit({...product,packageQty:1000,packageUnit:'pcs'},{...ingredient,baseUnit:'pcs'})).toBe('1')
 })
 it('uses explicit density/piece weight for fixed point conversion',()=>{
   expect(onePurchaseUnit({...product,packageQty:1000000,packageUnit:'ml'},{...ingredient,densityGPerMl:.92})).toBe('920')
   expect(onePurchaseUnit({...product,packageQty:2000,packageUnit:'pcs'},{...ingredient,pieceWeightG:35.5})).toBe('71')
 })
 it('never guesses loose, absent or incompatible package amounts',()=>{
   expect(onePurchaseUnit({...product,purchaseMode:'loose',packageQty:undefined},ingredient)).toBe('')
   expect(onePurchaseUnit({...product,packageQty:undefined},ingredient)).toBe('')
   expect(onePurchaseUnit({...product,packageUnit:'ml'},ingredient)).toBe('')
   expect(onePurchaseUnit(product,{...ingredient,id:'another'})).toBe('')
   expect(onePurchaseUnit(undefined,ingredient)).toBe('')
 })
})
