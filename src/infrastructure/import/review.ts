import { productSizeMatches } from './matching'
import { err, type Result } from '../../domain/quantities/result'
import { resolveRecipe, type RecipeDraft, type RecipeItemContext, type ResolvedRecipe,type RecipeIngredientIntent,type RecipeSourceQuantity } from '../../domain/recipes'
import { recipeItemContext } from '../../domain/recipes/catalogue-adapter'
import type { CatalogIndex, ImportedRecipeDraft, ImportedRecipeReview, ExtractedItem } from './types'

function sourceQuantity(row:ExtractedItem):RecipeSourceQuantity {
  if(row.quantity)return {...row.quantity}
  if(row.range)return {kind:'range',value:null,min:row.range.min,max:row.range.max,approximate:false}
  if(row.amount!==null&&row.amount>0)return {kind:'exact',value:row.amount,min:null,max:null,approximate:false}
  return {kind:/по вкусу/iu.test(row.rawText)?'to_taste':'unspecified',value:null,min:null,max:null,approximate:false}
}

/**
 * The UI must present each line, unresolved issue and candidate to the user.
 * Only explicit per-row decisions are accepted; excluded rows must have a reason.
 * This function returns a recipe with explicit retained intent, never writes storage.
 */
export interface ExcludedNotePresentation {
  row:(rawText:string,reason:string)=>string
  section:(rows:string)=>string
}
const legacyExcludedNotes:ExcludedNotePresentation={row:(rawText,reason)=>`- ${rawText} (причина: ${reason})`,section:rows=>`Не участвует в расчёте закупок:\n${rows}`}
export function reviewImportedDraft(
  draft: ImportedRecipeDraft, review: ImportedRecipeReview, catalog: CatalogIndex,notes:ExcludedNotePresentation=legacyExcludedNotes,
): Result<ResolvedRecipe> {
  const decisions = new Map(review.rows.map(row => [row.rowId, row]))
  if (decisions.size !== review.rows.length || decisions.size !== draft.items.length) {
    return err('INVALID_RECIPE', 'Подтвердите каждую строку или явно исключите её')
  }
  const items: RecipeDraft['items'][number][] = []
  const contexts = new Map<string, RecipeItemContext>()
  const ingredientIntents:RecipeIngredientIntent[]=[]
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
      excludedNotes.push(notes.row(source.rawText.trim(),reason.replace(/\s+/g,' ')))
      continue
    }
    const ingredient = catalog.ingredients.find(candidate => candidate.id === decision.ingredientId)
    if ((decision.ingredientId||!decision.keptUnresolved)&&!ingredient) return err('INVALID_RECIPE', 'Выбранный ингредиент отсутствует в каталоге')
    const product = decision.productId
      ? catalog.products.find(candidate => candidate.id === decision.productId)
      : undefined
    if (decision.productId && (!product||product.ingredientId!==ingredient?.id)) return err('INVALID_RECIPE', 'Выбранный товар отсутствует в каталоге или относится к другому ингредиенту')
    const q=sourceQuantity(source)
    const intent:RecipeIngredientIntent={
      id:source.id,rawText:source.rawText,name:source.name,sourceQuantity:q,sourceUnit:source.unit,
      unitText:source.rawUnitText,sourceAmountText:source.rawAmountText,
      ...(source.range?{sourceRangeText:{minText:source.range.minText,maxText:source.range.maxText}}:{}),
      section:source.section??null,note:source.note??source.qualifier??null,sourceLine:source.sourceLine??source.span.line,
      componentIndex:source.componentIndex??0,status:decision.keptUnresolved?'kept_unresolved':'resolved',
      ...(ingredient?{ingredientId:ingredient.id}:{}),...(product?{productId:product.id}:{}),
      ...(decision.amount===undefined?{}:{selectedAmount:decision.amount}),...(decision.unit===undefined?{}:{selectedUnit:decision.unit}),
      provenance:decision.provenance??((decision.amount===source.amountText||decision.amount===source.amount)&&decision.unit===source.unit?'source':'user'),
    }
    ingredientIntents.push(intent)
    if(decision.keptUnresolved)continue
    if(!ingredient)return err('INVALID_RECIPE','Выбранный ингредиент отсутствует в каталоге')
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
    excludedNotes.length > 0 ? notes.section(excludedNotes.join('\n')) : '',
  ].filter(Boolean).join('\n\n')
  const category=review.category===undefined?draft.category:review.category
  return resolveRecipe({
    id: review.recipeId,
    title: review.title,
    servings: review.servings,
    items,ingredientIntents,
    ...(category==null?{}:{category}),
    ...(instructions ? { instructions } : {}),
  }, contexts)
}
