import type { Ingredient } from '../../domain/catalogue/types'
import type { SearchOption } from '../../ui/SearchSelect'
import type {BuiltInLocale} from '../../i18n/locale'
import {createTranslator} from '../../i18n/translate'
import {ingredientPresentation} from '../../i18n/content/ingredients'

/** Search by the canonical local ID; translated names and aliases are
 * presentation keywords, not replacement names in stored records. */
export function ingredientOptions(ingredients: readonly Ingredient[], candidateIds?: readonly string[],locale:BuiltInLocale='ru'): SearchOption[] {
  const t=createTranslator(locale)
  const ordered=ingredients.map(ingredient=>({ingredient,presentation:ingredientPresentation(ingredient,locale)}))
    .sort((a,b)=>a.presentation.name.localeCompare(b.presentation.name,locale))
  const candidates=candidateIds?new Set(candidateIds):undefined
  const option=({ingredient,presentation}:typeof ordered[number]):SearchOption=>({
    value:ingredient.id,label:presentation.name,keywords:[...presentation.searchFields],
    ...(candidates?{group:t(candidates.has(ingredient.id)?'recipe.row.candidates':'recipe.row.restCatalogue')}:{})
  })
  return [{value:'',label:t('recipe.row.chooseIngredient')},...(
    candidates ? [...ordered.filter(item=>candidates.has(item.ingredient.id)),...ordered.filter(item=>!candidates.has(item.ingredient.id))] : ordered
  ).map(option)]
}
