import type {MealPlanRecord} from '../../infrastructure/planning/types'

/** A successful intake has a unique durable record. The same transactional
 * projection includes its batch debit (or compensating credit after undo). */
export function isDebitPending(mealId:string|undefined,meals:readonly Pick<MealPlanRecord,'id'>[]):boolean {
 return mealId!==undefined&&!meals.some(meal=>meal.id===mealId)
}
