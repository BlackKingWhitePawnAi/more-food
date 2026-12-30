import {DiagnosticRejection,type ErrorCode} from '../diagnostics/journal'

// Stable reason and field identities are presentation metadata, not diagnostic
// categories or stored domain fields. Legacy refusal text remains compatible.
export type PlanningFailureCode="date"|"actualTime"|"futureEating"|"futureRecord"|"positiveQuantity"|"positiveServings"|"receiptFutureHome"|"receiptFuturePurchase"|"receiptExpiryHome"|"receiptExpiryPurchase"|"receiptConflictHome"|"receiptConflictPurchase"|"productOrUnitMissing"|"needChanged"|"needQuantityChanged"|"ingredientChanged"|"genericProductChanged"|"invalidRemaining"|"adjustmentConflict"|"lotInvalidRemaining"|"reversalInvalidKey"|"operationKeyConflict"|"operationMissing"|"operationConflict"|"portions"|"cookingPortions"|"repeatRange"|"repeatNoDates"|"noDates"|"recipeChanged"|"homeRecipeMissing"|"recipeNoIngredients"|"seriesMissing"|"seriesChanged"|"recipeMissingData"|"batchUnavailable"|"batchUnavailableOrExpired"|"batchNotReady"|"lotQtyShort"|"lotFreeQtyShort"|"lotFreeServingsShort"|"freeServingsShort"|"batchDateInvalid"|"batchExpiredChanged"|"groupHistoryIncomplete"|"groupConflict"|"groupSelectionInvalid"|"undoUnsafe"|"expiryBeforeCook"|"expiryBeforeConsumed"|"eventMissing"|"eventSkipped"
export type PlanningFailureField='date'|'time'|'quantity'|'servings'|'expiry'|'product'|'remaining'|'repeat'
const fieldByReason:Partial<Record<PlanningFailureCode,PlanningFailureField>>={
 date:"date",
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
}
export class PlanningFailure extends DiagnosticRejection{
 constructor(code:ErrorCode,public readonly reason:PlanningFailureCode,legacyMessage:string){super(code,legacyMessage)}
}
export function planningFailureField(error:unknown):PlanningFailureField|undefined{
 return error instanceof PlanningFailure?fieldByReason[error.reason]:undefined
}
