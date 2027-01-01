import {
  clonePackageBasis,
  normalizeQuantity,
  scaleQuantity,
  type ConversionFactors,
  type InputUnit,
  type PackageBasis,
  type Quantity,
  type QuantityContext,
} from '../quantities'
import { err, ok, type Result } from '../quantities/result'
import type { NutritionItem, NutritionSources } from '../nutrition'
import {recipeIntentError,recipeOperationBlockReason,type RecipeIngredientIntent} from './intents'
export {recipeOperationBlock,recipeEvidenceLegacyBlocked,type RecipeOperationBlock,recipeIntentError,recipeOperationBlockReason,recipeShareBlockReason,recipeEvidenceLegacyBlockReason,isRecipeIngredientIntent,updateResolvedIntent,type RecipeIngredientIntent,type RecipeIntentProvenance,type RecipeSourceQuantity} from './intents'
import { cloneRecipeOrigin,isRecipeOrigin,type RecipeOrigin } from './origin'
export { cloneRecipeOrigin,isRecipeOrigin,sameRecipeOrigin,STARTER_RECIPE_REVISION,STARTER_RECIPE_SOURCE_URL,STARTER_RECIPE_LICENSE,STARTER_RECIPE_ATTRIBUTION,type RecipeOrigin } from './origin'

export const RECIPE_CATEGORIES = ['breakfast', 'lunch', 'dinner', 'dessert', 'snack'] as const
export type RecipeCategory = typeof RECIPE_CATEGORIES[number]
export const recipeCategoryLabels: Readonly<Record<RecipeCategory, string>> = {
  breakfast: 'Завтрак', lunch: 'Обед', dinner: 'Ужин', dessert: 'Десерт', snack: 'Перекус',
}
export function isRecipeCategory(value: unknown): value is RecipeCategory {
  return RECIPE_CATEGORIES.some(category => category === value)
}

export interface RecipeItemDraft {
  id: string
  ingredientId: string
  productId?: string
  inputAmount: number | string
  inputUnit: InputUnit
  packageBasis?: PackageBasis
  rawText?: string
}

export interface RecipeItemContext extends QuantityContext {
  ingredientId: string
  productId?: string
  nutritionSources?: NutritionSources
}

export interface ResolvedRecipeItem extends RecipeItemDraft, NutritionItem {
  normalizedQty: Quantity
  conversionFactors: ConversionFactors
}

export interface RecipeDraft {
  id: string
  title: string
  servings: number | null
  items: readonly RecipeItemDraft[]
  ingredientIntents?: readonly RecipeIngredientIntent[]
  instructions?: string
  cookedYieldG?: number
  category?: RecipeCategory
  recipeOrigin?:RecipeOrigin
}

export interface ResolvedRecipe {
  id: string
  title: string
  servings: number | null
  items: readonly ResolvedRecipeItem[]
  ingredientIntents?: readonly RecipeIngredientIntent[]
  instructions?: string
  cookedYield?: Quantity
  category?: RecipeCategory
  recipeOrigin?:RecipeOrigin
}

export interface ScaledRecipeItem extends NutritionItem {
  ingredientId: string
  productId?: string
  packageBasis?: PackageBasis
  conversionFactors: ConversionFactors
}

/** An immutable cooking snapshot, separate from the editable recipe. */
export interface ScaledRecipe {
  recipeId: string
  title: string
  servings: number
  items: readonly ScaledRecipeItem[]
  cookedYield?: Quantity
  category?: RecipeCategory
}

function cloneNutritionSources(sources: NutritionSources | undefined): NutritionSources | undefined {
  if (sources === undefined) return undefined
  return {
    ...(sources.label ? { label: { ...sources.label } } : {}),
    ...(sources.product ? { product: { ...sources.product } } : {}),
    ...(sources.ingredient ? { ingredient: { ...sources.ingredient } } : {}),
  }
}

export function normalizeRecipeItem(
  draft: RecipeItemDraft,
  context: RecipeItemContext,
): Result<ResolvedRecipeItem> {
  if (!draft.id || !draft.ingredientId
    || draft.ingredientId !== context.ingredientId
    || draft.productId !== context.productId) {
    return err('INVALID_RECIPE', 'Ингредиент или выбранный товар не соответствует каталогу')
  }
  const isPackageInput = draft.inputUnit === 'package' || draft.inputUnit === 'percent'
  const packageBasis = isPackageInput ? (draft.packageBasis ?? context.packageBasis) : undefined
  if (isPackageInput && (!draft.productId || !packageBasis)) {
    return err('MISSING_PACKAGE', 'Выберите товар и его упаковку')
  }
  if (packageBasis && packageBasis.productId !== draft.productId) {
    return err('INVALID_PACKAGE', 'Фасовка относится к другому товару')
  }
  const factors: ConversionFactors = {
    ...(context.densityGPerMl === undefined ? {} : { densityGPerMl: context.densityGPerMl }),
    ...(context.pieceWeightG === undefined ? {} : { pieceWeightG: context.pieceWeightG }),
  }
  const quantity = normalizeQuantity(
    { amount: draft.inputAmount, unit: draft.inputUnit },
    { baseUnit: context.baseUnit, ...factors, ...(packageBasis ? { packageBasis } : {}) },
  )
  if (!quantity.ok) return quantity
  if (quantity.value.milli === 0) return err('INVALID_QUANTITY', 'Количество ингредиента должно быть больше нуля')
  const sources = cloneNutritionSources(context.nutritionSources)
  // Using the pinned basis for both normalization and persistence prevents a
  // subsequent packaging edit from silently changing the recipe.
  return ok({
    id: draft.id,
    ingredientId: draft.ingredientId,
    inputAmount: draft.inputAmount,
    inputUnit: draft.inputUnit,
    ...(draft.productId === undefined ? {} : { productId: draft.productId }),
    ...(draft.rawText === undefined ? {} : { rawText: draft.rawText }),
    normalizedQty: quantity.value,
    conversionFactors: factors,
    ...(packageBasis ? { packageBasis: clonePackageBasis(packageBasis) } : {}),
    ...(sources ? { nutritionSources: sources } : {}),
  })
}

