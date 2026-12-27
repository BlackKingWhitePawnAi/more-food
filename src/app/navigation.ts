export const sections = [
  { id: 'meal-plan', label: 'Рацион', subtitle: 'Календарь приготовления и питание' },
  { id: 'shopping', label: 'Закупки', subtitle: 'План покупок и потребность в продуктах' },
  { id: 'recipes', label: 'Рецепты', subtitle: 'Ваши блюда и размеры порций' },
  { id: 'products', label: 'Продукты', subtitle: 'Каталог, товарные упаковки и запасы' },
] as const

export type SectionId = (typeof sections)[number]['id']

export const defaultSection: SectionId = 'meal-plan'

export function getSection(value: string | null) {
  return sections.find((section) => section.id === value) ?? sections[0]
}
