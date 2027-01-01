import {quantityFailureMessage} from '../../i18n/quantityFailure'
import {RecipeError} from '../../infrastructure/recipes/repository'
import {message,type MessageInput} from '../../i18n/message'
import type {DomainError} from '../../domain/quantities/result'

export function recipeDomainMessage(error:DomainError):MessageInput {
  return error.recipeReason?message(`recipeIntegration.validation.${error.recipeReason}`):quantityFailureMessage(error)??message(`recipeIntegration.error.${error.code}`)
}
export function recipeFailureMessage(error:unknown,fallback:MessageInput):MessageInput {
  if(!(error instanceof RecipeError))return fallback
  if(error.reason)return message(`recipeIntegration.repository.${error.reason}`)
  if(error.domain)return recipeDomainMessage(error.domain)
  return fallback
}
