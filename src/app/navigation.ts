export const sections = [
  { id: 'meal-plan', testId: 'tour-nav-meal-plan', labelKey: 'nav.mealPlan', subtitleKey: 'nav.mealPlanSubtitle' },
  { id: 'shopping', testId: 'tour-nav-shopping', labelKey: 'nav.shopping', subtitleKey: 'nav.shoppingSubtitle' },
  { id: 'recipes', testId: 'tour-nav-recipes', labelKey: 'nav.recipes', subtitleKey: 'nav.recipesSubtitle' },
  { id: 'products', testId: 'tour-nav-products', labelKey: 'nav.products', subtitleKey: 'nav.productsSubtitle' },
  { id: 'analytics', testId: 'tour-nav-analytics', labelKey: 'nav.analytics', subtitleKey: 'nav.analyticsSubtitle' },
] as const

export type SectionId = (typeof sections)[number]['id']

export const defaultSection: SectionId = 'meal-plan'

export function getSection(value: string | null) {
  return sections.find((section) => section.id === value) ?? sections[0]
}
