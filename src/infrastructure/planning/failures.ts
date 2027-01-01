import type {MessageDescriptor} from '../../i18n/message'
import {DiagnosticRejection,type ErrorCode} from '../diagnostics/journal'

// Stable reason and field identities are presentation metadata, not diagnostic
// categories or stored domain fields. Legacy refusal text remains compatible.
export type PlanningFailureCode="cookNowDateAndServings"|"cookNowConflict"|"cookNowNotConfirmed"|"date"|"actualTime"|"futureEating"|"futureRecord"|"positiveQuantity"|"positiveServings"|"receiptFutureHome"|"receiptFuturePurchase"|"receiptExpiryHome"|"receiptExpiryPurchase"|"receiptConflictHome"|"receiptConflictPurchase"|"productOrUnitMissing"|"needChanged"|"needQuantityChanged"|"ingredientChanged"|"genericProductChanged"|"invalidRemaining"|"adjustmentConflict"|"lotInvalidRemaining"|"reversalInvalidKey"|"operationKeyConflict"|"operationMissing"|"operationConflict"|"portions"|"cookingPortions"|"repeatRange"|"repeatNoDates"|"noDates"|"recipeChanged"|"homeRecipeMissing"|"recipeNoIngredients"|"seriesMissing"|"seriesChanged"|"recipeMissingData"|"batchUnavailable"|"batchUnavailableOrExpired"|"batchNotReady"|"lotQtyShort"|"lotFreeQtyShort"|"lotFreeServingsShort"|"freeServingsShort"|"batchDateInvalid"|"batchExpiredChanged"|"groupHistoryIncomplete"|"groupConflict"|"groupSelectionInvalid"|"undoUnsafe"|"expiryBeforeCook"|"expiryBeforeConsumed"|"eventMissing"|"eventSkipped"|"recipeCategoryUnknown"|"recipeIngredientMissing"|"recipeUnitMismatch"|"shoppingScheduleInvalid"|"seriesReservedId"|"seriesKeyConflict"|"seriesStartInvalid"|"seriesIdConflict"|"currentRecipeRequired"|"mealTimeRequiresActualDate"|"keyAlreadyUsed"|"restaurantDishChanged"|"venueUnavailable"|"restaurantCompositionInvalid"|"restaurantCannotUndo"|"stockUnitMismatch"|"productUnitCheck"|"consumptionDateCheck"|"diaryEntryMissing"|"nutritionCorrectionChanged"|"nutritionCorrectionSelectionInvalid"|"nutritionCorrectionEntriesChanged"|"cookingBatchUnavailable"|"availablePortionsRequired"|"consumptionExistsDifferent"|"groupKeyUsed"|"batchRemainingRequired"|"readyBatchMissing"|"discardRecordExists"|"batchRemainingOrExpiryChanged"|"skipPlannedBatchConsumption"|"discardBeforeConsumption"|"copyNewId"|"copyOnlyPlanned"|"consumptionBatchMissing"|"skipCookedCannotRestore"|"moveOnlyPlanned"|"batchCookAfterConsumption"|"dateOutsideBatch"|"plannedCookingRequired"|"productIngredientMismatch"|"ingredientAlreadyAllocated"|"ingredientUnitQuantityMismatch"|"batchAlreadyConsumed"|"expiryCookingOnly"|"expirySettingCookingOnly"|"batchProductOrUnitMissing"|"forecastBeforePurchases"
// Additional typed presentation reasons preserve the original diagnostic code.
export type PlanningFailureField='date'|'time'|'quantity'|'servings'|'expiry'|'product'|'remaining'|'repeat'
const fieldByReason:Partial<Record<PlanningFailureCode,PlanningFailureField>>={
 date:"date",
 cookNowDateAndServings:"servings",
 actualTime:"time",
 futureEating:"date",
 futureRecord:"date",
 positiveQuantity:"quantity",
 positiveServings:"servings",
 receiptFutureHome:"date",
 receiptFuturePurchase:"date",
 receiptExpiryHome:"expiry",
 receiptExpiryPurchase:"expiry",
 productOrUnitMissing:"product",
 needQuantityChanged:"quantity",
 ingredientChanged:"product",
 genericProductChanged:"product",
 invalidRemaining:"remaining",
 lotInvalidRemaining:"remaining",
 portions:"servings",
 cookingPortions:"servings",
 repeatRange:"repeat",
 repeatNoDates:"repeat",
 noDates:"date",
 batchUnavailable:"date",
 lotQtyShort:"quantity",
 lotFreeQtyShort:"quantity",
 lotFreeServingsShort:"servings",
 freeServingsShort:"servings",
 batchDateInvalid:"date",
 expiryBeforeCook:"expiry",
 expiryBeforeConsumed:"expiry",
 seriesStartInvalid:"repeat",
 consumptionDateCheck:"date",
 discardBeforeConsumption:"date",
 availablePortionsRequired:"servings",
 batchRemainingRequired:"remaining",
 productUnitCheck:"product",
 batchCookAfterConsumption:"date",
 dateOutsideBatch:"date",
 ingredientUnitQuantityMismatch:"quantity",
 forecastBeforePurchases:"date",
}
export class PlanningFailure extends DiagnosticRejection{
 constructor(code:ErrorCode,public readonly reason:PlanningFailureCode,legacyMessage:string){super(code,legacyMessage)}
}
export function planningFailureField(error:unknown):PlanningFailureField|undefined{
 return error instanceof PlanningFailure?fieldByReason[error.reason]:undefined
}

/** Presentation descriptor is transient; diagnostics retain the original code and never serialize message arguments. */
export class PlanningDetailFailure extends DiagnosticRejection {
 constructor(code:ErrorCode,legacyMessage:string,public readonly description:MessageDescriptor){super(code,legacyMessage)}
}
export class PlanningDetailError extends Error {
 constructor(legacyMessage:string,public readonly description:MessageDescriptor){super(legacyMessage)}
}
