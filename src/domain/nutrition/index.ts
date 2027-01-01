import {createTranslator} from '../../i18n/translate'
const canonical=createTranslator('ru')
import { quantityInUnit, isQuantity, type ConversionFactors, type Quantity } from '../quantities'
import { err, ok, type Result } from '../quantities/result'

export interface Nutrition {
  basis: 'per100g' | 'per100ml'
  kcal: number | null
  proteinG: number | null
  fatG: number | null
  carbsG: number | null
}

export type NutrientKey = 'kcal' | 'proteinG' | 'fatG' | 'carbsG'
export const NUTRIENT_KEYS: readonly NutrientKey[] = ['kcal', 'proteinG', 'fatG', 'carbsG']

export interface NutritionSources {
  /** Confirmed data from the selected product's label. */
  label?: Nutrition
  /** Catalog data for the exact selected SKU. */
  product?: Nutrition
  /** Generic ingredient fallback; always identified as estimated. */
  ingredient?: Nutrition
}

export type NutritionSource = keyof NutritionSources

export interface NutritionItem {
  id: string
  normalizedQty: Quantity
  conversionFactors?: ConversionFactors
  nutritionSources?: NutritionSources
}

export interface RecipeNutritionInput {
  servings: number | null
  items: readonly NutritionItem[]
  ingredientIntents?: readonly {id:string;status:'resolved'|'kept_unresolved';provenance?:string;sourceQuantity?:{approximate:boolean;kind?:string}}[]
  /** Actual cooked yield by mass, never inferred from raw ingredient weights. */
  cookedYield?: Quantity
}

/** Known subtotal remains available even when one or more items have no usable data. */
export interface NutrientTotal {
  known: number
  status: 'complete' | 'partial' | 'unknown'
  estimated: boolean
  knownItems: number
  missingItems: number
}

export type NutritionTotals = Record<NutrientKey, NutrientTotal>

export interface NutritionWarning {
  itemId: string
  nutrient: NutrientKey
  source?: NutritionSource
  reason: 'missing-data' | 'invalid-data' | 'conversion-unavailable' | 'overflow'
}

export interface NutritionResult {
  whole: NutritionTotals
  perServing: NutritionTotals
  per100gCooked?: NutritionTotals
  warnings: NutritionWarning[]
}

const SOURCE_ORDER: readonly NutritionSource[] = ['label', 'product', 'ingredient']

function emptyNutrient(): NutrientTotal {
  return { known: 0, status: 'unknown', estimated: false, knownItems: 0, missingItems: 0 }
}

function emptyTotals(): NutritionTotals {
  return {
    kcal: emptyNutrient(),
    proteinG: emptyNutrient(),
    fatG: emptyNutrient(),
    carbsG: emptyNutrient(),
  }
}

function setStatus(total: NutrientTotal): void {
  total.status = total.knownItems === 0
    ? 'unknown'
    : total.missingItems === 0 ? 'complete' : 'partial'
}

function sourceQuantity(
  item: NutritionItem,
  source: Nutrition,
): Result<number> {
  if (source.basis !== 'per100g' && source.basis !== 'per100ml') {
    return err('INVALID_NUTRITION', canonical('nutrition.domain.unknownBasis'))
  }
  return quantityInUnit(
    item.normalizedQty,
    source.basis === 'per100g' ? 'g' : 'ml',
    item.conversionFactors,
  )
}

function accumulateItem(
  totals: NutritionTotals,
  item: NutritionItem,
  warnings: NutritionWarning[],
): void {
  const sources = item.nutritionSources ?? {}
  for (const nutrient of NUTRIENT_KEYS) {
    const total = totals[nutrient]
    let found = false
    for (const name of SOURCE_ORDER) {
      const source = sources[name]
      if (!source) continue
      const value = source[nutrient]
      if (value === null || value === undefined) continue
      if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
        warnings.push({ itemId: item.id, nutrient, source: name, reason: 'invalid-data' })
        continue
      }
      const converted = sourceQuantity(item, source)
      if (!converted.ok) {
        warnings.push({ itemId: item.id, nutrient, source: name, reason: 'conversion-unavailable' })
        continue
      }
      const contribution = value * (converted.value / 100)
      if (!Number.isFinite(contribution) || !Number.isFinite(total.known + contribution)) {
        warnings.push({ itemId: item.id, nutrient, source: name, reason: 'overflow' })
        continue
      }
      total.known += contribution
      total.knownItems += 1
      total.estimated ||= name === 'ingredient'
      found = true
      break
    }
    if (!found) {
      total.missingItems += 1
      warnings.push({ itemId: item.id, nutrient, reason: 'missing-data' })
    }
    setStatus(total)
  }
}

