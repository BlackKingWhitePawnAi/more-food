import { describe, expect, it } from 'vitest'
import { canConvertUnit, displayGTIN, normalizeGTIN, normalizeSearch, toMilliQuantity, validateIngredient, validateProduct, validateFieldSources, isSafeOffImageUrl, validatePhotoProvenance, OFF_PHOTO_LICENSE } from './validation'
import { searchIngredients, searchProducts } from './search'
import type { Photo, ProductDraft } from './types'
import { starterIngredients } from '../../infrastructure/catalogue/seed'

const ingredient = validateIngredient({id:'i', name:'Гречневая крупа', aliases:['гречка','ГРЕЧКА','', '  ядрица  '], baseUnit:'g', source:'manual'})
const productDraft: ProductDraft = {id:'p', ingredientId:'i', name:'Гречка', brand:'Тестовый бренд', source:'manual', purchaseMode:'packaged', packageQty:800000, packageUnit:'g'}
const now = '2026-12-27T00:00:00.000Z'

describe('catalogue pure domain', () => {
  it.each([
    ['96385074','00000096385074'], ['036000291452','00036000291452'], ['4006381333931','04006381333931'],
    ['04006381333931','04006381333931'], ['10012345678902','10012345678902'],
  ])('normalizes valid GTIN %s', (code, expected) => { expect(normalizeGTIN(code)).toBe(expected) })
  it.each([
    ['04607047610733','4607047610733'],
    ['04006381333931','4006381333931'],
    ['00036000291452','036000291452'],
    ['00042100005264','042100005264'],
    ['00000096385074','96385074'],
    ['00000000000017','00000017'],
    ['10012345678902','10012345678902'],
    ['0036000291452','036000291452'],
  ])('shows shortest supported equivalent GTIN %s', (input, expected) => {
    const display = displayGTIN(input)
    expect(display).toBe(expected)
    expect(normalizeGTIN(display)).toBe(normalizeGTIN(input))
  })
  it('rejects malformed display input instead of blindly removing zeros', () => {
    for (const code of ['', '00000000', '00000000000018', 'GTIN 04607047610733', '(01)04607047610733(21)SERIAL']) expect(()=>displayGTIN(code)).toThrow()
  })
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
    const result = validateProduct({...productDraft, source:'off',sourceId:'4006381333931',
      sourceUrl:'https://world.openfoodfacts.org/product/4006381333931',retrievedAt:now,license:'ODbL 1.0 / DbCL 1.0',
      composition:'Крупа',nutrition:{basis:'per100g',kcal:320,proteinG:10,fatG:0,carbsG:50},fieldSources:origins},ingredient,now)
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

  it('requires valid original OFF attribution for any OFF field, not the editable current GTIN',()=>{
    const imported:ProductDraft={...productDraft,source:'off',sourceId:'4006381333931',
      sourceUrl:'https://world.openfoodfacts.org/product/4006381333931',retrievedAt:now,
      license:'ODbL 1.0 / DbCL 1.0',fieldSources:{name:'off',package:'label'},gtin:'96385074'}
    expect(validateProduct(imported,ingredient,now)).toMatchObject({gtin14:'00000096385074',sourceId:'4006381333931',fieldSources:{name:'off',package:'label'}})
    for(const patch of [
      {source:'manual'}, {sourceId:'4006381333932'}, {sourceId:' 4006381333931'}, {sourceId:'00000000'},
      {sourceUrl:'https://other.example/product/4006381333931'}, {sourceUrl:'http://world.openfoodfacts.org/product/4006381333931'},
      {sourceUrl:'https://world.openfoodfacts.org.evil.example/product/4006381333931'},
      {sourceUrl:'https://world.openfoodfacts.org/product/96385074'},
      {sourceUrl:'https://world.openfoodfacts.org/product/4006381333931?secret=1'},
      {retrievedAt:'not-a-date'}, {retrievedAt:'2026-12-27'}, {license:'MIT'}, {license:''},
    ]){
      expect(()=>validateProduct({...imported,...patch} as ProductDraft,ingredient,now)).toThrow(/Open Food Facts|источник/)
    }
    expect(()=>validateProduct({...productDraft,fieldSources:{name:'off'}},ingredient,now)).toThrow(/Open Food Facts/)
    // Complete legacy rows without field attribution are still readable; don't
    // rewrite or reinterpret their older, noncanonical source metadata.
    const legacy={...imported,fieldSources:undefined,sourceUrl:'https://old.example',license:'legacy'}
    expect(Object.hasOwn(validateProduct(legacy,ingredient,now),'fieldSources')).toBe(false)
  })
  it('rejects origins for absent fields while accepting an actual nutrient zero',()=>{
    for(const fieldSources of [{composition:'manual'},{basis:'manual'},{kcal:'manual'},{proteinG:'manual'},
      {fatG:'label'},{carbsG:'label'},{brand:'label'}] as const){
      expect(()=>validateProduct({...productDraft,brand:'  ',fieldSources},ingredient,now)).toThrow(/заполненного поля/)
    }
    const loose={...productDraft,purchaseMode:'loose' as const,packageQty:undefined}
    expect(()=>validateProduct({...loose,fieldSources:{package:'manual'}},ingredient,now)).toThrow(/заполненного поля/)
    const nutrition={basis:'per100g' as const,kcal:0,proteinG:null,fatG:0,carbsG:0}
    expect(()=>validateProduct({...productDraft,nutrition,fieldSources:{proteinG:'label'}},ingredient,now)).toThrow(/заполненного поля/)
    expect(validateProduct({...productDraft,nutrition,fieldSources:{basis:'label',kcal:'label',fatG:'manual',carbsG:'manual'}},ingredient,now).nutrition).toEqual(nutrition)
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


describe('locally downloaded OFF photo provenance',()=>{
  const image='https://images.openfoodfacts.org/images/products/460/704/761/0733/front_ru.6.400.jpg'
  const valid:Photo={id:'p-off',blob:new Blob([Uint8Array.of(1)],{type:'image/jpeg'}),mimeType:'image/jpeg',
    source:'off',sourceId:'4607047610733',sourceUrl:image,productSourceUrl:'https://world.openfoodfacts.org/product/4607047610733',
    retrievedAt:now,license:OFF_PHOTO_LICENSE,attribution:'Open Food Facts contributors'}
  it('accepts exact safe image paths including equivalent padded code and a flat GTIN8',()=>{
    expect(isSafeOffImageUrl(image,valid.sourceId!)).toBe(true)
    expect(isSafeOffImageUrl(image,'04607047610733')).toBe(true)
    expect(isSafeOffImageUrl('https://images.openfoodfacts.org/images/products/046/070/476/10733/6.jpg','4607047610733')).toBe(true)
    expect(isSafeOffImageUrl('https://images.openfoodfacts.org/images/products/96385074/front.1.200.jpg','96385074')).toBe(true)
    expect(isSafeOffImageUrl('https://images.openfoodfacts.org/images/products/000/009/638/5074/front_en.7.full.jpg','96385074')).toBe(true)
    expect(()=>validatePhotoProvenance(valid)).not.toThrow()
  })
  it('rejects noncanonical URL, mismatched code and unsupported image names without a fetch',()=>{
    for(const url of [
      image+'?x=1',image+'#x',image+'\n',image.replace('https:','http:'),
      image.replace('images.openfoodfacts.org','images.openfoodfacts.org.evil.test'),
      image.replace('images.openfoodfacts.org','evil.test@images.openfoodfacts.org'),
      image.replace('images.openfoodfacts.org','images.openfoodfacts.org:443'),
      image.replace('/460/','/../460/'),image.replace('/460/','/%34%36%30/'),
      image.replace('0733','0734'),image.replace('front_ru','ingredients_ru'),
      image.replace('.400.jpg','.800.jpg'),image.replace('.jpg','.svg'),image.replace('front_ru.6','file'),
      'https://images.openfoodfacts.org/images/products/301/762/042/2003/front_fr.415.400.jpg',
    ])expect(isSafeOffImageUrl(url,valid.sourceId!)).toBe(false)
    expect(isSafeOffImageUrl(image,'4607047610734')).toBe(false)
    expect(isSafeOffImageUrl(image,'4607047610733\n')).toBe(false)
    expect(isSafeOffImageUrl(null,valid.sourceId!)).toBe(false)
  })
  it('requires original product link, date, photo licence and attribution only for OFF photos',()=>{
    for(const patch of [{sourceId:undefined},{sourceUrl:'https://evil.test/image.jpg'},
      {productSourceUrl:undefined},{productSourceUrl:'https://world.openfoodfacts.org/product/96385074'},
      {retrievedAt:'2026-12-27'},{license:'ODbL-1.0'},{attribution:''},{attribution:'Unknown'}]){
      expect(()=>validatePhotoProvenance({...valid,...patch})).toThrow()
    }
    const local:Photo={id:'legacy',blob:valid.blob,mimeType:valid.mimeType,source:'label'}
    expect(()=>validatePhotoProvenance(local)).not.toThrow()
    expect(()=>validatePhotoProvenance({...local,productSourceUrl:valid.productSourceUrl})).toThrow()
  })
})
