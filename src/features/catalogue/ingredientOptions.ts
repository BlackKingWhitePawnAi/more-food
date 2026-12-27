import type { Ingredient } from '../../domain/catalogue/types'
import type { SearchOption } from '../../ui/SearchSelect'

/** Search by the canonical local ID; aliases are keywords, not replacement names. */
export function ingredientOptions(ingredients: readonly Ingredient[], candidateIds?: readonly string[]): SearchOption[] {
  const ordered = [...ingredients].sort((a,b)=>a.name.localeCompare(b.name,'ru'))
  const candidates = candidateIds ? new Set(candidateIds) : undefined
  const option = (ingredient:Ingredient):SearchOption => ({
    value:ingredient.id,label:ingredient.name,keywords:ingredient.aliases,
    ...(candidates?{group:candidates.has(ingredient.id)?'Кандидаты из текста':'Остальной каталог'}:{})
  })
  return [{value:'',label:'Выберите ингредиент'},...(
    candidates ? [...ordered.filter(item=>candidates.has(item.id)),...ordered.filter(item=>!candidates.has(item.id))] : ordered
  ).map(option)]
}