export function resolveRecipe(
  draft: RecipeDraft,
  contexts: ReadonlyMap<string, RecipeItemContext>,
): Result<ResolvedRecipe> {
  if (!draft.id || !draft.title.trim()) {
    return err('INVALID_RECIPE', 'Укажите название и хотя бы один ингредиент')
  }
  if (draft.category !== undefined && !isRecipeCategory(draft.category)) {
    return err('INVALID_RECIPE', 'Неизвестная категория рецепта')
  }
  if(draft.recipeOrigin!==undefined&&!isRecipeOrigin(draft.recipeOrigin))return err('INVALID_RECIPE','Некорректный источник рецепта')
  const intentError=recipeIntentError(draft)
  if(intentError)return err('INVALID_RECIPE',intentError)
  if (draft.servings!==null&&(!Number.isFinite(draft.servings) || draft.servings <= 0)) {
    return err('INVALID_SERVINGS', 'Количество порций должно быть конечным и положительным')
  }
  const items: ResolvedRecipeItem[] = []
  const ids = new Set<string>()
  for (const item of draft.items) {
    if (ids.has(item.id)) return err('INVALID_RECIPE', 'Повторяющийся идентификатор строки')
    ids.add(item.id)
    const context = contexts.get(item.id)
    if (!context) return err('INVALID_RECIPE', `Не найден ингредиент строки: ${item.id}`)
    const resolved = normalizeRecipeItem(item, context)
    if (!resolved.ok) return resolved
    items.push(resolved.value)
  }
  let cookedYield: Quantity | undefined
  if (draft.cookedYieldG !== undefined) {
    const normalized = normalizeQuantity({ amount: draft.cookedYieldG, unit: 'g' }, { baseUnit: 'g' })
    if (!normalized.ok) return normalized
    if (normalized.value.milli === 0) return err('INVALID_QUANTITY', 'Масса готового блюда должна быть больше нуля')
    cookedYield = normalized.value
  }
  return ok({
    id: draft.id,
    title: draft.title.trim(),
    servings: draft.servings,
    items,
    ...(draft.ingredientIntents===undefined?{}:{ingredientIntents:structuredClone(draft.ingredientIntents)}),
    ...(draft.instructions === undefined ? {} : { instructions: draft.instructions }),
    ...(cookedYield === undefined ? {} : { cookedYield }),
    ...(draft.category === undefined ? {} : { category: draft.category }),
    ...(draft.recipeOrigin===undefined?{}:{recipeOrigin:cloneRecipeOrigin(draft.recipeOrigin)}),
  })
}

export function scaleRecipe(recipe: ResolvedRecipe, servings: number): Result<ScaledRecipe> {
  if (recipe.category !== undefined && !isRecipeCategory(recipe.category)) {
    return err('INVALID_RECIPE', 'Неизвестная категория рецепта')
  }
  if (recipe.servings===null||!Number.isFinite(recipe.servings) || recipe.servings <= 0
    || !Number.isFinite(servings) || servings <= 0) {
    return err('INVALID_SERVINGS', 'Количество порций должно быть конечным и положительным')
  }
  const blocked=recipeOperationBlockReason(recipe)
  if(blocked)return err('INVALID_RECIPE',blocked)
  const items: ScaledRecipeItem[] = []
  for (const item of recipe.items) {
    const quantity = scaleQuantity(item.normalizedQty, recipe.servings, servings)
    if (!quantity.ok) return quantity
    if (quantity.value.milli === 0) return err('INVALID_QUANTITY', 'Расход должен быть больше нуля')
    const sources = cloneNutritionSources(item.nutritionSources)
    items.push({
      id: item.id,
      ingredientId: item.ingredientId,
      normalizedQty: quantity.value,
      conversionFactors: { ...item.conversionFactors },
      ...(item.productId === undefined ? {} : { productId: item.productId }),
      ...(item.packageBasis === undefined ? {} : { packageBasis: clonePackageBasis(item.packageBasis) }),
      ...(sources ? { nutritionSources: sources } : {}),
    })
  }
  let cookedYield: Quantity | undefined
  if (recipe.cookedYield !== undefined) {
    const quantity = scaleQuantity(recipe.cookedYield, recipe.servings, servings)
    if (!quantity.ok) return quantity
    cookedYield = quantity.value
  }
  return ok({
    recipeId: recipe.id,
    title: recipe.title,
    servings,
    items,
    ...(cookedYield === undefined ? {} : { cookedYield }),
    ...(recipe.category === undefined ? {} : { category: recipe.category }),
  })
}