function scaleTotals(totals: NutritionTotals, factor: number): Result<NutritionTotals> {
  if (!Number.isFinite(factor) || factor <= 0) {
    return err('INVALID_NUTRITION', canonical('nutrition.domain.factor'))
  }
  const scaled = emptyTotals()
  for (const key of NUTRIENT_KEYS) {
    const known = totals[key].known * factor
    if (!Number.isFinite(known)) return err('OVERFLOW', canonical('nutrition.domain.overflow'))
    scaled[key] = { ...totals[key], known }
  }
  return ok(scaled)
}

/** Missing fields fall through independently; an explicitly known zero is never replaced. */
export function calculateNutrition(recipe: RecipeNutritionInput): Result<NutritionResult> {
  if (recipe.servings!==null&&(!Number.isFinite(recipe.servings) || recipe.servings <= 0)) {
    return err('INVALID_SERVINGS', canonical('nutrition.domain.servings'))
  }
  const whole = emptyTotals()
  const warnings: NutritionWarning[] = []
  for (const item of recipe.items) {
    if (!isQuantity(item.normalizedQty) || item.normalizedQty.milli <= 0) {
      return err('INVALID_QUANTITY', canonical('nutrition.domain.ingredientQuantity',{id:item.id}))
    }
    const before=NUTRIENT_KEYS.map(key=>whole[key].knownItems)
    accumulateItem(whole, item, warnings)
    const intent=recipe.ingredientIntents?.find(row=>row.id===item.id)
    if(intent?.provenance==='estimate'||intent?.sourceQuantity?.approximate||intent?.sourceQuantity?.kind==='range')NUTRIENT_KEYS.forEach((nutrient,index)=>{
      if(whole[nutrient].knownItems>before[index]!)whole[nutrient].estimated=true
    })
  }
  for(const intent of recipe.ingredientIntents??[]){
    if(intent.status!=='kept_unresolved')continue
    for(const nutrient of NUTRIENT_KEYS){whole[nutrient].missingItems++;setStatus(whole[nutrient]);warnings.push({itemId:intent.id,nutrient,reason:'missing-data'})}
  }
  // Unknown servings do not make the whole-recipe subtotal unknowable.
  // A per-serving result without a denominator has no known contribution.
  const perServing = recipe.servings===null?ok(emptyTotals()):scaleTotals(whole, 1 / recipe.servings)
  if(recipe.servings===null&&perServing.ok)for(const nutrient of NUTRIENT_KEYS)perServing.value[nutrient].missingItems=recipe.items.length+(recipe.ingredientIntents?.filter(row=>row.status==='kept_unresolved').length??0)
  if (!perServing.ok) return perServing
  let per100gCooked: NutritionTotals | undefined
  if (recipe.cookedYield !== undefined) {
    if (!isQuantity(recipe.cookedYield)
      || recipe.cookedYield.unit !== 'g'
      || recipe.cookedYield.milli <= 0) {
      return err('INVALID_QUANTITY', canonical('nutrition.domain.yield'))
    }
    const cooked = scaleTotals(whole, 100_000 / recipe.cookedYield.milli)
    if (!cooked.ok) return cooked
    per100gCooked = cooked.value
  }
  return ok({
    whole,
    perServing: perServing.value,
    ...(per100gCooked === undefined ? {} : { per100gCooked }),
    warnings,
  })
}

export interface Consumption {
  perServing: NutritionTotals
  consumedServings: number
}

/** Aggregate consumption (not cooking events) for a day or arbitrary selected period. */
export function calculateConsumption(consumptions: readonly Consumption[]): Result<NutritionTotals> {
  const totals = emptyTotals()
  for (const { perServing, consumedServings } of consumptions) {
    if (!Number.isFinite(consumedServings) || consumedServings < 0) {
      return err('INVALID_SERVINGS', canonical('nutrition.domain.eatServings'))
    }
    if (consumedServings === 0) continue
    const scaled = scaleTotals(perServing, consumedServings)
    if (!scaled.ok) return scaled
    for (const key of NUTRIENT_KEYS) {
      const part = scaled.value[key]
      const target = totals[key]
      if (!Number.isFinite(target.known + part.known)) {
        return err('OVERFLOW', canonical('nutrition.domain.overflow'))
      }
      target.known += part.known
      target.estimated ||= part.estimated
      target.knownItems += part.knownItems
      target.missingItems += part.missingItems
      setStatus(target)
    }
  }
  return ok(totals)
}

/** Energy conversion from a stated kJ value only; no inferred energy from macros. */
export function kilojoulesToKcal(kJ: number): Result<number> {
  if (!Number.isFinite(kJ) || kJ < 0) {
    return err('INVALID_NUTRITION', canonical('nutrition.domain.energy'))
  }
  return ok(kJ / 4.184)
}
