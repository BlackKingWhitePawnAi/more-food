import { describe, expect, it } from 'vitest'
import { validateIngredient, validateProduct } from '../../domain/catalogue/validation'
import { resolveRecipe, type RecipeIngredientIntent } from '../../domain/recipes'
import { validateShareEnvelope as validateLegacyEnvelope } from '../../domain/sharing/schema-v0129.fixture'
import { validateShareEnvelope } from '../../domain/sharing/schema'
import { encodeTransfer, ShareAssembler, type TransferEnvelope } from '../../domain/sharing/codec'
import { recipeEnvelope, stockEnvelope, transferDigest } from './snapshots'
import { matchShareCatalog, ShareMatchConflict } from './matching'
import type { StockLotRecord } from '../planning/types'

const createdAt = '2026-12-28T00:00:00.000Z', today = '2026-12-28'
const id = { transferId: 'c2fb92b8-7aab-4b6c-8d21-8e01ce332afa', createdAt }
const ingredient = validateIngredient({ id: 'private-ingredient', source: 'manual', sourceId: 'private-token', name: 'Йогурт', aliases: [], baseUnit: 'g' })
const product = validateProduct({ id: 'private-product', ingredientId: ingredient.id, source: 'manual', name: 'Йогурт', gtin: '4006381333931', packageQty: 150000, packageUnit: 'g', purchaseMode: 'packaged', photoId: 'private-image' }, ingredient, createdAt)
const catalogue = { ingredients: [ingredient], products: [product] }
const lot: StockLotRecord = { id: 'private-lot', productId: product.id, unit: 'g', purchasedOn: today, initialQty: 750000, remainingQty: 750000, state: 'active' }
describe('outgoing share snapshots and catalog match', () => {
  it('keeps exact whole packages and dates, excludes sender local IDs, photos and full stock', async () => {
    const value = stockEnvelope(id, product.id, [{ lot, units: 2 }], catalogue, today)
    expect(value.kind).toBe('product_stock')
    if (value.kind !== 'product_stock') throw Error()
    expect(value.payload.lots).toEqual([{ units: 2, quantity: 300000, purchasedOn: today }])
    expect(value.payload.products[0]?.gtin14).toBe('04006381333931')
    expect(JSON.stringify(value)).not.toContain('private-')
    expect(JSON.stringify(value)).not.toContain('750000')
    expect(lot.remainingQty).toBe(750000)
    expect(() => stockEnvelope(id, product.id, [{ lot: { ...lot, remainingQty: 299999 }, units: 2 }], catalogue, today)).toThrow()
    expect(() => stockEnvelope(id, product.id, [{ lot, units: 2 }, { lot, units: 1 }], catalogue, today)).toThrow()
    expect(() => stockEnvelope(id, product.id, [{ lot: { ...lot, expiresOn: '2026-12-27' }, units: 1 }], catalogue, today)).toThrow()
    expect(await transferDigest({ ...value, createdAt })).toBe(await transferDigest(value))
    expect(await transferDigest({ ...value, createdAt: '2026-12-28T12:00:00.000Z' })).not.toBe(await transferDigest(value))
  })
  it('captures old pinned basis and generic row without local IDs', () => {
    const draft = { id: 'private-recipe', title: 'Завтрак', servings: 2, instructions: 'Смешать', items: [{ id: 'private-row', ingredientId: ingredient.id, productId: product.id, inputAmount: '1/2', inputUnit: 'package' as const, packageBasis: { productId: product.id, quantity: { milli: 200000, unit: 'g' as const } } }, { id: 'private-generic', ingredientId: ingredient.id, inputAmount: 40, inputUnit: 'g' as const }] }
    const resolved = resolveRecipe(draft, new Map([[draft.items[0]!.id, { ingredientId: ingredient.id, productId: product.id, baseUnit: 'g' }], [draft.items[1]!.id, { ingredientId: ingredient.id, baseUnit: 'g' }]]))
    if (!resolved.ok) throw Error(resolved.error.message)
    const value = recipeEnvelope(id, resolved.value, catalogue)
    if (value.kind !== 'recipe') throw Error()
    expect(value.payload.recipe.items.map(row => row.normalizedQty.milli)).toEqual([100000, 40000])
    expect(value.payload.recipe.items[1]?.productRef).toBeUndefined()
    expect(value.payload.recipe.items[0]?.packageBasis?.quantity.milli).toBe(200000)
    expect(JSON.stringify(value)).not.toContain('private-')
  })
  it('matches compatible GTIN and ingredient, creates fresh local IDs in empty DB, rejects conflicts', () => {
    const value = stockEnvelope(id, product.id, [{ lot, units: 2 }], catalogue, today)
    let i = 0
    const created = matchShareCatalog(value.payload, [], [], createdAt, {}, () => 'local-' + ++i)
    expect(created.ingredientIds.get('i1')).toBe('local-1')
    expect(created.productIds.get('p1')).toBe('local-2')
    expect(created.newProducts[0]?.ingredientId).toBe('local-1')
    const matched = matchShareCatalog(value.payload, catalogue.ingredients, catalogue.products, createdAt)
    expect(matched.ingredientIds.get('i1')).toBe(ingredient.id)
    expect(matched.productIds.get('p1')).toBe(product.id)
    expect(matched.newIngredients).toEqual([]); expect(matched.newProducts).toEqual([])
    expect(() => matchShareCatalog(value.payload, catalogue.ingredients, [{ ...product, packageQty: 200000 }], createdAt)).toThrow(ShareMatchConflict)
    expect(() => matchShareCatalog(value.payload, [{ ...ingredient, baseUnit: 'ml' }], catalogue.products, createdAt)).toThrow(ShareMatchConflict)
  })
})
it('supports actual USDA seed civil retrieval dates and rejects forged provenance links',()=>{
  const seed = {...ingredient,source:'seed' as const,sourceId:'12345',sourceUrl:'https://fdc.nal.usda.gov/food-details/12345/nutrients',retrievedAt:'2026-12-27',license:'CC0-1.0'}
  const value=stockEnvelope(id,product.id,[{lot,units:1}],{ingredients:[seed],products:[product]},today)
  expect(value.payload.ingredients[0]?.retrievedAt).toBe('2026-12-27')
  expect(()=>stockEnvelope(id,product.id,[{lot,units:1}],{ingredients:[{...seed,sourceUrl:'javascript:alert(1)'}],products:[product]},today)).toThrow(/ссылка/)
})

