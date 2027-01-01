import {StarterMaterializationFailure} from '../infrastructure/recipe-templates/repository'
import {message,type MessageDescriptor} from './message'
export function starterFailureMessage(error:unknown):MessageDescriptor|undefined{
 return error instanceof StarterMaterializationFailure?message(`starterIntegration.failure.${error.reason}`):undefined
}
