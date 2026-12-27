import { productSizeMatches } from './matching'
import { err, type Result } from '../../domain/quantities/result'
import { resolveRecipe, type RecipeDraft, type RecipeItemContext, type ResolvedRecipe } from '../../domain/recipes'
import { recipeItemContext } from '../../domain/recipes/catalogue-adapter'
import type { CatalogIndex, ImportedRecipeDraft, ImportedRecipeReview } from './types'

/**
 * The UI must present each line, unresolved issue and candidate to the user.
 * Only explicit per-row decisions are accepted; excluded rows must have a reason.
 * This function returns a normal resolved recipe, never writes storage.
 */
export function reviewImportedDraft(
  draft: ImportedRecipeDraft, review: ImportedRecipeReview, catalog: CatalogIndex,
): Result<ResolvedRecipe> {
  const decisions = new Map(review.rows.map(row => [row.rowId, row]))
  if (decisions.size !== review.rows.length || decisions.size !== draft.items.length) {
    return err('INVALID_RECIPE', 'Подтвердите каждую строку или явно исключите её')
  }
  const items: RecipeDraft['items'][number][] = []
  const contexts = new Map<string, RecipeItemContext>()
  const excludedNotes: string[] = []
  for (const source of draft.items) {
    const decision = decisions.get(source.id)
    if (!decision || decision.confirmed !== true) {
      return err('INVALID_RECIPE', `Строка не подтверждена: ${source.rawText}`)
    }
    if (decision.excluded) {
      const reason = decision.reason.trim()
      if (!reason) return err('INVALID_RECIPE', 'Укажите причину исключения строки')
      // Excluded items are no longer quantitative inputs, but they may still
      // be important culinary instructions. Retain the source and user reason
      // as editable notes, never as a consumed ingredient.
      excludedNotes.push(`- ${source.rawText.trim()} (причина: ${reason.replace(/\s+/g, ' ')})`)
      continue
    }
    const ingredient = catalog.ingredients.find(candidate => candidate.id === decision.ingredientId)
    if (!ingredient) return err('INVALID_RECIPE', 'Выбранный ингредиент отсутствует в каталоге')
    const product = decision.productId
      ? catalog.products.find(candidate => candidate.id === decision.productId)
      : undefined
    if (decision.productId && !product) return err('INVALID_RECIPE', 'Выбранный товар отсутствует в каталоге')
    const context = recipeItemContext(ingredient, product)
    if (!context.ok) return context
    if ((decision.unit === 'package' || decision.unit === 'percent')
      && source.packageSize
      && product
      && !productSizeMatches(product, source.packageSize)
      && decision.confirmPackageSizeCorrection !== true) {
      return err('INVALID_PACKAGE', 'Подтвердите исправление фасовки, указанной в исходном тексте')
    }
    items.push({
      id: source.id,
      ingredientId: ingredient.id,
      ...(product ? { productId: product.id } : {}),
      inputAmount: decision.amount,
      inputUnit: decision.unit,
      rawText: source.rawText,
    })
    contexts.set(source.id, context.value)
  }
  const sourceInstructions = review.instructions ?? [draft.instructions, draft.notes].filter(Boolean).join('\n\n')
  const instructions = [
    sourceInstructions.trim(),
    excludedNotes.length > 0 ? `Не участвует в расчёте закупок:\n${excludedNotes.join('\n')}` : '',
  ].filter(Boolean).join('\n\n')
  return resolveRecipe({
    id: review.recipeId,
    title: review.title,
    servings: review.servings,
    items,
    ...(instructions ? { instructions } : {}),
  }, contexts)
}
