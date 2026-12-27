import type { Ingredient, Product } from '../../domain/catalogue/types'
import type { CatalogIndex, ImportedPackageSize, MatchStatus } from './types'
import { normalizeQuantity, quantityInUnit } from '../../domain/quantities'

export function normalizeWords(text: string): string {
  return text.toLowerCase().replace(/ё/g, 'е')
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim().replace(/\s+/g, ' ')
}

/** A deliberately bounded Russian food-form dictionary, not generic stemming. */
const WORD_FORMS: Readonly<Record<string, string>> = {
  гречки: 'гречка', риса: 'рис', курицы: 'курица', грудки: 'грудка',
  куриной: 'куриная', масла: 'масло', оливкового: 'оливковое',
  сливочного: 'сливочное', подсолнечного: 'подсолнечное',
  соли: 'соль', сахара: 'сахар', муки: 'мука', пшеничной: 'пшеничная',
  гречневой: 'гречневая', молока: 'молоко', воды: 'вода',
  яиц: 'яйца', яйцо: 'яйца', яблока: 'яблоко', яблок: 'яблоко',
  помидоров: 'помидор', помидора: 'помидор', лука: 'лук',
  чеснока: 'чеснок', моркови: 'морковь', картофеля: 'картофель',
  овсяных: 'овсяные', хлопьев: 'хлопья', творога: 'творог',
  сметаны: 'сметана', кефира: 'кефир', йогурта: 'йогурт',
  сыра: 'сыр', бананов: 'банан', банана: 'банан',
  огурцов: 'огурец', огурца: 'огурец', лимона: 'лимон',
  капусты: 'капуста', чечевицы: 'чечевица', фасоли: 'фасоль',
  шампиньонов: 'шампиньоны', перца: 'перец', зелени: 'зелень',
  томатной: 'томатная', пасты: 'паста', меда: 'мед',
  какао: 'какао', апельсина: 'апельсин', апельсинов: 'апельсин',
  сливок: 'сливки', макарон: 'макароны', кинзы: 'кинза',
}

function canonicalWords(value: string): string {
  return normalizeWords(value).split(' ').map(word => WORD_FORMS[word] ?? word).join(' ')
}

function containsPhrase(text: string, phrase: string): boolean {
  return !!phrase && ` ${text} `.includes(` ${phrase} `)
}

function removePhrase(text: string, phrase: string): string {
  return ` ${text} `.replace(` ${phrase} `, ' ').trim().replace(/\s+/g, ' ')
}

export interface BrandSplit {
  label: string
  brand: string | null
  ambiguousBrand: boolean
}

/** Known brand names only; additionally preserve an explicitly quoted suffix as an unknown brand. */
export function splitBrand(label: string, products: readonly Product[]): BrandSplit {
  const normalized = normalizeWords(label)
  const known = new Map<string, string>()
  for (const product of products) {
    if (product.brand) known.set(normalizeWords(product.brand), product.brand)
  }
  const matches = [...known.entries()].filter(([key]) => containsPhrase(normalized, key))
    .sort((a, b) => b[0].length - a[0].length)
  const nonOverlapping = matches.filter(([key], i) => !matches.slice(0, i).some(([longer]) => containsPhrase(longer, key)))
  if (nonOverlapping.length === 1) {
    const [key, brand] = nonOverlapping[0]!
    return { label: removePhrase(normalized, key), brand, ambiguousBrand: false }
  }
  if (nonOverlapping.length > 1) return { label: normalized, brand: null, ambiguousBrand: true }
  const quoted = /^(.*?)\s+[«"„]([^»"“]+)[»"“]\s*$/.exec(label.trim())
  if (quoted?.[1] && quoted[2]) {
    return { label: normalizeWords(quoted[1]), brand: quoted[2].trim(), ambiguousBrand: false }
  }
  return { label: normalized, brand: null, ambiguousBrand: false }
}

function editDistance(left: string, right: string): number {
  let prev = Array.from({ length: right.length + 1 }, (_, idx) => idx)
  for (let i = 1; i <= left.length; i++) {
    const row = [i]
    for (let j = 1; j <= right.length; j++) {
      row[j] = Math.min(row[j - 1]! + 1, prev[j]! + 1, prev[j - 1]! + Number(left[i - 1] !== right[j - 1]))
    }
    prev = row
  }
  return prev[right.length]!
}

