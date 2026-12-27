import type { RecipeCategory, ResolvedRecipe, ResolvedRecipeItem } from '../../domain/recipes'
import type { Quantity } from '../../domain/quantities'

export interface RecipeRecord {
  id: string
  title: string
  servings: number
  instructions?: string
  cookedYield?: Quantity
  category?: RecipeCategory
  createdAt: string
  updatedAt: string
}

export interface RecipeItemRecord extends ResolvedRecipeItem {
  recipeId: string
  order: number
}

export interface StoredRecipe extends ResolvedRecipe {
  createdAt: string
  updatedAt: string
}