async function assembleWith<T extends TransferEnvelope>(frames: readonly string[], validate:(value:unknown)=>T):Promise<T>{
  const reader=new ShareAssembler(validate)
  for(const frame of frames){const result=await reader.accept(frame);if(result.status==='complete')return result.envelope}
  throw Error('QR not complete')
}

it('uses the exact published 0.12.9 validator in mixed-version MF1 transfers and only explicitly strips safe evidence',async()=>{
  const row={id:'private-exact-row',ingredientId:ingredient.id,inputAmount:100,inputUnit:'g' as const}
  const draft={id:'private-imported-recipe',title:'Точное блюдо',servings:2,instructions:'Смешать',items:[row]}
  const context=new Map([[row.id,{ingredientId:ingredient.id,baseUnit:'g' as const}]])
  const ordinary=resolveRecipe(draft,context)
  if(!ordinary.ok)throw Error(ordinary.error.message)
  const oldWire=recipeEnvelope(id,ordinary.value,catalogue)
  // Old generator's format has no evidence key; encode with the frozen old
  // validator as well as decode with it, not a simulated key check.
  const oldFrames=await encodeTransfer(oldWire,validateLegacyEnvelope)
  expect(await assembleWith(oldFrames,validateShareEnvelope)).toEqual(oldWire)
  expect(await assembleWith(await encodeTransfer(oldWire,validateShareEnvelope),validateLegacyEnvelope)).toEqual(oldWire)
  expect(recipeEnvelope(id,{...ordinary.value,ingredientIntents:[]},catalogue)).toEqual(oldWire)

  const evidence:RecipeIngredientIntent={id:row.id,rawText:'Йогурт — 100 г',name:'Йогурт',sourceQuantity:{kind:'exact',value:100,min:null,max:null,approximate:false},sourceUnit:'g',unitText:'г',section:'Основа',note:'Охладить',sourceLine:1,componentIndex:0,status:'resolved',ingredientId:ingredient.id,selectedAmount:100,selectedUnit:'g',provenance:'source'}
  const complete={...ordinary.value,ingredientIntents:[evidence]}
  const full=recipeEnvelope(id,complete,catalogue)
  if(full.kind!=='recipe')throw Error()
  expect(full.payload.recipe.ingredientIntents).toMatchObject([{itemIndex:0,section:'Основа',note:'Охладить'}])
  const fullFrames=await encodeTransfer(full,validateShareEnvelope)
  expect(await assembleWith(fullFrames,validateShareEnvelope)).toEqual(full)
  await expect(assembleWith(fullFrames,validateLegacyEnvelope)).rejects.toThrow(/Некорректные данные QR/)
  const fallbackId={...id,transferId:'427e9ff3-ef23-4e4b-839a-51bc992984c3'}
  const fallback=recipeEnvelope(fallbackId,complete,catalogue,true)
  if(fallback.kind!=='recipe')throw Error()
  expect(fallback.payload.recipe).not.toHaveProperty('ingredientIntents')
  expect(fallback.payload.recipe).toMatchObject({title:draft.title,instructions:draft.instructions,servings:2,items:[{inputAmount:100,normalizedQty:{milli:100000,unit:'g'},rawText:evidence.rawText}]})
  expect(complete.ingredientIntents).toEqual([evidence])
  expect(await assembleWith(await encodeTransfer(fallback,validateShareEnvelope),validateLegacyEnvelope)).toEqual(fallback)
  expect(()=>recipeEnvelope(fallbackId,ordinary.value,catalogue,true)).toThrow(/уже используется/)
  for(const intent of [
    {...evidence,provenance:'estimate' as const},
    {...evidence,sourceQuantity:{...evidence.sourceQuantity,approximate:true}},
    {...evidence,sourceQuantity:{kind:'range' as const,value:null,min:90,max:110,approximate:false}},
  ]){
    expect(()=>recipeEnvelope(fallbackId,{...complete,ingredientIntents:[intent]},catalogue,true)).toThrow(/оценочные количества/)
  }
  expect(()=>recipeEnvelope(fallbackId,{...complete,servings:null},catalogue,true)).toThrow(/порций/)
  expect(()=>recipeEnvelope(fallbackId,{...complete,items:[],ingredientIntents:[{...evidence,status:'kept_unresolved'}]},catalogue,true)).toThrow(/Уточните количество/)
})
