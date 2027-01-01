import readySource from './ready-vocabulary.json'
import type { Ingredient } from '../../domain/catalogue/types'
import type { StarterCatalog } from '../../domain/recipe-templates'
import type { NormalizedStarterCatalog } from '../../domain/recipe-templates/normalized'
import { starterIngredients } from '../../infrastructure/catalogue/seed'
import { expandedStarterIngredients } from '../../infrastructure/catalogue/seed-v2'
import { usdaSeedRows } from '../../infrastructure/catalogue/usda-seed-data'

export type ContentLocale = 'en' | 'ru'
export interface BilingualText { readonly en: string; readonly ru: string }

/** Reviewed vocabulary for the original project-authored 64 stable seed IDs.
 * Keep generic vocabulary generic, independently of any nutritional reference. */
const legacyEnglish: Readonly<Record<string, string>> = {
  'buckwheat-dry': 'Dry buckwheat groats', 'buckwheat-flour': 'Buckwheat flour',
  'rice-dry': 'Dry rice', 'oat-flakes': 'Rolled oats', 'millet-dry': 'Dry millet',
  'barley-dry': 'Pearl barley', 'bulgur-dry': 'Dry bulgur', 'couscous-dry': 'Dry couscous',
  'lentils-dry': 'Dry lentils', 'chickpeas-dry': 'Dry chickpeas', 'beans-dry': 'Dry beans',
  semolina: 'Semolina', 'pasta-dry': 'Dry pasta', 'wheat-flour': 'Wheat flour',
  'rye-flour': 'Rye flour', bread: 'Bread', yeast: 'Yeast',
  'chicken-breast': 'Raw chicken breast', 'chicken-thigh': 'Raw chicken thigh',
  'turkey-breast': 'Raw turkey breast fillet', beef: 'Raw beef', pork: 'Raw pork',
  salmon: 'Raw salmon', pollock: 'Raw Alaska pollock', shrimp: 'Raw shrimp',
  'chicken-egg': 'Chicken egg', milk: 'Milk', kefir: 'Kefir', cream: 'Cream',
  'sour-cream': 'Sour cream', curd: 'Curd cheese', yogurt: 'Plain yogurt', cheese: 'Cheese',
  butter: 'Butter', potato: 'Raw potatoes', onion: 'Onion', carrot: 'Carrots',
  beetroot: 'Beetroot', cabbage: 'White cabbage', tomato: 'Tomatoes', cucumber: 'Cucumbers',
  pepper: 'Sweet bell pepper', zucchini: 'Zucchini', broccoli: 'Broccoli', garlic: 'Garlic',
  dill: 'Dill', parsley: 'Parsley', mushrooms: 'Button mushrooms', apple: 'Apples',
  banana: 'Bananas', orange: 'Oranges', lemon: 'Lemon', strawberry: 'Strawberries',
  'sunflower-oil': 'Sunflower oil', 'olive-oil': 'Olive oil', salt: 'Table salt',
  sugar: 'Granulated sugar', honey: 'Honey', 'black-pepper': 'Ground black pepper',
  'soy-sauce': 'Soy sauce', vinegar: 'Table vinegar', water: 'Water',
  coffee: 'Ground coffee', tea: 'Loose-leaf tea',
}

const categoryEnglish: Readonly<Record<string, string>> = {
  'Крупы и бобовые': 'Grains and legumes', 'Мука и выпечка': 'Flour and baking',
  'Мясо и рыба': 'Meat and fish', 'Молочное и яйца': 'Dairy and eggs',
  'Овощи и зелень': 'Vegetables and herbs', 'Фрукты и ягоды': 'Fruit and berries',
  'Масла и приправы': 'Oils and seasonings', 'Напитки': 'Drinks',
  'Орехи и семена': 'Nuts and seeds',
}

export interface VocabularyEntry {
  readonly id: string
  readonly name: BilingualText
  readonly category?: BilingualText
  readonly englishAliases: readonly string[]
  readonly sourceIds: readonly string[]
  readonly baseUnit: Ingredient['baseUnit']
  readonly attribution: 'More Food' | 'USDA FoodData Central' | 'UniTools'
  readonly license: string
  readonly nutritionReference?: { readonly source: 'USDA FoodData Central'; readonly fdcId: string; readonly license: 'CC0-1.0' }
}

const legacy = new Map(starterIngredients().map(item => [item.id, item]))
const usda = new Map(usdaSeedRows.map(row => ['seed:' + row.slug, row]))
export const seedVocabulary: ReadonlyMap<string, VocabularyEntry> = new Map(expandedStarterIngredients().map(item => {
  const original = legacy.get(item.id)
  const source = usda.get(item.id)
  // The original USDA description is directly traceable to the source FDC ID.
  // Do not invent a nutritional match for generic seed records.
  const english = original ? legacyEnglish[original.sourceId!] : source?.description
  const englishCategory = item.category ? categoryEnglish[item.category] : undefined
  if (!english || (item.category && !englishCategory)) throw new Error('Incomplete seed vocabulary: ' + item.id)
  const entry: VocabularyEntry = {
    id: item.id, name: { en: english, ru: item.name },
    ...(item.category && englishCategory ? { category: { en: englishCategory, ru: item.category } } : {}),
    englishAliases: source ? [source.description] : [],
    sourceIds: [...new Set([original?.sourceId, source?.fdcId].filter((id): id is string => id !== undefined))],
    baseUnit: item.baseUnit,
    attribution: original ? 'More Food' : 'USDA FoodData Central',
    license: original ? 'MIT' : 'CC0-1.0',
    ...(source ? { nutritionReference: { source: 'USDA FoodData Central', fdcId: source.fdcId, license: 'CC0-1.0' } } : {}),
  }
  return [item.id, entry]
}))

