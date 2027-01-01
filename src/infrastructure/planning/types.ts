import type {ConsumptionGroup} from '../../domain/forecast/consumptionGroup'
import type {CookingSeries,CookingOccurrenceRef} from '../../domain/recurrence'
import type {NutritionGoals} from '../../domain/nutrition/targets'
import type { Ingredient, Product } from '../../domain/catalogue/types'
import type { ForecastMeal, ForecastStockLot, RecipeSnapshot, StockChange, Weekday } from '../../domain/forecast'
import type { RecipeCategory,RecipeOrigin } from '../../domain/recipes'
import type { NutritionTotals } from '../../domain/nutrition'
import type {ActualNutritionCorrection} from '../../domain/nutrition/actualCorrection'

export interface PlanSnapshot extends RecipeSnapshot { title: string; perServing: NutritionTotals; category?: RecipeCategory;recipeOrigin?:RecipeOrigin }
export type MealPlanRecord = ForecastMeal & { snapshot: PlanSnapshot; consumptionGroup?:ConsumptionGroup; slot?: string; actualDate?: string; /** Civil local HH:mm, absent if unknown. */ actualTime?:string; recurrence?:CookingOccurrenceRef; actualNutritionCorrection?:ActualNutritionCorrection; expiredAtConsumption?:string }
export type CookingSeriesRecord=CookingSeries<PlanSnapshot>
export const COOKING_SERIES_SCHEMA={cookingSeries:'id,recipeId,start,disabledFrom'} as const
export interface DirectStockOption { lot: StockLotRecord; product: Product; ingredient: Ingredient; availableQty: number }
export interface CookedBatchRecord {
  id: string; mealPlanId?: string; recipeId: string; snapshot: PlanSnapshot;
  /** Native received batch. recipeId is its local snapshot identity (id),
   * not an editable recipe foreign key; no fictitious cooking event. */
  sharedFrom?: string;
  producedServings: number; remainingServings: number; cookedDate: string; expiresOn?: string;
  discarded?: {id:string;date:string;expiresOn:string;servings:number};
  /** Explicit free-portion disposals; separate from consumption and legacy full expired discard. */
  disposals?: {id:string;date:string;occurredAt:string;servings:number;expiredOn?:string}[];
}
export interface StockLotRecord extends ForecastStockLot { initialQty: number; openedOn?: string }
export type JournalLine = StockChange
export interface StockOperationRecord {
  id: string; kind: 'purchase'|'consume'|'adjust'|'discard'|'reversal'|'share_in'|'share_out'; occurredAt: string;
  referenceId?: string; idempotencyKey: string; lines: JournalLine[]; note?: string;
  /** Persisted canonical intent to reject reuse of an idempotency key with different values. */
  intent: string;
}
export interface PlanningSettingsRecord { id: 'planning'; shoppingWeekdays: Weekday[]; horizonDays: number; nutritionGoals?:NutritionGoals }
export const PLANNING_SCHEMA = {
  mealPlans:'id,date,status,recipeId,batchId', cookedBatches:'id,mealPlanId,recipeId,cookedDate',
  stockLots:'id,productId,expiresOn,state', stockOperations:'id,&idempotencyKey,referenceId,occurredAt,kind', settings:'id',
} as const
