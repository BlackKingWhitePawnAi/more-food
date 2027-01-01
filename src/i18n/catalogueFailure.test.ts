import {describe,expect,it} from 'vitest'
import {normalizeGTIN,validateIngredient,CatalogueError} from '../domain/catalogue/validation'
import {normalizeQuantity,convertQuantity} from '../domain/quantities'
import {catalogueFailureField,catalogueFailureMessage} from './catalogueFailure'
import {quantityFailureMessage} from './quantityFailure'
import {createTranslator} from './translate'
import {renderMessage} from './message'

describe('catalogue and quantity stable validation presentation',()=>{
 it('retains the legacy diagnostic and validates its field independently of locale',()=>{
  try{normalizeGTIN('123');throw Error('expected refusal')}
  catch(error){
   expect(error).toBeInstanceOf(CatalogueError)
   expect((error as Error).message).toBe('Введите корректный GTIN из 8, 12, 13 или 14 цифр.')
   const described=catalogueFailureMessage(error)
   expect(described?.key).toBe('catalogue.failure.gtinLength')
   expect(catalogueFailureField(error)).toBe('gtin')
   expect(renderMessage(createTranslator('en'),described!)).toBe('Enter a valid GTIN of 8, 12, 13 or 14 digits.')
   expect(renderMessage(createTranslator('ru'),described!)).toBe((error as Error).message)
  }
  expect(()=>validateIngredient({id:'ingredient',name:'',baseUnit:'g',aliases:[],source:'manual'})).toThrow('введите название')
  expect(catalogueFailureMessage(new Error('private data'))).toBeUndefined()
 })
 it('separates missing density and item weight without changing arithmetic or old message',()=>{
  const density=convertQuantity({milli:1000,unit:'ml'},'g')
  const weight=convertQuantity({milli:1000,unit:'pcs'},'g')
  if(density.ok||weight.ok)throw Error('expected refusal')
  expect(density.error.code).toBe('MISSING_CONVERSION')
  expect(weight.error.code).toBe(density.error.code)
  expect(density.error.message).toBe('Не задан коэффициент: плотность (г/мл)')
  expect(renderMessage(createTranslator('ru'),quantityFailureMessage(density.error)!)).toBe(density.error.message)
  expect(renderMessage(createTranslator('en'),quantityFailureMessage(density.error)!)).toContain('density')
  expect(renderMessage(createTranslator('en'),quantityFailureMessage(weight.error)!)).toContain('weight')
  expect(normalizeQuantity({amount:'1/2',unit:'kg'},{baseUnit:'g'})).toEqual({ok:true,value:{milli:500000,unit:'g'}})
 })
})
