import {aiRecipeFailure} from '../../infrastructure/import/aiRecipe'
import {message,type MessageInput} from '../../i18n/message'
import type {ImportIssue} from '../../infrastructure/import/types'

/** Stable validator identity: localized presentation without inspecting diagnostic text. */
export function aiImportError(error:unknown,fallback:MessageInput):MessageInput{
  const failure=aiRecipeFailure(error)
  if(!failure)return fallback
  return failure.position?message(`recipeIntegration.aiErrorPosition.${failure.kind}`,failure.position):message(`recipeIntegration.aiError.${failure.kind}`)
}

export function importIssueMessage(issue:ImportIssue,origin:'text'|'starter'|'ai'):MessageInput{
  if(origin==='ai')switch(issue.code){
    case 'missing-amount':return message('importIssue.ai.missing-amount')
    case 'unknown-unit':return message('importIssue.ai.unknown-unit')
    case 'measure-volume-required':return message('importIssue.ai.measure-volume-required')
  }
  if(origin==='starter')switch(issue.code){
    case 'optional-quantity':return message('importIssue.starter.optional-quantity')
    case 'measure-volume-required':return message('importIssue.starter.measure-volume-required')
    case 'unmatched-ingredient':return message('importIssue.starter.unmatched-ingredient')
    case 'ambiguous-ingredient':return message('importIssue.starter.ambiguous-ingredient')
    case 'conversion-required':return message('importIssue.starter.conversion-required')
  }
  switch(issue.code){
    case 'missing-title':return message('importIssue.text.missing-title')
    case 'missing-servings':return message('importIssue.text.missing-servings')
    case 'invalid-servings':return message('importIssue.text.invalid-servings')
    case 'missing-items':return message('importIssue.text.missing-items')
    case 'missing-name':return message('importIssue.text.missing-name')
    case 'missing-amount':return message('importIssue.text.missing-amount')
    case 'invalid-amount':return message('importIssue.text.invalid-amount')
    case 'quantity-range':return message('importIssue.text.quantity-range')
    case 'missing-unit':return message('importIssue.text.missing-unit')
    case 'unknown-unit':return message('importIssue.text.unknown-unit')
    case 'measure-volume-required':return message('importIssue.text.measure-volume-required')
    case 'inferred-unit':return message('importIssue.text.inferred-unit')
    case 'unmatched-ingredient':return message('importIssue.text.unmatched-ingredient')
    case 'suggested-ingredient':return message('importIssue.text.suggested-ingredient')
    case 'ambiguous-ingredient':return message('importIssue.text.ambiguous-ingredient')
    case 'unmatched-brand':return message('importIssue.text.unmatched-brand')
    case 'ambiguous-product':return message('importIssue.text.ambiguous-product')
    case 'package-selection-required':return message('importIssue.text.package-selection-required')
    case 'package-size-conflict':return message('importIssue.text.package-size-conflict')
    case 'conversion-required':return message('importIssue.text.conversion-required')
    case 'optional-quantity':return message('importIssue.text.optional-quantity')
    case 'ambiguous-amount':return message('importIssue.text.ambiguous-amount')
    case 'duplicate-source-fragment':return message('recipeIntegration.duplicate')
    case 'quantity-conflict':return message('recipeIntegration.quantityConflict')
    case 'quantity-recovered':return message('recipeIntegration.quantityRecovered')
  }
}
