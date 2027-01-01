import {message,type MessageInput} from './message'
import type {OffFailure,OffDraft} from '../infrastructure/scanner/off'
export function offFailureMessage(result:OffFailure):MessageInput{
 const code=result.reasonCode
 if(code==='mismatch')return message('scanner.offMismatch')
 if(code)return message(`recipeIntegration.off.${code}`)
 switch(result.status){
  case 'not_found':return message('recipeIntegration.off.notFound')
  case 'cancelled':return message('recipeIntegration.off.cancelled')
  case 'invalid_gtin':return message('recipeIntegration.off.invalidGtin')
  case 'invalid_response':return message('recipeIntegration.off.invalidResponse')
  case 'unavailable':return message('recipeIntegration.off.unavailable')
 }
}

/** Typed metadata accompanies original compatibility fields; old drafts get a localized generic cue. */
export function offDraftIssueMessage(draft:OffDraft,group:'missing'|'ambiguous',index:number):MessageInput {
 if(group==='missing'){const code=draft.issues?.missing[index];return code?message(`recipeIntegration.offMissing.${code}`):message('recipeIntegration.offMissing.generic')}
 const code=draft.issues?.ambiguous[index];return code?message(`recipeIntegration.offAmbiguous.${code}`):message('recipeIntegration.offAmbiguous.generic')
}
