import type { Ingredient, Product } from './types'
import { normalizeSearch } from './validation'

function rank(query: string, fields: readonly string[]): number {
  const normalized = fields.map(normalizeSearch)
  if (!query) return 1
  if (normalized.includes(query)) return 4
  if (normalized.some(value => value.startsWith(query))) return 3
  const tokens = query.split(' ')
  if (tokens.every(token => normalized.some(value => value.split(' ').some(word => word.startsWith(token))))) return 2
  if (tokens.every(token => normalized.some(value => value.includes(token)))) return 1
  return 0
}

export function searchIngredients(ingredients: readonly Ingredient[], query: string, project?: (ingredient: Ingredient) => {name:string;searchFields:readonly string[]}, locale = 'ru'): Ingredient[] {
  const normalized = normalizeSearch(query)
  return ingredients.map(ingredient => ({ ingredient, score: rank(normalized, project?.(ingredient).searchFields ?? [ingredient.name, ...ingredient.aliases]) }))
    .filter(entry => entry.score > 0)
    .sort((a, b) => b.score - a.score || (project?.(a.ingredient).name ?? a.ingredient.name).localeCompare(project?.(b.ingredient).name ?? b.ingredient.name, locale))
    .map(entry => entry.ingredient)
}

export function searchProducts(products: readonly Product[], ingredients: readonly Ingredient[], query: string,project?:(product:Product,ingredient:Ingredient|undefined)=>{name:string;searchFields:readonly string[]},locale='ru'): Product[] {
  const normalized = normalizeSearch(query)
  const byId = new Map(ingredients.map(ingredient => [ingredient.id, ingredient]))
  return products.map(product => {
    const ingredient = byId.get(product.ingredientId)
    const fields = [product.name, product.brand ?? '', product.gtin14 ?? '',
      ...(ingredient ? [ingredient.name, ...ingredient.aliases] : [])]
    return { product, score: rank(normalized, project?.(product,ingredient).searchFields??fields),name:project?.(product,ingredient).name??product.name }
  }).filter(entry => entry.score > 0)
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name,locale))
    .map(entry => entry.product)
}
