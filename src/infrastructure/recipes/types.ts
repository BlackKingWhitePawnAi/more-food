import type {RestaurantRecipeRecord,RestaurantRecipeItemRecord,StoredRestaurantRecipe} from '../../domain/venues'
import type { RecipeCategory, RecipeOrigin, RecipeIngredientIntent, ResolvedRecipe, ResolvedRecipeItem } from '../../domain/recipes'
import type { Quantity } from '../../domain/quantities'

export interface RecipeRecord {
  sourceKind?:'home'
  id: string
  title: string
  servings: number | null
  ingredientIntents?: readonly RecipeIngredientIntent[]
  instructions?: string
  cookedYield?: Quantity
  category?: RecipeCategory
  recipeOrigin?:RecipeOrigin
  createdAt: string
  updatedAt: string
}

export interface RecipeItemRecord extends ResolvedRecipeItem {
  sourceKind?:'home'
  recipeId: string
  order: number
}

export interface StoredRecipe extends ResolvedRecipe {
  sourceKind?:'home'
  createdAt: string
  updatedAt: string
}

export type AnyRecipeRecord=RecipeRecord|RestaurantRecipeRecord
export type AnyRecipeItemRecord=RecipeItemRecord|RestaurantRecipeItemRecord
export type AnyStoredRecipe=StoredRecipe|StoredRestaurantRecipe
export const isHomeRecipe=(r:AnyRecipeRecord):r is RecipeRecord=>r.sourceKind===undefined||r.sourceKind==='home'
export const isHomeRecipeItem=(r:AnyRecipeItemRecord):r is RecipeItemRecord=>r.sourceKind===undefined||r.sourceKind==='home'
