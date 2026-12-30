import {PlanningFailure} from '../infrastructure/planning/failures'
import {message,type MessageDescriptor} from './message'

/** Keep broad diagnostic ErrorCode and original Error object intact. */
export function planningFailureMessage(error:unknown):MessageDescriptor|undefined{
 return error instanceof PlanningFailure?message(`planning.failure.${error.reason}`):undefined
}
