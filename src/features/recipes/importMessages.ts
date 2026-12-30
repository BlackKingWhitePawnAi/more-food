import {createTranslator} from '../../i18n/translate'
import {message,type MessageInput} from '../../i18n/message'
import type {ImportIssue} from '../../infrastructure/import/types'

/** Known legacy validator payloads retain their domain identity and validation behavior. */
const legacyT=createTranslator('ru')
export function aiImportError(error:unknown,fallback:MessageInput):MessageInput{
  if(!(error instanceof Error))return fallback
  switch(error.message){
    case legacyT('importAi.schema'):return message('importAi.schema')
    case legacyT('importAi.text'):return message('importAi.text')
    case legacyT('importAi.amount'):return message('importAi.amount')
    case legacyT('importAi.tooLarge'):return message('importAi.tooLarge')
    case legacyT('importAi.parseIncomplete'):return message('importAi.parseIncomplete')
    case legacyT('importAi.parsePasted'):return message('importAi.parsePasted')
    case legacyT('importAi.version'):return message('importAi.version')
    case legacyT('importAi.category'):return message('importAi.category')
    case legacyT('importAi.items'):return message('importAi.items')
    case legacyT('importAi.unit'):return message('importAi.unit')
    case legacyT('importAi.publicLink'):return message('importAi.publicLink')
    case legacyT('importAi.linkRestriction'):return message('importAi.linkRestriction')
    case legacyT('importAi.invalidLink'):return message('importAi.invalidLink')
    case legacyT('importAi.unavailable'):return message('importAi.unavailable')
    case legacyT('importAi.aborted'):return message('importAi.aborted')
    case legacyT('importAi.timeout'):return message('importAi.timeout')
    case legacyT('importAi.invalidJson'):return message('importAi.invalidJson')
    default:return error.message
  }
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
  }
}
