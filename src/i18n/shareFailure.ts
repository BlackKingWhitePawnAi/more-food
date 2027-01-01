import {ShareError} from '../domain/sharing/codec'
import {message,type MessageInput} from './message'

export type ShareFailureContext='raw'|'scan'
export function shareFailureMessage(error:unknown,context:ShareFailureContext='raw'):MessageInput|undefined{
 const details=error instanceof ShareError?error.details:undefined
 if(!details)return undefined
 if(details.reason==='invalidField'&&details.fieldCode)return message(`share.failure.${context}.field.${details.fieldCode}`)
 if(details.reason==='qrGeneration')return message(`share.failure.${context}.qrGenerationSafe`)
 if(details.reason==='invalidField')return message(`share.failure.${context}.${details.reason}`,{field:details.field??'—'})
 return message(`share.failure.${context}.${details.reason}`)
}
