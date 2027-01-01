import type { Ingredient, Product } from '../../domain/catalogue/types'
import { normalizeRecipeItem, resolveRecipe, type RecipeDraft, type RecipeItemDraft, type RecipeItemContext, type ResolvedRecipeItem, type ResolvedRecipe } from '../../domain/recipes'
import { recipeItemContext } from '../../domain/recipes/catalogue-adapter'
import { err, ok, type Result } from '../../domain/quantities/result'

export interface RecipeSaveOptions {
  /** Explicitly use the current size of selected packages for these saved rows. */
  refreshPackageBasisFor?: readonly string[]
  /** Only copy preview/transaction may reuse an unchanged persisted source snapshot. */
  preserveCopySnapshot?:boolean
}

export function isPackageUnit(unit: RecipeItemDraft['inputUnit']): boolean {
  return unit === 'percent' || unit === 'package'
}

/** Do not trust a package basis in a new draft. Pin the actual catalog basis or
 * the previously persisted basis for the same row and SKU until explicitly refreshed.
 */
export function prepareCatalogueItem(
  row: RecipeItemDraft,
  ingredients: readonly Ingredient[],
  products: readonly Product[],
  savedRows: readonly ResolvedRecipeItem[] = [],
  options: RecipeSaveOptions = {},
) {
  const ingredient = ingredients.find(({ id }) => id === row.ingredientId)
  if (!ingredient) return err('INVALID_RECIPE', 'Выберите ингредиент из каталога.')
  const product = row.productId ? products.find(({ id }) => id === row.productId) : undefined
  if (row.productId && !product) return err('INVALID_RECIPE', 'Выбранный товар не найден в каталоге.')
  const context = recipeItemContext(ingredient, product)
  if (!context.ok) return context
  const previous = savedRows.find(item =>
    item.id === row.id && item.ingredientId === row.ingredientId && item.productId === row.productId)
  const { packageBasis: _untrustedBasis, ...withoutBasis } = row
  // Deliberately discard the draft-supplied basis. The persisted row or
  // current product is the authoritative value.
  void _untrustedBasis
  if(options.preserveCopySnapshot&&previous&&previous.normalizedQty.unit===ingredient.baseUnit&&
      previous.inputUnit===row.inputUnit&&previous.inputAmount===row.inputAmount&&previous.rawText===row.rawText&&
      !options.refreshPackageBasisFor?.includes(row.id)){
    return ok({draft:{...withoutBasis,...(previous.packageBasis?{packageBasis:previous.packageBasis}:{})},
      context:{ingredientId:ingredient.id,productId:product?.id,baseUnit:ingredient.baseUnit,...previous.conversionFactors,nutritionSources:previous.nutritionSources}})
  }
  const preserve = isPackageUnit(row.inputUnit) &&
    previous?.packageBasis && !options.refreshPackageBasisFor?.includes(row.id)
  return ok({ draft: {
    ...withoutBasis,
    ...(preserve ? { packageBasis: previous.packageBasis } : {}),
  }, context: context.value })
}

export function previewCatalogueItem(
  row: RecipeItemDraft,
  ingredients: readonly Ingredient[],
  products: readonly Product[],
  savedRows: readonly ResolvedRecipeItem[] = [],
  options: RecipeSaveOptions = {},
): Result<ResolvedRecipeItem> {
  const prepared = prepareCatalogueItem(row, ingredients, products, savedRows, options)
  return prepared.ok ? normalizeRecipeItem(prepared.value.draft, prepared.value.context) : prepared
}

/** Shared by the UI preview and the persistence transaction. */
export function resolveCatalogueRecipe(
  draft: RecipeDraft,
  ingredients: readonly Ingredient[],
  products: readonly Product[],
  savedRows: readonly ResolvedRecipeItem[] = [],
  options: RecipeSaveOptions = {},
): Result<ResolvedRecipe> {
  for(const intent of draft.ingredientIntents??[]){
    if(intent.ingredientId&&!ingredients.some(row=>row.id===intent.ingredientId))return err('INVALID_RECIPE','Связанный ингредиент не найден.')
    if(intent.productId&&!products.some(row=>row.id===intent.productId&&row.ingredientId===intent.ingredientId))return err('INVALID_RECIPE','Связанный товар не соответствует ингредиенту.')
  }
  const contexts = new Map<string, RecipeItemContext>()
  const items: RecipeItemDraft[] = []
  for (const [index, row] of draft.items.entries()) {
    const prepared = prepareCatalogueItem(row, ingredients, products, savedRows, options)
    if (!prepared.ok) return err(prepared.error.code, `Позиция ${index + 1}: ${prepared.error.message}`,prepared.error.quantityReason)
    const resolved = normalizeRecipeItem(prepared.value.draft, prepared.value.context)
    if (!resolved.ok) return err(resolved.error.code, `Позиция ${index + 1}: ${resolved.error.message}`,resolved.error.quantityReason)
    contexts.set(row.id, prepared.value.context)
    items.push(prepared.value.draft)
  }
  return resolveRecipe({ ...draft, items }, contexts)
}
