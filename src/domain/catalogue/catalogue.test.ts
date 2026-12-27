import { describe, expect, it } from 'vitest'
import { canConvertUnit, normalizeGTIN, normalizeSearch, toMilliQuantity, validateIngredient, validateProduct, validateFieldSources } from './validation'
import { searchIngredients, searchProducts } from './search'
import type { ProductDraft } from './types'
import { starterIngredients } from '../../infrastructure/catalogue/seed'

const ingredient = validateIngredient({id:'i', name:'Гречневая крупа', aliases:['гречка','ГРЕЧКА','', '  ядрица  '], baseUnit:'g', source:'manual'})
const productDraft: ProductDraft = {id:'p', ingredientId:'i', name:'Гречка', brand:'Тестовый бренд', source:'manual', purchaseMode:'packaged', packageQty:800000, packageUnit:'g'}
const now = '2026-12-27T00:00:00.000Z'

describe('catalogue pure domain', () => {
  it.each([
    ['96385074','00000096385074'], ['036000291452','00036000291452'], ['4006381333931','04006381333931'],
    ['04006381333931','04006381333931'], ['10012345678902','10012345678902'],
  ])('normalizes valid GTIN %s', (code, expected) => { expect(normalizeGTIN(code)).toBe(expected) })
  it.each(['4006381333932','123','123456789012345','GTIN 036000291452','00000000','400638133393l','40 06381333931'])('rejects invalid barcode %s', code => {
    expect(() => normalizeGTIN(code)).toThrow()
  })
  it('normalizes Russian aliases and spacing without conflating flour', () => {
    expect(normalizeSearch('  СВЁКЛА-сырая ')).toBe('свекла сырая')
    expect(ingredient.aliases).toEqual(['ГРЕЧКА','ядрица'])
    const seeds = starterIngredients()
    expect(searchIngredients(seeds,'гречка').map(x=>x.id)).toEqual(['seed:buckwheat-dry'])
    expect(searchIngredients(seeds,'ядрица').map(x=>x.id)).toEqual(['seed:buckwheat-dry'])
    expect(searchIngredients(seeds,'гречневая мука').map(x=>x.id)).toEqual(['seed:buckwheat-flour'])
    expect(searchIngredients(seeds,'свекла').map(x=>x.id)).toEqual(['seed:beetroot'])
    expect(new Set(seeds.map(x=>x.id)).size).toBe(seeds.length)
    expect(seeds.every(x=>x.source==='seed' && x.license==='MIT' && !x.defaultNutrition)).toBe(true)
  })
  it('searches products by ingredient aliases, brand and barcode', () => {
    const p = validateProduct({...productDraft, gtin:'4006381333931'}, ingredient, now)
    expect(searchProducts([p], [ingredient], 'тестовый ядрица')).toEqual([p])
    expect(searchProducts([p], [ingredient], '4006381333931')).toEqual([p])
    const other = validateProduct({...productDraft, id:'p2', packageQty:500000}, ingredient, now)
    expect(searchProducts([p,other], [ingredient], 'гречка')).toHaveLength(2)
    expect(other.gtin14).toBeUndefined()
    expect(Object.hasOwn(other, 'gtin14')).toBe(false)
  })
  it('stores quantities as integer thousandths', () => {
    expect(toMilliQuantity(0.5)).toBe(500)
    expect(toMilliQuantity(800)).toBe(800000)
    for (const n of [0,-5,Infinity,NaN,0.0001,Number.MAX_SAFE_INTEGER]) expect(()=>toMilliQuantity(n)).toThrow()
    expect(()=>validateProduct({...productDraft,packageQty:2.5},ingredient,now)).toThrow()
  })
  it('requires density or edible weight across units', () => {
    expect(canConvertUnit('ml','g',ingredient)).toBe(false)
    expect(()=>validateProduct({...productDraft,packageUnit:'ml'},ingredient,now)).toThrow()
    const withDensity = {...ingredient,densityGPerMl:0.8}
    expect(canConvertUnit('ml','g',withDensity)).toBe(true)
    expect(canConvertUnit('pcs','ml',withDensity)).toBe(false)
    expect(canConvertUnit('pcs','ml',{...withDensity,pieceWeightG:50})).toBe(true)
  })

  it('validates and clones optional field provenance without inventing legacy sources', () => {
    const origins = { name:'off', brand:'manual', package:'label', composition:'off', basis:'label', kcal:'manual', proteinG:'off', fatG:'label', carbsG:'off' } as const
    const result = validateProduct({...productDraft, fieldSources:origins},ingredient,now)
    expect(result.fieldSources).toEqual(origins)
    expect(result.fieldSources).not.toBe(origins)
    expect(Object.hasOwn(validateProduct(productDraft,ingredient,now),'fieldSources')).toBe(false)
    expect(validateFieldSources({})).toEqual({})
    expect(validateFieldSources(Object.assign(Object.create(null),{name:'label'}))).toEqual({name:'label'})
  })
  it('rejects malformed origins, inherited properties, symbols and accessors without executing them', () => {
    let executed = false
    const accessor = Object.defineProperty({}, 'name', {enumerable:true,get(){executed=true;return 'manual'}})
    const invalid = [null, [], 'manual', {name:'seed'}, {name:undefined}, {brand:null}, {bogus:'off'},
      JSON.parse('{"__proto__":"off"}'), {constructor:'label'}, Object.create({name:'off'}),
      {[Symbol('name')]:'off'}, Object.defineProperty({},'name',{value:'off',enumerable:false}), accessor]
    for (const value of invalid) {
      expect(()=>validateFieldSources(value)).toThrow()
      expect(()=>validateProduct({...productDraft,fieldSources:value} as ProductDraft,ingredient,now)).toThrow()
    }
    expect(executed).toBe(false)
  })
  it('validates loose and packaged invariant and nullable nutrition', () => {
    const noQuantity = {...productDraft}
    delete noQuantity.packageQty
    expect(validateProduct({...noQuantity,purchaseMode:'loose',purchaseStep:1000},ingredient,now).packageQty).toBeUndefined()
    expect(()=>validateProduct({...productDraft,purchaseMode:'loose'},ingredient,now)).toThrow()
    expect(()=>validateProduct(noQuantity,ingredient,now)).toThrow()
    expect(()=>validateProduct({...productDraft,source:'off'},ingredient,now)).toThrow()
    const nutrition = {basis:'per100g' as const,kcal:null,proteinG:0,fatG:null,carbsG:80}
    expect(validateProduct({...productDraft,nutrition},ingredient,now).nutrition).toEqual(nutrition)
    expect(()=>validateProduct({...productDraft,nutrition:{...nutrition, proteinG:-1}},ingredient,now)).toThrow()
  })
})