const normalizedSuffixes: Readonly<Record<string, string>> = {
  '': '', ' (по объёму)': ' (by volume)', ' (веточки)': ' (sprigs)', ' (ломтики)': ' (slices)',
}

/** Join verified source rows without guessing their matching translation from a
 * name or changing the normalizer's ID, nutrition references, units or measures.
 * Call with the two catalogs already validated by their existing parsers. */
export function buildReadyIngredientVocabulary(source: StarterCatalog, normalized: NormalizedStarterCatalog): ReadonlyMap<string, VocabularyEntry> {
  const output = new Map<string, VocabularyEntry>()
  for (const template of source.recipes) {
    const normalizedRecipe = normalized.recipes.get(template.slug)
    if (!normalizedRecipe) throw new Error('Missing normalized recipe: ' + template.slug)
    for (const row of normalizedRecipe.rows) {
      if (row.kind === 'note') continue
      const definition = normalized.ingredients.get(row.ingredientId)
      const original = template.ingredients[row.row]
      if (!definition || !original || !definition.name.startsWith(definition.sourceName)) throw new Error('Missing source ingredient: ' + row.ingredientId)
      const suffix = normalizedSuffixes[definition.name.slice(definition.sourceName.length)]
      if (suffix === undefined) throw new Error('Unknown normalized name suffix: ' + row.ingredientId)
      const english = original.name.en + suffix
      const existing = output.get(definition.id)
      if (existing && existing.name.en !== english) throw new Error('Ambiguous English name: ' + definition.id)
      output.set(definition.id, {
        id: definition.id, name: { en: english, ru: definition.name },
        englishAliases: [original.name.en], sourceIds: [definition.id],
        baseUnit: definition.unit, attribution: 'UniTools',
        license: 'CC BY-SA 4.0',
        ...(definition.fdcId ? { nutritionReference: { source: 'USDA FoodData Central', fdcId: definition.fdcId, license: 'CC0-1.0' } } : {}),
      })
    }
  }
  if (output.size !== normalized.ingredients.size) throw new Error('Incomplete normalized vocabulary')
  return output
}

/** Bundled, compact source-derived names; verified against both source catalogs
 * in CI. Available even before the optional recipe library is downloaded. */
const bundledReadyVocabulary:ReadonlyMap<string,VocabularyEntry>=new Map(readySource.rows.map(row=>{
 const [id,ru,en,alias,unit,fdcId]=row as [string,string,string,string,Ingredient['baseUnit'],string|null]
 const entry:VocabularyEntry={id,name:{en,ru},englishAliases:[alias],sourceIds:[id],baseUnit:unit,
  attribution:'UniTools',license:'CC BY-SA 4.0',...(fdcId?{nutritionReference:{source:'USDA FoodData Central',fdcId,license:'CC0-1.0'}}:{})}
 return [id,entry]
}))

/** Only an unchanged built-in label with matching source, identity and unit can
 * be localized. User-edited labels, aliases, copies and imported content remain
 * original; provenance alone does not authorize overwriting user content. */
function matchVocabulary(item: Ingredient, ready: ReadonlyMap<string, VocabularyEntry> = bundledReadyVocabulary): VocabularyEntry | undefined {
  if (item.source !== 'seed' || !item.sourceId) return
  const entry = seedVocabulary.get(item.id) ?? (ready?.get(item.id) ??
    // Ready starter repository may allocate a suffixed ID after an occupied ID.
    (item.id.startsWith(item.sourceId + ':') && /^\d+$/.test(item.id.slice(item.sourceId.length + 1)) ? ready?.get(item.sourceId) : undefined))
  return entry && entry.name.ru === item.name && entry.baseUnit === item.baseUnit && entry.sourceIds.includes(item.sourceId) ? entry : undefined
}

export interface IngredientPresentation {
  readonly id: string
  readonly name: string
  readonly category?: string
  readonly searchFields: readonly string[]
  readonly vocabulary?: VocabularyEntry
}

export function ingredientPresentation(item: Ingredient, locale: ContentLocale, ready?: ReadonlyMap<string, VocabularyEntry>): IngredientPresentation {
  const vocabulary = matchVocabulary(item, ready)
  const category = vocabulary?.category && item.category === vocabulary.category.ru ? vocabulary.category[locale] : item.category
  return {
    id: item.id, name: vocabulary?.name[locale] ?? item.name,
    ...(category !== undefined ? { category } : {}),
    searchFields: [...new Set([item.name, ...item.aliases, ...(vocabulary ? [vocabulary.name.en, ...vocabulary.englishAliases] : [])])],
    ...(vocabulary ? { vocabulary } : {}),
  }
}
