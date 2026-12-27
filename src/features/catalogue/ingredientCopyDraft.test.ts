import { describe, expect, it } from 'vitest'
import type { Ingredient } from '../../domain/catalogue/types'
import { ingredientCopyDraft } from './ingredientCopyDraft'

const original: Ingredient = {
  id: 'original', name: 'Свёкла', nameNormalized: 'свекла', aliases: ['Буряк'],
  category: 'Овощи', baseUnit: 'g', densityGPerMl: 1.25, pieceWeightG: 150,
  defaultNutrition: { basis: 'per100g', kcal: 42, proteinG: 0, fatG: null, carbsG: 8 },
  source: 'seed', sourceId: 'test', sourceUrl: 'https://example.com/', license: 'CC0',
  retrievedAt: '2026-01-01T00:00:00.000Z', preferredProductId: 'sku',
}
describe('ingredient copy draft', () => {
  it('copies reference values and credit but never identity, aliases or preference', () => {
    const draft = ingredientCopyDraft(original, [original])
    expect(draft).toEqual({
      name: 'Свёкла (копия)', aliases: [], category: 'Овощи', baseUnit: 'g',
      densityGPerMl: 1.25, pieceWeightG: 150, defaultNutrition: original.defaultNutrition,
      source: 'seed', sourceId: 'test', sourceUrl: 'https://example.com/', license: 'CC0',
      retrievedAt: '2026-01-01T00:00:00.000Z',
    })
    if (draft.defaultNutrition) draft.defaultNutrition.proteinG = 3
    expect(original.defaultNutrition?.proteinG).toBe(0)
    expect(original.aliases).toEqual(['Буряк'])
  })
  it('avoids existing normalized names and aliases, including ё and punctuation', () => {
    expect(ingredientCopyDraft(original, [
      original,
      { ...original, id: 'copy', name: 'СВЕКЛА — КОПИЯ' },
      { ...original, id: 'alias', name: 'Другая', aliases: ['Свёкла (копия 2)'] },
    ]).name).toBe('Свёкла (копия 3)')
  })
})
