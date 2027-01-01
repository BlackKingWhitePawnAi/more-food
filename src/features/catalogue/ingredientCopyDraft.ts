import type { Ingredient, IngredientDraft } from '../../domain/catalogue/types'
import { normalizeSearch } from '../../domain/catalogue/validation'

/** The copy is a draft only: no ID or links exist until the user saves it. */
export type IngredientCopyDraft = Omit<IngredientDraft, 'id'>

export function ingredientCopyDraft(original: Ingredient, ingredients: readonly Ingredient[], formatName:(suffix:number)=>string=(suffix=>original.name+ (suffix===1?' (копия)':' (копия '+suffix+')'))): IngredientCopyDraft {
  const used = new Set(ingredients.flatMap(item => [item.name, ...item.aliases]).map(normalizeSearch))
  let name = formatName(1)
  for (let suffix = 2; used.has(normalizeSearch(name)); suffix++) {
    name = formatName(suffix)
  }
  return {
    name,
    aliases: [],
    source: original.source,
    ...(original.sourceId !== undefined ? { sourceId: original.sourceId } : {}),
    ...(original.sourceUrl !== undefined ? { sourceUrl: original.sourceUrl } : {}),
    ...(original.retrievedAt !== undefined ? { retrievedAt: original.retrievedAt } : {}),
    ...(original.license !== undefined ? { license: original.license } : {}),
    ...(original.category !== undefined ? { category: original.category } : {}),
    baseUnit: original.baseUnit,
    ...(original.densityGPerMl !== undefined ? { densityGPerMl: original.densityGPerMl } : {}),
    ...(original.pieceWeightG !== undefined ? { pieceWeightG: original.pieceWeightG } : {}),
    ...(original.defaultNutrition !== undefined ? { defaultNutrition: { ...original.defaultNutrition } } : {}),
  }
}
