import type { Ingredient, Product } from '../catalogue/types'
import { isQuantity } from '../quantities'
import { err, recipeErr, ok, type Result } from '../quantities/result'
import type { RecipeItemContext } from './index'

/**
 * Build a recipe-row context from actual catalog records. The product is optional,
 * but if provided it must be the explicitly chosen SKU for this ingredient.
 * The ingredient's preferred product is not resolved silently here.
 */
export function recipeItemContext(
  ingredient: Ingredient,
  product?: Product,
): Result<RecipeItemContext> {
  if (product !== undefined && product.ingredientId !== ingredient.id) {
    return recipeErr('Товар относится к другому ингредиенту','productMismatch')
  }
  const context: RecipeItemContext = {
    ingredientId: ingredient.id,
    baseUnit: ingredient.baseUnit,
    ...(ingredient.densityGPerMl === undefined ? {} : { densityGPerMl: ingredient.densityGPerMl }),
    ...(ingredient.pieceWeightG === undefined ? {} : { pieceWeightG: ingredient.pieceWeightG }),
    ...(product === undefined ? {} : { productId: product.id }),
    nutritionSources: {
      ...(product?.nutrition === undefined ? {} : product.source === 'label'
        ? { label: { ...product.nutrition } }
        : { product: { ...product.nutrition } }),
      ...(ingredient.defaultNutrition === undefined ? {} : { ingredient: { ...ingredient.defaultNutrition } }),
    },
  }
  if (product?.purchaseMode === 'packaged') {
    const quantity = { milli: product.packageQty ?? 0, unit: product.packageUnit }
    if (!isQuantity(quantity) || quantity.milli === 0) {
      return err('INVALID_PACKAGE', 'Размер упаковки товара должен быть положительным')
    }
    context.packageBasis = { productId: product.id, quantity }
  }
  return ok(context)
}
