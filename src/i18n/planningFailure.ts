import {PlanningFailure,PlanningDetailFailure,PlanningDetailError} from '../infrastructure/planning/failures'
import {message,type MessageDescriptor} from './message'

/** Keep broad diagnostic ErrorCode and original Error object intact. */
export function planningFailureMessage(error:unknown):MessageDescriptor|undefined{
 return error instanceof PlanningDetailFailure||error instanceof PlanningDetailError?error.description:error instanceof PlanningFailure?message(`planning.failure.${error.reason}`):undefined
}
