import type { Ingredient, Product } from './types'
import { normalizeSearch } from './validation'

function rank(query: string, fields: string[]): number {
  const normalized = fields.map(normalizeSearch)
  if (!query) return 1
  if (normalized.includes(query)) return 4
  if (normalized.some(value => value.startsWith(query))) return 3
  const tokens = query.split(' ')
  if (tokens.every(token => normalized.some(value => value.split(' ').some(word => word.startsWith(token))))) return 2
  if (tokens.every(token => normalized.some(value => value.includes(token)))) return 1
  return 0
}

export function searchIngredients(ingredients: readonly Ingredient[], query: string): Ingredient[] {
  const normalized = normalizeSearch(query)
  return ingredients.map(ingredient => ({ ingredient, score: rank(normalized, [ingredient.name, ...ingredient.aliases]) }))
    .filter(entry => entry.score > 0)
    .sort((a, b) => b.score - a.score || a.ingredient.name.localeCompare(b.ingredient.name, 'ru'))
    .map(entry => entry.ingredient)
}

export function searchProducts(products: readonly Product[], ingredients: readonly Ingredient[], query: string): Product[] {
  const normalized = normalizeSearch(query)
  const byId = new Map(ingredients.map(ingredient => [ingredient.id, ingredient]))
  return products.map(product => {
    const ingredient = byId.get(product.ingredientId)
    const fields = [product.name, product.brand ?? '', product.gtin14 ?? '',
      ...(ingredient ? [ingredient.name, ...ingredient.aliases] : [])]
    return { product, score: rank(normalized, fields) }
  }).filter(entry => entry.score > 0)
    .sort((a, b) => b.score - a.score || a.product.name.localeCompare(b.product.name, 'ru'))
    .map(entry => entry.product)
}
