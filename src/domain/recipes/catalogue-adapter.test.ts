import { describe, expect, it } from 'vitest'
import type { Ingredient, Product } from '../catalogue/types'
import { normalizeRecipeItem } from './index'
import { recipeItemContext } from './catalogue-adapter'

const ingredient: Ingredient = {
  id: 'oil', name: 'Масло', nameNormalized: 'масло', aliases: [], baseUnit: 'g',
  densityGPerMl: 0.92, preferredProductId: 'oil500ml', source: 'seed',
  defaultNutrition: { basis: 'per100g', kcal: 900, proteinG: 0, fatG: 100, carbsG: 0 },
}
const product: Product = {
  id: 'oil500ml', ingredientId: 'oil', name: 'Масло 500 мл', source: 'label',
  packageQty: 500_000, packageUnit: 'ml', purchaseMode: 'packaged', updatedAt: '2026-12-27',
  nutrition: { basis: 'per100ml', kcal: 800, proteinG: null, fatG: 90, carbsG: null },
}

describe('catalogue adapter', () => {
  it('maps integer milli packages and source provenance without guessing from preferredProductId', () => {
    const generic = recipeItemContext(ingredient)
    expect(generic).toMatchObject({ ok: true, value: { ingredientId: 'oil', baseUnit: 'g' } })
    if (!generic.ok) throw new Error(generic.error.message)
    expect(generic.value.productId).toBeUndefined()
    expect(generic.value.packageBasis).toBeUndefined()

    const mapped = recipeItemContext(ingredient, product)
    if (!mapped.ok) throw new Error(mapped.error.message)
    expect(mapped.value).toMatchObject({
      packageBasis: { productId: 'oil500ml', quantity: { milli: 500_000, unit: 'ml' } },
      nutritionSources: { label: product.nutrition, ingredient: ingredient.defaultNutrition },
      densityGPerMl: 0.92,
    })
    expect(normalizeRecipeItem({
      id: 'item', ingredientId: 'oil', productId: 'oil500ml', inputAmount: '1/2', inputUnit: 'package',
    }, mapped.value)).toMatchObject({ ok: true, value: { normalizedQty: { milli: 230_000, unit: 'g' } } })
  })

  it('rejects mismatched ingredients and invalid package sizes; loose items have no package basis', () => {
    expect(recipeItemContext(ingredient, { ...product, ingredientId: 'flour' }))
      .toMatchObject({ ok: false, error: { code: 'INVALID_RECIPE' } })
    expect(recipeItemContext(ingredient, { ...product, packageQty: 0 }))
      .toMatchObject({ ok: false, error: { code: 'INVALID_PACKAGE' } })
    const loose = recipeItemContext(ingredient, { ...product, purchaseMode: 'loose', source: 'manual' })
    if (!loose.ok) throw new Error(loose.error.message)
    expect(loose.value.packageBasis).toBeUndefined()
    expect(loose.value.nutritionSources?.product).toEqual(product.nutrition)
  })
})
