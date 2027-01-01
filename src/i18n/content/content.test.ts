import {searchIngredients} from '../../domain/catalogue/search'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { parseStarterCatalog, starterCategories, starterDiets, starterRecipeOrigin, starterUnits } from '../../domain/recipe-templates'
import { parseNormalizedStarterCatalog } from '../../domain/recipe-templates/normalized'
import { starterIngredients } from '../../infrastructure/catalogue/seed'
import { expandedStarterIngredients } from '../../infrastructure/catalogue/seed-v2'
import { normalizeSearch } from '../../domain/catalogue/validation'
import type { Ingredient } from '../../domain/catalogue/types'
import { buildReadyIngredientVocabulary, ingredientPresentation, seedVocabulary } from './ingredients'
import { starterCategoryLabel, starterDietLabel, starterRecipeSearchFields, starterUnitLabel } from './starter'

const source = parseStarterCatalog(JSON.parse(readFileSync('public/data/unitools-recipes-v2.json', 'utf8')))
const normalized = parseNormalizedStarterCatalog(JSON.parse(readFileSync('public/data/starter-normalized-v1.json', 'utf8')), source)

describe('read-only bilingual embedded content', () => {
  it('covers every stable legacy and expanded seed ID without touching domain values', () => {
    const all = expandedStarterIngredients()
    expect(seedVocabulary.size).toBe(209)
    for (const item of [...starterIngredients(), ...all]) {
      const before = structuredClone(item)
      const en = ingredientPresentation(item, 'en'), ru = ingredientPresentation(item, 'ru')
      expect(en.id).toBe(item.id)
      expect(ru.name).toBe(item.name)
      expect(ru.category).toBe(item.category)
      expect(en.name).not.toMatch(/\p{Script=Cyrillic}/u)
      expect(en.category).not.toMatch(/\p{Script=Cyrillic}/u)
      expect(en.searchFields).toEqual(ru.searchFields)
      expect(en.searchFields).toContain(item.name)
      expect(en.searchFields).toContain(en.name)
      expect(item).toEqual(before)
    }
    const raw = all.find(item => item.id === 'seed:buckwheat-dry')!
    const cooked = all.find(item => item.id === 'seed:usda-buckwheat-cooked')!
    expect(ingredientPresentation(raw, 'en').name).toBe('Dry buckwheat groats')
    expect(ingredientPresentation(cooked, 'en').name).toContain('cooked')
    expect(seedVocabulary.get(raw.id)?.nutritionReference?.fdcId).toBe('170685')
    expect(seedVocabulary.get(cooked.id)?.nutritionReference?.fdcId).toBe('170686')
    expect(seedVocabulary.get('seed:milk')?.nutritionReference).toBeUndefined()
  })

  it('finds a seed using either language and returns the original object',()=>{
    const items=expandedStarterIngredients()
    const original=items.find(item=>item.id==='seed:buckwheat-dry')!
    const project=(item:Ingredient)=>ingredientPresentation(item,'en')
    const before=structuredClone(original)
    for(const query of [original.name,project(original).name]){
      const matches=searchIngredients(items,query,project,'en')
      expect(matches.find(item=>item.id===original.id)).toBe(original)
    }
    expect(original).toEqual(before)
  })

  it('does not replace user-edited labels, copied IDs, user categories or source data', () => {
    const seed = starterIngredients()[0]!
    for (const item of [
      { ...seed, name: 'Мой продукт' },
      { ...seed, id: 'copied' },
      { ...seed, source: 'manual' as const },
      { ...seed, sourceId: 'unrelated' },
    ]) {
      const en = ingredientPresentation(item, 'en')
      expect(en.name).toBe(item.name)
      expect(en.searchFields).toEqual([...new Set([item.name, ...item.aliases])])
      expect(en.vocabulary).toBeUndefined()
    }
    const edited = { ...seed, category: 'Моя группа', aliases: ['Мой псевдоним'] }
    expect(ingredientPresentation(edited, 'en').category).toBe('Моя группа')
    expect(ingredientPresentation(edited, 'en').searchFields).toContain('Мой псевдоним')
  })

  it('joins every normalized ingredient to exactly one source English label without duplicating domain entities', () => {
    const vocab = buildReadyIngredientVocabulary(source, normalized)
    expect(vocab.size).toBe(1434)
    for (const definition of normalized.ingredients.values()) {
      const entry = vocab.get(definition.id)!
      expect(entry.name.en.trim()).not.toBe('')
      expect(entry.name.ru).toBe(definition.name)
      expect(entry.license).toBe('CC BY-SA 4.0')
      expect(entry.baseUnit).toBe(definition.unit)
      const item: Ingredient = {
        id: definition.id, name: definition.name, nameNormalized: normalizeSearch(definition.name),
        aliases: [definition.sourceName], baseUnit: definition.unit, source: 'seed', sourceId: definition.id,
        ...(definition.nutrition ? { defaultNutrition: definition.nutrition } : {}),
      }
      expect(ingredientPresentation(item, 'en', vocab).name).toBe(entry.name.en)
      expect(ingredientPresentation({ ...item, id: definition.id + ':1' }, 'en', vocab).name).toBe(entry.name.en)
      expect(ingredientPresentation({ ...item, name: 'Моё название' }, 'en', vocab).name).toBe('Моё название')
      expect(ingredientPresentation(item, 'ru', vocab).name).toBe(definition.name)
      expect(ingredientPresentation(item, 'en')).toEqual(ingredientPresentation(item, 'en', vocab)) // bundled source-derived vocabulary
    }
    const changed = structuredClone(source)
    const seen = new Set<string>()
    const duplicate = [...normalized.recipes.values()].flatMap(recipe => recipe.rows.flatMap(row => row.kind === 'note' ? [] : [{ slug: recipe.slug, row }])).find(({ row }) => {
      if (seen.has(row.ingredientId)) return true
      seen.add(row.ingredientId)
      return false
    })!
    changed.recipes.find(recipe => recipe.slug === duplicate.slug)!.ingredients[duplicate.row.row]!.name.en = 'Test change'
    expect(() => buildReadyIngredientVocabulary(changed, normalized)).toThrow(/Ambiguous English name/)
  })

  it('preserves source recipe/country IDs and source attribution; bilingual search matches the same template', () => {
    expect(source.recipes).toHaveLength(501)
    expect(source.countries).toHaveLength(127)
    const carbonara = source.recipes.find(r => r.slug === 'spaghetti-carbonara')!
    const italy = source.countries.find(c => c.code === carbonara.country)!
    const before = structuredClone(carbonara)
    const fields = starterRecipeSearchFields(carbonara, italy).map(normalizeSearch)
    for (const query of ['Спагетти карбонара', 'Spaghetti carbonara', 'Spaghetti alla carbonara', 'Италия', 'Italy', 'Main course', 'Основное блюдо', 'Яичные желтки', 'Egg yolks']) {
      expect(fields).toContain(normalizeSearch(query))
    }
    expect(carbonara).toEqual(before)
    expect(starterRecipeOrigin(carbonara)).toMatchObject({ sourceId: 'unitools:spaghetti-carbonara', license: 'CC BY-SA 4.0' })
    for (const category of starterCategories) expect(starterCategoryLabel(category, 'en')).toBeTruthy()
    for (const diet of starterDiets) expect(starterDietLabel(diet, 'en')).toBeTruthy()
    for (const unit of starterUnits) expect(starterUnitLabel(unit, 'en')).toBeTruthy()
  })
})