function matchScore(query: string, alias: string): number {
  const canonicalQuery = canonicalWords(query)
  const canonicalAlias = canonicalWords(alias)
  if (canonicalQuery === canonicalAlias) return 100
  const tokens = canonicalQuery.split(' ')
  const words = canonicalAlias.split(' ')
  if (tokens.length > 0 && tokens.every(token => token.length >= 3 && words.some(word => word.startsWith(token)))) return 70
  // Only short, plausible typos. Never auto-select a fuzzy result.
  if (canonicalQuery.length >= 5 && canonicalAlias.length <= 80 && canonicalQuery.length <= 80) {
    const maxDistance = canonicalQuery.length >= 9 ? 2 : 1
    if (Math.abs(canonicalQuery.length - canonicalAlias.length) <= maxDistance
      && editDistance(canonicalQuery, canonicalAlias) <= maxDistance) return 50
  }
  return 0
}

export interface IngredientMatch {
  candidateIds: string[]
  ingredientId?: string
  status: MatchStatus
}

export function linkIngredient(label: string, ingredients: readonly Ingredient[]): IngredientMatch {
  if (!label) return { candidateIds: [], status: 'unmatched' }
  const scores = ingredients.map(ingredient => ({
    ingredient,
    score: Math.max(0, ...[ingredient.name, ...ingredient.aliases].map(alias => matchScore(label, alias))),
  })).filter(item => item.score > 0)
    .sort((a, b) => b.score - a.score || a.ingredient.id.localeCompare(b.ingredient.id))
  const exact = scores.filter(item => item.score === 100)
  if (exact.length === 1) return { candidateIds: [exact[0]!.ingredient.id], ingredientId: exact[0]!.ingredient.id, status: 'exact' }
  if (exact.length > 1) return { candidateIds: exact.map(item => item.ingredient.id), status: 'ambiguous' }
  const top = scores[0]?.score
  if (top === undefined) return { candidateIds: [], status: 'unmatched' }
  const candidates = scores.filter(item => item.score === top).slice(0, 5).map(item => item.ingredient.id)
  return {
    candidateIds: candidates,
    ...(candidates.length === 1 ? { ingredientId: candidates[0]! } : {}),
    status: candidates.length === 1 ? 'suggested' : 'ambiguous',
  }
}

export function productSizeMatches(product: Product, size: ImportedPackageSize, ingredient?: Ingredient): boolean {
  if (product.purchaseMode !== 'packaged' || product.packageQty === undefined) return false
  // Explicit package size is matched only within the same physical dimension.
  // Never identify a SKU by converting its volume to a mass using a generic density.
  const sourceUnit = size.unit === 'kg' ? 'g' : size.unit === 'l' ? 'ml' : size.unit
  if (sourceUnit !== product.packageUnit) return false
  const expected = normalizeQuantity({ amount: size.amountText, unit: size.unit }, { baseUnit: product.packageUnit })
  if (!expected.ok) return false
  const actual = quantityInUnit({ milli: product.packageQty, unit: product.packageUnit }, product.packageUnit, ingredient)
  return actual.ok && expected.value.milli === product.packageQty
}

export interface ProductMatch {
  productCandidateIds: string[]
  productId?: string
  unmatchedBrand: boolean
  ambiguousProduct: boolean
  sizeConflict: boolean
}

export function linkProducts(
  candidateIds: readonly string[], brand: string | null, size: ImportedPackageSize | undefined,
  packageMode: boolean, catalog: CatalogIndex,
): ProductMatch {
  if (!brand && !packageMode && !size) {
    return { productCandidateIds: [], unmatchedBrand: false, ambiguousProduct: false, sizeConflict: false }
  }
  const applicable = catalog.products.filter(product => candidateIds.includes(product.ingredientId) &&
    (!brand || normalizeWords(product.brand ?? '') === normalizeWords(brand)) &&
    (!packageMode || product.purchaseMode === 'packaged'))
  const matchingSize = size ? applicable.filter(product => productSizeMatches(product, size)) : applicable
  const chosen = matchingSize.length > 0 ? matchingSize : applicable
  // Only explicit brand or stated package size identifies a possible concrete SKU.
  const unambiguous = (brand !== null || size !== undefined) && matchingSize.length === 1
  return {
    productCandidateIds: chosen.map(product => product.id),
    ...(unambiguous ? { productId: matchingSize[0]!.id } : {}),
    unmatchedBrand: !!brand && applicable.length === 0,
    ambiguousProduct: chosen.length > 1,
    sizeConflict: size !== undefined && applicable.length > 0 && matchingSize.length === 0,
  }
}
