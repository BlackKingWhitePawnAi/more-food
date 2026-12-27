import { describe, expect, it } from 'vitest'
import { normalizeRecipeItem, resolveRecipe, scaleRecipe, RECIPE_CATEGORIES, type RecipeCategory, type RecipeDraft, type RecipeItemContext } from './index'

describe('recipe snapshots', () => {
  it('preserves the original 400 g when a selected 800 g package changes to 900 g', () => {
    const context: RecipeItemContext = {
      ingredientId: 'buckwheat',
      productId: 'buckwheat800',
      baseUnit: 'g',
      packageBasis: { productId: 'buckwheat800', quantity: { milli: 800_000, unit: 'g' } },
    }
    const original = normalizeRecipeItem({
      id: 'item', ingredientId: 'buckwheat', productId: 'buckwheat800',
      inputAmount: '1/2', inputUnit: 'package',
    }, context)
    if (!original.ok) throw new Error(original.error.message)
    const changed = normalizeRecipeItem(original.value, {
      ...context,
      packageBasis: { productId: 'buckwheat800', quantity: { milli: 900_000, unit: 'g' } },
    })
    expect(changed).toMatchObject({
      ok: true,
      value: { normalizedQty: { milli: 400_000 }, packageBasis: { quantity: { milli: 800_000 } } },
    })
    expect(original.value.packageBasis).not.toBe(context.packageBasis)
  })

  it('requires an explicitly selected SKU for package fractions and rejects incompatible products', () => {
    expect(normalizeRecipeItem({
      id: 'item', ingredientId: 'flour', inputAmount: 50, inputUnit: 'percent',
    }, { ingredientId: 'flour', baseUnit: 'g' }))
      .toMatchObject({ ok: false, error: { code: 'MISSING_PACKAGE' } })
    expect(normalizeRecipeItem({
      id: 'item', ingredientId: 'flour', productId: 'flour500', inputAmount: 50, inputUnit: 'percent',
      packageBasis: { productId: 'different', quantity: { milli: 500_000, unit: 'g' } },
    }, { ingredientId: 'flour', productId: 'flour500', baseUnit: 'g' }))
      .toMatchObject({ ok: false, error: { code: 'INVALID_PACKAGE' } })
    expect(normalizeRecipeItem({
      id: 'item', ingredientId: 'flour', productId: 'different', inputAmount: 100, inputUnit: 'g',
    }, { ingredientId: 'flour', productId: 'flour500', baseUnit: 'g' }))
      .toMatchObject({ ok: false, error: { code: 'INVALID_RECIPE' } })
  })

  it('scales the exact architecture fixture without mutating its recipe', () => {
    const draft: RecipeDraft = {
      id: 'chicken-buckwheat', title: 'Гречка с курицей', servings: 2,
      items: [
        { id: 'chicken', ingredientId: 'chicken', productId: 'chicken500', inputAmount: 500, inputUnit: 'g' },
        { id: 'buckwheat', ingredientId: 'buckwheat', productId: 'buckwheat800', inputAmount: 100, inputUnit: 'ml' },
        { id: 'oil', ingredientId: 'oil', productId: 'oil500ml', inputAmount: 10, inputUnit: 'g' },
        { id: 'salt', ingredientId: 'salt', productId: 'salt500', inputAmount: 5, inputUnit: 'g' },
      ],
    }
    const contexts = new Map<string, RecipeItemContext>([
      ['chicken', { ingredientId: 'chicken', productId: 'chicken500', baseUnit: 'g' }],
      ['buckwheat', { ingredientId: 'buckwheat', productId: 'buckwheat800', baseUnit: 'g', densityGPerMl: 0.8 }],
      ['oil', { ingredientId: 'oil', productId: 'oil500ml', baseUnit: 'g', densityGPerMl: 0.92 }],
      ['salt', { ingredientId: 'salt', productId: 'salt500', baseUnit: 'g' }],
    ])
    const recipe = resolveRecipe(draft, contexts)
    if (!recipe.ok) throw new Error(recipe.error.message)
    expect(recipe.value.items.map(item => item.normalizedQty.milli))
      .toEqual([500_000, 80_000, 10_000, 5_000])
    const fourServings = scaleRecipe(recipe.value, 4)
    if (!fourServings.ok) throw new Error(fourServings.error.message)
    expect(fourServings.value.items.map(item => item.normalizedQty.milli))
      .toEqual([1_000_000, 160_000, 20_000, 10_000])
    expect(recipe.value.items.map(item => item.normalizedQty.milli))
      .toEqual([500_000, 80_000, 10_000, 5_000])
    expect(fourServings.value.items.map(item => item.productId))
      .toEqual(['chicken500', 'buckwheat800', 'oil500ml', 'salt500'])
  })

  it('rejects zero ingredients, zero serving counts, and duplicate recipe row IDs', () => {
    const item = { id: 'item', ingredientId: 'flour', inputAmount: 0, inputUnit: 'g' as const }
    const context = { ingredientId: 'flour', baseUnit: 'g' as const }
    expect(normalizeRecipeItem(item, context)).toMatchObject({ ok: false, error: { code: 'INVALID_QUANTITY' } })
    const draft = { id: 'recipe', title: 'Хлеб', servings: 0, items: [{ ...item, inputAmount: 200 }] }
    const contexts = new Map([['item', context]])
    expect(resolveRecipe(draft, contexts)).toMatchObject({ ok: false, error: { code: 'INVALID_SERVINGS' } })
    expect(resolveRecipe({ ...draft, servings: 1, items: [draft.items[0]!, draft.items[0]!] }, contexts))
      .toMatchObject({ ok: false, error: { code: 'INVALID_RECIPE' } })
  })
})

describe('optional recipe category', () => {
  const draft: RecipeDraft = { id:'r', title:'Блюдо', servings:1, items:[{id:'i', ingredientId:'food',inputUnit:'g',inputAmount:100}] }
  const contexts = new Map<string,RecipeItemContext>([['i',{ingredientId:'food',baseUnit:'g'}]])
  it.each(RECIPE_CATEGORIES)('resolves and scales %s without changing quantities', category=>{
    const result=resolveRecipe({...draft,category},contexts)
    if(!result.ok)throw new Error(result.error.message)
    expect(result.value.category).toBe(category)
    expect(scaleRecipe(result.value,2)).toMatchObject({ok:true,value:{category,items:[{normalizedQty:{milli:200_000,unit:'g'}}]}})
  })
  it('omits absent category even when explicitly undefined',()=>{
    const result=resolveRecipe({...draft,category:undefined},contexts)
    if(!result.ok)throw new Error(result.error.message)
    expect(Object.hasOwn(result.value,'category')).toBe(false)
    const scaled=scaleRecipe(result.value,2)
    if(!scaled.ok)throw new Error(scaled.error.message)
    expect(Object.hasOwn(scaled.value,'category')).toBe(false)
  })
  it.each([null,'','Breakfast','supper',42,NaN,{}])('rejects invalid category %s', category=>{
    expect(resolveRecipe({...draft,category:category as RecipeCategory},contexts)).toMatchObject({ok:false,error:{code:'INVALID_RECIPE'}})
  })
})
