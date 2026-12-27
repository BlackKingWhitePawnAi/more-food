import { describe, expect, it } from 'vitest'
import { calculateConsumption, calculateNutrition, kilojoulesToKcal, type Nutrition } from './index'

const exampleNutrition: Nutrition = {
  basis: 'per100g', kcal: 200, proteinG: 20, fatG: 10, carbsG: 5,
}

describe('nutrition', () => {
  it('calculates whole, serving, and actual cooked 100g values with no raw/cooked inference', () => {
    const recipe = {
      servings: 2,
      items: [{
        id: 'item', normalizedQty: { milli: 500_000, unit: 'g' as const },
        nutritionSources: { label: exampleNutrition },
      }],
    }
    const result = calculateNutrition(recipe)
    if (!result.ok) throw new Error(result.error.message)
    expect(result.value.whole.kcal).toEqual({ known: 1000, status: 'complete', estimated: false, knownItems: 1, missingItems: 0 })
    expect(result.value.perServing.proteinG.known).toBe(50)
    expect(result.value.per100gCooked).toBeUndefined()
    const cooked = calculateNutrition({ ...recipe, cookedYield: { milli: 400_000, unit: 'g' } })
    if (!cooked.ok) throw new Error(cooked.error.message)
    expect(cooked.value.per100gCooked?.kcal.known).toBe(250)
  })

  it('tracks known subtotal and incomplete status, with known zero distinct from unknown', () => {
    const result = calculateNutrition({
      servings: 2,
      items: [
        { id: 'a', normalizedQty: { milli: 100_000, unit: 'g' }, nutritionSources: { label: { ...exampleNutrition, fatG: 0, carbsG: null } } },
        { id: 'b', normalizedQty: { milli: 100_000, unit: 'g' } },
      ],
    })
    if (!result.ok) throw new Error(result.error.message)
    expect(result.value.whole.kcal).toMatchObject({ known: 200, status: 'partial', knownItems: 1, missingItems: 1 })
    expect(result.value.whole.fatG).toMatchObject({ known: 0, status: 'partial', knownItems: 1 })
    expect(result.value.whole.carbsG).toMatchObject({ known: 0, status: 'unknown', knownItems: 0, missingItems: 2 })
    expect(result.value.perServing.kcal).toMatchObject({ known: 100, status: 'partial' })
  })

  it('prioritizes label over catalog, falls through per field, and marks ingredient estimates', () => {
    const result = calculateNutrition({
      servings: 1,
      items: [{
        id: 'item',
        normalizedQty: { milli: 100_000, unit: 'g' },
        nutritionSources: {
          label: { ...exampleNutrition, proteinG: null, fatG: 0, carbsG: null },
          product: { ...exampleNutrition, kcal: 999, proteinG: 15, carbsG: null },
          ingredient: { ...exampleNutrition, carbsG: 12 },
        },
      }],
    })
    if (!result.ok) throw new Error(result.error.message)
    expect(result.value.whole.kcal).toMatchObject({ known: 200, estimated: false })
    expect(result.value.whole.proteinG).toMatchObject({ known: 15, estimated: false })
    expect(result.value.whole.fatG).toMatchObject({ known: 0, estimated: false })
    expect(result.value.whole.carbsG).toMatchObject({ known: 12, estimated: true })
  })

  it('does not convert ml to g without density, and does not round derived nutrition mass to milli', () => {
    const item = { id: 'oil', normalizedQty: { milli: 100_000, unit: 'ml' as const }, nutritionSources: { label: exampleNutrition } }
    const unknown = calculateNutrition({ servings: 1, items: [item] })
    if (!unknown.ok) throw new Error(unknown.error.message)
    expect(unknown.value.whole.kcal.status).toBe('unknown')
    expect(unknown.value.warnings).toContainEqual({ itemId: 'oil', nutrient: 'kcal', source: 'label', reason: 'conversion-unavailable' })
    const known = calculateNutrition({ servings: 1, items: [{ ...item, conversionFactors: { densityGPerMl: 0.92 } }] })
    if (!known.ok) throw new Error(known.error.message)
    expect(known.value.whole.kcal.known).toBe(184)
    const tiny = calculateNutrition({
      servings: 1,
      items: [{
        id: 'tiny',
        normalizedQty: { milli: 1, unit: 'pcs' },
        conversionFactors: { pieceWeightG: 0.1 },
        nutritionSources: { label: exampleNutrition },
      }],
    })
    if (!tiny.ok) throw new Error(tiny.error.message)
    expect(tiny.value.whole.kcal.known).toBeCloseTo(0.0002, 10)
  })

  it('aggregates consumption on different days, not the cooking event, and preserves incomplete subtotal', () => {
    const recipe = calculateNutrition({
      servings: 2,
      items: [{
        id: 'meal', normalizedQty: { milli: 100_000, unit: 'g' },
        nutritionSources: { ingredient: { ...exampleNutrition, carbsG: null } },
      }],
    })
    if (!recipe.ok) throw new Error(recipe.error.message)
    const monday = calculateConsumption([{ perServing: recipe.value.perServing, consumedServings: 1 }])
    const tuesday = calculateConsumption([{ perServing: recipe.value.perServing, consumedServings: 1 }])
    const week = calculateConsumption([
      { perServing: recipe.value.perServing, consumedServings: 1 },
      { perServing: recipe.value.perServing, consumedServings: 1 },
    ])
    expect(monday).toMatchObject({ ok: true, value: { kcal: { known: 100, estimated: true }, carbsG: { status: 'unknown' } } })
    expect(tuesday).toEqual(monday)
    expect(week).toMatchObject({ ok: true, value: { kcal: { known: 200, estimated: true }, carbsG: { status: 'unknown' } } })
  })

  it('rejects unsafe serving/yield values and never reports nonfinite or negative nutrient data as known', () => {
    expect(calculateNutrition({ servings: 0, items: [] })).toMatchObject({ ok: false, error: { code: 'INVALID_SERVINGS' } })
    expect(calculateNutrition({ servings: 1, items: [], cookedYield: { milli: 0, unit: 'g' } }))
      .toMatchObject({ ok: false, error: { code: 'INVALID_QUANTITY' } })
    const invalid = calculateNutrition({
      servings: 1,
      items: [{
        id: 'invalid', normalizedQty: { milli: 100_000, unit: 'g' },
        nutritionSources: { label: { ...exampleNutrition, kcal: Infinity, proteinG: -5, fatG: NaN } },
      }],
    })
    expect(invalid).toMatchObject({
      ok: true, value: { whole: { kcal: { status: 'unknown' }, proteinG: { status: 'unknown' }, fatG: { status: 'unknown' }, carbsG: { status: 'complete' } } },
    })
    const kcal = kilojoulesToKcal(418.4)
    if (!kcal.ok) throw new Error(kcal.error.message)
    expect(kcal.value).toBeCloseTo(100, 12)
    expect(kilojoulesToKcal(-1)).toMatchObject({ ok: false })
  })
})
