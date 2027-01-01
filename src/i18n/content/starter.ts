import type { StarterCatalog, StarterRecipeTemplate, StarterCategory, StarterDiet, StarterUnit } from '../../domain/recipe-templates'
import type { ContentLocale, BilingualText } from './ingredients'

const categories: Readonly<Record<StarterCategory, BilingualText>> = {
  main: { en: 'Main course', ru: 'Основное блюдо' }, soup: { en: 'Soup', ru: 'Суп' },
  dessert: { en: 'Dessert', ru: 'Десерт' }, snack: { en: 'Snack', ru: 'Закуска' },
  breakfast: { en: 'Breakfast', ru: 'Завтрак' }, bread: { en: 'Bread', ru: 'Хлеб' },
  side: { en: 'Side dish', ru: 'Гарнир' }, salad: { en: 'Salad', ru: 'Салат' },
  sauce: { en: 'Sauce', ru: 'Соус' }, drink: { en: 'Drink', ru: 'Напиток' },
}
const diets: Readonly<Record<StarterDiet, BilingualText>> = {
  vegetarian: { en: 'Vegetarian', ru: 'Вегетарианское' },
  vegan: { en: 'Vegan', ru: 'Веганское' },
  pescatarian: { en: 'Pescatarian', ru: 'Пескетарианское' },
  'gluten-free': { en: 'Gluten-free', ru: 'Без глютена' },
}
const units: Readonly<Record<StarterUnit, BilingualText>> = {
  g: { en: 'g', ru: 'г' }, kg: { en: 'kg', ru: 'кг' }, ml: { en: 'ml', ru: 'мл' },
  l: { en: 'L', ru: 'л' }, piece: { en: 'pcs', ru: 'шт.' },
  tsp: { en: 'tsp', ru: 'ч. л.' }, tbsp: { en: 'tbsp', ru: 'ст. л.' },
  clove: { en: 'clove(s)', ru: 'зубчик(и)' }, pinch: { en: 'pinch', ru: 'щепотка' },
  sprig: { en: 'sprig', ru: 'веточка' }, slice: { en: 'slice', ru: 'ломтик' },
  toTaste: { en: 'to taste', ru: 'по вкусу' },
}
export const starterCategoryLabel = (category: StarterCategory, locale: ContentLocale) => categories[category][locale]
export const starterDietLabel = (diet: StarterDiet, locale: ContentLocale) => diets[diet][locale]
export const starterUnitLabel = (unit: StarterUnit, locale: ContentLocale) => units[unit][locale]

/** Search across source and translated names in either UI language. The result
 * stays the original template/slug; no second domain entity is constructed. */
export function starterRecipeSearchFields(template: StarterRecipeTemplate, country?: StarterCatalog['countries'][number]): string[] {
  return [
    template.name.en, template.name.ru, template.nativeName ?? '',
    categories[template.category].en, categories[template.category].ru,
    ...(country ? [country.name.en, country.name.ru, country.cuisine.en, country.cuisine.ru] : []),
    ...template.ingredients.flatMap(item => [item.name.en, item.name.ru]),
  ]
}
